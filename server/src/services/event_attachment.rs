//! Event attachment validation: content sniffing, bounded image decoding and re-encoding,
//! PDF signature check. A PDF is never parsed or rendered here.

use std::io::Cursor;
use std::path::Path;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use image::{
    codecs::jpeg::JpegEncoder, imageops::FilterType, DynamicImage, ExtendedColorType, ImageDecoder,
    ImageEncoder, ImageFormat, ImageReader, Limits,
};

use crate::{
    error::{error_code as ec, AppError, AppResult},
    models::event::EventAttachmentInput,
};

/// Maximum size of each attached file once decoded from Base64 (10 MiB).
pub const MAX_EVENT_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;
/// Request body limit for create and update: two Base64 files plus the JSON envelope.
pub const MAX_EVENT_REQUEST_BYTES: usize =
    2 * (MAX_EVENT_ATTACHMENT_BYTES.div_ceil(3) * 4) + 64 * 1024;
/// Maximum size of the image long side after processing.
pub const MAX_IMAGE_LONG_SIDE_PX: u32 = 1600;
/// Maximum length of the alternative text, in characters.
pub const MAX_ALT_TEXT_CHARS: usize = 500;

/// Decoding limits applied to every uploaded image (decompression-bomb guard).
const DECODE_MAX_SIDE_PX: u32 = 8192;
const DECODE_MAX_ALLOC_BYTES: u64 = 128 * 1024 * 1024;
const JPEG_QUALITY: u8 = 88;
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
const PDF_SIGNATURE: &[u8] = b"%PDF-";

/// A file ready to be stored.
#[derive(Clone, PartialEq, Eq)]
pub struct StoredFile {
    pub data: Vec<u8>,
    pub filename: String,
    pub mime_type: &'static str,
}

impl std::fmt::Debug for StoredFile {
    /// Never dumps the content (logs, test failures).
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredFile")
            .field("filename", &self.filename)
            .field("mime_type", &self.mime_type)
            .field("bytes", &self.data.len())
            .finish()
    }
}

/// Validated attachment: the image, and optionally the original PDF it was rendered from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedAttachment {
    pub image: StoredFile,
    pub pdf: Option<StoredFile>,
    pub alt_text: Option<String>,
}

/// File types accepted by the server, detected from the content.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Png,
    Jpeg,
    Webp,
    Pdf,
}

/// Detect the type from the leading bytes. The file name and the declared MIME type play no part.
pub fn sniff(bytes: &[u8]) -> Option<FileKind> {
    if bytes.starts_with(PNG_SIGNATURE) {
        Some(FileKind::Png)
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(FileKind::Jpeg)
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(FileKind::Webp)
    } else if bytes.starts_with(PDF_SIGNATURE) {
        Some(FileKind::Pdf)
    } else {
        None
    }
}

fn refuse(code: &'static str, message: impl Into<String>) -> AppError {
    AppError::coded(422, code, message)
}

fn unsupported_type() -> AppError {
    refuse(
        ec::ATTACHMENT_UNSUPPORTED_TYPE,
        "Unsupported attachment type: accepted types are PNG, JPEG, WebP and PDF (SVG is refused)",
    )
}

/// Alternative text is mandatory while an original PDF is attached.
pub fn alt_text_required() -> AppError {
    refuse(
        ec::ATTACHMENT_ALT_TEXT_REQUIRED,
        "Alternative text is required when a PDF is attached",
    )
}

fn too_large() -> AppError {
    refuse(
        ec::ATTACHMENT_TOO_LARGE,
        format!("Attachment exceeds maximum size of {MAX_EVENT_ATTACHMENT_BYTES} bytes"),
    )
}

/// `attachment_invalid` (HTTP 422).
pub fn invalid(message: &str) -> AppError {
    refuse(ec::ATTACHMENT_INVALID, message)
}

