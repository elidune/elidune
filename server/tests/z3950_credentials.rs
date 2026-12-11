//! Z39.50 server credentials are write-only through the API.

mod common;

use axum::http::StatusCode;
use common::fixtures;
use common::TestApp;
use serde_json::{json, Value};

fn find<'a>(rows: &'a Value, name: &str) -> &'a Value {
    rows.as_array()
        .and_then(|rows| rows.iter().find(|row| row["name"] == name))
        .unwrap_or_else(|| panic!("server {name} in {rows}"))
}

async fn stored_password(app: &TestApp, name: &str) -> Option<String> {
    sqlx::query_scalar("SELECT password FROM z3950servers WHERE name = $1")
        .bind(name)
        .fetch_one(app.state.services.repository.pool())
        .await
        .expect("z3950 row")
}

#[tokio::test]
async fn z3950_password_is_never_returned_and_kept_when_omitted() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let name = format!("zcred_{}", fixtures::unique_suffix());
    let secret = format!("zsecret-{}", fixtures::unique_suffix());

    let server = json!({
        "id": "0", "name": name, "address": "z3950.test.local", "port": 2200,
        "login": "zlogin", "password": secret, "encoding": "utf-8", "isActive": false
    });
    let (status, rows) = app
        .put_json(
            "/api/v1/z3950/servers",
            &json!({ "z3950Servers": [server] }),
            Some(&admin),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{rows}");
    assert!(!rows.to_string().contains(&secret), "{rows}");
    let row = find(&rows, &name).clone();
    assert_eq!(row["hasPassword"], true, "{row}");

    let (status, rows) = app
        .get_json_with_auth("/api/v1/z3950/servers", &admin)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(!rows.to_string().contains(&secret), "{rows}");

    // Saving the row again without a password keeps the stored one.
    let mut resend = row.clone();
    resend["password"] = Value::Null;
    let (status, _) = app
        .put_json(
            "/api/v1/z3950/servers",
            &json!({ "z3950Servers": [resend] }),
            Some(&admin),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        stored_password(&app, &name).await.as_deref(),
        Some(secret.as_str())
    );
}

#[tokio::test]
async fn z3950_login_is_hidden_from_readers() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let name = format!("zreader_{}", fixtures::unique_suffix());
    let server = json!({
        "id": "0", "name": name, "address": "z3950.test.local", "port": 2200,
        "login": "zlogin-reader", "password": "zpass", "encoding": "utf-8", "isActive": false
    });
    let (status, body) = app
        .put_json(
            "/api/v1/z3950/servers",
            &json!({ "z3950Servers": [server] }),
            Some(&admin),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let (_, reader) = fixtures::create_reader(&app, &admin, "zreader").await;
    let (status, rows) = app
        .get_json_with_auth("/api/v1/z3950/servers", &reader)
        .await;
    if status == StatusCode::FORBIDDEN {
        return;
    }
    assert_eq!(status, StatusCode::OK, "{rows}");
    let row = find(&rows, &name);
    assert!(row["login"].is_null(), "{row}");
    assert!(row["password"].is_null(), "{row}");
}
