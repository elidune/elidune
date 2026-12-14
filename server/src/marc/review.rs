//! Z39.50 import review: choose the ISBN of the record and list the fields the cataloguer
//! should check ("à vérifier"). Nothing is rejected here: the record is imported with as
//! many fields filled as possible, and every doubt becomes a [`FieldWarning`].

use z3950_rs::marc_rs::record::BibliographicLevel;

use crate::{
    marc::MarcRecord,
    models::{
        biblio::{Biblio, Isbn},
        import_report::FieldWarning,
        isbn::{self, CheckedIsbn},
    },
};

/// Parallel titles shown in a warning (the rest is only counted).
const MAX_LISTED_TITLES: usize = 5;
/// Longest value echoed back in a warning.
const MAX_ECHOED_CHARS: usize = 120;
/// Earliest plausible publication year for a catalogued document.
const EARLIEST_YEAR: i32 = 1000;

/// ISBN selected for a record, and what was left out.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct IsbnPick {
    pub chosen: Option<CheckedIsbn>,
    /// Other ISBNs of the record (other volumes, other bindings). Never stored.
    pub others: Vec<Isbn>,
    /// Raw values that are not ISBNs at all.
    pub unusable: Vec<String>,
}

/// ISBN looked up by a CQL query such as `isbn="978…" AND title = "…"`.
#[must_use]
pub fn searched_isbn(cql: &str) -> Option<String> {
    let lower = cql.to_ascii_lowercase();
    let rest = cql.get(lower.find("isbn")? + "isbn".len()..)?.trim_start();
    let rest = rest.strip_prefix('=')?.trim_start();
    let value = match rest.strip_prefix('"') {
        Some(quoted) => quoted.split('"').next()?,
        None => rest.split_whitespace().next()?,
    };
    isbn::check(value)
        .ok()
        .flatten()
        .map(|c| c.isbn.as_str().to_owned())
}

/// Pick the ISBN to keep: the searched one when the record carries it, otherwise the
/// first ISBN with a correct check digit, otherwise the first one.
#[must_use]
pub fn pick_isbn(record: &MarcRecord, searched: Option<&str>) -> IsbnPick {
    let mut pick = IsbnPick::default();
    let mut found: Vec<CheckedIsbn> = Vec::new();
    for entry in record.isbn() {
        let extracted = isbn::extract(&entry.value);
        if extracted.is_empty() && !isbn::clean(&entry.value).is_empty() {
            pick.unusable.push(entry.value.clone());
        }
        for candidate in extracted {
            if !found.iter().any(|f| f.isbn == candidate.isbn) {
                found.push(candidate);
            }
        }
    }
    let index = searched
        .and_then(|s| {
            found
                .iter()
                .position(|f| isbn::same_isbn(f.isbn.as_str(), s))
        })
        .or_else(|| found.iter().position(|f| f.check_digit_ok))
        .unwrap_or(0);
    if index < found.len() {
        pick.chosen = Some(found.remove(index));
    }
    pick.others = found.into_iter().map(|f| f.isbn).collect();
    pick
}

fn truncated(s: &str) -> String {
    s.chars().take(MAX_ECHOED_CHARS).collect()
}

fn warning(
    field: &str,
    code: &str,
    message: impl Into<String>,
    values: Vec<String>,
) -> FieldWarning {
    FieldWarning {
        field: field.to_owned(),
        code: code.to_owned(),
        message: message.into(),
        values,
    }
}

/// Year written in a MARC date (`2019`, `[2019]`, `c2019`, `1998-2001`), if any.
fn first_year(date: &str) -> Option<i32> {
    date.as_bytes()
        .windows(4)
        .find(|w| w.iter().all(u8::is_ascii_digit))
        .and_then(|w| std::str::from_utf8(w).ok())
        .and_then(|y| y.parse().ok())
}

/// `19--`, `19uu`, `19??`: a known century with unknown decade and year.
fn century_only(date: &str) -> Option<i32> {
    let t = date.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '?');
    let (century, rest) = t.split_at_checked(2)?;
    let unknown = matches!(rest, "--" | "uu" | "UU" | "??");
    unknown
        .then(|| century.parse::<i32>().ok())
        .flatten()
        .map(|c| c * 100)
}

