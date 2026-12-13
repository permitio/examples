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

use std::{path::Path, sync::LazyLock};

use thiserror::Error;
use tokio::sync::{
    mpsc::{Receiver, Sender},
    oneshot,
};
use tracing::{error, info, trace};

use crate::{
    agent::{Agent, AgentError, Decision},
    api::{
        AddShare, CreateList, CreateTask, DeleteList, DeleteShare, DeleteTask, Empty, GetList,
        GetLists, UpdateList, UpdateTask,
    },
    entitystore::{EntitiesExportError, EntityStore},
    objects::List,
    util::{EntityUid, ListUid, Lists, cedar_name},
};

#[derive(Debug)]
pub enum AppResponse {
    GetList(Box<List>),
    Euid(EntityUid),
    Lists(Lists),
    Entities(serde_json::Value),
    TaskId(i64),
    Unit,
}

macro_rules! response_into {
    ($target:ty, $pattern:pat => $value:expr) => {
        impl TryFrom<AppResponse> for $target {
            type Error = Error;

            fn try_from(response: AppResponse) -> Result<Self> {
                match response {
                    $pattern => Ok($value),
                    _ => Err(Error::Internal("the handler answered with another type")),
                }
            }
        }
    };
}

response_into!(i64, AppResponse::TaskId(id) => id);
response_into!(List, AppResponse::GetList(list) => *list);
response_into!(EntityUid, AppResponse::Euid(euid) => euid);
response_into!(Empty, AppResponse::Unit => Empty::default());
response_into!(Lists, AppResponse::Lists(lists) => lists);
response_into!(serde_json::Value, AppResponse::Entities(json) => json);

#[derive(Debug)]
pub enum AppQueryKind {
    // List CRUD
    CreateList(CreateList),
    GetList(GetList),
    UpdateList(UpdateList),
    DeleteList(DeleteList),

    // Task CRUD
    CreateTask(CreateTask),
    UpdateTask(UpdateTask),
    DeleteTask(DeleteTask),

    // Lists
    GetLists(GetLists),

    // Shares
    AddShare(AddShare),
    DeleteShare(DeleteShare),

    // The entities, as Cedar JSON, for OPAL to load into the agent
    GetEntities,
}

#[derive(Debug)]
pub struct AppQuery {
    kind: AppQueryKind,
    sender: oneshot::Sender<Result<AppResponse>>,
}

impl AppQuery {
    pub fn new(kind: AppQueryKind, sender: oneshot::Sender<Result<AppResponse>>) -> Self {
        Self { kind, sender }
    }
}

