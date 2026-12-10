//! ISBN validation and extraction (ISBN-10 / ISBN-13).
//!
//! Policy (library practice, UNIMARC `010$z` / MARC 21 `020$z`):
//! - the format is a hard rule: after stripping hyphens, spaces, an `ISBN` prefix and
//!   parenthesised qualifiers, a value is 10 characters (digits, optional trailing `X`)
//!   or 13 digits; anything else is rejected;
//! - a wrong check digit is only a warning: publishers print wrong ISBNs and the
//!   cataloguer must be able to record what is on the book. Such an ISBN is never used
//!   for duplicate detection or Z39.50 searches.

use crate::error::{error_code, AppError};
use crate::models::biblio::Isbn;

/// Result of a successful format check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckedIsbn {
    pub isbn: Isbn,
    pub check_digit_ok: bool,
}

/// Why a value is not an ISBN at all.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IsbnRejection {
    /// Several valid ISBNs glued together (series record, bad import).
    Multiple(Vec<Isbn>),
    /// Longer than an ISBN-13 and not made of valid ISBNs.
    TooLong,
    /// Wrong length or characters.
    InvalidFormat,
}

/// Longest value `split_concatenated` looks at (bounds the work done on hostile input).
const MAX_SPLIT_LEN: usize = 1_000;

/// Strip qualifiers, the `ISBN` prefix and every non-alphanumeric character.
#[must_use]
pub fn clean(raw: &str) -> String {
    let mut depth = 0u32;
    let kept: String = raw
        .chars()
        .filter(|&c| match c {
            '(' => {
                depth += 1;
                false
            }
            ')' => {
                depth = depth.saturating_sub(1);
                false
            }
            _ => depth == 0 && c.is_ascii_alphanumeric(),
        })
        .map(|c| c.to_ascii_uppercase())
        .collect();
    kept.strip_prefix("ISBN")
        .map_or(kept.clone(), str::to_owned)
}

fn digit_values(s: &str) -> Option<Vec<u32>> {
    s.chars().map(|c| c.to_digit(10)).collect()
}

#[must_use]
pub fn isbn13_check_ok(s: &str) -> bool {
    let Some(d) = digit_values(s).filter(|d| d.len() == 13) else {
        return false;
    };
    let sum: u32 = d
        .iter()
        .enumerate()
        .map(|(i, v)| if i % 2 == 0 { *v } else { v * 3 })
        .sum();
    sum.is_multiple_of(10)
}

#[must_use]
pub fn isbn10_check_ok(s: &str) -> bool {
    if s.len() != 10 || !s.is_ascii() {
        return false;
    }
    let (body, last) = s.split_at(9);
    let Some(d) = digit_values(body) else {
        return false;
    };
    let check = match last {
        "X" => 10,
        l => match l.parse::<u32>() {
            Ok(v) => v,
            Err(_) => return false,
        },
    };
    let sum: u32 = d
        .iter()
        .zip((2..=10).rev())
        .map(|(v, w)| v * w)
        .sum::<u32>()
        + check;
    sum.is_multiple_of(11)
}

/// Valid ISBN-13 or ISBN-10 (format and check digit).
fn run_is_valid(s: &str) -> bool {
    isbn13_check_ok(s) || isbn10_check_ok(s)
}

/// Split a string made only of valid ISBN-13 / ISBN-10 runs.
/// Returns an empty list unless the whole string is covered by at least two valid ISBNs.
#[must_use]
pub fn split_concatenated(s: &str) -> Vec<Isbn> {
    let n = s.len();
    if !s.is_ascii() || !(20..=MAX_SPLIT_LEN).contains(&n) {
        return Vec::new();
    }
    // `piece[i]` is the length of the last ISBN of a valid split of `s[..i]`.
    let mut piece: Vec<Option<usize>> = vec![None; n + 1];
    piece[0] = Some(0);
    for i in 0..n {
        if piece[i].is_none() {
            continue;
        }
        for len in [13, 10] {
            let end = i + len;
            if end <= n && piece[end].is_none() && run_is_valid(&s[i..end]) {
                piece[end] = Some(len);
            }
        }
    }
    let mut out = Vec::new();
    let mut end = n;
    while end > 0 {
        let Some(len) = piece[end] else {
            return Vec::new();
        };
        out.push(Isbn::new(&s[end - len..end]));
        end -= len;
    }
    out.reverse();
    if out.len() >= 2 {
        out
    } else {
        Vec::new()
    }
}

