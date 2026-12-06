//! `POST /stats/query` validates output identifiers and never echoes SQL.

mod common;

use axum::http::StatusCode;
use common::fixtures;
use common::TestApp;
use serde_json::json;

#[tokio::test]
async fn stats_query_rejects_alias_outside_identifier_rules() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let (status, body) = app
        .post_json(
            "/api/v1/stats/query",
            &json!({
                "entity": "loans",
                "select": [{ "field": "loans.id", "alias": "a\" , \"b" }]
            }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

#[tokio::test]
async fn stats_query_rejects_order_by_outside_output_aliases() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let (status, body) = app
        .post_json(
            "/api/v1/stats/query",
            &json!({
                "entity": "loans",
                "aggregations": [{ "fn": "count", "field": "loans.id", "alias": "n" }],
                "orderBy": [{ "field": "loans.user_id" }]
            }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

#[tokio::test]
async fn stats_query_response_does_not_echo_sql() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let (status, body) = app
        .post_json(
            "/api/v1/stats/query",
            &json!({
                "entity": "loans",
                "aggregations": [{ "fn": "count", "field": "loans.id", "alias": "n" }],
                "orderBy": [{ "field": "n", "dir": "desc" }]
            }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.get("sql").is_none(), "{body}");
}