type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Error)]
pub enum Error {
    #[error("No Such Entity: {0}")]
    NoSuchEntity(String),
    #[error("Authorization Denied")]
    AuthDenied,
    #[error("The list {0} does not contain a task with id {1}")]
    InvalidTaskId(String, i64),
    #[error("Authorization unavailable: {0}")]
    Agent(#[from] AgentError),
    #[error("Internal Error: {0}")]
    Entities(Box<EntitiesExportError>),
    #[error("Internal Error: {0}")]
    Internal(&'static str),
}

impl Error {
    pub fn no_such_entity(euid: impl AsRef<EntityUid>) -> Self {
        Self::NoSuchEntity(euid.as_ref().to_string())
    }

    fn invalid_task_id(list: &ListUid, task: i64) -> Self {
        Self::InvalidTaskId(list.as_ref().to_string(), task)
    }
}

impl From<EntitiesExportError> for Error {
    fn from(error: EntitiesExportError) -> Self {
        Self::Entities(Box::new(error))
    }
}

pub static APPLICATION_TINY_TODO: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Application::"TinyTodo""#));
static ACTION_EDIT_SHARE: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"EditShare""#));
static ACTION_UPDATE_TASK: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"UpdateTask""#));
static ACTION_CREATE_TASK: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"CreateTask""#));
static ACTION_DELETE_TASK: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"DeleteTask""#));
static ACTION_GET_LISTS: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"GetLists""#));
static ACTION_GET_LIST: LazyLock<EntityUid> = LazyLock::new(|| cedar_name(r#"Action::"GetList""#));
static ACTION_CREATE_LIST: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"CreateList""#));
static ACTION_UPDATE_LIST: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"UpdateList""#));
static ACTION_DELETE_LIST: LazyLock<EntityUid> =
    LazyLock::new(|| cedar_name(r#"Action::"DeleteList""#));

pub struct AppContext {
    entities: EntityStore,
    agent: Agent,
    recv: Receiver<AppQuery>,
}

impl std::fmt::Debug for AppContext {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "<AppContext>")
    }
}

#[derive(Debug, Error)]
pub enum ContextError {
    #[error("reading {path}: {source}")]
    Io {
        path: String,
        source: std::io::Error,
    },
    #[error("parsing the entities in {path}: {source}")]
    Json {
        path: String,
        source: serde_json::Error,
    },
}

impl AppContext {
    /// Loads the users and teams from `entities_path`, then serves queries on a task of its own.
    /// The policies are not here: OPAL loads them into the Cedar agent from the policy repository.
    pub fn spawn(
        entities_path: &Path,
        agent: Agent,
    ) -> std::result::Result<Sender<AppQuery>, ContextError> {
        let path = entities_path.display().to_string();
        let file = std::fs::File::open(entities_path).map_err(|source| ContextError::Io {
            path: path.clone(),
            source,
        })?;
        let entities: EntityStore =
            serde_json::from_reader(file).map_err(|source| ContextError::Json { path, source })?;

        let (send, recv) = tokio::sync::mpsc::channel(100);
        let context = Self {
            entities,
            agent,
            recv,
        };
        tokio::spawn(context.serve());
        Ok(send)
    }

    async fn serve(mut self) {
        info!("Serving application server");
        // Agents that connected before this server (re)started still hold the old entities.
        self.save_entities_and_sync().await;
        while let Some(msg) = self.recv.recv().await {
            let r = match msg.kind {
                AppQueryKind::GetList(r) => self.get_list(r).await,
                AppQueryKind::CreateList(r) => self.create_list(r).await,
                AppQueryKind::UpdateList(r) => self.update_list(r).await,
                AppQueryKind::DeleteList(r) => self.delete_list(r).await,
                AppQueryKind::CreateTask(r) => self.create_task(r).await,
                AppQueryKind::UpdateTask(r) => self.update_task(r).await,
                AppQueryKind::DeleteTask(r) => self.delete_task(r).await,
                AppQueryKind::GetLists(r) => self.get_lists(r).await,
                AppQueryKind::AddShare(r) => self.add_share(r).await,
                AppQueryKind::DeleteShare(r) => self.delete_share(r).await,
                AppQueryKind::GetEntities => self.get_entities(),
            };
            if let Err(e) = msg.sender.send(r) {
                trace!("Failed to send response: {e:?}");
            }
        }
    }

    fn get_entities(&self) -> Result<AppResponse> {
        let json = self
            .entities
            .as_entities()?
            .to_json_value()
            .map_err(EntitiesExportError::from)?;
        Ok(AppResponse::Entities(json))
    }

    /// Tells OPAL the entities changed. The change is already made here; if OPAL can't be told,
    /// the agent decides on the old entities until the next change reaches it, so log it loudly.
    async fn save_entities_and_sync(&self) {
        match self.agent.publish_entities().await {
            Ok(()) => info!("Asked OPAL to sync the entities to the Cedar agent"),
            Err(e) => error!("Entities not synced to the Cedar agent: {e}"),
        }
    }

    async fn add_share(&mut self, r: AddShare) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_EDIT_SHARE, r.list.as_ref())
            .await?;
        let team_uid = self.entities.get_list(&r.list)?.get_team(r.role).clone();
        let target_entity = self.entities.get_user_or_team_mut(&r.share_with)?;
        target_entity.insert_parent(team_uid);
        self.save_entities_and_sync().await;
        Ok(AppResponse::Unit)
    }

    async fn delete_share(&mut self, r: DeleteShare) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_EDIT_SHARE, r.list.as_ref())
            .await?;
        let team_uid = self.entities.get_list(&r.list)?.get_team(r.role).clone();
        let target_entity = self.entities.get_user_or_team_mut(&r.unshare_with)?;
        target_entity.delete_parent(&team_uid);
        self.save_entities_and_sync().await;
        Ok(AppResponse::Unit)
    }

