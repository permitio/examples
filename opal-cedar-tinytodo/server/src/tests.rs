// SPDX-License-Identifier: Apache-2.0
//! Tests of the policies against the schema and the entities this server serves, and of the API
//! against a fake Cedar agent and OPAL server.

use std::{
    net::SocketAddr,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use cedar_policy::{
    Authorizer, Context, Decision, Entities, Policy, PolicyId, PolicySet, Request, Schema,
    ValidationMode, Validator,
};
use serde_json::{Value, json};
use warp::{Filter, http::StatusCode};

use crate::{
    agent::{Agent, AgentConfig},
    api,
    context::AppContext,
    util::{EntityUid, cedar_name},
};

fn folder() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn schema() -> Schema {
    let file = std::fs::File::open(folder().join("tinytodo.cedarschema.json")).unwrap();
    Schema::from_json_file(file).unwrap()
}

/// Reads every `.cedar` file in a folder of the example, sorted by name.
fn policy_files(dir: &str) -> Vec<(String, String)> {
    let mut files: Vec<(String, String)> = std::fs::read_dir(folder().join("..").join(dir))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "cedar"))
        .map(|path| {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            (name, std::fs::read_to_string(&path).unwrap())
        })
        .collect();
    files.sort();
    files
}

/// Parses policy files into one set, each policy named after its file.
fn policy_set(files: &[(String, String)]) -> PolicySet {
    let mut set = PolicySet::new();
    for (name, text) in files {
        set.add(Policy::parse(Some(PolicyId::new(name)), text).unwrap())
            .unwrap();
    }
    set
}

/// The policies OPAL serves: the files in `policy/`.
fn policies() -> PolicySet {
    policy_set(&policy_files("policy"))
}

fn decide(
    policies: &PolicySet,
    entities: &Entities,
    principal: &str,
    action: &str,
    resource: &str,
) -> Decision {
    let request = Request::new(
        cedar_name(principal),
        cedar_name(action),
        cedar_name(resource),
        Context::empty(),
        Some(&schema()),
    )
    .unwrap();
    Authorizer::new()
        .is_authorized(&request, policies, entities)
        .decision()
}

// ---- A fake Cedar agent and OPAL server -------------------------------------------------------

type Rule = dyn Fn(&str, &str, &str) -> &'static str + Send + Sync;

#[derive(Clone)]
struct Fakes {
    addr: SocketAddr,
    opal_updates: Arc<Mutex<Vec<Value>>>,
}

/// Starts a server that answers `/v1/is_authorized` with `rule(principal, action, resource)` and
/// records every OPAL `/data/config` update.
async fn start_fakes(rule: Arc<Rule>) -> Fakes {
    let opal_updates = Arc::new(Mutex::new(Vec::new()));
    let updates = opal_updates.clone();
    let authorize = warp::path!("v1" / "is_authorized")
        .and(warp::post())
        .and(warp::body::json())
        .map(move |body: Value| {
            let field = |name: &str| body[name].as_str().unwrap_or_default().to_owned();
            let decision = rule(&field("principal"), &field("action"), &field("resource"));
            warp::reply::json(
                &json!({"decision": decision, "diagnostics": {"reason": [], "errors": []}}),
            )
        });
    let opal = warp::path!("data" / "config")
        .and(warp::post())
        .and(warp::body::json())
        .map(move |body: Value| {
            updates.lock().unwrap().push(body);
            warp::reply::json(&json!({"status": "ok"}))
        });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(warp::serve(authorize.or(opal)).incoming(listener).run());
    Fakes { addr, opal_updates }
}

fn app_with(
    cedar_agent: String,
    opal_server: String,
) -> tokio::sync::mpsc::Sender<crate::context::AppQuery> {
    let agent = Agent::new(AgentConfig {
        cedar_agent,
        opal_server,
        entities_source: "http://tinytodo.test/api/entities/get".to_owned(),
    })
    .unwrap();
    AppContext::spawn(&folder().join("entities.json"), agent).unwrap()
}

async fn app(rule: Arc<Rule>) -> (tokio::sync::mpsc::Sender<crate::context::AppQuery>, Fakes) {
    let fakes = start_fakes(rule).await;
    let url = format!("http://{}", fakes.addr);
    (app_with(url.clone(), url), fakes)
}

