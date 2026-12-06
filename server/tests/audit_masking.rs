//! Passwords set through `PUT /users/{id}` never reach `audit_log` in clear.

mod common;

use axum::http::StatusCode;
use common::fixtures;
use common::TestApp;
use serde_json::json;

#[tokio::test]
async fn desk_password_change_is_redacted_in_audit_log() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let (reader_id, _) = fixtures::create_reader(&app, &admin, "audit_mask").await;
    let secret = format!("audit-mask-{}", fixtures::unique_suffix());
    let (status, body) = app
        .put_json(
            &format!("/api/v1/users/{reader_id}"),
            &json!({ "password": secret }),
            Some(&admin),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let pool = app.state.services.repository.pool();
    let mut payload: Option<serde_json::Value> = None;
    for _ in 0..50 {
        payload = sqlx::query_scalar(
            "SELECT payload FROM audit_log WHERE event_type = 'user.updated' AND entity_id = $1 \
             ORDER BY id DESC LIMIT 1",
        )
        .bind(reader_id)
        .fetch_optional(pool)
        .await
        .expect("audit row");
        if payload.is_some() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let payload = payload.expect("user.updated audit row");
    assert!(!payload.to_string().contains(&secret), "{payload}");
}
