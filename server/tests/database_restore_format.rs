//! `POST /maintenance/database/restore` only accepts a custom-format archive.

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use common::fixtures;
use common::TestApp;

#[tokio::test]
async fn restore_refuses_plain_sql_scripts() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let response = app
        .request(
            Request::builder()
                .method("POST")
                .uri("/api/v1/maintenance/database/restore")
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/octet-stream")
                .body(Body::from("\\echo plain-script\nSELECT 1;\n"))
                .unwrap(),
        )
        .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
}