/// ISBN-13 form of a valid ISBN-10; other values are returned unchanged.
fn canonical_13(s: &str) -> String {
    if !isbn10_check_ok(s) {
        return s.to_owned();
    }
    let body = format!("978{}", &s[..9]);
    let sum: u32 = body
        .chars()
        .filter_map(|c| c.to_digit(10))
        .enumerate()
        .map(|(i, v)| if i % 2 == 0 { v } else { v * 3 })
        .sum();
    format!("{body}{}", (10 - sum % 10) % 10)
}

/// Same ISBN, whether written as ISBN-10 or ISBN-13.
#[must_use]
pub fn same_isbn(a: &str, b: &str) -> bool {
    canonical_13(&clean(a)) == canonical_13(&clean(b))
}

/// Validate the format of a user-supplied ISBN. `Ok(None)` for an empty value.
pub fn check(raw: &str) -> Result<Option<CheckedIsbn>, IsbnRejection> {
    let s = clean(raw);
    let well_formed = match s.len() {
        0 => return Ok(None),
        13 => s.bytes().all(|b| b.is_ascii_digit()),
        10 => {
            s[..9].bytes().all(|b| b.is_ascii_digit())
                && s.bytes()
                    .last()
                    .is_some_and(|b| b.is_ascii_digit() || b == b'X')
        }
        _ => false,
    };
    if well_formed {
        let check_digit_ok = run_is_valid(&s);
        return Ok(Some(CheckedIsbn {
            isbn: Isbn::new(s),
            check_digit_ok,
        }));
    }
    let parts = split_concatenated(&s);
    if !parts.is_empty() {
        return Err(IsbnRejection::Multiple(parts));
    }
    if s.len() > 13 {
        Err(IsbnRejection::TooLong)
    } else {
        Err(IsbnRejection::InvalidFormat)
    }
}