fn date_warning(date: Option<&str>, current_year: i32) -> Option<FieldWarning> {
    let field = "publicationDate";
    let Some(date) = date.map(str::trim).filter(|d| !d.is_empty()) else {
        return Some(warning(
            field,
            "publication_date_missing",
            "The record has no publication date.",
            vec![],
        ));
    };
    let year = first_year(date).or_else(|| century_only(date));
    match year {
        Some(y) if (EARLIEST_YEAR..=current_year + 1).contains(&y) => None,
        _ => Some(warning(
            field,
            "publication_date_impossible",
            "The publication date is not a plausible year.",
            vec![truncated(date)],
        )),
    }
}

fn series_volume_warnings(biblio: &Biblio) -> Option<FieldWarning> {
    let names: Vec<String> = biblio
        .series
        .iter()
        .filter(|s| s.volume_number.is_none())
        .filter_map(|s| s.name.as_deref().map(truncated))
        .collect();
    (!names.is_empty()).then(|| {
        warning(
            "series",
            "series_volume_missing",
            "The series has no volume number.",
            names,
        )
    })
}

fn collection_volume_warnings(biblio: &Biblio) -> Option<FieldWarning> {
    let names: Vec<String> = biblio
        .collections
        .iter()
        .filter(|c| c.volume_number.is_none())
        .filter_map(|c| c.name.as_deref().map(truncated))
        .collect();
    (!names.is_empty()).then(|| {
        warning(
            "collections",
            "series_volume_missing",
            "The collection has no volume number.",
            names,
        )
    })
}

/// Longest text the `biblios` table accepts per column (characters).
const TITLE_MAX_CHARS: usize = 500;
const PUBLICATION_DATE_MAX_CHARS: usize = 20;
const DEWEY_MAX_CHARS: usize = 100;

fn cut(value: &mut Option<String>, max: usize, field: &str) -> Option<FieldWarning> {
    let text = value.as_mut()?;
    if text.chars().count() <= max {
        return None;
    }
    *text = text.chars().take(max).collect();
    Some(warning(
        field,
        "value_truncated",
        format!("The value was too long and was cut to {max} characters."),
        vec![],
    ))
}

/// Cut the values longer than their column so the import does not fail; one warning each.
fn fit_columns(biblio: &mut Biblio) -> Vec<FieldWarning> {
    [
        cut(&mut biblio.title, TITLE_MAX_CHARS, "title"),
        cut(
            &mut biblio.publication_date,
            PUBLICATION_DATE_MAX_CHARS,
            "publicationDate",
        ),
        cut(&mut biblio.dewey, DEWEY_MAX_CHARS, "dewey"),
    ]
    .into_iter()
    .flatten()
    .collect()
}

/// Biblio built from a Z39.50 record, with the fields to check.
/// `searched` is the ISBN the librarian searched for, when the search was by ISBN.
#[must_use]
pub fn import_view(
    record: MarcRecord,
    searched: Option<&str>,
    current_year: i32,
) -> (Biblio, Vec<FieldWarning>) {
    let pick = pick_isbn(&record, searched);
    let mut biblio = Biblio::from_marc(record.clone(), &pick);
    let truncated = fit_columns(&mut biblio);
    let mut warnings = review(&record, &biblio, &pick, current_year);
    warnings.extend(truncated);
    (biblio, warnings)
}