fn allow_all() -> Arc<Rule> {
    Arc::new(|_, _, _| "Allow")
}

async fn call(
    app: &tokio::sync::mpsc::Sender<crate::context::AppQuery>,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = warp::test::request().method(method).path(path);
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request.reply(&api::routes(app.clone())).await;
    let json = serde_json::from_slice(response.body()).unwrap_or(Value::Null);
    (response.status(), json)
}

async fn create_list(
    app: &tokio::sync::mpsc::Sender<crate::context::AppQuery>,
    user: &str,
    name: &str,
) -> String {
    let (status, body) = call(
        app,
        "POST",
        "/api/list/create",
        Some(json!({"uid": user, "name": name})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body.as_str().unwrap().to_owned()
}

fn query(text: &str) -> String {
    text.replace('"', "%22").replace(':', "%3A")
}

// ---- The policies -----------------------------------------------------------------------------

/// The Cedar agent stores one policy per id, and OPAL uses the file name as the id: a file with two
/// policies, or none, is refused.
#[test]
fn every_policy_file_holds_exactly_one_policy() {
    for dir in ["policy", "policy-extras"] {
        for (name, text) in policy_files(dir) {
            let set: PolicySet = text.parse().unwrap();
            assert_eq!(set.policies().count(), 1, "{dir}/{name}");
        }
    }
}

#[test]
fn the_extra_policies_validate_against_the_schema() {
    let result = Validator::new(schema()).validate(
        &policy_set(&policy_files("policy-extras")),
        ValidationMode::Strict,
    );
    let errors: Vec<String> = result
        .validation_errors()
        .map(ToString::to_string)
        .collect();
    assert!(result.validation_passed(), "{errors:#?}");
}

#[test]
fn the_policies_validate_against_the_schema() {
    let result = Validator::new(schema()).validate(&policies(), ValidationMode::Strict);
    let errors: Vec<String> = result
        .validation_errors()
        .map(ToString::to_string)
        .collect();
    assert!(result.validation_passed(), "{errors:#?}");
}

#[test]
fn every_action_the_server_asks_about_is_in_the_schema() {
    let schema = schema();
    let actions: Vec<String> = schema.actions().map(ToString::to_string).collect();
    for action in [
        "CreateList",
        "GetList",
        "UpdateList",
        "DeleteList",
        "GetLists",
        "CreateTask",
        "UpdateTask",
        "DeleteTask",
        "EditShare",
    ] {
        let expected = format!(r#"Action::"{action}""#);
        assert!(
            actions.contains(&expected),
            "{expected} is missing from {actions:?}"
        );
    }
}

#[tokio::test]
async fn the_tutorial_decisions_hold_on_the_entities_the_server_serves() {
    let (app, _fakes) = app(allow_all()).await;
    let list = create_list(&app, r#"User::"andrew""#, "Cedar blog post").await;
    let (status, _) = call(
        &app, "POST", "/api/share",
        Some(json!({"uid": r#"User::"andrew""#, "list": list, "role": "Reader", "share_with": r#"Team::"interns""#})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, json) = call(&app, "GET", "/api/entities/get", None).await;
    assert_eq!(status, StatusCode::OK);
    let entities = Entities::from_json_value(json, Some(&schema())).unwrap();
    let policies = policies();
    let check = |user: &str, action: &str| decide(&policies, &entities, user, action, &list);

    // Policy 1: the owner may do anything to the list.
    assert_eq!(
        check(r#"User::"andrew""#, r#"Action::"UpdateTask""#),
        Decision::Allow
    );
    assert_eq!(
        check(r#"User::"andrew""#, r#"Action::"EditShare""#),
        Decision::Allow
    );
    // Policy 2: aaron is an intern, and interns are readers.
    assert_eq!(
        check(r#"User::"aaron""#, r#"Action::"GetList""#),
        Decision::Allow
    );
    assert_eq!(
        check(r#"User::"aaron""#, r#"Action::"UpdateTask""#),
        Decision::Deny
    );
    // kesha is in temp, which contains interns, not the other way round.
    assert_eq!(
        check(r#"User::"kesha""#, r#"Action::"GetList""#),
        Decision::Deny
    );
    // Policy 0: anyone may create a list.
    assert_eq!(
        decide(
            &policies,
            &entities,
            r#"User::"aaron""#,
            r#"Action::"CreateList""#,
            r#"Application::"TinyTodo""#
        ),
        Decision::Allow
    );
}

#[tokio::test]
async fn the_extra_policies_do_what_the_tutorial_says() {
    let (app, _fakes) = app(allow_all()).await;
    let list = create_list(&app, r#"User::"andrew""#, "Cedar blog post").await;
    let (_, json) = call(&app, "GET", "/api/entities/get", None).await;
    let entities = Entities::from_json_value(json, Some(&schema())).unwrap();

    // Copy policies 4 and 5 into policy/, as the tutorial and the e2e test do.
    let mut files = policy_files("policy");
    files.extend(policy_files("policy-extras"));
    let policies = policy_set(&files);
    let result = Validator::new(schema()).validate(&policies, ValidationMode::Strict);
    assert!(result.validation_passed());

    // Policy 4: emina is an admin, so she may read a list nobody shared with her.
    assert_eq!(
        decide(
            &policies,
            &entities,
            r#"User::"emina""#,
            r#"Action::"GetList""#,
            &list
        ),
        Decision::Allow
    );
    // Policy 5: aaron is an intern, so he may no longer create lists; kesha still may.
    let app_uid = r#"Application::"TinyTodo""#;
    assert_eq!(
        decide(
            &policies,
            &entities,
            r#"User::"aaron""#,
            r#"Action::"CreateList""#,
            app_uid
        ),
        Decision::Deny
    );
    assert_eq!(
        decide(
            &policies,
            &entities,
            r#"User::"kesha""#,
            r#"Action::"CreateList""#,
            app_uid
        ),
        Decision::Allow
    );
}

// ---- The API ----------------------------------------------------------------------------------

#[tokio::test]
async fn a_change_is_published_to_opal_with_the_entities_url() {
    let (app, fakes) = app(allow_all()).await;
    create_list(&app, r#"User::"andrew""#, "groceries").await;
    let updates = fakes.opal_updates.lock().unwrap().clone();
    // One at start-up, one for the new list.
    assert_eq!(updates.len(), 2, "{updates:#?}");
    assert_eq!(
        updates[1]["entries"][0],
        json!({"url": "http://tinytodo.test/api/entities/get", "topics": ["policy_data"], "dst_path": ""})
    );
}

#[tokio::test]
async fn a_denied_command_answers_403_and_changes_nothing() {
    let rule: Arc<Rule> = Arc::new(|principal, action, _| {
        if principal == r#"User::"kesha""# && action == r#"Action::"CreateList""# {
            "Deny"
        } else {
            "Allow"
        }
    });
    let (app, fakes) = app(rule).await;
    let (status, body) = call(
        &app,
        "POST",
        "/api/list/create",
        Some(json!({"uid": r#"User::"kesha""#, "name": "x"})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body, json!({"error": "Authorization Denied"}));
    assert_eq!(
        fakes.opal_updates.lock().unwrap().len(),
        1,
        "only the start-up update"
    );
}

#[tokio::test]
async fn get_lists_returns_only_the_lists_the_agent_allows() {
    let rule: Arc<Rule> = Arc::new(|principal, action, resource| {
        let hidden = principal == r#"User::"aaron""#
            && action == r#"Action::"GetList""#
            && resource == r#"List::"0""#;
        if hidden { "Deny" } else { "Allow" }
    });
    let (app, _fakes) = app(rule).await;
    let first = create_list(&app, r#"User::"andrew""#, "first").await;
    let second = create_list(&app, r#"User::"andrew""#, "second").await;
    assert_eq!(first, r#"List::"0""#);

    let (_, andrew) = call(
        &app,
        "GET",
        &format!("/api/lists/get?uid={}", query(r#"User::"andrew""#)),
        None,
    )
    .await;
    assert_eq!(andrew, json!([first, second]));
    let (_, aaron) = call(
        &app,
        "GET",
        &format!("/api/lists/get?uid={}", query(r#"User::"aaron""#)),
        None,
    )
    .await;
    assert_eq!(aaron, json!([second]));
}

#[tokio::test]
async fn tasks_can_be_created_toggled_renamed_and_deleted() {
    let (app, _fakes) = app(allow_all()).await;
    let andrew = r#"User::"andrew""#;
    let list = create_list(&app, andrew, "chores").await;
    let (status, id) = call(
        &app,
        "POST",
        "/api/task/create",
        Some(json!({"uid": andrew, "list": list, "name": "dishes"})),
    )
    .await;
    assert_eq!((status, id), (StatusCode::OK, json!(0)));
    let (status, _) = call(
        &app, "POST", "/api/task/update",
        Some(json!({"uid": andrew, "list": list, "task": 0, "state": "Checked", "name": "all the dishes"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let path = format!("/api/list/get?uid={}&list={}", query(andrew), query(&list));
    let (_, got) = call(&app, "GET", &path, None).await;
    assert_eq!(
        got["tasks"],
        json!([{"id": 0, "name": "all the dishes", "state": "Checked"}])
    );

    let (status, _) = call(
        &app,
        "DELETE",
        "/api/task/delete",
        Some(json!({"uid": andrew, "list": list, "task": 0})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = call(
        &app,
        "DELETE",
        "/api/task/delete",
        Some(json!({"uid": andrew, "list": list, "task": 0})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        body["error"],
        json!(r#"The list List::"0" does not contain a task with id 0"#)
    );
}

#[tokio::test]
async fn deleting_a_list_removes_its_teams_and_memberships() {
    let (app, _fakes) = app(allow_all()).await;
    let andrew = r#"User::"andrew""#;
    let list = create_list(&app, andrew, "secret").await;
    call(&app, "POST", "/api/share", Some(json!({"uid": andrew, "list": list, "role": "Editor", "share_with": r#"User::"kesha""#}))).await;
    let (status, _) = call(
        &app,
        "DELETE",
        "/api/list/delete",
        Some(json!({"uid": andrew, "list": list})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, json) = call(&app, "GET", "/api/entities/get", None).await;
    let entities = Entities::from_json_value(json.clone(), Some(&schema())).unwrap();
    let kesha: EntityUid = cedar_name(r#"User::"kesha""#);
    let ancestors: Vec<String> = entities
        .ancestors(&kesha)
        .unwrap()
        .map(ToString::to_string)
        .collect();
    assert!(
        ancestors
            .iter()
            .all(|a| a != r#"Team::"1""# && a != r#"Team::"2""#),
        "{ancestors:?}"
    );
    assert!(
        ancestors.contains(&r#"Team::"temp""#.to_owned()),
        "{ancestors:?}"
    );
    assert!(!json.to_string().contains(r#""type":"List""#), "{json}");
}

#[tokio::test]
async fn an_unknown_list_answers_404() {
    let (app, _fakes) = app(allow_all()).await;
    let path = format!(
        "/api/list/get?uid={}&list={}",
        query(r#"User::"andrew""#),
        query(r#"List::"42""#)
    );
    let (status, body) = call(&app, "GET", &path, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body, json!({"error": r#"No Such Entity: List::"42""#}));
}

#[tokio::test]
async fn a_uid_of_the_wrong_type_is_rejected() {
    let (app, _fakes) = app(allow_all()).await;
    let (status, _) = call(
        &app,
        "POST",
        "/api/list/create",
        Some(json!({"uid": r#"Team::"admin""#, "name": "x"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn an_unreachable_agent_fails_closed_with_503() {
    // Nothing listens on port 9 (discard) on the test machine.
    let app = app_with(
        "http://127.0.0.1:9".to_owned(),
        "http://127.0.0.1:9".to_owned(),
    );
    let (status, body) = call(
        &app,
        "POST",
        "/api/list/create",
        Some(json!({"uid": r#"User::"andrew""#, "name": "x"})),
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .starts_with("Authorization unavailable"),
        "{body}"
    );
}

#[tokio::test]
async fn an_unknown_decision_fails_closed() {
    let (app, _fakes) = app(Arc::new(|_, _, _| "Maybe")).await;
    let (status, body) = call(
        &app,
        "POST",
        "/api/list/create",
        Some(json!({"uid": r#"User::"andrew""#, "name": "x"})),
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .contains("neither Allow nor Deny"),
        "{body}"
    );
}
