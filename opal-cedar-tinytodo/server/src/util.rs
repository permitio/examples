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

use std::{ops::Deref, str::FromStr, sync::LazyLock};

use cedar_policy::{EntityId, EntityTypeName, ParseErrors};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use thiserror::Error;

/// Parses a Cedar name that is a literal in this crate.
#[expect(
    clippy::expect_used,
    reason = "the names are literals, and the tests construct every one"
)]
pub fn cedar_name<T: FromStr>(name: &str) -> T
where
    T::Err: std::fmt::Debug,
{
    name.parse().expect("a valid Cedar name")
}

pub static TYPE_LIST: LazyLock<EntityTypeName> = LazyLock::new(|| cedar_name("List"));
pub static TYPE_USER: LazyLock<EntityTypeName> = LazyLock::new(|| cedar_name("User"));
pub static TYPE_TEAM: LazyLock<EntityTypeName> = LazyLock::new(|| cedar_name("Team"));

// Typed wrappers around `EntityUid`: a value of type `ListUid` is an `EntityUid` of type `List`.
// Each is a single-field struct, so converting between them is free.

#[derive(Debug, Clone, Error)]
#[error("expected an entity of type {expected}, got {got}")]
pub struct EntityTypeError {
    expected: String,
    got: String,
}

impl EntityTypeError {
    fn new(expected: &[&EntityTypeName], got: &EntityUid) -> Self {
        let names: Vec<String> = expected.iter().map(ToString::to_string).collect();
        Self {
            expected: names.join(" or "),
            got: got.to_string(),
        }
    }
}

fn entity_type_check<T>(
    expected: &EntityTypeName,
    got: EntityUid,
    f: impl FnOnce(EntityUid) -> T,
) -> Result<T, EntityTypeError> {
    if expected == got.0.type_name() {
        Ok(f(got))
    } else {
        Err(EntityTypeError::new(&[expected], &got))
    }
}

macro_rules! typed_uid {
    ($name:ident, $ty:ident) => {
        #[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
        #[serde(try_from = "EntityUid")]
        #[serde(into = "EntityUid")]
        #[repr(transparent)]
        pub struct $name(EntityUid);

        impl TryFrom<EntityUid> for $name {
            type Error = EntityTypeError;
            fn try_from(got: EntityUid) -> Result<Self, Self::Error> {
                entity_type_check(&$ty, got, Self)
            }
        }

        impl From<$name> for EntityUid {
            fn from(value: $name) -> Self {
                value.0
            }
        }

        impl AsRef<EntityUid> for $name {
            fn as_ref(&self) -> &EntityUid {
                &self.0
            }
        }
    };
}

typed_uid!(UserUid, TYPE_USER);
typed_uid!(ListUid, TYPE_LIST);
typed_uid!(TeamUid, TYPE_TEAM);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(try_from = "EntityUid")]
#[serde(into = "EntityUid")]
#[repr(transparent)]
pub struct UserOrTeamUid(EntityUid);

impl TryFrom<EntityUid> for UserOrTeamUid {
    type Error = EntityTypeError;
    fn try_from(got: EntityUid) -> Result<Self, Self::Error> {
        let type_name = got.0.type_name();
        if type_name == &*TYPE_USER || type_name == &*TYPE_TEAM {
            Ok(Self(got))
        } else {
            Err(EntityTypeError::new(&[&TYPE_USER, &TYPE_TEAM], &got))
        }
    }
}

impl AsRef<EntityUid> for UserOrTeamUid {
    fn as_ref(&self) -> &EntityUid {
        &self.0
    }
}

impl From<UserOrTeamUid> for EntityUid {
    fn from(value: UserOrTeamUid) -> Self {
        value.0
    }
}

/// A Cedar entity UID that serializes as its Cedar syntax, such as `User::"andrew"`.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
#[repr(transparent)]
pub struct EntityUid(cedar_policy::EntityUid);

impl EntityUid {
    pub fn new(type_name: EntityTypeName, id: &str) -> Self {
        Self(cedar_policy::EntityUid::from_type_name_and_id(
            type_name,
            EntityId::new(id),
        ))
    }
}

impl Serialize for EntityUid {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for EntityUid {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = String::deserialize(d)?;
        text.parse().map_err(serde::de::Error::custom)
    }
}

impl AsRef<EntityUid> for EntityUid {
    fn as_ref(&self) -> &EntityUid {
        self
    }
}

impl FromStr for EntityUid {
    type Err = ParseErrors;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Ok(Self(s.parse()?))
    }
}

impl std::fmt::Display for EntityUid {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl Deref for EntityUid {
    type Target = cedar_policy::EntityUid;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl From<EntityUid> for cedar_policy::EntityUid {
    fn from(value: EntityUid) -> Self {
        value.0
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(transparent)]
pub struct Lists(Vec<EntityUid>);

impl From<Vec<EntityUid>> for Lists {
    fn from(value: Vec<EntityUid>) -> Self {
        Self(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn uid(text: &str) -> EntityUid {
        cedar_name(text)
    }

    #[test]
    fn typed_uids_accept_only_their_type() {
        assert!(UserUid::try_from(uid(r#"User::"andrew""#)).is_ok());
        assert!(ListUid::try_from(uid(r#"List::"0""#)).is_ok());
        assert!(TeamUid::try_from(uid(r#"Team::"temp""#)).is_ok());

        let err = UserUid::try_from(uid(r#"Team::"temp""#)).unwrap_err();
        assert_eq!(
            err.to_string(),
            r#"expected an entity of type User, got Team::"temp""#
        );
    }

    #[test]
    fn user_or_team_rejects_other_types() {
        assert!(UserOrTeamUid::try_from(uid(r#"User::"aaron""#)).is_ok());
        assert!(UserOrTeamUid::try_from(uid(r#"Team::"interns""#)).is_ok());
        let err = UserOrTeamUid::try_from(uid(r#"List::"0""#)).unwrap_err();
        assert_eq!(
            err.to_string(),
            r#"expected an entity of type User or Team, got List::"0""#
        );
    }

    #[test]
    fn uids_round_trip_through_json_as_cedar_syntax() {
        let user: UserUid = serde_json::from_str(r#""User::\"kesha\"""#).unwrap();
        assert_eq!(
            serde_json::to_string(&user).unwrap(),
            r#""User::\"kesha\"""#
        );
        assert!(serde_json::from_str::<UserUid>(r#""List::\"0\"""#).is_err());
        assert!(serde_json::from_str::<UserUid>(r#""not a uid""#).is_err());
    }
}
