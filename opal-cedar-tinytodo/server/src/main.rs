/*
 * Copyright 2022-2023 Amazon.com, Inc. or its affiliates. All Rights Reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Modified by Permit.io: decisions come from a Cedar agent that OPAL keeps in sync, and the code
 * moved to cedar-policy 4 and warp 0.4.
 */

mod agent;
mod api;
mod context;
mod entitystore;
mod objects;
mod util;

#[cfg(test)]
mod tests;

use std::{
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    process::ExitCode,
};

use thiserror::Error;
use tracing::{error, info};
use tracing_subscriber::EnvFilter;

use crate::{
    agent::{Agent, AgentConfig},
    context::AppContext,
};

/// The server's settings, from the environment. Each has a default for running it on a laptop
/// next to `docker compose up`.
#[derive(Debug)]
struct Config {
    port: u16,
    entities_path: PathBuf,
    agent: AgentConfig,
}

#[derive(Debug, Error)]
enum ConfigError {
    #[error("PORT must be a port number, got {0:?}")]
    Port(String),
}

fn env_or(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_owned())
}

impl Config {
    fn from_env() -> Result<Self, ConfigError> {
        let port = env_or("PORT", "8080");
        let port = port.parse().map_err(|_| ConfigError::Port(port))?;
        Ok(Self {
            port,
            entities_path: env_or("ENTITIES_PATH", "./entities.json").into(),
            agent: AgentConfig {
                cedar_agent: env_or("CEDAR_AGENT_URL", "http://localhost:8180"),
                opal_server: env_or("OPAL_SERVER_URL", "http://localhost:7002"),
                entities_source: env_or(
                    "ENTITIES_URL",
                    &format!("http://host.docker.internal:{port}/api/entities/get"),
                ),
            },
        })
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            error!("{e}");
            ExitCode::FAILURE
        }
    }
}

async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::from_env()?;
    let agent = Agent::new(config.agent.clone())?;
    let app = AppContext::spawn(&config.entities_path, agent)?;

    let addr = SocketAddr::from((Ipv4Addr::UNSPECIFIED, config.port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("listening on {addr}: {e}"))?;
    info!(
        %addr, agent = %config.agent.cedar_agent, opal = %config.agent.opal_server,
        entities_url = %config.agent.entities_source, "TinyTodo server listening"
    );
    warp::serve(api::routes(app))
        .incoming(listener)
        .graceful(shutdown_signal())
        .run()
        .await;
    Ok(())
}

/// Resolves on Ctrl-C or SIGTERM (`docker compose stop`).
async fn shutdown_signal() {
    let ctrl_c = tokio::signal::ctrl_c();
    #[cfg(unix)]
    {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sigterm) => {
                tokio::select! {
                    _ = ctrl_c => {}
                    _ = sigterm.recv() => {}
                }
            }
            Err(e) => {
                error!("Can't listen for SIGTERM, only Ctrl-C stops the server: {e}");
                let _ = ctrl_c.await;
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = ctrl_c.await;
    }
    info!("Shutting down");
}
