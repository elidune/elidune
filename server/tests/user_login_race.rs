//! Concurrent creations with the same login: one succeeds, the others get a conflict (never a 500).

mod common;

use axum::http::StatusCode;
use common::fixtures;
use common::TestApp;
use serde_json::json;

#[tokio::test]
async fn concurrent_duplicate_login_is_a_conflict() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let admin = fixtures::ensure_first_setup(&app).await;
    let public_type = fixtures::public_type_id_by_name(&app, &admin, "adult").await;
    let login = format!("race_{}", fixtures::unique_suffix());

    let app = std::sync::Arc::new(app);
    let mut attempts = tokio::task::JoinSet::new();
    for i in 0..8 {
        let body = json!({
            "publicType": public_type.to_string(),
            "login": login,
            "password": "readerpass1234",
            "firstname": "Race",
            "lastname": login,
            "email": format!("{login}.{i}@test.local"),
            "accountType": "reader",
            "sex": "f",
            "birthdate": "1990-06-01",
            "addrCity": "Paris"
        });
        let app = std::sync::Arc::clone(&app);
        let admin = admin.clone();
        attempts.spawn(async move { app.post_json("/api/v1/users", &body, Some(&admin)).await });
    }
    let results = attempts.join_all().await;

    let created = results
        .iter()
        .filter(|(status, _)| *status == StatusCode::CREATED)
        .count();
    for (status, body) in &results {
        assert!(
            *status == StatusCode::CREATED || *status == StatusCode::CONFLICT,
            "unexpected {status}: {body}"
        );
    }
    assert_eq!(created, 1, "{results:?}");
}

#[test]
fn unique_suffix_never_repeats() {
    let suffixes: std::collections::HashSet<u128> =
        (0..10_000).map(|_| fixtures::unique_suffix()).collect();
    assert_eq!(suffixes.len(), 10_000);
}