/// Warnings for a record imported with `pick` as its ISBN, in priority order:
/// ISBN, several titles, publication date, authors, language, series volume.
#[must_use]
pub fn review(
    record: &MarcRecord,
    biblio: &Biblio,
    pick: &IsbnPick,
    current_year: i32,
) -> Vec<FieldWarning> {
    let mut out = Vec::new();

    if let Some(chosen) = pick.chosen.as_ref().filter(|c| !c.check_digit_ok) {
        out.push(isbn::check_digit_warning(chosen.isbn.as_str()));
    }
    if !pick.others.is_empty() {
        out.push(warning(
            "isbn",
            "isbn_several",
            format!(
                "Set record received: {} other ISBNs, probably other volumes of the series. \
                 Only one ISBN is kept on this record.",
                pick.others.len()
            ),
            pick.others.iter().map(|i| i.as_str().to_owned()).collect(),
        ));
    }
    if !pick.unusable.is_empty() {
        out.push(warning(
            "isbn",
            "isbn_unusable",
            "The record carries an ISBN that is not a valid ISBN (wrong length or characters). It was not imported.",
            pick.unusable.iter().map(|v| truncated(v)).collect(),
        ));
    }
    let whole_series = matches!(
        record.leader.bibliographic_level,
        BibliographicLevel::Collection
    ) || pick.others.len() >= 2;
    if whole_series {
        out.push(warning(
            "title",
            "title_set_record",
            "The record seems to describe the whole series: check the title and the volume number.",
            vec![],
        ));
    }
    if let Some(title) = record
        .description
        .title
        .as_ref()
        .filter(|t| !t.parallel.is_empty())
    {
        let mut titles: Vec<String> = std::iter::once(&title.main)
            .chain(&title.parallel)
            .take(MAX_LISTED_TITLES)
            .map(|t| truncated(t))
            .collect();
        titles.dedup();
        out.push(warning(
            "title",
            "title_several",
            "The record carries several titles: check which one is the title of this document.",
            titles,
        ));
    }
    out.extend(date_warning(
        biblio.publication_date.as_deref(),
        current_year,
    ));
    if biblio.authors.is_empty() {
        out.push(warning(
            "authors",
            "authors_missing",
            "The record has no author.",
            vec![],
        ));
    }
    if biblio
        .lang
        .is_none_or(|l| l == crate::models::Language::Unknown)
    {
        out.push(warning(
            "lang",
            "lang_missing",
            "The record has no language.",
            vec![],
        ));
    }
    out.extend(series_volume_warnings(biblio));
    out.extend(collection_volume_warnings(biblio));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use z3950_rs::marc_rs::record::{
        Agent, BibliographicLevel, Isbn as MarcIsbn, Language as MarcLanguage, Person, Publication,
        SeriesStatement, Title,
    };

    const ISBNS: [&str; 9] = [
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
    const YEAR: i32 = 2026;

    /// A complete record: nothing to flag.
    fn complete_record(isbns: &[&str]) -> MarcRecord {
        let mut r = MarcRecord::default();
        for v in isbns {
            r.identification.isbn.push(MarcIsbn {
                value: (*v).to_owned(),
                qualifying: None,
            });
        }
        r.description.title = Some(Title {
            main: "A title".into(),
            ..Title::default()
        });
        r.description.publication.push(Publication {
            date: Some("2019".into()),
            ..Publication::default()
        });
        r.coded.languages.push(MarcLanguage::French);
        r.responsibility.main_entry = Some(Agent::Person(Person {
            name: "Doe".into(),
            forename: Some("Jane".into()),
            dates: None,
            numeration: None,
            titles_associated: None,
            fuller_form: None,
            relator: None,
            responsibility_level: None,
        }));
        r
    }

    fn warnings_for(record: MarcRecord, searched: Option<&str>) -> Vec<FieldWarning> {
        let pick = pick_isbn(&record, searched);
        let biblio = Biblio::from(record.clone());
        review(&record, &biblio, &pick, YEAR)
    }

    fn codes(w: &[FieldWarning]) -> Vec<&str> {
        w.iter().map(|w| w.code.as_str()).collect()
    }

    #[test]
    fn searched_isbn_is_read_from_the_cql_query() {
        assert_eq!(
            searched_isbn(r#"isbn="978-2-07-040850-4""#).as_deref(),
            Some("9782070408504")
        );
        assert_eq!(
            searched_isbn(r#"title = "x" AND ISBN = "2070408507""#).as_deref(),
            Some("2070408507")
        );
        assert_eq!(searched_isbn(r#"title = "isbn guide""#), None);
        assert_eq!(searched_isbn(r#"isbn="not an isbn""#), None);
        assert_eq!(searched_isbn(""), None);
    }

    #[test]
    fn a_single_isbn_is_picked_as_is() {
        let pick = pick_isbn(&complete_record(&[ISBNS[0]]), None);
        assert_eq!(
            pick.chosen.map(|c| c.isbn.to_string()).as_deref(),
            Some(ISBNS[0])
        );
        assert!(pick.others.is_empty() && pick.unusable.is_empty());
    }

    #[test]
    fn repeated_fields_keep_the_first_isbn_and_list_the_others() {
        let pick = pick_isbn(&complete_record(&ISBNS), None);
        assert_eq!(
            pick.chosen.as_ref().map(|c| c.isbn.as_str()),
            Some(ISBNS[0])
        );
        let others: Vec<&str> = pick.others.iter().map(Isbn::as_str).collect();
        assert_eq!(others, ISBNS[1..]);
    }

    #[test]
    fn the_117_character_field_is_split_not_stored_whole() {
        let glued = ISBNS.concat();
        let pick = pick_isbn(&complete_record(&[glued.as_str()]), None);
        assert_eq!(
            pick.chosen.as_ref().map(|c| c.isbn.as_str()),
            Some(ISBNS[0])
        );
        assert_eq!(pick.others.len(), 8);
    }

    #[test]
    fn a_comma_joined_value_is_split() {
        let joined = ISBNS[..3].join(", ");
        let pick = pick_isbn(&complete_record(&[joined.as_str()]), None);
        assert_eq!(pick.others.len(), 2);
    }

    #[test]
    fn the_searched_isbn_wins_even_when_it_is_not_first() {
        let pick = pick_isbn(&complete_record(&ISBNS), Some(ISBNS[4]));
        assert_eq!(
            pick.chosen.as_ref().map(|c| c.isbn.as_str()),
            Some(ISBNS[4])
        );
        assert_eq!(pick.others.len(), 8);
    }

    #[test]
    fn a_searched_isbn10_matches_the_isbn13_of_the_record() {
        let pick = pick_isbn(&complete_record(&[ISBNS[1], ISBNS[0]]), Some("2070408507"));
        assert_eq!(
            pick.chosen.as_ref().map(|c| c.isbn.as_str()),
            Some(ISBNS[0])
        );
    }

    #[test]
    fn a_valid_check_digit_is_preferred_over_a_wrong_first_one() {
        let pick = pick_isbn(&complete_record(&["9782070408505", ISBNS[0]]), None);
        assert_eq!(
            pick.chosen.as_ref().map(|c| c.isbn.as_str()),
            Some(ISBNS[0])
        );
        assert_eq!(pick.others.len(), 1);
    }

    #[test]
    fn a_single_wrong_check_digit_is_kept_and_flagged() {
        let w = warnings_for(complete_record(&["9782070408505"]), None);
        assert_eq!(codes(&w), ["isbn_check_digit"]);
        assert_eq!(w[0].field, "isbn");
    }

    #[test]
    fn duplicates_are_not_listed_as_other_isbns() {
        let pick = pick_isbn(&complete_record(&[ISBNS[0], "978-2-07-040850-4"]), None);
        assert!(pick.others.is_empty());
    }

    #[test]
    fn a_value_that_is_not_an_isbn_is_reported_not_stored() {
        let record = complete_record(&["12345"]);
        let pick = pick_isbn(&record, None);
        assert!(pick.chosen.is_none());
        assert_eq!(pick.unusable, ["12345"]);
        assert_eq!(codes(&warnings_for(record, None)), ["isbn_unusable"]);
    }

    #[test]
    fn z3950_import_with_a_malformed_isbn_keeps_the_record_and_quotes_the_value() {
        let (biblio, warnings) = import_view(complete_record(&["12345"]), None, YEAR);
        assert!(biblio.isbn.is_none());
        assert!(biblio.title.as_deref().is_some_and(|t| !t.is_empty()));
        let unusable = warnings
            .iter()
            .find(|w| w.code == "isbn_unusable")
            .expect("isbn_unusable warning");
        assert_eq!(unusable.values, ["12345"]);
    }

    #[test]
    fn z3950_import_keeps_a_dvd_ean13_and_a_upc_a() {
        for code in ["3012345678902", "036000291452"] {
            let (biblio, warnings) = import_view(complete_record(&[code]), None, YEAR);
            assert_eq!(biblio.isbn.as_ref().map(Isbn::as_str), Some(code));
            assert!(!warnings.iter().any(|w| w.field == "isbn"), "{warnings:?}");
        }
    }

    #[test]
    fn a_set_record_reports_the_other_isbns_and_the_whole_series() {
        let w = warnings_for(complete_record(&ISBNS), None);
        assert_eq!(codes(&w), ["isbn_several", "title_set_record"]);
        assert_eq!(w[0].values.len(), 8);
        assert!(w[0].message.contains("8 other ISBNs"));
    }

    #[test]
    fn two_isbns_alone_do_not_claim_a_whole_series() {
        let w = warnings_for(complete_record(&ISBNS[..2]), None);
        assert_eq!(codes(&w), ["isbn_several"]);
    }

    #[test]
    fn a_collection_level_record_is_reported_as_the_whole_series() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.leader.bibliographic_level = BibliographicLevel::Collection;
        assert_eq!(codes(&warnings_for(record, None)), ["title_set_record"]);
    }

    #[test]
    fn parallel_titles_are_flagged_with_the_titles() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.description.title = Some(Title {
            main: "Titre".into(),
            parallel: vec!["Title".into()],
            ..Title::default()
        });
        let w = warnings_for(record, None);
        assert_eq!(codes(&w), ["title_several"]);
        assert_eq!(w[0].values, ["Titre", "Title"]);
    }

    #[test]
    fn a_missing_date_is_flagged() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.description.publication.clear();
        assert_eq!(
            codes(&warnings_for(record, None)),
            ["publication_date_missing"]
        );
    }

    #[test]
    fn impossible_dates_are_flagged_and_plausible_ones_are_not() {
        for (date, bad) in [
            ("2019", false),
            ("[2019]", false),
            ("c2019", false),
            ("1998-2001", false),
            ("19--", false),
            ("2027", false),
            ("2999", true),
            ("0000", true),
            ("0215", true),
            ("n.d.", true),
        ] {
            let mut record = complete_record(&[ISBNS[0]]);
            record.description.publication[0].date = Some(date.into());
            let w = warnings_for(record, None);
            assert_eq!(
                codes(&w),
                if bad {
                    vec!["publication_date_impossible"]
                } else {
                    vec![]
                },
                "{date}"
            );
        }
    }

    #[test]
    fn a_missing_author_is_flagged() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.responsibility.main_entry = None;
        assert_eq!(codes(&warnings_for(record, None)), ["authors_missing"]);
    }

    #[test]
    fn a_missing_language_is_flagged() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.coded.languages.clear();
        assert_eq!(codes(&warnings_for(record, None)), ["lang_missing"]);
    }

    #[test]
    fn a_series_without_volume_number_is_flagged_with_its_name() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.description.series.push(SeriesStatement {
            title: "Une série".into(),
            volume: None,
            issn: None,
        });
        let w = warnings_for(record, None);
        assert_eq!(codes(&w), ["series_volume_missing"]);
        assert_eq!(w[0].field, "series");
        assert_eq!(w[0].values, ["Une série"]);
    }

    #[test]
    fn a_series_with_a_volume_number_is_fine() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.description.series.push(SeriesStatement {
            title: "Une série".into(),
            volume: Some("3".into()),
            issn: None,
        });
        assert!(warnings_for(record, None).is_empty());
    }

    #[test]
    fn the_import_view_keeps_one_isbn_everywhere_and_lists_the_rest_in_warnings() {
        let (biblio, warnings) = import_view(complete_record(&ISBNS), Some(ISBNS[2]), YEAR);
        assert_eq!(biblio.isbn.as_ref().map(Isbn::as_str), Some(ISBNS[2]));
        let stored = biblio.marc_record.expect("marc record");
        let stored_isbns: Vec<&str> = stored.isbn().iter().map(|i| i.value.as_str()).collect();
        assert_eq!(stored_isbns, [ISBNS[2]]);
        assert_eq!(codes(&warnings), ["isbn_several", "title_set_record"]);
        assert!(!warnings[0].values.contains(&ISBNS[2].to_owned()));
    }

    #[test]
    fn values_longer_than_their_column_are_cut_and_flagged() {
        let mut record = complete_record(&[ISBNS[0]]);
        record.description.title = Some(Title {
            main: "é".repeat(600),
            ..Title::default()
        });
        record.description.publication[0].date = Some("2019 ".repeat(10));
        let (biblio, warnings) = import_view(record, None, YEAR);
        assert_eq!(
            biblio.title.as_deref().map(|t| t.chars().count()),
            Some(500)
        );
        assert!(biblio
            .publication_date
            .as_deref()
            .is_some_and(|d| d.chars().count() <= 20));
        let truncated: Vec<&str> = warnings
            .iter()
            .filter(|w| w.code == "value_truncated")
            .map(|w| w.field.as_str())
            .collect();
        assert_eq!(truncated, ["title", "publicationDate"]);
    }

    #[test]
    fn values_that_fit_are_left_alone() {
        let (biblio, warnings) = import_view(complete_record(&[ISBNS[0]]), None, YEAR);
        assert_eq!(biblio.title.as_deref(), Some("A title"));
        assert!(warnings.is_empty());
    }

    #[test]
    fn a_complete_record_has_no_warning() {
        assert!(warnings_for(complete_record(&[ISBNS[0]]), None).is_empty());
    }

    #[test]
    fn warnings_follow_the_priority_order() {
        let mut record = complete_record(&["9782070408505", ISBNS[1]]);
        record.description.title = Some(Title {
            main: "T".into(),
            parallel: vec!["U".into()],
            ..Title::default()
        });
        record.description.publication.clear();
        record.responsibility.main_entry = None;
        record.coded.languages.clear();
        record.description.series.push(SeriesStatement {
            title: "S".into(),
            volume: None,
            issn: None,
        });
        assert_eq!(
            codes(&warnings_for(record, None)),
            [
                "isbn_several",
                "title_several",
                "publication_date_missing",
                "authors_missing",
                "lang_missing",
                "series_volume_missing",
            ]
        );
    }
}