/// Decode Base64, refusing oversized input before allocating the decoded buffer.
fn decode_base64(encoded: &str) -> AppResult<Vec<u8>> {
    let encoded = encoded.trim();
    if encoded.len() > MAX_EVENT_ATTACHMENT_BYTES.div_ceil(3) * 4 {
        return Err(too_large());
    }
    let bytes = B64
        .decode(encoded)
        .map_err(|_| invalid("Invalid Base64 in attachment"))?;
    if bytes.is_empty() {
        return Err(invalid("Attachment payload is empty"));
    }
    if bytes.len() > MAX_EVENT_ATTACHMENT_BYTES {
        return Err(too_large());
    }
    Ok(bytes)
}

fn decode_limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_image_width = Some(DECODE_MAX_SIDE_PX);
    limits.max_image_height = Some(DECODE_MAX_SIDE_PX);
    limits.max_alloc = Some(DECODE_MAX_ALLOC_BYTES);
    limits
}

/// Decode under [`decode_limits`], apply the EXIF orientation (the tag itself is dropped),
/// downscale to [`MAX_IMAGE_LONG_SIDE_PX`] and re-encode. Returns the bytes and the MIME type.
fn reencode_image(bytes: &[u8], kind: FileKind) -> AppResult<(Vec<u8>, &'static str)> {
    let format = match kind {
        FileKind::Png => ImageFormat::Png,
        FileKind::Jpeg => ImageFormat::Jpeg,
        FileKind::Webp => ImageFormat::WebP,
        FileKind::Pdf => return Err(unsupported_type()),
    };
    let unreadable = |_| invalid("The image is corrupt or exceeds the allowed dimensions");
    let mut decoder = ImageReader::with_format(Cursor::new(bytes), format)
        .into_decoder()
        .map_err(unreadable)?;
    decoder.set_limits(decode_limits()).map_err(unreadable)?;
    // `Limits::max_alloc` does not cover the decoded pixel buffer: check it explicitly.
    if decoder.total_bytes() > DECODE_MAX_ALLOC_BYTES {
        return Err(invalid("The image is too large to be processed"));
    }
    let orientation = decoder.orientation().map_err(unreadable)?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(unreadable)?;
    img.apply_orientation(orientation);
    if img.width().max(img.height()) > MAX_IMAGE_LONG_SIDE_PX {
        img = img.resize(
            MAX_IMAGE_LONG_SIDE_PX,
            MAX_IMAGE_LONG_SIDE_PX,
            FilterType::Lanczos3,
        );
    }

    let mut out = Vec::new();
    let mime_type = if kind == FileKind::Jpeg {
        let rgb = img.to_rgb8();
        JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY)
            .write_image(
                rgb.as_raw(),
                rgb.width(),
                rgb.height(),
                ExtendedColorType::Rgb8,
            )
            .map_err(|_| invalid("The image could not be re-encoded"))?;
        "image/jpeg"
    } else {
        img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
            .map_err(|_| invalid("The image could not be re-encoded"))?;
        "image/png"
    };
    if out.len() > MAX_EVENT_ATTACHMENT_BYTES {
        return Err(too_large());
    }
    Ok((out, mime_type))
}

/// File name safe for storage and `Content-Disposition`: no path, ASCII-safe characters only.
pub fn sanitize_filename(name: &str) -> String {
    let base = Path::new(name.trim())
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("attachment");
    let cleaned: String = base
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .take(200)
        .collect();
    let trimmed = cleaned.trim_matches('.');
    if trimmed.is_empty() {
        "attachment".to_string()
    } else {
        trimmed.to_string()
    }
}

/// `<sanitized stem>.<extension>`: the stored extension follows the detected type.
fn filename_with_extension(name: &str, extension: &str) -> String {
    let safe = sanitize_filename(name);
    let stem = Path::new(&safe)
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("attachment");
    format!("{stem}.{extension}")
}

/// Trimmed alternative text; blank becomes `None`; refused above [`MAX_ALT_TEXT_CHARS`].
pub fn normalize_alt_text(raw: Option<&str>) -> AppResult<Option<String>> {
    let text = raw.map(str::trim).filter(|t| !t.is_empty());
    match text {
        Some(t) if t.chars().count() > MAX_ALT_TEXT_CHARS => Err(invalid(&format!(
            "Alternative text exceeds {MAX_ALT_TEXT_CHARS} characters"
        ))),
        other => Ok(other.map(str::to_string)),
    }
}

