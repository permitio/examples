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

use std::collections::{HashMap, HashSet};

use cedar_policy::{
    Entity, EntityAttrEvaluationError, ExpressionConstructionError, RestrictedExpression,
};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::{
    api::ShareRole,
    context::APPLICATION_TINY_TODO,
    entitystore::EntityStore,
    util::{EntityUid, ListUid, TeamUid, UserUid},
};

/// Building the Cedar entity of a list failed. Neither happens with the attributes a list has.
#[derive(Debug, Error)]
pub enum EntityBuildError {
    #[error("building a task record: {0}")]
    Record(Box<ExpressionConstructionError>),
    #[error("evaluating a list attribute: {0}")]
    Attribute(Box<EntityAttrEvaluationError>),
}

impl From<ExpressionConstructionError> for EntityBuildError {
    fn from(error: ExpressionConstructionError) -> Self {
        Self::Record(Box::new(error))
    }
}

impl From<EntityAttrEvaluationError> for EntityBuildError {
    fn from(error: EntityAttrEvaluationError) -> Self {
        Self::Attribute(Box::new(error))
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Application {
    euid: EntityUid,
}

impl Application {
    pub fn euid(&self) -> &EntityUid {
        &self.euid
    }
}

impl Default for Application {
    fn default() -> Self {
        Application {
            euid: APPLICATION_TINY_TODO.clone(),
        }
    }
}

impl From<Application> for Entity {
    fn from(a: Application) -> Self {
        Entity::new_no_attrs(a.euid.into(), HashSet::default())
    }
}

pub trait UserOrTeam {
    fn insert_parent(&mut self, parent: TeamUid);
    fn delete_parent(&mut self, parent: &TeamUid);
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    euid: UserUid,
    parents: HashSet<EntityUid>,
}

impl User {
    pub fn uid(&self) -> &UserUid {
        &self.euid
    }

    pub fn parents(&self) -> &HashSet<EntityUid> {
        &self.parents
    }
}

impl From<User> for Entity {
    fn from(user: User) -> Entity {
        let euid: EntityUid = user.euid.into();
        Entity::new_no_attrs(
            euid.into(),
            user.parents.into_iter().map(Into::into).collect(),
        )
    }
}

impl UserOrTeam for User {
    fn insert_parent(&mut self, parent: TeamUid) {
        self.parents.insert(parent.into());
    }

    fn delete_parent(&mut self, parent: &TeamUid) {
        self.parents.remove(parent.as_ref());
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Team {
    uid: TeamUid,
    parents: HashSet<EntityUid>,
}

impl Team {
    pub fn new(euid: TeamUid) -> Team {
        let parent = Application::default().euid().clone();
        Self {
            uid: euid,
            parents: [parent].into_iter().collect(),
        }
    }

    pub fn uid(&self) -> &TeamUid {
        &self.uid
    }
}

impl From<Team> for Entity {
    fn from(team: Team) -> Entity {
        let euid: EntityUid = team.uid.into();
        Entity::new_no_attrs(
            euid.into(),
            team.parents.into_iter().map(Into::into).collect(),
        )
    }
}

impl UserOrTeam for Team {
    fn insert_parent(&mut self, parent: TeamUid) {
        self.parents.insert(parent.into());
    }

    fn delete_parent(&mut self, parent: &TeamUid) {
        self.parents.remove(parent.as_ref());
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct List {
    uid: ListUid,
    owner: UserUid,
    name: String,
    tasks: Vec<Task>, // Invariant: `tasks` is sorted by id
    readers: TeamUid,
    editors: TeamUid,
}

impl List {
    /// Creates a list, and the two teams that hold its readers and its editors.
    pub fn new(store: &mut EntityStore, uid: ListUid, owner: UserUid, name: String) -> Self {
        let readers = store.fresh_team_uid();
        store.insert_team(Team::new(readers.clone()));
        let editors = store.fresh_team_uid();
        store.insert_team(Team::new(editors.clone()));
        Self {
            uid,
            owner,
            name,
            tasks: vec![],
            readers,
            editors,
        }
    }

    pub fn uid(&self) -> &ListUid {
        &self.uid
    }

    /// Adds a task and returns its id: one more than the highest id on the list, so the id of a
    /// deleted task is never handed out again while a later task still holds the one after it.
    pub fn create_task(&mut self, description: String) -> i64 {
        let id = self.tasks.last().map_or(0, |task| task.id + 1);
        self.tasks.push(Task::new(id, description));
        id
    }

    pub fn get_task_mut(&mut self, id: i64) -> Option<&mut Task> {
        self.tasks.iter_mut().find(|task| task.id == id)
    }

    pub fn delete_task(&mut self, id: i64) -> Option<()> {
        let index = self.tasks.iter().position(|task| task.id == id)?;
        self.tasks.remove(index);
        Some(())
    }

    pub fn update_name(&mut self, name: String) {
        self.name = name;
    }

    pub fn get_team(&self, role: ShareRole) -> &TeamUid {
        match role {
            ShareRole::Reader => &self.readers,
            ShareRole::Editor => &self.editors,
        }
    }

    pub fn teams(&self) -> [&TeamUid; 2] {
        [&self.readers, &self.editors]
    }

    pub fn into_entity(self) -> Result<Entity, EntityBuildError> {
        let entity_ref = |uid: EntityUid| {
            RestrictedExpression::new_entity_uid(cedar_policy::EntityUid::from(uid))
        };
        let attrs: HashMap<String, RestrictedExpression> = [
            ("owner", entity_ref(self.owner.into())),
            ("name", RestrictedExpression::new_string(self.name)),
            (
                "tasks",
                RestrictedExpression::new_set(
                    self.tasks
                        .into_iter()
                        .map(Task::into_expression)
                        .collect::<Result<Vec<_>, _>>()?,
                ),
            ),
            ("readers", entity_ref(self.readers.into())),
            ("editors", entity_ref(self.editors.into())),
        ]
        .into_iter()
        .map(|(name, value)| (name.to_owned(), value))
        .collect();

        // Every list has the application as its only parent.
        let parents = HashSet::from([APPLICATION_TINY_TODO.clone().into()]);
        let euid: EntityUid = self.uid.into();
        Ok(Entity::new(euid.into(), attrs, parents)?)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Task {
    id: i64,
    name: String,
    state: TaskState,
}

impl Task {
    pub fn new(id: i64, name: String) -> Self {
        Self {
            id,
            name,
            state: TaskState::Unchecked,
        }
    }

    pub fn set_name(&mut self, new: String) {
        self.name = new;
    }

    pub fn set_state(&mut self, new: TaskState) {
        self.state = new;
    }

    fn into_expression(self) -> Result<RestrictedExpression, ExpressionConstructionError> {
        let fields = [
            ("id", RestrictedExpression::new_long(self.id)),
            ("name", RestrictedExpression::new_string(self.name)),
            (
                "state",
                RestrictedExpression::new_string(self.state.to_string()),
            ),
        ];
        RestrictedExpression::new_record(fields.map(|(k, v)| (k.to_owned(), v)))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TaskState {
    Checked,
    Unchecked,
}

impl std::fmt::Display for TaskState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TaskState::Checked => write!(f, "checked"),
            TaskState::Unchecked => write!(f, "unchecked"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::cedar_name;

    fn list() -> List {
        let mut store = EntityStore::default();
        let owner: UserUid = cedar_name::<EntityUid>(r#"User::"andrew""#)
            .try_into()
            .unwrap();
        let uid = store.fresh_list_uid();
        List::new(&mut store, uid, owner, "Cedar blog post".to_owned())
    }

    #[test]
    fn task_ids_are_not_reused_after_a_delete() {
        let mut list = list();
        assert_eq!(list.create_task("one".to_owned()), 0);
        assert_eq!(list.create_task("two".to_owned()), 1);
        assert_eq!(list.delete_task(0), Some(()));
        assert_eq!(list.create_task("three".to_owned()), 2);
        assert!(list.get_task_mut(1).is_some());
        assert!(list.get_task_mut(2).is_some());
    }

    #[test]
    fn deleting_a_missing_task_reports_it() {
        let mut list = list();
        list.create_task("one".to_owned());
        assert_eq!(list.delete_task(7), None);
    }

    #[test]
    fn readers_and_editors_are_different_teams() {
        let list = list();
        assert_ne!(
            list.get_team(ShareRole::Reader),
            list.get_team(ShareRole::Editor)
        );
    }
}