    async fn update_task(&mut self, r: UpdateTask) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_UPDATE_TASK, r.list.as_ref())
            .await?;
        let list = self.entities.get_list_mut(&r.list)?;
        let task = list
            .get_task_mut(r.task)
            .ok_or_else(|| Error::invalid_task_id(&r.list, r.task))?;
        if let Some(state) = r.state {
            task.set_state(state);
        }
        if let Some(name) = r.name {
            task.set_name(name);
        }
        self.save_entities_and_sync().await;
        Ok(AppResponse::Unit)
    }

    async fn create_task(&mut self, r: CreateTask) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_CREATE_TASK, r.list.as_ref())
            .await?;
        let task_id = self.entities.get_list_mut(&r.list)?.create_task(r.name);
        self.save_entities_and_sync().await;
        Ok(AppResponse::TaskId(task_id))
    }

    async fn delete_task(&mut self, r: DeleteTask) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_DELETE_TASK, r.list.as_ref())
            .await?;
        self.entities
            .get_list_mut(&r.list)?
            .delete_task(r.task)
            .ok_or_else(|| Error::invalid_task_id(&r.list, r.task))?;
        self.save_entities_and_sync().await;
        Ok(AppResponse::Unit)
    }

    async fn get_lists(&self, r: GetLists) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_GET_LISTS, &APPLICATION_TINY_TODO)
            .await?;
        let mut visible = Vec::new();
        for euid in self.entities.list_uids() {
            match self
                .is_authorized(r.uid.as_ref(), &ACTION_GET_LIST, euid)
                .await
            {
                Ok(()) => visible.push(euid.clone()),
                Err(Error::AuthDenied) => {}
                Err(e) => return Err(e),
            }
        }
        visible.sort_by_key(ToString::to_string);
        Ok(AppResponse::Lists(visible.into()))
    }

    async fn create_list(&mut self, r: CreateList) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_CREATE_LIST, &APPLICATION_TINY_TODO)
            .await?;
        let euid = self.entities.fresh_list_uid();
        let list = List::new(&mut self.entities, euid.clone(), r.uid, r.name);
        self.entities.insert_list(list);
        self.save_entities_and_sync().await;
        Ok(AppResponse::Euid(euid.into()))
    }

    async fn get_list(&self, r: GetList) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_GET_LIST, r.list.as_ref())
            .await?;
        let list = self.entities.get_list(&r.list)?.clone();
        Ok(AppResponse::GetList(Box::new(list)))
    }

    async fn update_list(&mut self, r: UpdateList) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_UPDATE_LIST, r.list.as_ref())
            .await?;
        self.entities.get_list_mut(&r.list)?.update_name(r.name);
        self.save_entities_and_sync().await;
        Ok(AppResponse::Unit)
    }

    async fn delete_list(&mut self, r: DeleteList) -> Result<AppResponse> {
        self.is_authorized(r.uid.as_ref(), &ACTION_DELETE_LIST, r.list.as_ref())
            .await?;
        self.entities.delete_list(&r.list)?;
        self.save_entities_and_sync().await;
        Ok(AppResponse::Unit)
    }

    /// Asks the Cedar agent. Only an explicit Allow lets the command run; a Deny, an unreachable
    /// agent or an unexpected answer stops it.
    async fn is_authorized(
        &self,
        principal: &EntityUid,
        action: &EntityUid,
        resource: &EntityUid,
    ) -> Result<()> {
        match self
            .agent
            .is_authorized(principal, action, resource)
            .await?
        {
            Decision::Allow => Ok(()),
            Decision::Deny => Err(Error::AuthDenied),
        }
    }
}
