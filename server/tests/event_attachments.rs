//! Event attachments: content-based type detection, image re-encoding, original PDF kept
//! as a download, and 422 refusals on create and update.

mod common;

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use common::fixtures;
use common::TestApp;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::io::Cursor;

fn png(width: u32, height: u32) -> Vec<u8> {
    let img = image::RgbImage::from_fn(width, height, |x, y| {
        // Pseudo-random noise: incompressible, so the file is large.
        let v = x.wrapping_mul(2_654_435_761) ^ y.wrapping_mul(40_503).rotate_left(7);
        image::Rgb([v as u8, (v >> 8) as u8, (v >> 16) as u8])
    });
    let mut out = Vec::new();
    image::DynamicImage::ImageRgb8(img)
        .write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png)
        .expect("encode png");
    out
}

fn pdf(extra_bytes: usize) -> Vec<u8> {
    let mut out = b"%PDF-1.7\n%test fixture\n".to_vec();
    out.resize(out.len() + extra_bytes, b'%');
    out.extend_from_slice(b"\n%%EOF\n");
    out
}

fn event_body(suffix: u128, attachment: Option<Value>) -> Value {
    let mut body = json!({
        "name": format!("Attachment {suffix}"),
        "eventDate": "2026-10-01",
        "allAudiences": true,
    });
    if let Some(a) = attachment {
        body["attachment"] = a;
    }
    body
}

fn attachment(file_name: &str, mime: &str, bytes: &[u8]) -> Value {
    json!({ "fileName": file_name, "mimeType": mime, "dataBase64": B64.encode(bytes) })
}

fn with_pdf(mut a: Value, name: &str, bytes: &[u8], alt: Option<&str>) -> Value {
    a["pdf"] = json!({ "fileName": name, "dataBase64": B64.encode(bytes) });
    if let Some(alt) = alt {
        a["altText"] = json!(alt);
    }
    a
}

async fn get_pdf(
    app: &TestApp,
    token: &str,
    event_id: i64,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let response = app
        .request(
            Request::builder()
                .method("GET")
                .uri(format!("/api/v1/events/{event_id}/attachment/pdf"))
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    (status, headers, bytes)
}

#[tokio::test]
async fn png_and_original_pdf_are_stored_and_the_pdf_is_served_as_attachment() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let suffix = fixtures::unique_suffix();
    let original = pdf(64);

    let body = event_body(
        suffix,
        Some(with_pdf(
            attachment("Programme.png", "image/png", &png(300, 200)),
            "Programme.pdf",
            &original,
            Some("Programme of the season"),
        )),
    );
    let (status, created) = app.post_json("/api/v1/events", &body, Some(&token)).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["attachmentMimeType"], "image/png");
    assert_eq!(created["attachmentAltText"], "Programme of the season");
    assert_eq!(created["attachmentPdfFilename"], "Programme.pdf");
    assert_eq!(created["attachmentPdfSize"], original.len());
    let stored_png = B64
        .decode(
            created["attachmentDataBase64"]
                .as_str()
                .expect("image returned"),
        )
        .unwrap();
    assert!(stored_png.starts_with(b"\x89PNG\r\n\x1a\n"));
    let id = fixtures::json_id(&created["id"]);

    let (status, headers, bytes) = get_pdf(&app, &token, id).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bytes, original);
    assert_eq!(headers[header::CONTENT_TYPE], "application/pdf");
    assert_eq!(
        headers[header::CONTENT_DISPOSITION],
        "attachment; filename=\"Programme.pdf\""
    );
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");

    let (status, read) = app
        .get_json_with_auth(&format!("/api/v1/events/{id}"), &token)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(read["attachmentPdfFilename"], "Programme.pdf");
    assert!(
        read.get("attachmentPdfData").is_none(),
        "PDF never inlined in JSON"
    );
}

