//! ISBN validation on `POST /biblios`: malformed values are a 422 naming `isbn`, a wrong
//! check digit is saved with a warning and never used for duplicate detection.

mod common;

use axum::http::StatusCode;
use common::fixtures;
use common::TestApp;
use serde_json::{json, Value};

/// Valid ISBN-13 (978 prefix) derived from a per-run number, so reruns never collide.
fn unique_isbn13() -> String {
    let body = format!("978{:09}", fixtures::unique_suffix() % 1_000_000_000);
    let sum: u32 = body
        .chars()
        .filter_map(|c| c.to_digit(10))
        .enumerate()
        .map(|(i, d)| if i % 2 == 0 { d } else { d * 3 })
        .sum();
    format!("{body}{}", (10 - sum % 10) % 10)
}

fn wrong_check_digit(isbn: &str) -> String {
    let last = isbn
        .chars()
        .last()
        .and_then(|c| c.to_digit(10))
        .unwrap_or(0);
    format!("{}{}", &isbn[..12], (last + 1) % 10)
}

async fn post_biblio(app: &TestApp, token: &str, isbn: Value) -> (StatusCode, Value) {
    app.post_json(
        "/api/v1/biblios",
        &json!({
            "title": format!("Isbn validation {}", fixtures::unique_suffix()),
            "mediaType": "printedText",
            "lang": "french",
            "isbn": isbn,
            "items": []
        }),
        Some(token),
    )
    .await
}

#[tokio::test]
async fn glued_isbns_are_a_422_on_the_isbn_field_instead_of_a_500() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let glued: String = (0..9).map(|_| unique_isbn13()).collect();
    assert_eq!(glued.len(), 117);

    let (status, body) = post_biblio(&app, &token, json!(glued)).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "isbn_multiple", "{body}");
    assert_eq!(body["field"], "isbn", "{body}");
}

#[tokio::test]
async fn a_malformed_isbn_is_a_422_on_the_isbn_field() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;

    let (status, body) = post_biblio(&app, &token, json!("12345")).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "isbn_invalid_format", "{body}");
    assert_eq!(body["field"], "isbn", "{body}");
}

#[tokio::test]
async fn a_body_of_the_wrong_type_names_the_offending_field() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;

    let (status, body) = post_biblio(&app, &token, json!(9_782_070_408_504_u64)).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "invalid_body", "{body}");
    assert_eq!(body["field"], "isbn", "{body}");
}

#[tokio::test]
async fn a_wrong_check_digit_is_saved_with_a_warning_and_skips_the_duplicate_check() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let bad = wrong_check_digit(&unique_isbn13());

    let (status, first) = post_biblio(&app, &token, json!(bad)).await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    assert_eq!(first["biblio"]["isbn"], bad, "{first}");
    let warnings = first["importReport"]["fieldWarnings"]
        .as_array()
        .expect("warnings");
    assert_eq!(warnings.len(), 1, "{first}");
    assert_eq!(warnings[0]["field"], "isbn");
    assert_eq!(warnings[0]["code"], "isbn_check_digit");

    let (status, second) = post_biblio(&app, &token, json!(bad)).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "no duplicate detection on a bad ISBN: {second}"
    );
}

#[tokio::test]
async fn a_correct_isbn_is_still_deduplicated() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let good = unique_isbn13();

    let (status, first) = post_biblio(&app, &token, json!(good)).await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    assert!(
        first["importReport"].get("fieldWarnings").is_none(),
        "{first}"
    );

    let (status, second) = post_biblio(&app, &token, json!(good)).await;
    assert_eq!(status, StatusCode::CONFLICT, "{second}");
    assert_eq!(second["code"], "duplicate_isbn_needs_confirmation");
}

#[tokio::test]
async fn a_hyphenated_isbn10_is_stored_normalised() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    // Valid ISBN-10 built from the run number: 9 digits, then the mod-11 check digit.
    let body = format!("{:09}", fixtures::unique_suffix() % 1_000_000_000);
    let sum: u32 = body
        .chars()
        .filter_map(|c| c.to_digit(10))
        .zip((2..=10).rev())
        .map(|(d, w)| d * w)
        .sum();
    let check = (11 - sum % 11) % 11;
    let isbn10 = format!(
        "{body}{}",
        if check == 10 {
            "X".into()
        } else {
            check.to_string()
        }
    );
    let formatted = format!("{}-{}-{}", &isbn10[..1], &isbn10[1..4], &isbn10[4..]);

    let (status, created) = post_biblio(&app, &token, json!(formatted)).await;

    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["biblio"]["isbn"], isbn10, "{created}");
}

/// EAN-13 check digit of the 12 first digits (also the ISBN-13 algorithm).
fn ean13_with_check(body12: &str) -> String {
    let sum: u32 = body12
        .chars()
        .filter_map(|c| c.to_digit(10))
        .enumerate()
        .map(|(i, d)| if i % 2 == 0 { d } else { d * 3 })
        .sum();
    format!("{body12}{}", (10 - sum % 10) % 10)
}

/// Commercial EAN-13 of a DVD / CD: prefix 3, unique per run, correct key.
fn unique_dvd_ean13() -> String {
    ean13_with_check(&format!(
        "3{:011}",
        fixtures::unique_suffix() % 100_000_000_000
    ))
}

/// UPC-A: 12 digits, key computed as EAN-13 on a leading 0.
fn unique_upc_a() -> String {
    let body11 = format!("{:011}", fixtures::unique_suffix() % 100_000_000_000);
    let ean = ean13_with_check(&format!("0{body11}"));
    ean[1..].to_owned()
}

#[tokio::test]
async fn a_dvd_ean13_with_prefix_3_is_accepted_on_manual_entry() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let ean = unique_dvd_ean13();
    let (status, body) = post_biblio(&app, &token, json!(ean)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["biblio"]["isbn"], ean);
    assert!(body["importReport"]["fieldWarnings"].is_null(), "{body}");
}

#[tokio::test]
async fn a_upc_a_is_accepted_and_a_wrong_key_is_only_a_warning() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let upc = unique_upc_a();
    let (status, body) = post_biblio(&app, &token, json!(upc)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["biblio"]["isbn"], upc);

    let last = upc.chars().last().and_then(|c| c.to_digit(10)).unwrap_or(0);
    let bad = format!("{}{}", &upc[..11], (last + 1) % 10);
    let (status, body) = post_biblio(&app, &token, json!(bad)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(
        body["importReport"]["fieldWarnings"][0]["code"], "ean_check_digit",
        "{body}"
    );
}

#[tokio::test]
async fn an_ean8_is_still_rejected_on_manual_entry() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let (status, body) = post_biblio(&app, &token, json!("96385074")).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "isbn_invalid_format");
    assert_eq!(body["field"], "isbn");
}
