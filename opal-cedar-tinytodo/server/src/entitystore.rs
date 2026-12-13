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

use std::collections::HashMap;

use cedar_policy::{Entities, Entity, EntityTypeName, entities_errors::EntitiesError};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::{
    context::Error,
    objects::{Application, EntityBuildError, List, Team, User, UserOrTeam},
    util::{EntityUid, ListUid, TYPE_LIST, TYPE_TEAM, TeamUid, UserOrTeamUid},
};

/// Turning the store into Cedar entities failed.
#[derive(Debug, Error)]
pub enum EntitiesExportError {
    #[error(transparent)]
    Build(#[from] EntityBuildError),
    #[error("collecting the entities: {0}")]
    Entities(Box<EntitiesError>),
}

impl From<EntitiesError> for EntitiesExportError {
    fn from(error: EntitiesError) -> Self {
        Self::Entities(Box::new(error))
    }
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct EntityStore {
    users: HashMap<EntityUid, User>,
    teams: HashMap<EntityUid, Team>,
    lists: HashMap<EntityUid, List>,
    app: Application,
    #[serde(skip)]
    uid: usize,
}

impl EntityStore {
    pub fn list_uids(&self) -> impl Iterator<Item = &EntityUid> {
        self.lists.keys()
    }

    pub fn as_entities(&self) -> Result<Entities, EntitiesExportError> {
        let mut all: Vec<Entity> = Vec::new();
        for user in self.users.values() {
            all.push(user.clone().into());
        }
        for team in self.teams.values() {
            all.push(team.clone().into());
        }
        for list in self.lists.values() {
            all.push(list.clone().into_entity()?);
        }
        all.push(self.app.clone().into());
        Ok(Entities::from_entities(all, None)?)
    }

    fn fresh_euid(&mut self, ty: &EntityTypeName) -> EntityUid {
        loop {
            let euid = EntityUid::new(ty.clone(), &self.uid.to_string());
            self.uid += 1;
            if !self.euid_exists(&euid) {
                return euid;
            }
        }
    }

    pub fn fresh_list_uid(&mut self) -> ListUid {
        match self.fresh_euid(&TYPE_LIST).try_into() {
            Ok(uid) => uid,
            Err(err) => unreachable!("fresh_euid made a UID of another type: {err}"),
        }
    }

    pub fn fresh_team_uid(&mut self) -> TeamUid {
        match self.fresh_euid(&TYPE_TEAM).try_into() {
            Ok(uid) => uid,
            Err(err) => unreachable!("fresh_euid made a UID of another type: {err}"),
        }
    }

    fn euid_exists(&self, euid: &EntityUid) -> bool {
        self.lists.contains_key(euid)
            || self.teams.contains_key(euid)
            || self.users.contains_key(euid)
            || self.app.euid() == euid
    }

    pub fn insert_team(&mut self, e: Team) {
        self.teams.insert(e.uid().clone().into(), e);
    }

    pub fn insert_list(&mut self, e: List) {
        self.lists.insert(e.uid().clone().into(), e);
    }

    /// Deletes a list and its readers and editors teams, and takes everyone out of those teams.
    pub fn delete_list(&mut self, euid: &ListUid) -> Result<(), Error> {
        let list = self
            .lists
            .remove(euid.as_ref())
            .ok_or_else(|| Error::no_such_entity(euid))?;
        for team in list.teams() {
            self.teams.remove(team.as_ref());
            for user in self.users.values_mut() {
                user.delete_parent(team);
            }
            for other in self.teams.values_mut() {
                other.delete_parent(team);
            }
        }
        Ok(())
    }

    pub fn get_user_or_team_mut(
        &mut self,
        euid: &UserOrTeamUid,
    ) -> Result<&mut dyn UserOrTeam, Error> {
        let key = euid.as_ref();
        if let Some(user) = self.users.get_mut(key) {
            Ok(user)
        } else if let Some(team) = self.teams.get_mut(key) {
            Ok(team)
        } else {
            Err(Error::no_such_entity(key))
        }
    }

    pub fn get_list(&self, euid: &ListUid) -> Result<&List, Error> {
        self.lists
            .get(euid.as_ref())
            .ok_or_else(|| Error::no_such_entity(euid))
    }

    pub fn get_list_mut(&mut self, euid: &ListUid) -> Result<&mut List, Error> {
        self.lists
            .get_mut(euid.as_ref())
            .ok_or_else(|| Error::no_such_entity(euid))
    }

    #[cfg(test)]
    pub fn user(&self, euid: &EntityUid) -> Option<&User> {
        self.users.get(euid)
    }
}
