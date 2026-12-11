//! Second-factor verification must be bound to a successful password step.

mod common;

use axum::http::StatusCode;
use common::fixtures;
use common::TestApp;
use serde_json::{json, Value};

const READER_PASSWORD: &str = "readerpass1234";

/// Reader with TOTP enabled; returns (user_id, login, totp_secret_bytes, recovery_codes).
async fn reader_with_2fa(app: &TestApp, prefix: &str) -> (i64, String, Vec<u8>, Vec<String>) {
    let admin = fixtures::ensure_first_setup(app).await;
    let (user_id, _) = fixtures::create_reader(app, &admin, prefix).await;
    let login: String = sqlx::query_scalar("SELECT login FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(app.state.services.repository.pool())
        .await
        .expect("reader login");
    let secret: Vec<u8> = (0u8..20)
        .map(|i| i.wrapping_mul(37).wrapping_add(11))
        .collect();
    let encoded = base32::encode(base32::Alphabet::RFC4648 { padding: false }, &secret);
    let codes = app
        .state
        .services
        .users
        .enable_2fa(user_id, "totp", Some(encoded))
        .await
        .expect("enable 2fa");
    (user_id, login, secret, codes)
}

async fn login(app: &TestApp, login: &str) -> Value {
    let (status, body) = app
        .post_json(
            "/api/v1/auth/login",
            &json!({ "username": login, "password": READER_PASSWORD }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

fn challenge(body: &Value) -> String {
    body["challengeToken"]
        .as_str()
        .expect("challengeToken in login response")
        .to_string()
}

fn current_totp(secret: &[u8]) -> String {
    let now = chrono::Utc::now().timestamp() as u64;
    totp_lite::totp_custom::<sha1::Sha1>(30, 6, secret, now)
}

#[tokio::test]
async fn login_with_2fa_returns_challenge_and_no_token() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (_, login_name, _, _) = reader_with_2fa(&app, "tfa_login").await;
    let body = login(&app, &login_name).await;
    assert_eq!(body["requires2fa"], true, "{body}");
    assert!(body["token"].is_null(), "{body}");
    assert!(challenge(&body).len() >= 32, "{body}");
}

#[tokio::test]
async fn verify_recovery_rejects_bare_user_id() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (user_id, _, _, codes) = reader_with_2fa(&app, "tfa_bare").await;
    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-recovery",
            &json!({ "userId": user_id.to_string(), "code": codes[0] }),
            None,
        )
        .await;
    assert!(status.is_client_error(), "{status} {body}");
    assert!(body["token"].is_null(), "{body}");
}

#[tokio::test]
async fn verify_2fa_rejects_bare_user_id() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (user_id, _, secret, _) = reader_with_2fa(&app, "tfa_bare_totp").await;
    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-2fa",
            &json!({ "userId": user_id.to_string(), "code": current_totp(&secret) }),
            None,
        )
        .await;
    assert!(status.is_client_error(), "{status} {body}");
    assert!(body["token"].is_null(), "{body}");
}

#[tokio::test]
async fn verify_2fa_rejects_unknown_challenge() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (_, _, secret, _) = reader_with_2fa(&app, "tfa_forged").await;
    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-2fa",
            &json!({ "challengeToken": "A".repeat(43), "code": current_totp(&secret) }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
}

#[tokio::test]
async fn verify_2fa_with_challenge_issues_token_once() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (_, login_name, secret, _) = reader_with_2fa(&app, "tfa_totp").await;
    let token = challenge(&login(&app, &login_name).await);

    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-2fa",
            &json!({ "challengeToken": token, "code": current_totp(&secret) }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["token"].is_string(), "{body}");

    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-2fa",
            &json!({ "challengeToken": token, "code": current_totp(&secret) }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "challenge reused: {body}");
}

#[tokio::test]
async fn verify_recovery_with_challenge_issues_token_once() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (_, login_name, _, codes) = reader_with_2fa(&app, "tfa_recovery").await;
    let token = challenge(&login(&app, &login_name).await);

    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-recovery",
            &json!({ "challengeToken": token, "code": codes[0] }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["token"].is_string(), "{body}");

    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-recovery",
            &json!({ "challengeToken": token, "code": codes[1] }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "challenge reused: {body}");
}

#[tokio::test]
async fn wrong_code_keeps_challenge_usable_for_a_retry() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (_, login_name, _, codes) = reader_with_2fa(&app, "tfa_retry").await;
    let token = challenge(&login(&app, &login_name).await);

    let (status, _) = app
        .post_json(
            "/api/v1/auth/verify-recovery",
            &json!({ "challengeToken": token, "code": "000000" }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-recovery",
            &json!({ "challengeToken": token, "code": codes[0] }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[tokio::test]
async fn repeated_failures_lock_second_factor_for_the_account() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let (_, login_name, _, codes) = reader_with_2fa(&app, "tfa_lock").await;

    let mut failures = 0;
    while failures < 10 {
        let token = challenge(&login(&app, &login_name).await);
        for _ in 0..5 {
            let (status, _) = app
                .post_json(
                    "/api/v1/auth/verify-recovery",
                    &json!({ "challengeToken": token, "code": "000000" }),
                    None,
                )
                .await;
            failures += 1;
            if status != StatusCode::UNAUTHORIZED || failures >= 10 {
                break;
            }
        }
    }

    let token = challenge(&login(&app, &login_name).await);
    let (status, body) = app
        .post_json(
            "/api/v1/auth/verify-recovery",
            &json!({ "challengeToken": token, "code": codes[0] }),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");
}
