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

use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, oneshot};
use tracing::error;
use warp::{Filter, Rejection, Reply, http::StatusCode};

use crate::{
    context::{AppQuery, AppQueryKind, AppResponse, Error},
    objects::{List, TaskState},
    util::{EntityUid, ListUid, Lists, UserOrTeamUid, UserUid},
};

type AppChannel = mpsc::Sender<AppQuery>;

macro_rules! query_kind {
    ($request:ident) => {
        impl From<$request> for AppQueryKind {
            fn from(v: $request) -> AppQueryKind {
                AppQueryKind::$request(v)
            }
        }
    };
}

#[derive(Debug, Clone, Deserialize)]
pub struct GetList {
    pub uid: UserUid,
    pub list: ListUid,
}
query_kind!(GetList);

#[derive(Debug, Clone, Deserialize)]
pub struct CreateList {
    pub uid: UserUid,
    pub name: String,
}
query_kind!(CreateList);

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateList {
    pub uid: UserUid,
    pub list: ListUid,
    pub name: String,
}
query_kind!(UpdateList);

#[derive(Debug, Clone, Deserialize)]
pub struct AddShare {
    pub uid: UserUid,
    pub list: ListUid,
    pub share_with: UserOrTeamUid,
    pub role: ShareRole,
}
query_kind!(AddShare);

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub enum ShareRole {
    Reader,
    Editor,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeleteShare {
    pub uid: UserUid,
    pub list: ListUid,
    pub unshare_with: UserOrTeamUid,
    pub role: ShareRole,
}
query_kind!(DeleteShare);

#[derive(Debug, Clone, Deserialize)]
pub struct DeleteList {
    pub uid: UserUid,
    pub list: ListUid,
}
query_kind!(DeleteList);

#[derive(Debug, Clone, Deserialize)]
pub struct GetLists {
    pub uid: UserUid,
}
query_kind!(GetLists);

#[derive(Debug, Clone, Deserialize)]
pub struct GetEntities {}

impl From<GetEntities> for AppQueryKind {
    fn from(_: GetEntities) -> AppQueryKind {
        AppQueryKind::GetEntities
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateTask {
    pub uid: UserUid,
    pub list: ListUid,
    pub task: i64,
    pub name: Option<String>,
    pub state: Option<TaskState>,
}
query_kind!(UpdateTask);

#[derive(Debug, Clone, Deserialize)]
pub struct CreateTask {
    pub uid: UserUid,
    pub list: ListUid,
    pub name: String,
}
query_kind!(CreateTask);

#[derive(Debug, Clone, Deserialize)]
pub struct DeleteTask {
    pub uid: UserUid,
    pub list: ListUid,
    pub task: i64,
}
query_kind!(DeleteTask);

#[derive(Debug, Clone, Serialize)]
pub struct Empty {
    message: &'static str,
}

impl Default for Empty {
    fn default() -> Self {
        Self { message: "ok" }
    }
}

/// Every route of the API, under `/api`.
pub fn routes(chan: AppChannel) -> impl Filter<Extract = (impl Reply,), Error = Rejection> + Clone {
    let list = warp::path("list").and(
        (warp::path("get")
            .and(warp::get())
            .and(with_app(chan.clone()))
            .and(warp::query::<GetList>())
            .and_then(simple_query::<GetList, List>))
        .or(warp::path("create")
            .and(warp::post())
            .and(with_app(chan.clone()))
            .and(warp::body::json())
            .and_then(simple_query::<CreateList, EntityUid>))
        .or(warp::path("update")
            .and(warp::post())
            .and(with_app(chan.clone()))
            .and(warp::body::json())
            .and_then(simple_query::<UpdateList, Empty>))
        .or(warp::path("delete")
            .and(warp::delete())
            .and(with_app(chan.clone()))
            .and(warp::body::json())
            .and_then(simple_query::<DeleteList, Empty>)),
    );
    let task = warp::path("task").and(
        (warp::path("create")
            .and(warp::post())
            .and(with_app(chan.clone()))
            .and(warp::body::json())
            .and_then(simple_query::<CreateTask, i64>))
        .or(warp::path("update")
            .and(warp::post())
            .and(with_app(chan.clone()))
            .and(warp::body::json())
            .and_then(simple_query::<UpdateTask, Empty>))
        .or(warp::path("delete")
            .and(warp::delete())
            .and(with_app(chan.clone()))
            .and(warp::body::json())
            .and_then(simple_query::<DeleteTask, Empty>)),
    );
    // The data source OPAL clients fetch the Cedar entities from.
    let entities = warp::path!("entities" / "get")
        .and(warp::get())
        .and(with_app(chan.clone()))
        .and(warp::query::<GetEntities>())
        .and_then(simple_query::<GetEntities, serde_json::Value>);
    let lists = warp::path!("lists" / "get")
        .and(warp::get())
        .and(with_app(chan.clone()))
        .and(warp::query::<GetLists>())
        .and_then(simple_query::<GetLists, Lists>);
    let share = warp::path("share").and(
        (warp::post()
            .and(with_app(chan.clone()))
            .and(warp::body::json())
            .and_then(simple_query::<AddShare, Empty>))
        .or(warp::delete()
            .and(with_app(chan))
            .and(warp::body::json())
            .and_then(simple_query::<DeleteShare, Empty>)),
    );
    warp::path("api").and(list.or(task).or(entities).or(lists).or(share))
}

fn with_app(
    chan: AppChannel,
) -> impl Filter<Extract = (AppChannel,), Error = std::convert::Infallible> + Clone {
    warp::any().map(move || chan.clone())
}

#[derive(Serialize)]
struct ErrorMsg {
    error: String,
}

fn status_of(error: &Error) -> StatusCode {
    match error {
        Error::AuthDenied => StatusCode::FORBIDDEN,
        Error::NoSuchEntity(_) | Error::InvalidTaskId(..) => StatusCode::NOT_FOUND,
        Error::Agent(_) => StatusCode::SERVICE_UNAVAILABLE,
        Error::Entities(_) | Error::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

fn respond(msg: Result<impl Serialize, Error>) -> warp::reply::Response {
    match msg {
        Ok(msg) => warp::reply::json(&msg).into_response(),
        Err(error) => {
            let status = status_of(&error);
            if status.is_server_error() {
                error!("{error}");
            }
            let body = warp::reply::json(&ErrorMsg {
                error: error.to_string(),
            });
            warp::reply::with_status(body, status).into_response()
        }
    }
}

async fn simple_query<I, R>(
    app: AppChannel,
    q: I,
) -> Result<warp::reply::Response, std::convert::Infallible>
where
    I: Into<AppQueryKind>,
    R: TryFrom<AppResponse, Error = Error> + Serialize,
{
    Ok(respond(simple_query_inner::<R>(app, q.into()).await))
}

async fn simple_query_inner<R>(app: AppChannel, kind: AppQueryKind) -> Result<R, Error>
where
    R: TryFrom<AppResponse, Error = Error>,
{
    let (send, recv) = oneshot::channel();
    app.send(AppQuery::new(kind, send))
        .await
        .map_err(|_| Error::Internal("the application task has stopped"))?;
    let response = recv
        .await
        .map_err(|_| Error::Internal("the application task dropped the request"))??;
    R::try_from(response)
}