#[tokio::test]
async fn pdf_download_is_public_like_the_event_and_404_when_none_is_kept() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let (_, plain) = app
        .post_json(
            "/api/v1/events",
            &event_body(
                fixtures::unique_suffix(),
                Some(attachment("a.png", "image/png", &png(20, 20))),
            ),
            Some(&token),
        )
        .await;
    assert_eq!(plain["attachmentPdfFilename"], Value::Null);
    let (status, _, _) = get_pdf(&app, &token, fixtures::json_id(&plain["id"])).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = get_pdf(&app, &token, i64::MAX).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (_, with_pdf_event) = app
        .post_json(
            "/api/v1/events",
            &event_body(
                fixtures::unique_suffix(),
                Some(with_pdf(
                    attachment("a.png", "image/png", &png(20, 20)),
                    "Prog été.pdf",
                    &pdf(8),
                    Some("alt"),
                )),
            ),
            Some(&token),
        )
        .await;
    // Same exposure as `GET /events/{id}` (public events page): no token needed.
    let (status, headers, _) = get_pdf(&app, "", fixtures::json_id(&with_pdf_event["id"])).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "application/pdf");
    assert_eq!(
        headers[header::CONTENT_DISPOSITION],
        "attachment; filename=\"Prog_t_.pdf\"",
        "stored name is sanitized, header is ASCII"
    );
}

#[tokio::test]
async fn attachments_larger_than_the_default_json_limit_are_accepted() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let big_png = png(900, 900);
    assert!(
        big_png.len() > 1_500_000,
        "fixture is {} bytes",
        big_png.len()
    );
    let big_pdf = pdf(4 * 1024 * 1024);
    let body = event_body(
        fixtures::unique_suffix(),
        Some(with_pdf(
            attachment("big.png", "image/png", &big_png),
            "big.pdf",
            &big_pdf,
            Some("Big programme"),
        )),
    );
    let (status, created) = app.post_json("/api/v1/events", &body, Some(&token)).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["attachmentPdfSize"], big_pdf.len());
}

#[tokio::test]
async fn unsupported_and_spoofed_files_are_refused_with_422_on_create() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let svg: &[u8] = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";
    let cases = [
        ("svg", attachment("logo.svg", "image/svg+xml", svg)),
        ("svg spoofing png", attachment("logo.png", "image/png", svg)),
        (
            "exe",
            attachment("a.png", "image/png", b"MZ\x90\x00\x03\x00\x00\x00"),
        ),
        (
            "pdf as image",
            attachment("flyer.png", "image/png", &pdf(16)),
        ),
        (
            "png in the pdf slot",
            with_pdf(
                attachment("a.png", "image/png", &png(10, 10)),
                "a.pdf",
                &png(10, 10),
                Some("alt"),
            ),
        ),
    ];
    for (label, a) in cases {
        let (status, body) = app
            .post_json(
                "/api/v1/events",
                &event_body(fixtures::unique_suffix(), Some(a)),
                Some(&token),
            )
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{label}: {body}");
        assert_eq!(
            body["code"], "attachment_unsupported_type",
            "{label}: {body}"
        );
    }
}

#[tokio::test]
async fn pdf_without_alt_text_is_refused_and_oversized_image_too() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let no_alt = with_pdf(
        attachment("a.png", "image/png", &png(10, 10)),
        "a.pdf",
        &pdf(8),
        None,
    );
    let (status, body) = app
        .post_json(
            "/api/v1/events",
            &event_body(fixtures::unique_suffix(), Some(no_alt)),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "attachment_alt_text_required");

    let huge_pdf = pdf(11 * 1024 * 1024);
    let too_big = with_pdf(
        attachment("a.png", "image/png", &png(10, 10)),
        "a.pdf",
        &huge_pdf,
        Some("alt"),
    );
    let (status, body) = app
        .post_json(
            "/api/v1/events",
            &event_body(fixtures::unique_suffix(), Some(too_big)),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "attachment_too_large");
}

