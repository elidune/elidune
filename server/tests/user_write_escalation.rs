//! Staff user writes (`POST /users`, `PUT /users/{id}`) must not escalate privileges.
//!
//! Integration tests share one database and `account_types_custom` relies on
//! `testadmin` being the only active admin: these tests never create an admin.

mod common;

use axum::http::StatusCode;
use common::fixtures;
use common::TestApp;
use serde_json::{json, Value};

const STAFF_PASSWORD: &str = "staffpass12345";

fn user_body(login: &str, account_type: &str, public_type: i64) -> Value {
    json!({
        "publicType": public_type.to_string(),
        "login": login,
        "password": STAFF_PASSWORD,
        "firstname": "Staff",
        "lastname": login,
        "email": format!("{login}@test.local"),
        "accountType": account_type,
        "sex": "f",
        "birthdate": "1985-03-01",
        "addrCity": "Paris"
    })
}

/// Create a user of `account_type` as admin; returns its id and login.
async fn create_as_admin(
    app: &TestApp,
    admin: &str,
    prefix: &str,
    account_type: &str,
) -> (i64, String) {
    let login = format!("{prefix}_{}", fixtures::unique_suffix());
    let public_type = fixtures::public_type_id_by_name(app, admin, "adult").await;
    let (status, body) = app
        .post_json(
            "/api/v1/users",
            &user_body(&login, account_type, public_type),
            Some(admin),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "create {account_type}: {body}");
    let id = fixtures::json_id(&body["id"]);
    app.state
        .services
        .users
        .set_must_change_password(id, false)
        .await
        .expect("clear must_change_password");
    (id, login)
}

async fn librarian_token(app: &TestApp, admin: &str) -> (i64, String) {
    let (id, login) = create_as_admin(app, admin, "lib", "librarian").await;
    let (status, body) = app
        .post_json(
            "/api/v1/auth/login",
            &json!({ "username": login, "password": STAFF_PASSWORD }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    (id, body["token"].as_str().expect("token").to_string())
}

async fn account_type_of(app: &TestApp, id: i64) -> String {
    sqlx::query_scalar("SELECT account_type FROM users WHERE id = $1")
        .bind(id)
        .fetch_one(app.state.services.repository.pool())
        .await
        .expect("account type")
}

#[tokio::test]
async fn librarian_cannot_create_admin() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (_, librarian) = librarian_token(&app, &admin).await;
    let login = format!("esc_admin_{}", fixtures::unique_suffix());
    let (status, body) = app
        .post_json(
            "/api/v1/users",
            &user_body(
                &login,
                "admin",
                fixtures::public_type_id_by_name(&app, &admin, "adult").await,
            ),
            Some(&librarian),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE login = $1)")
        .bind(&login)
        .fetch_one(app.state.services.repository.pool())
        .await
        .expect("exists");
    assert!(!exists, "admin account was created");
}

#[tokio::test]
async fn librarian_can_still_create_reader() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (_, librarian) = librarian_token(&app, &admin).await;
    let login = format!("esc_reader_{}", fixtures::unique_suffix());
    let (status, body) = app
        .post_json(
            "/api/v1/users",
            &user_body(
                &login,
                "reader",
                fixtures::public_type_id_by_name(&app, &admin, "adult").await,
            ),
            Some(&librarian),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

#[tokio::test]
async fn librarian_cannot_change_account_type_through_update() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (_, librarian) = librarian_token(&app, &admin).await;
    let (reader_id, _) = create_as_admin(&app, &admin, "esc_target", "reader").await;
    let (status, body) = app
        .put_json(
            &format!("/api/v1/users/{reader_id}"),
            &json!({ "accountType": "admin" }),
            Some(&librarian),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(account_type_of(&app, reader_id).await, "reader");
}

#[tokio::test]
async fn librarian_cannot_change_own_account_type_through_update() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (librarian_id, librarian) = librarian_token(&app, &admin).await;
    let (status, body) = app
        .put_json(
            &format!("/api/v1/users/{librarian_id}"),
            &json!({ "accountType": "admin" }),
            Some(&librarian),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(account_type_of(&app, librarian_id).await, "librarian");
}

#[tokio::test]
async fn librarian_cannot_set_admin_password() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (_, librarian) = librarian_token(&app, &admin).await;
    let (_, me) = app.get_json_with_auth("/api/v1/auth/me", &admin).await;
    let admin_id = fixtures::json_id(&me["id"]);
    let (status, body) = app
        .put_json(
            &format!("/api/v1/users/{admin_id}"),
            &json!({ "password": "takeover-password-1" }),
            Some(&librarian),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
}

#[tokio::test]
async fn librarian_cannot_set_another_librarian_password() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (_, librarian) = librarian_token(&app, &admin).await;
    let (colleague_id, _) = create_as_admin(&app, &admin, "esc_colleague", "librarian").await;
    let (status, body) = app
        .put_json(
            &format!("/api/v1/users/{colleague_id}"),
            &json!({ "password": "takeover-password-1" }),
            Some(&librarian),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
}

#[tokio::test]
async fn librarian_can_still_set_reader_password() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (_, librarian) = librarian_token(&app, &admin).await;
    let (reader_id, _) = create_as_admin(&app, &admin, "esc_pwd_reader", "reader").await;
    let (status, body) = app
        .put_json(
            &format!("/api/v1/users/{reader_id}"),
            &json!({ "password": "new-reader-password-1" }),
            Some(&librarian),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}
