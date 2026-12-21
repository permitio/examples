// SPDX-License-Identifier: Apache-2.0
//! The two services this server talks to: the Cedar agent, which makes every decision, and the OPAL
//! server, which the server tells when its entities change so OPAL delivers them to the agent.

use std::time::Duration;

use serde::Deserialize;
use thiserror::Error;
use tracing::info;

use crate::util::EntityUid;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

/// Where the Cedar agent and the OPAL server are, and where OPAL fetches this server's entities.
#[derive(Debug, Clone)]
pub struct AgentConfig {
    /// The Cedar agent's base URL, such as `http://localhost:8180`.
    pub cedar_agent: String,
    /// The OPAL server's base URL, such as `http://localhost:7002`.
    pub opal_server: String,
    /// The URL of this server's `/api/entities/get`, as the OPAL client can reach it.
    pub entities_source: String,
}

#[derive(Debug, Error)]
pub enum AgentError {
    #[error("the Cedar agent at {url} did not answer: {source}")]
    Unreachable { url: String, source: reqwest::Error },
    #[error("the Cedar agent answered {decision:?}, neither Allow nor Deny")]
    UnknownDecision { decision: String },
    #[error("the OPAL server at {url} did not take the data update: {source}")]
    Opal { url: String, source: reqwest::Error },
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
}

#[derive(Debug, Deserialize)]
struct AuthResponse {
    decision: String,
    #[serde(default)]
    diagnostics: serde_json::Value,
}

#[derive(Debug, Clone)]
pub struct Agent {
    http: reqwest::Client,
    config: AgentConfig,
}

impl Agent {
    pub fn new(config: AgentConfig) -> Result<Self, reqwest::Error> {
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()?;
        Ok(Self { http, config })
    }

    /// Asks the Cedar agent whether `principal` may take `action` on `resource`. The agent already
    /// holds the policies and the entities, so the request carries only the three UIDs.
    pub async fn is_authorized(
        &self,
        principal: &EntityUid,
        action: &EntityUid,
        resource: &EntityUid,
    ) -> Result<Decision, AgentError> {
        let url = format!("{}/v1/is_authorized", self.config.cedar_agent);
        let unreachable = |source| AgentError::Unreachable {
            url: url.clone(),
            source,
        };
        let response: AuthResponse = self
            .http
            .post(&url)
            .json(&serde_json::json!({
                "principal": principal.to_string(),
                "action": action.to_string(),
                "resource": resource.to_string(),
                "context": {}
            }))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(unreachable)?
            .json()
            .await
            .map_err(unreachable)?;
        info!(
            %principal, %action, %resource,
            decision = %response.decision, diagnostics = %response.diagnostics,
            "Cedar agent decision"
        );
        match response.decision.as_str() {
            "Allow" => Ok(Decision::Allow),
            "Deny" => Ok(Decision::Deny),
            _ => Err(AgentError::UnknownDecision {
                decision: response.decision,
            }),
        }
    }

    /// Tells the OPAL server that this server's entities changed. The server tells every OPAL client
    /// subscribed to `policy_data`, and each client fetches `entities_source` and loads the result
    /// into its Cedar agent. An empty `dst_path` replaces all of the agent's entities.
    pub async fn publish_entities(&self) -> Result<(), AgentError> {
        let url = format!("{}/data/config", self.config.opal_server);
        self.http
            .post(&url)
            .json(&serde_json::json!({
                "entries": [{
                    "url": self.config.entities_source,
                    "topics": ["policy_data"],
                    "dst_path": ""
                }],
                "reason": "TinyTodo entities changed"
            }))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|source| AgentError::Opal {
                url: url.clone(),
                source,
            })?;
        Ok(())
    }
}