#[tokio::test]
async fn update_replaces_clears_and_refuses_without_touching_the_stored_files() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let original = pdf(32);
    let (_, created) = app
        .post_json(
            "/api/v1/events",
            &event_body(
                fixtures::unique_suffix(),
                Some(with_pdf(
                    attachment("a.png", "image/png", &png(50, 50)),
                    "a.pdf",
                    &original,
                    Some("First"),
                )),
            ),
            Some(&token),
        )
        .await;
    let id = fixtures::json_id(&created["id"]);
    let uri = format!("/api/v1/events/{id}");

    // Refused update: nothing changes.
    let (status, body) = app
        .put_json(
            &uri,
            &json!({ "attachment": attachment("x.svg", "image/svg+xml", b"<svg/>") }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (_, still) = app.get_json_with_auth(&uri, &token).await;
    assert_eq!(still["attachmentPdfFilename"], "a.pdf");
    assert_eq!(still["attachmentAltText"], "First");

    // Same pair again with new alt text.
    let (status, body) = app
        .put_json(
            &uri,
            &json!({ "attachment": with_pdf(
                attachment("b.png", "image/png", &png(60, 40)),
                "b.pdf",
                &pdf(48),
                Some("Second"),
            ) }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["attachmentPdfFilename"], "b.pdf");
    assert_eq!(body["attachmentAltText"], "Second");

    // A plain image replaces the pair: the old PDF and alt text are dropped.
    let (status, body) = app
        .put_json(
            &uri,
            &json!({ "attachment": attachment("c.png", "image/png", &png(30, 30)) }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["attachmentPdfFilename"], Value::Null);
    assert_eq!(body["attachmentAltText"], Value::Null);
    let (status, _, _) = get_pdf(&app, &token, id).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // removeAttachment clears everything, including a kept PDF.
    app.put_json(
        &uri,
        &json!({ "attachment": with_pdf(
            attachment("d.png", "image/png", &png(30, 30)),
            "d.pdf",
            &pdf(8),
            Some("Third"),
        ) }),
        Some(&token),
    )
    .await;
    let (status, body) = app
        .put_json(&uri, &json!({ "removeAttachment": true }), Some(&token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["attachmentFilename"], Value::Null);
    assert_eq!(body["attachmentPdfFilename"], Value::Null);
    assert_eq!(body["attachmentAltText"], Value::Null);
}

#[tokio::test]
async fn alt_text_alone_can_be_updated_without_resending_the_files() {
    let Some(app) = TestApp::spawn().await else {
        return;
    };
    let token = fixtures::ensure_first_setup(&app).await;
    let original = pdf(24);
    let (_, with_pdf_event) = app
        .post_json(
            "/api/v1/events",
            &event_body(
                fixtures::unique_suffix(),
                Some(with_pdf(
                    attachment("a.png", "image/png", &png(40, 40)),
                    "a.pdf",
                    &original,
                    Some("Before"),
                )),
            ),
            Some(&token),
        )
        .await;
    let id = fixtures::json_id(&with_pdf_event["id"]);
    let uri = format!("/api/v1/events/{id}");

    let (status, body) = app
        .put_json(
            &uri,
            &json!({ "attachmentAltText": "  After  " }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["attachmentAltText"], "After");
    assert_eq!(body["attachmentPdfFilename"], "a.pdf", "files untouched");
    let (_, _, bytes) = get_pdf(&app, &token, id).await;
    assert_eq!(bytes, original);

    // With a kept PDF the alt text cannot be blanked.
    let (status, body) = app
        .put_json(&uri, &json!({ "attachmentAltText": "   " }), Some(&token))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "attachment_alt_text_required");
    let (_, still) = app.get_json_with_auth(&uri, &token).await;
    assert_eq!(still["attachmentAltText"], "After");

    // A plain image: blank clears the alt text.
    let (_, plain) = app
        .post_json(
            "/api/v1/events",
            &event_body(
                fixtures::unique_suffix(),
                Some(attachment("b.png", "image/png", &png(20, 20))),
            ),
            Some(&token),
        )
        .await;
    let plain_uri = format!("/api/v1/events/{}", fixtures::json_id(&plain["id"]));
    let (status, body) = app
        .put_json(
            &plain_uri,
            &json!({ "attachmentAltText": "A poster" }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["attachmentAltText"], "A poster");
    let (status, body) = app
        .put_json(
            &plain_uri,
            &json!({ "attachmentAltText": "" }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["attachmentAltText"], Value::Null);

    // No attachment, nothing to describe.
    let (_, bare) = app
        .post_json(
            "/api/v1/events",
            &event_body(fixtures::unique_suffix(), None),
            Some(&token),
        )
        .await;
    let (status, body) = app
        .put_json(
            &format!("/api/v1/events/{}", fixtures::json_id(&bare["id"])),
            &json!({ "attachmentAltText": "x" }),
            Some(&token),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "attachment_invalid");
}