/// Validate an attachment from a request: type detection, image re-encoding, PDF check, alt text.
///
/// CPU-bound: call it from `spawn_blocking` in async code.
pub fn validate_attachment(input: &EventAttachmentInput) -> AppResult<ValidatedAttachment> {
    let alt_text = normalize_alt_text(input.alt_text.as_deref())?;
    let pdf = match &input.pdf {
        None => None,
        Some(pdf) => {
            if alt_text.is_none() {
                return Err(alt_text_required());
            }
            let data = decode_base64(&pdf.data_base64)?;
            if sniff(&data) != Some(FileKind::Pdf) {
                return Err(unsupported_type());
            }
            Some(StoredFile {
                data,
                filename: filename_with_extension(&pdf.file_name, "pdf"),
                mime_type: "application/pdf",
            })
        }
    };

    let image_bytes = decode_base64(&input.data_base64)?;
    let kind = match sniff(&image_bytes) {
        Some(FileKind::Pdf) => {
            return Err(refuse(
                ec::ATTACHMENT_UNSUPPORTED_TYPE,
                "A PDF cannot be the attachment image: send its first page as PNG with the PDF in `pdf`",
            ))
        }
        Some(kind) => kind,
        None => return Err(unsupported_type()),
    };
    let (data, mime_type) = reencode_image(&image_bytes, kind)?;
    let extension = if mime_type == "image/jpeg" {
        "jpg"
    } else {
        "png"
    };
    Ok(ValidatedAttachment {
        image: StoredFile {
            data,
            filename: filename_with_extension(&input.file_name, extension),
            mime_type,
        },
        pdf,
        alt_text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{error::error_code as ec, models::event::EventPdfInput};
    use image::{DynamicImage, ImageEncoder, RgbImage};
    use std::io::{BufWriter, Cursor};

    // ── fixtures ────────────────────────────────────────────────────────────

    fn rgb(width: u32, height: u32) -> DynamicImage {
        DynamicImage::ImageRgb8(RgbImage::from_fn(width, height, |x, y| {
            image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x + y) % 239) as u8])
        }))
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::new();
        rgb(width, height)
            .write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png)
            .expect("encode png");
        out
    }

    fn jpeg(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::new();
        rgb(width, height)
            .write_to(&mut Cursor::new(&mut out), image::ImageFormat::Jpeg)
            .expect("encode jpeg");
        out
    }

    fn webp(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::new();
        let img = rgb(width, height).to_rgb8();
        image::codecs::webp::WebPEncoder::new_lossless(&mut out)
            .write_image(img.as_raw(), width, height, image::ExtendedColorType::Rgb8)
            .expect("encode webp");
        out
    }

    /// Valid streaming PNG of the given geometry (all-zero pixels, tiny once deflated).
    fn bomb_png(width: u32, height: u32, color: png::ColorType, depth: png::BitDepth) -> Vec<u8> {
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(BufWriter::new(&mut out), width, height);
        enc.set_color(color);
        enc.set_depth(depth);
        let mut writer = enc.write_header().expect("header");
        let mut stream = writer.stream_writer().expect("stream");
        let row_bytes = png::Info::default().raw_row_length_from_width(width);
        let _ = row_bytes;
        let bits = match color {
            png::ColorType::Grayscale => 1,
            png::ColorType::Rgb => 3,
            _ => 4,
        } * match depth {
            png::BitDepth::Sixteen => 16usize,
            png::BitDepth::Eight => 8,
            _ => 1,
        };
        let row = vec![0u8; (width as usize * bits).div_ceil(8)];
        for _ in 0..height {
            std::io::Write::write_all(&mut stream, &row).expect("row");
        }
        stream.finish().expect("finish");
        drop(writer);
        out
    }

    fn pdf() -> Vec<u8> {
        b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
            .to_vec()
    }

    const SVG: &[u8] =
        b"<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";

    fn input(name: &str, mime: &str, bytes: &[u8]) -> EventAttachmentInput {
        EventAttachmentInput {
            file_name: name.into(),
            mime_type: Some(mime.into()),
            data_base64: B64.encode(bytes),
            pdf: None,
            alt_text: None,
        }
    }

    fn with_pdf(mut base: EventAttachmentInput, name: &str, bytes: &[u8]) -> EventAttachmentInput {
        base.pdf = Some(EventPdfInput {
            file_name: name.into(),
            data_base64: B64.encode(bytes),
        });
        base
    }

    fn dims(bytes: &[u8]) -> (u32, u32) {
        let img = image::load_from_memory(bytes).expect("decode output");
        (img.width(), img.height())
    }

    fn code_of(err: AppError) -> &'static str {
        match err {
            AppError::Coded {
                status: 422, code, ..
            } => code,
            other => panic!("expected a 422 coded error, got {other:?}"),
        }
    }

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack.windows(needle.len()).any(|w| w == needle)
    }

    // ── sniffing ────────────────────────────────────────────────────────────

    #[test]
    fn sniff_recognises_png_jpeg_webp_and_pdf() {
        assert_eq!(sniff(&png(2, 2)), Some(FileKind::Png));
        assert_eq!(sniff(&jpeg(2, 2)), Some(FileKind::Jpeg));
        assert_eq!(sniff(&webp(2, 2)), Some(FileKind::Webp));
        assert_eq!(sniff(&pdf()), Some(FileKind::Pdf));
    }

    #[test]
    fn sniff_rejects_svg_text_and_short_input() {
        assert_eq!(sniff(SVG), None);
        assert_eq!(sniff(b"hello"), None);
        assert_eq!(sniff(b"%PDF"), None);
        assert_eq!(sniff(b"RIFF\0\0\0\0WAVE"), None);
        assert_eq!(sniff(b""), None);
    }

    // ── images ──────────────────────────────────────────────────────────────

    #[test]
    fn png_is_accepted_and_stored_as_png() {
        let out = validate_attachment(&input("flyer.png", "image/png", &png(300, 200))).unwrap();
        assert_eq!(out.image.mime_type, "image/png");
        assert_eq!(out.image.filename, "flyer.png");
        assert_eq!(sniff(&out.image.data), Some(FileKind::Png));
        assert_eq!(dims(&out.image.data), (300, 200));
        assert!(out.pdf.is_none() && out.alt_text.is_none());
    }

    #[test]
    fn jpeg_is_accepted_and_stored_as_jpeg() {
        let out = validate_attachment(&input("photo.jpeg", "image/jpeg", &jpeg(300, 200))).unwrap();
        assert_eq!(out.image.mime_type, "image/jpeg");
        assert_eq!(out.image.filename, "photo.jpg");
        assert_eq!(sniff(&out.image.data), Some(FileKind::Jpeg));
    }

    #[test]
    fn webp_is_accepted_and_stored_as_png() {
        let out = validate_attachment(&input("a.webp", "image/webp", &webp(64, 48))).unwrap();
        assert_eq!(out.image.mime_type, "image/png");
        assert_eq!(out.image.filename, "a.png");
        assert_eq!(dims(&out.image.data), (64, 48));
    }

    #[test]
    fn long_side_is_capped_at_1600_keeping_the_aspect_ratio() {
        let wide = validate_attachment(&input("w.png", "image/png", &png(3200, 2000))).unwrap();
        assert_eq!(dims(&wide.image.data), (1600, 1000));
        let tall = validate_attachment(&input("t.png", "image/png", &png(1000, 2400))).unwrap();
        assert_eq!(dims(&tall.image.data), (667, 1600));
        let exact = validate_attachment(&input("e.png", "image/png", &png(1600, 900))).unwrap();
        assert_eq!(dims(&exact.image.data), (1600, 900));
    }

    #[test]
    fn png_text_metadata_is_stripped() {
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, 4, 4);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.add_text_chunk("Author".into(), "Secret Author Name".into())
            .unwrap();
        enc.write_header()
            .unwrap()
            .write_image_data(&[7u8; 4 * 4 * 3])
            .unwrap();
        assert!(contains(&out, b"Secret Author Name"));

        let stored = validate_attachment(&input("m.png", "image/png", &out)).unwrap();
        assert!(!contains(&stored.image.data, b"Secret Author Name"));
        assert!(!contains(&stored.image.data, b"tEXt"));
    }

    #[test]
    fn jpeg_exif_is_stripped() {
        let base = jpeg(16, 16);
        let mut exif = vec![0xFF, 0xE1, 0x00, 0x10];
        exif.extend_from_slice(b"Exif\0\0GPSSECRET");
        let mut tagged = base[..2].to_vec();
        tagged.extend_from_slice(&exif);
        tagged.extend_from_slice(&base[2..]);
        assert!(contains(&tagged, b"GPSSECRET"));

        let stored = validate_attachment(&input("e.jpg", "image/jpeg", &tagged)).unwrap();
        assert!(!contains(&stored.image.data, b"GPSSECRET"));
        assert!(!contains(&stored.image.data, b"Exif"));
    }

    // ── refused content ─────────────────────────────────────────────────────

    #[test]
    fn svg_is_refused_even_with_an_image_name_and_mime() {
        let err = validate_attachment(&input("logo.png", "image/png", SVG)).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_UNSUPPORTED_TYPE);
        let err = validate_attachment(&input("logo.svg", "image/svg+xml", SVG)).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_UNSUPPORTED_TYPE);
    }

    #[test]
    fn unsupported_types_are_refused() {
        for (name, mime, bytes) in [
            ("a.exe", "application/octet-stream", &b"MZ\x90\x00\x03"[..]),
            ("a.txt", "text/plain", b"plain text"),
            ("a.zip", "application/zip", b"PK\x03\x04rest"),
            ("a.gif", "image/gif", b"GIF89a\x01\x00\x01\x00"),
        ] {
            let err = validate_attachment(&input(name, mime, bytes)).unwrap_err();
            assert_eq!(code_of(err), ec::ATTACHMENT_UNSUPPORTED_TYPE, "{name}");
        }
    }

    #[test]
    fn pdf_content_is_refused_as_the_image_whatever_it_claims() {
        let err = validate_attachment(&input("flyer.png", "image/png", &pdf())).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_UNSUPPORTED_TYPE);
    }

    #[test]
    fn declared_type_and_extension_are_ignored_for_real_images() {
        let out =
            validate_attachment(&input("flyer.pdf", "application/pdf", &png(10, 10))).unwrap();
        assert_eq!(out.image.mime_type, "image/png");
        assert_eq!(out.image.filename, "flyer.png");
    }

    #[test]
    fn corrupt_image_with_a_valid_signature_is_refused() {
        let mut broken = png(32, 32);
        broken.truncate(broken.len() / 2);
        let err = validate_attachment(&input("b.png", "image/png", &broken)).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_INVALID);
        let mut junk = b"\x89PNG\r\n\x1a\n".to_vec();
        junk.extend_from_slice(&[0xAB; 64]);
        let err = validate_attachment(&input("b.png", "image/png", &junk)).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_INVALID);
    }

    #[test]
    fn empty_and_invalid_base64_are_refused() {
        let mut a = input("a.png", "image/png", b"");
        assert!(validate_attachment(&a).is_err());
        a.data_base64 = "***not base64***".into();
        assert!(validate_attachment(&a).is_err());
    }

    #[test]
    fn oversized_image_is_refused_before_decoding() {
        let big = vec![0x89u8; MAX_EVENT_ATTACHMENT_BYTES + 1];
        let err = validate_attachment(&input("big.png", "image/png", &big)).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_TOO_LARGE);
    }

    #[test]
    fn decompression_bomb_beyond_the_dimension_limit_is_refused() {
        // 12000 x 12000 1-bit grayscale: 18 MB once inflated, a few KB on the wire.
        let bomb = bomb_png(
            12_000,
            12_000,
            png::ColorType::Grayscale,
            png::BitDepth::One,
        );
        assert!(
            bomb.len() < MAX_EVENT_ATTACHMENT_BYTES,
            "fixture must fit the size limit"
        );
        let err = validate_attachment(&input("bomb.png", "image/png", &bomb)).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_INVALID);
    }

    #[test]
    fn decompression_bomb_beyond_the_memory_limit_is_refused() {
        // 6000 x 6000 RGB16 = 216 MB decoded, within the per-side limit but above the allocation cap.
        let bomb = bomb_png(6_000, 6_000, png::ColorType::Rgb, png::BitDepth::Sixteen);
        assert!(
            bomb.len() < MAX_EVENT_ATTACHMENT_BYTES,
            "fixture must fit the size limit"
        );
        let err = validate_attachment(&input("bomb.png", "image/png", &bomb)).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_INVALID);
    }

    // ── original PDF ────────────────────────────────────────────────────────

    #[test]
    fn pdf_is_stored_as_is_next_to_the_image() {
        let mut a = with_pdf(
            input("flyer.png", "image/png", &png(40, 30)),
            "Programme 2026.pdf",
            &pdf(),
        );
        a.alt_text = Some("  Programme: concert on 12 June at 8 pm  ".into());
        let out = validate_attachment(&a).unwrap();
        let stored_pdf = out.pdf.expect("pdf kept");
        assert_eq!(stored_pdf.data, pdf());
        assert_eq!(stored_pdf.mime_type, "application/pdf");
        assert_eq!(stored_pdf.filename, "Programme2026.pdf");
        assert_eq!(
            out.alt_text.as_deref(),
            Some("Programme: concert on 12 June at 8 pm")
        );
    }

    #[test]
    fn pdf_slot_requires_the_pdf_signature_at_offset_zero() {
        for bytes in [&png(8, 8)[..], SVG, b"%PD", b"  %PDF-1.4"] {
            let mut a = with_pdf(input("f.png", "image/png", &png(8, 8)), "f.pdf", bytes);
            a.alt_text = Some("alt".into());
            let err = validate_attachment(&a).unwrap_err();
            assert!(
                matches!(code_of(err), c if c == ec::ATTACHMENT_UNSUPPORTED_TYPE),
                "{bytes:?}"
            );
        }
    }

    #[test]
    fn pdf_is_never_parsed_only_its_signature_is_checked() {
        let mut garbage = b"%PDF-".to_vec();
        garbage.extend_from_slice(&[0xFF; 128]);
        let mut a = with_pdf(input("f.png", "image/png", &png(8, 8)), "f.pdf", &garbage);
        a.alt_text = Some("alt".into());
        assert_eq!(validate_attachment(&a).unwrap().pdf.unwrap().data, garbage);
    }

    #[test]
    fn oversized_pdf_is_refused() {
        let mut big = b"%PDF-1.7\n".to_vec();
        big.resize(MAX_EVENT_ATTACHMENT_BYTES + 1, b'x');
        let mut a = with_pdf(input("f.png", "image/png", &png(8, 8)), "f.pdf", &big);
        a.alt_text = Some("alt".into());
        let err = validate_attachment(&a).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_TOO_LARGE);
    }

    // ── alternative text ────────────────────────────────────────────────────

    #[test]
    fn alt_text_is_mandatory_with_a_pdf() {
        for alt in [None, Some(String::new()), Some("   \n".to_string())] {
            let mut a = with_pdf(input("f.png", "image/png", &png(8, 8)), "f.pdf", &pdf());
            a.alt_text = alt;
            let err = validate_attachment(&a).unwrap_err();
            assert_eq!(code_of(err), ec::ATTACHMENT_ALT_TEXT_REQUIRED);
        }
    }

    #[test]
    fn alt_text_is_optional_for_a_plain_image_and_blank_becomes_none() {
        let mut a = input("f.png", "image/png", &png(8, 8));
        a.alt_text = Some("  ".into());
        assert_eq!(validate_attachment(&a).unwrap().alt_text, None);
        a.alt_text = Some("A poster".into());
        assert_eq!(
            validate_attachment(&a).unwrap().alt_text.as_deref(),
            Some("A poster")
        );
    }

    #[test]
    fn alt_text_longer_than_500_characters_is_refused() {
        let mut a = input("f.png", "image/png", &png(8, 8));
        a.alt_text = Some("é".repeat(MAX_ALT_TEXT_CHARS));
        assert!(validate_attachment(&a).is_ok());
        a.alt_text = Some("é".repeat(MAX_ALT_TEXT_CHARS + 1));
        let err = validate_attachment(&a).unwrap_err();
        assert_eq!(code_of(err), ec::ATTACHMENT_INVALID);
    }
}