/// Every ISBN found in one raw field value (one run, or several concatenated).
/// Values that are not ISBNs yield nothing.
#[must_use]
pub fn extract(raw: &str) -> Vec<CheckedIsbn> {
    match check(raw) {
        Ok(Some(c)) => vec![c],
        Err(IsbnRejection::Multiple(parts)) => parts
            .into_iter()
            .map(|isbn| CheckedIsbn {
                isbn,
                check_digit_ok: true,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// True for an ISBN that can be trusted to look up duplicates or query Z39.50:
/// well formed with a correct check digit.
#[must_use]
pub fn is_reliable(raw: &str) -> bool {
    matches!(check(raw), Ok(Some(c)) if c.check_digit_ok)
}

impl From<IsbnRejection> for AppError {
    fn from(rejection: IsbnRejection) -> Self {
        let (code, message) = match rejection {
            IsbnRejection::Multiple(found) => (
                error_code::ISBN_MULTIPLE,
                format!(
                    "Invalid ISBN: {} ISBNs were found in this field. Enter a single ISBN.",
                    found.len()
                ),
            ),
            IsbnRejection::TooLong => (
                error_code::ISBN_TOO_LONG,
                "Invalid ISBN: too long. An ISBN has 10 or 13 characters.".to_owned(),
            ),
            IsbnRejection::InvalidFormat => (
                error_code::ISBN_INVALID_FORMAT,
                "Invalid ISBN: it must have 10 characters (digits, the last one may be X) or 13 digits."
                    .to_owned(),
            ),
        };
        AppError::invalid_field(code, "isbn", message)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const VALID_13: [&str; 9] = [
        "9782070408504",
        "9780306406157",
        "9783161484100",
        "9781402894626",
        "9780131103627",
        "9780262033848",
        "9780596520687",
        "9781491950296",
        "9780201633610",
    ];

    #[test]
    fn fixtures_are_valid_isbn13() {
        for v in VALID_13 {
            assert!(isbn13_check_ok(v), "{v}");
        }
    }

    #[test]
    fn isbn10_check_digit_including_x() {
        assert!(isbn10_check_ok("2070408507"));
        assert!(isbn10_check_ok("080442957X"));
        assert!(!isbn10_check_ok("2070408508"));
        assert!(!isbn10_check_ok("207040850"));
    }

    #[test]
    fn clean_strips_separators_prefix_and_qualifier() {
        assert_eq!(clean("978-2-07-040850-4"), "9782070408504");
        assert_eq!(clean(" ISBN 2 07 040850 x (br.) "), "207040850X");
        assert_eq!(clean("isbn: 978_2_07_040850_4"), "9782070408504");
    }

    #[test]
    fn check_accepts_formatted_isbn13_and_isbn10() {
        let c = check("978-2-07-040850-4").unwrap().unwrap();
        assert_eq!(c.isbn.as_str(), "9782070408504");
        assert!(c.check_digit_ok);
        let c = check("2-07-040850-7").unwrap().unwrap();
        assert_eq!(c.isbn.as_str(), "2070408507");
        assert!(c.check_digit_ok);
    }

    #[test]
    fn check_empty_is_none() {
        assert_eq!(check("  ").unwrap(), None);
        assert_eq!(check("").unwrap(), None);
    }

    #[test]
    fn wrong_check_digit_is_accepted_but_flagged() {
        let c = check("9782070408505").unwrap().unwrap();
        assert_eq!(c.isbn.as_str(), "9782070408505");
        assert!(!c.check_digit_ok);
        let c = check("2070408508").unwrap().unwrap();
        assert!(!c.check_digit_ok);
    }

    #[test]
    fn x_is_only_allowed_at_the_end_of_an_isbn10() {
        assert!(check("080442957X").unwrap().is_some());
        assert_eq!(check("08044295X7"), Err(IsbnRejection::InvalidFormat));
        assert_eq!(check("978020163361X"), Err(IsbnRejection::InvalidFormat));
    }

    #[test]
    fn wrong_length_is_rejected() {
        for bad in [
            "123",
            "97820704085",
            "978207040850",
            "20704085",
            "ABCDEFGHIJ",
        ] {
            assert_eq!(check(bad), Err(IsbnRejection::InvalidFormat), "{bad}");
        }
    }

    #[test]
    fn the_117_character_concatenation_is_reported_as_multiple_isbns() {
        let glued: String = VALID_13.concat();
        assert_eq!(glued.len(), 117);
        match check(&glued) {
            Err(IsbnRejection::Multiple(found)) => {
                let got: Vec<&str> = found.iter().map(Isbn::as_str).collect();
                assert_eq!(got, VALID_13);
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn two_glued_isbns_below_the_column_limit_are_still_multiple() {
        let glued = format!("{}{}", VALID_13[0], VALID_13[1]);
        assert!(matches!(check(&glued), Err(IsbnRejection::Multiple(v)) if v.len() == 2));
    }

    #[test]
    fn long_garbage_is_too_long() {
        assert_eq!(check(&"1234567890".repeat(4)), Err(IsbnRejection::TooLong));
    }

    #[test]
    fn split_requires_full_coverage_and_valid_check_digits() {
        let ok = format!("{}2070408507{}", VALID_13[0], VALID_13[2]);
        assert_eq!(split_concatenated(&ok).len(), 3);
        let broken = format!("{}9782070408505", VALID_13[0]);
        assert!(split_concatenated(&broken).is_empty());
        assert!(split_concatenated(VALID_13[0]).is_empty());
    }

    #[test]
    fn same_isbn_matches_ten_and_thirteen_digit_forms() {
        assert!(same_isbn("2-07-040850-7", "9782070408504"));
        assert!(same_isbn("9782070408504", "2070408507"));
        assert!(!same_isbn("2070408507", "9780306406157"));
    }

    #[test]
    fn extract_returns_one_per_valid_run() {
        let glued = VALID_13[..3].concat();
        assert_eq!(extract(&glued).len(), 3);
        assert_eq!(extract("2-07-040850-7 (br.)").len(), 1);
        assert!(extract("not an isbn").is_empty());
        assert!(extract("").is_empty());
    }

    #[test]
    fn rejections_map_to_a_422_that_names_the_isbn_field() {
        let cases = [
            (
                IsbnRejection::Multiple(vec![Isbn::new(VALID_13[0]); 2]),
                error_code::ISBN_MULTIPLE,
            ),
            (IsbnRejection::TooLong, error_code::ISBN_TOO_LONG),
            (
                IsbnRejection::InvalidFormat,
                error_code::ISBN_INVALID_FORMAT,
            ),
        ];
        for (rejection, code) in cases {
            let err = AppError::from(rejection);
            assert_eq!(err.field().as_deref(), Some("isbn"));
            let (status, got, message) = err.audit_http_fields();
            assert_eq!((status, got), (422, code));
            assert!(message.starts_with("Invalid ISBN"), "{message}");
        }
    }

    #[test]
    fn multiple_message_counts_the_isbns() {
        let err = AppError::from(IsbnRejection::Multiple(vec![Isbn::new(VALID_13[0]); 9]));
        assert!(err.audit_http_fields().2.contains('9'));
    }

    #[test]
    fn only_a_well_formed_isbn_with_a_correct_check_digit_is_reliable() {
        assert!(is_reliable("978-2-07-040850-4"));
        assert!(is_reliable("2070408507"));
        assert!(!is_reliable("9782070408505"));
        assert!(!is_reliable("12345"));
        assert!(!is_reliable(""));
        assert!(!is_reliable(&VALID_13.concat()));
    }

    #[test]
    fn extract_keeps_a_wrong_check_digit_value() {
        let found = extract("9782070408505");
        assert_eq!(found.len(), 1);
        assert!(!found[0].check_digit_ok);
    }
}
