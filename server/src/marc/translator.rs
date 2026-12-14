use chrono::{DateTime, Utc};

use z3950_rs::marc_rs::record::{
    Agent, BibliographicLevel, Classification, ClassificationScheme, Description, Indexing,
    Isbn as MarcIsbn, Issn as MarcIssn, Item as MarcItem, LinkType, LinkedRecord, Local, Note,
    NoteType, Person, Publication, Record as MarcRecord, RecordStatus, RecordType, Relator,
    Responsibility as MarcResponsibility, ResponsibilityLevel, SeriesStatement, Subject,
    SubjectType, TargetAudience, Title,
};

use crate::{
    marc::review::{pick_isbn, IsbnPick},
    marc::MarcImportPreview,
    models::{
        author::{Author, Function, Responsibility},
        biblio::{AudienceType, Biblio, Collection, Edition, Isbn, Serie},
        item::Item,
        Genre, Language, MediaType,
    },
};

impl From<z3950_rs::marc_rs::record::Relator> for Function {
    fn from(r: z3950_rs::marc_rs::record::Relator) -> Self {
        use z3950_rs::marc_rs::record::Relator as R;
        match r {
            R::Author => Function::Author,
            R::Illustrator => Function::Illustrator,
            R::Translator => Function::Translator,
            R::Editor => Function::ScientificAdvisor,
            R::PrefaceWriter => Function::PrefaceWriter,
            R::Photographer => Function::Photographer,
            R::Publisher => Function::PublishingDirector,
            R::Composer => Function::Composer,
            R::Other(_) => Function::Author,
        }
    }
}

// ── Helpers (local) ──────────────────────────────────────────────────────────

fn dewey_from_classifications(classifications: &[Classification]) -> Option<String> {
    classifications
        .iter()
        .find(|c| matches!(c.scheme, ClassificationScheme::Dewey))
        .map(|c| c.number.trim())
        .filter(|n| !n.is_empty())
        .map(str::to_owned)
}

/// Resolve genre using the process-wide [`GenreCatalogSnapshot`] when loaded;
/// otherwise Dewey / comics fallbacks only.
fn genre_from_marc(
    record: &MarcRecord,
    media_type: &MediaType,
    dewey: Option<&str>,
) -> Option<Genre> {
    if let Some(snap) = crate::services::genre_catalog::snapshot() {
        return snap.resolve_genre(record, media_type, dewey);
    }
    if matches!(media_type, MediaType::Comics) {
        return Some(Genre::LitteratureComic);
    }
    dewey.and_then(crate::services::genre_catalog::genre_from_dewey)
}

/// Localized form heading for MARC 655 from the genre catalog (fallback: English label key).
fn genre_to_heading(genre: Genre, lang: Option<Language>) -> Option<String> {
    crate::services::genre_catalog::snapshot()
        .and_then(|snap| snap.label(genre, lang).map(str::to_owned))
}

/// Parse "vol. 5", "tome 12", "no. 3", or bare "5" → Some(5). Returns None if no digit found.
fn extract_volume_number(s: &str) -> Option<i16> {
    let s = s.trim();
    if let Ok(n) = s.parse::<i16>() {
        return Some(n);
    }
    s.split_whitespace().find_map(|word| {
        let digits: String = word.chars().filter(|c| c.is_ascii_digit()).collect();
        digits.parse().ok()
    })
}

/// Reverse of [`MediaType`] as derived from MARC [`RecordType`] in [`From<&RecordType> for MediaType`].
fn record_type_from_media_type(mt: &MediaType) -> RecordType {
    match mt {
        MediaType::PrintedText | MediaType::Comics | MediaType::Unknown | MediaType::All => {
            RecordType::LanguageMaterial
        }
        MediaType::Periodic => RecordType::LanguageMaterial,
        MediaType::Video | MediaType::VideoTape | MediaType::VideoDvd => {
            RecordType::ProjectedOrVideo
        }
        MediaType::Audio
        | MediaType::AudioNonMusic
        | MediaType::AudioNonMusicTape
        | MediaType::AudioNonMusicCd => RecordType::NonMusicalSound,
        MediaType::AudioMusic | MediaType::AudioMusicTape | MediaType::AudioMusicCd => {
            RecordType::NotatedMusic
        }
        MediaType::Multimedia | MediaType::CdRom => RecordType::ElectronicResource,
        MediaType::Images => RecordType::GraphicTwoDimensional,
    }
}

fn function_to_relator(f: Function) -> Relator {
    match f {
        Function::Author => Relator::Author,
        Function::Illustrator => Relator::Illustrator,
        Function::Translator => Relator::Translator,
        Function::ScientificAdvisor => Relator::Editor,
        Function::PrefaceWriter => Relator::PrefaceWriter,
        Function::Photographer => Relator::Photographer,
        Function::PublishingDirector => Relator::Publisher,
        Function::Composer => Relator::Composer,
    }
}

/// Reverse of [`From<z3950_rs::marc_rs::record::TargetAudience> for AudienceType`].
fn audience_type_to_target_audience(a: &AudienceType) -> TargetAudience {
    match a {
        AudienceType::Juvenile => TargetAudience::Juvenile,
        AudienceType::Preschool => TargetAudience::Preschool,
        AudienceType::Primary => TargetAudience::Primary,
        AudienceType::Children => TargetAudience::Children,
        AudienceType::YoungAdult => TargetAudience::YoungAdult,
        AudienceType::AdultSerious => TargetAudience::AdultSerious,
        AudienceType::Adult => TargetAudience::Adult,
        AudienceType::General => TargetAudience::General,
        AudienceType::Specialized => TargetAudience::Specialized,
        AudienceType::Unknown => TargetAudience::Unknown,
        AudienceType::Other(s) => TargetAudience::Other(s.clone()),
    }
}

fn responsibility_from_marc(level: Option<&ResponsibilityLevel>) -> Option<Responsibility> {
    match level? {
        ResponsibilityLevel::Primary => Some(Responsibility::Primary),
        ResponsibilityLevel::Alternative => Some(Responsibility::Alternative),
        ResponsibilityLevel::Secondary => Some(Responsibility::Secondary),
        ResponsibilityLevel::Other(_) => None,
    }
}

fn responsibility_to_marc(responsibility: Responsibility) -> ResponsibilityLevel {
    match responsibility {
        Responsibility::Primary => ResponsibilityLevel::Primary,
        Responsibility::Alternative => ResponsibilityLevel::Alternative,
        Responsibility::Secondary => ResponsibilityLevel::Secondary,
    }
}

fn author_to_marc_agent(author: &Author) -> Option<Agent> {
    let last = author
        .lastname
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let first = author
        .firstname
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let (name, forename) = match (last, first) {
        (Some(l), f_opt) => (l.to_string(), f_opt.map(|s| s.to_string())),
        (None, Some(f)) => (f.to_string(), None),
        (None, None) => return None,
    };
    Some(Agent::Person(Person {
        name,
        forename,
        dates: None,
        numeration: None,
        titles_associated: None,
        fuller_form: None,
        relator: author.function.map(function_to_relator),
        responsibility_level: author.responsibility.map(responsibility_to_marc),
    }))
}

impl From<&RecordType> for MediaType {
    fn from(rt: &RecordType) -> Self {
        match rt {
            RecordType::LanguageMaterial => MediaType::PrintedText,
            RecordType::NotatedMusic => MediaType::AudioMusic,
            RecordType::PrintedCartographic => MediaType::CdRom,
            RecordType::ManuscriptText => MediaType::Multimedia,
            RecordType::ProjectedOrVideo => MediaType::Video,
            RecordType::NonMusicalSound => MediaType::Audio,
            RecordType::MusicalSound => MediaType::AudioMusic,
            RecordType::GraphicTwoDimensional => MediaType::Images,
            RecordType::ElectronicResource => MediaType::Multimedia,
            RecordType::MixedMaterials => MediaType::Unknown,
            _ => MediaType::Unknown,
        }
    }
}

impl From<&z3950_rs::marc_rs::record::Language> for Language {
    fn from(l: &z3950_rs::marc_rs::record::Language) -> Self {
        match l {
            z3950_rs::marc_rs::record::Language::French => Language::French,
            z3950_rs::marc_rs::record::Language::English => Language::English,
            z3950_rs::marc_rs::record::Language::German => Language::German,
            z3950_rs::marc_rs::record::Language::Spanish => Language::Spanish,
            z3950_rs::marc_rs::record::Language::Italian => Language::Italian,
            z3950_rs::marc_rs::record::Language::Portuguese => Language::Portuguese,
            z3950_rs::marc_rs::record::Language::Japanese => Language::Japanese,
            z3950_rs::marc_rs::record::Language::Chinese => Language::Chinese,
            z3950_rs::marc_rs::record::Language::Russian => Language::Russian,
            z3950_rs::marc_rs::record::Language::Arabic => Language::Arabic,
            z3950_rs::marc_rs::record::Language::Dutch => Language::Dutch,
            z3950_rs::marc_rs::record::Language::Swedish => Language::Swedish,
            z3950_rs::marc_rs::record::Language::Norwegian => Language::Norwegian,
            z3950_rs::marc_rs::record::Language::Danish => Language::Danish,
            z3950_rs::marc_rs::record::Language::Finnish => Language::Finnish,
            z3950_rs::marc_rs::record::Language::Polish => Language::Polish,
            z3950_rs::marc_rs::record::Language::Czech => Language::Czech,
            z3950_rs::marc_rs::record::Language::Hungarian => Language::Hungarian,
            z3950_rs::marc_rs::record::Language::Romanian => Language::Romanian,
            z3950_rs::marc_rs::record::Language::Turkish => Language::Turkish,
            z3950_rs::marc_rs::record::Language::Korean => Language::Korean,
            z3950_rs::marc_rs::record::Language::Latin => Language::Latin,
            z3950_rs::marc_rs::record::Language::Greek => Language::Greek,
            z3950_rs::marc_rs::record::Language::Croatian => Language::Croatian,
            z3950_rs::marc_rs::record::Language::Hindi => Language::Hindi,
            z3950_rs::marc_rs::record::Language::Hebrew => Language::Hebrew,
            z3950_rs::marc_rs::record::Language::Persian => Language::Persian,
            z3950_rs::marc_rs::record::Language::Catalan => Language::Catalan,
            z3950_rs::marc_rs::record::Language::Thai => Language::Thai,
            z3950_rs::marc_rs::record::Language::Vietnamese => Language::Vietnamese,
            z3950_rs::marc_rs::record::Language::Indonesian => Language::Indonesian,
            z3950_rs::marc_rs::record::Language::Malay => Language::Malay,
            z3950_rs::marc_rs::record::Language::Other(_) => Language::Unknown,
        }
    }
}

impl From<Language> for z3950_rs::marc_rs::record::Language {
    fn from(l: Language) -> Self {
        match l {
            Language::French => z3950_rs::marc_rs::record::Language::French,
            Language::English => z3950_rs::marc_rs::record::Language::English,
            Language::German => z3950_rs::marc_rs::record::Language::German,

            Language::Spanish => z3950_rs::marc_rs::record::Language::Spanish,
            Language::Italian => z3950_rs::marc_rs::record::Language::Italian,
            Language::Portuguese => z3950_rs::marc_rs::record::Language::Portuguese,
            Language::Japanese => z3950_rs::marc_rs::record::Language::Japanese,
            Language::Chinese => z3950_rs::marc_rs::record::Language::Chinese,
            Language::Russian => z3950_rs::marc_rs::record::Language::Russian,
            Language::Arabic => z3950_rs::marc_rs::record::Language::Arabic,
            Language::Dutch => z3950_rs::marc_rs::record::Language::Dutch,
            Language::Swedish => z3950_rs::marc_rs::record::Language::Swedish,
            Language::Norwegian => z3950_rs::marc_rs::record::Language::Norwegian,
            Language::Danish => z3950_rs::marc_rs::record::Language::Danish,
            Language::Finnish => z3950_rs::marc_rs::record::Language::Finnish,
            Language::Polish => z3950_rs::marc_rs::record::Language::Polish,
            Language::Czech => z3950_rs::marc_rs::record::Language::Czech,

            Language::Hungarian => z3950_rs::marc_rs::record::Language::Hungarian,
            Language::Romanian => z3950_rs::marc_rs::record::Language::Romanian,
            Language::Turkish => z3950_rs::marc_rs::record::Language::Turkish,
            Language::Korean => z3950_rs::marc_rs::record::Language::Korean,
            Language::Latin => z3950_rs::marc_rs::record::Language::Latin,
            Language::Greek => z3950_rs::marc_rs::record::Language::Greek,
            Language::Croatian => z3950_rs::marc_rs::record::Language::Croatian,

            Language::Hindi => z3950_rs::marc_rs::record::Language::Hindi,
            Language::Hebrew => z3950_rs::marc_rs::record::Language::Hebrew,
            Language::Persian => z3950_rs::marc_rs::record::Language::Persian,
            Language::Catalan => z3950_rs::marc_rs::record::Language::Catalan,
            Language::Thai => z3950_rs::marc_rs::record::Language::Thai,
            Language::Vietnamese => z3950_rs::marc_rs::record::Language::Vietnamese,
            Language::Indonesian => z3950_rs::marc_rs::record::Language::Indonesian,
            Language::Malay => z3950_rs::marc_rs::record::Language::Malay,
            Language::Unknown => z3950_rs::marc_rs::record::Language::Other(String::new()),
        }
    }
}

impl From<z3950_rs::marc_rs::record::TargetAudience> for AudienceType {
    fn from(v: z3950_rs::marc_rs::record::TargetAudience) -> Self {
        use z3950_rs::marc_rs::record::TargetAudience as T;
        match v {
            T::Juvenile => AudienceType::Juvenile,
            T::Preschool => AudienceType::Preschool,
            T::Primary => AudienceType::Primary,
            T::Children => AudienceType::Children,
            T::YoungAdult => AudienceType::YoungAdult,
            T::AdultSerious => AudienceType::AdultSerious,
            T::Adult => AudienceType::Adult,
            T::General => AudienceType::General,
            T::Specialized => AudienceType::Specialized,
            T::Unknown => AudienceType::Unknown,
            T::Other(s) => AudienceType::Other(s),
        }
    }
}

#[allow(dead_code)]
fn sync_note<F>(notes: &mut Vec<Note>, matcher: F, new_note: Note)
where
    F: Fn(&Note) -> bool,
{
    if let Some(pos) = notes.iter().position(matcher) {
        notes[pos] = new_note;
    } else {
        notes.push(new_note);
    }
}

#[allow(dead_code)]
fn remove_notes<F>(notes: &mut Vec<Note>, matcher: F)
where
    F: Fn(&Note) -> bool,
{
    notes.retain(|n| !matcher(n));
}

// ── MarcRecord → Biblio ───────────────────────────────────────────────────────

impl From<MarcRecord> for Biblio {
    fn from(record: MarcRecord) -> Self {
        let pick = pick_isbn(&record, None);
        Biblio::from_marc(record, &pick)
    }
}

impl Biblio {
    /// Translate a MARC record, keeping only the ISBN selected in `pick`: the other ISBNs
    /// of the record (other volumes, other bindings) are stored neither on the biblio nor
    /// in its MARC copy.
    pub fn from_marc(mut record: MarcRecord, pick: &IsbnPick) -> Self {
        // --- ISBN ---
        let qualifying = record
            .identification
            .isbn
            .first()
            .and_then(|e| e.qualifying.clone());
        let isbn = pick.chosen.as_ref().map(|c| c.isbn.clone());
        record.identification.isbn = isbn
            .iter()
            .map(|i| MarcIsbn {
                value: i.as_str().to_owned(),
                qualifying: qualifying.clone(),
            })
            .collect();

        // --- ISSN (MARC 022 / identification.issn) ---
        let issn = record
            .identification
            .issn
            .first()
            .map(|entry| Isbn::new(&entry.value))
            .filter(|i| !i.is_empty());

        // --- Title ---
        let title = record.title_main().map(|s| s.to_string());

        // --- Media type ---
        let media_type = MediaType::from(&record.leader.record_type);

        // --- Authors: personal entries only; the main entry has primary responsibility ---
        let main_entry = record.responsibility.main_entry.iter().map(|a| (a, true));
        let added_entries = record
            .responsibility
            .added_entries
            .iter()
            .map(|a| (a, false));
        let authors: Vec<Author> = main_entry
            .chain(added_entries)
            .filter_map(|(a, is_main)| match a {
                Agent::Person(person) => Some(Author {
                    id: 0,
                    key: None,
                    lastname: Some(person.name.clone()),
                    firstname: person.forename.clone(),
                    bio: None,
                    notes: None,
                    function: person.relator.clone().map(Function::from),
                    responsibility: if is_main {
                        Some(Responsibility::Primary)
                    } else {
                        responsibility_from_marc(person.responsibility_level.as_ref())
                    },
                }),
                _ => None,
            })
            .collect();

        // --- Subject / keywords / Dewey / genre ---
        let subject = record.subject_main().map(|s| s.to_string());
        let dewey = dewey_from_classifications(&record.indexing.classifications);
        let genre = genre_from_marc(&record, &media_type, dewey.as_deref());
        let kws = record.keywords();
        let keywords = if kws.is_empty() {
            None
        } else {
            Some(kws.to_vec())
        };

        // --- Edition info / publication date ---
        let publication_date = record.publication_date().map(|s| s.to_string());

        let first_pub: Option<&Publication> = {
            let Description { publication, .. } = &record.description;
            publication.first()
        };

        let edition = first_pub.map(|p| Edition {
            id: None,
            publisher_name: p.publisher.clone(),
            place_of_publication: p.place.clone(),
            date: p.date.clone(),
            created_at: None,
            updated_at: None,
        });

        // --- Physical description ---
        let page_extent = record.page_extent().map(|s| s.to_string());
        let format = record.dimensions().map(|s| s.to_string());
        let accompanying_material = record.accompanying_material_text().map(|s| s.to_string());

        // --- Notes ---
        let table_of_contents = record.table_of_contents_text().map(|s| s.to_string());
        let abstract_ = record.abstract_text().map(|s| s.to_string());
        let notes = record.general_note_text().map(|s| s.to_string());

        // --- Language ---
        let lang = record.lang_primary().map(Into::into);
        let lang_orig = record.lang_original().map(Language::from);

        // --- Audience type ---
        let audience_type: Option<AudienceType> =
            record.coded.target_audience.clone().map(AudienceType::from);

        // --- Series / collection from description / links ---
        let mut series_list: Vec<Serie> = Vec::new();
        let mut collection: Option<Collection> = None;

        // UNIMARC 410 → links.records[link_type=Series]: authority-controlled series.
        // Only used as fallback when no free-text series statement was found (225/490),
        // to avoid creating duplicates from the same bibliographic series.
        for link in record
            .links
            .records
            .iter()
            .filter(|l| matches!(l.link_type, Some(LinkType::Series)))
        {
            if let Some(title) = &link.title {
                series_list.push(Serie {
                    id: None,
                    key: None,
                    name: Some(title.clone()),
                    issn: link.issn.clone(),
                    created_at: None,
                    updated_at: None,
                    volume_number: link.volume.as_deref().and_then(extract_volume_number),
                });
            }
        }

        if series_list.is_empty() {
            // Series: UNIMARC 225 / MARC21 490 → description.series (free-text form on the document)
            for entry in &record.description.series {
                series_list.push(Serie {
                    id: None,
                    key: None,
                    name: Some(entry.title.clone()),
                    issn: entry.issn.clone(),
                    created_at: None,
                    updated_at: None,
                    volume_number: entry.volume.as_deref().and_then(extract_volume_number),
                });
            }
        }

        // Collection: UNIMARC 461 → links.records[link_type=SetLevel].
        // Represents the publisher collection (ensemble documentaire) the item belongs to.
        // No direct MARC21 equivalent is mapped in the current dictionary.
        if let Some(link) = record
            .links
            .records
            .iter()
            .find(|l| matches!(l.link_type, Some(LinkType::SetLevel)))
        {
            if let Some(title) = &link.title {
                collection = Some(Collection {
                    id: None,
                    key: None,
                    name: Some(title.clone()),
                    secondary_title: None,
                    tertiary_title: None,
                    issn: link.issn.clone(),
                    created_at: None,
                    updated_at: None,
                    volume_number: link.volume.as_deref().and_then(extract_volume_number),
                });
            }
        }

        // --- Physical items (from local MARC data) ---
        // and remove thoses from the record, we don't need them in the biblio
        let items: Vec<Item> = record.local.items.iter().map(Item::from).collect();
        record.local.items.clear();

        let collection_volume_numbers: Vec<Option<i16>> = collection
            .as_ref()
            .map(|c| vec![c.volume_number])
            .unwrap_or_default();
        let collections_vec: Vec<Collection> = collection.into_iter().collect();

        Biblio {
            id: None,
            media_type,
            isbn,
            issn,
            title,
            subject,
            dewey,
            genre,
            audience_type,
            lang,
            lang_orig,
            publication_date,
            page_extent,
            format,
            table_of_contents,
            accompanying_material,
            abstract_,
            notes,
            keywords,
            is_valid: Some(record.valid),
            series_ids: vec![],
            series_volume_numbers: series_list.iter().map(|s| s.volume_number).collect(),
            edition_id: None,
            collection_ids: vec![],
            collection_volume_numbers,
            created_at: None,
            updated_at: None,
            archived_at: None,
            weeding_status: crate::models::item::WeedingStatus::OnShelf,
            holds_count: 0,
            authors,
            series: series_list,
            collections: collections_vec,
            edition,
            items,
            marc_record: Some(record),
        }
    }
}

impl From<MarcRecord> for MarcImportPreview {
    fn from(record: MarcRecord) -> Self {
        MarcImportPreview {
            validation_issues: record.validation_issues.clone(),
            biblio: Biblio::from(record).into(),
        }
    }
}

// ── Item (physical copy) mapping from MARC local data ────────────────────────

impl From<&MarcItem> for Item {
    fn from(s: &MarcItem) -> Self {
        let notes = match (&s.section, &s.document_type) {
            (Some(sec), Some(doc)) => Some(format!("{} — {}", sec, doc)),
            (Some(sec), None) => Some(sec.clone()),
            (None, Some(doc)) => Some(doc.clone()),
            (None, None) => None,
        };
        let weeding_status = crate::models::item::WeedingStatus::OnShelf;
        let (availability, can_hold_item) =
            crate::models::item::ItemAvailability::local_pair(false, true, None, weeding_status);
        Item {
            id: None,
            biblio_id: None,
            site_id: None,
            barcode: s.barcode.clone(),
            lender_barcode: None,
            call_number: s.call_number.clone(),
            volume_designation: None,
            place: None,
            borrowable: true,
            circulation_status: None,
            weeding_status,
            weeding_reason: None,
            public_note: None,
            internal_note: notes,
            price: None,
            price_deferred: false,
            created_at: None,
            updated_at: None,
            archived_at: None,
            site_name: s.library.clone(),
            borrowed: false,
            loan_id: None,
            availability,
            can_hold_item,
            hold_user_id: None,
            hold_user_barcode: None,
            hold_user_firstname: None,
            hold_user_lastname: None,
            due_date: None,
            expected_return_date: None,
            on_hold: false,
            deposit_batch_id: None,
            deposit: None,
            serial_issue: None,
            legacy_notes_present: false,
        }
    }
}

// ── Biblio → MarcRecord ───────────────────────────────────────────────────────

impl From<&Biblio> for MarcRecord {
    fn from(item: &Biblio) -> Self {
        // If we already have a MARC record stored, just reuse it.
        if let Some(rec) = &item.marc_record {
            return rec.clone();
        }

        // Otherwise build a semantic record from relational data (mirrors [`From<MarcRecord> for Biblio`]).
        let mut record = MarcRecord::default();

        record.leader.status = RecordStatus::New;
        record.leader.record_type = record_type_from_media_type(&item.media_type);
        record.leader.bibliographic_level = if item.media_type == MediaType::Periodic {
            BibliographicLevel::Serial
        } else {
            BibliographicLevel::Monograph
        };

        if let Some(ref isbn) = item.isbn {
            let s = isbn.as_str().trim();
            if !s.is_empty() {
                record.identification.isbn.push(MarcIsbn {
                    value: s.to_string(),
                    qualifying: None,
                });
            }
        }

        if let Some(ref issn) = item.issn {
            let s = issn.as_str().trim();
            if !s.is_empty() {
                record.identification.issn.push(MarcIssn {
                    value: s.to_string(),
                    qualifying: None,
                });
            }
        }

        // Main entry: the first primary author, else the first author with no level
        // (authors saved before responsibility existed). Other primary authors become
        // alternative entries, since only one main entry is allowed.
        let authors: Vec<&Author> = item
            .authors
            .iter()
            .filter(|a| author_to_marc_agent(a).is_some())
            .collect();
        let main_index = authors
            .iter()
            .position(|a| a.responsibility == Some(Responsibility::Primary))
            .or_else(|| authors.iter().position(|a| a.responsibility.is_none()));
        if !authors.is_empty() {
            let mut responsibility = MarcResponsibility::default();
            for (idx, author) in authors.into_iter().enumerate() {
                if Some(idx) == main_index {
                    responsibility.main_entry = author_to_marc_agent(author);
                    continue;
                }
                let mut author = author.clone();
                if author.responsibility == Some(Responsibility::Primary) {
                    author.responsibility = Some(Responsibility::Alternative);
                }
                responsibility
                    .added_entries
                    .extend(author_to_marc_agent(&author));
            }
            record.responsibility = responsibility;
        }

        // Title
        if let Some(ref title) = item.title {
            record.description.title = Some(Title {
                main: title.clone(),
                subtitle: None,
                parallel: Vec::new(),
                responsibility: None,
                medium: None,
                number_of_part: None,
                name_of_part: None,
            });
        }

        // Series (UNIMARC 225 / MARC21 490) — same source as [`From<MarcRecord>`] uses for `Serie`.
        for s in &item.series {
            if let Some(ref title) = s.name {
                if title.is_empty() {
                    continue;
                }
                record.description.series.push(SeriesStatement {
                    title: title.clone(),
                    volume: s.volume_number.map(|v| v.to_string()),
                    issn: s.issn.clone(),
                });
            }
        }

        // Collections (e.g. UNIMARC 461) — [`LinkType::SetLevel`], same as import fallback for `Collection`.
        for c in &item.collections {
            let has_title = c.name.as_ref().is_some_and(|t| !t.is_empty());
            if !has_title && c.id.is_none() && c.key.as_ref().is_none_or(|k| k.is_empty()) {
                continue;
            }
            let identifier =
                c.id.map(|id| id.to_string())
                    .or_else(|| c.key.clone())
                    .or_else(|| c.name.clone())
                    .unwrap_or_else(|| "collection".to_string());
            record.links.records.push(LinkedRecord {
                link_type: Some(LinkType::SetLevel),
                identifier,
                title: c.name.clone(),
                edition: None,
                qualifier: None,
                issn: c.issn.clone(),
                volume: c.volume_number.map(|v| v.to_string()),
                relationship_info: None,
            });
        }

        // Publication
        if item.edition.is_some() || item.publication_date.is_some() {
            let (place, publisher, date) = if let Some(ref ed) = item.edition {
                (
                    ed.place_of_publication.clone(),
                    ed.publisher_name.clone(),
                    ed.date.clone(),
                )
            } else {
                (None, None, item.publication_date.clone())
            };

            record.description.publication = vec![Publication {
                place,
                publisher,
                date,
                function: None,
                manufacture_place: None,
                manufacturer: None,
                manufacture_date: None,
            }];
        }

        // Physical description
        if item.page_extent.is_some()
            || item.format.is_some()
            || item.accompanying_material.is_some()
        {
            record.description.physical_description =
                Some(z3950_rs::marc_rs::record::PhysicalDescription {
                    extent: item.page_extent.clone(),
                    other_physical_details: None,
                    dimensions: item.format.clone(),
                    accompanying_material: item.accompanying_material.clone(),
                });
        }

        // Notes (only General / Contents / Summary)
        record.notes.items.clear();
        if let Some(ref text) = item.notes {
            record.notes.items.push(Note {
                note_type: Some(NoteType::General),
                text: text.clone(),
            });
        }
        if let Some(ref text) = item.table_of_contents {
            record.notes.items.push(Note {
                note_type: Some(NoteType::Contents),
                text: text.clone(),
            });
        }
        if let Some(ref text) = item.abstract_ {
            record.notes.items.push(Note {
                note_type: Some(NoteType::Summary),
                text: text.clone(),
            });
        }

        // Subjects and keywords
        record.indexing = Indexing::default();
        if let Some(ref subject) = item.subject {
            record.indexing.subjects.push(Subject {
                heading_type: SubjectType::Topical,
                value: subject.clone(),
            });
        }
        if let Some(ref keywords) = item.keywords {
            for kw in keywords {
                if !kw.is_empty() {
                    record.indexing.uncontrolled_terms.push(kw.clone());
                }
            }
        }
        if let Some(ref dewey) = item.dewey {
            let number = dewey.trim();
            if !number.is_empty() {
                record.indexing.classifications.push(Classification {
                    scheme: ClassificationScheme::Dewey,
                    number: number.to_string(),
                });
            }
        }
        if let Some(genre) = item.genre {
            if let Some(heading) = genre_to_heading(genre, item.lang) {
                record.indexing.subjects.push(Subject {
                    heading_type: SubjectType::Genre,
                    value: heading,
                });
            }
        }

        // Languages
        if let Some(ref lang) = item.lang {
            record.coded.languages.push((*lang).into());
        }
        if let Some(ref lang_orig) = item.lang_orig {
            record.coded.original_languages.push((*lang_orig).into());
        }

        if let Some(ref aud) = item.audience_type {
            record.coded.target_audience = Some(audience_type_to_target_audience(aud));
        }

        record.valid = item.is_valid.unwrap_or(true);

        // Local items (physical copies)
        record.local = Local {
            items: biblio_items_to_marc_items(&item.items, None, None, None),
        };

        record
    }
}

/// Maps catalog [`Item`] rows to marc-rs local [`MarcItem`] entries.
///
/// When `loan_start` / `loan_expiry` / `returned_at` are provided (export with loan context),
/// `loan_date` and `return_date` are filled (ISO 8601 dates `YYYY-MM-DD`). For active loans,
/// `return_date` is the due date (`loan_expiry`); when the loan is returned, it is the actual
/// return date (`returned_at`).
pub fn biblio_items_to_marc_items(
    items: &[Item],
    loan_start: Option<DateTime<Utc>>,
    loan_expiry: Option<DateTime<Utc>>,
    returned_at: Option<DateTime<Utc>>,
) -> Vec<MarcItem> {
    let loan_date = loan_start.map(|d| d.format("%Y-%m-%d").to_string());
    let return_date = match returned_at {
        Some(d) => Some(d.format("%Y-%m-%d").to_string()),
        None => loan_expiry.map(|d| d.format("%Y-%m-%d").to_string()),
    };
    items
        .iter()
        .map(|s| MarcItem {
            library: s.site_name.clone(),
            sub_library: None,
            section: None,
            section_code: None,
            level_code: None,
            barcode: s.barcode.clone(),
            call_number: s.call_number.clone(),
            inventory_number: None,
            creation_date: None,
            modification_date: None,
            loan_date: loan_date.clone(),
            return_date: return_date.clone(),
            acquisition_date: None,
            item_type: None,
            record_control_number: None,
            document_type: s.internal_note.clone(),
            circulation_status: None,
        })
        .collect()
}

/// Builds a [`MarcRecord`] for loan export: uses stored `biblio.marc_record` when present
/// (bibliographic notice without local items), otherwise [`MarcRecord::from`] the relational
/// biblio. Always sets `local.items` to the borrowed copy(ies) in `biblio.items`, with loan dates.
pub fn marc_record_for_loan_export(
    biblio: &Biblio,
    loan_start: DateTime<Utc>,
    loan_expiry: DateTime<Utc>,
    returned_at: Option<DateTime<Utc>>,
) -> MarcRecord {
    let mut record = match &biblio.marc_record {
        Some(rec) => rec.clone(),
        None => MarcRecord::from(biblio),
    };
    record.local.items = biblio_items_to_marc_items(
        &biblio.items,
        Some(loan_start),
        Some(loan_expiry),
        returned_at,
    );
    record
}

/// Minimal UNIMARC-shaped record for deposit import tests.
///
/// ISBN and title round-trip through [`Biblio`]. Each barcode becomes one local copy.
pub fn marc_record_with_copies(isbn: &str, title: &str, barcodes: &[&str]) -> MarcRecord {
    let mut record = MarcRecord::default();
    let isbn = isbn.trim();
    if !isbn.is_empty() {
        record.identification.isbn.push(MarcIsbn {
            value: isbn.to_string(),
            qualifying: None,
        });
    }
    let title = title.trim();
    if !title.is_empty() {
        record.description.title = Some(Title {
            main: title.to_string(),
            subtitle: None,
            parallel: Vec::new(),
            responsibility: None,
            medium: None,
            number_of_part: None,
            name_of_part: None,
        });
    }
    record.local.items = barcodes
        .iter()
        .map(|barcode| MarcItem {
            barcode: Some((*barcode).to_string()),
            ..Default::default()
        })
        .collect();
    record
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::genre_catalog::{
        install_snapshot, GenreCatalogEntry, GenreCatalogSnapshot,
    };
    use std::collections::HashMap;
    use std::sync::Arc;
    use z3950_rs::marc_rs::record::{Classification, ClassificationScheme, Indexing};

    fn install_test_catalog() {
        let mut exact = HashMap::new();
        for (term, g) in [
            ("romans", Genre::LitteratureFiction),
            ("fiction", Genre::LitteratureFiction),
            ("fiktion", Genre::LitteratureFiction),
            ("ficcion", Genre::LitteratureFiction),
            ("novelas", Genre::LitteratureFiction),
            ("bandes dessinees", Genre::LitteratureComic),
            ("comics", Genre::LitteratureComic),
            ("comic", Genre::LitteratureComic),
            ("manga", Genre::LitteratureComic),
        ] {
            exact.insert(term.to_string(), g);
        }
        let contains = vec![
            ("bandes dessinees".into(), Genre::LitteratureComic),
            ("roman".into(), Genre::LitteratureFiction),
        ];
        let mut labels_fiction = HashMap::new();
        labels_fiction.insert("fr".into(), "Romans".into());
        labels_fiction.insert("en".into(), "Fiction".into());
        labels_fiction.insert("de".into(), "Fiktion".into());
        labels_fiction.insert("es".into(), "Ficción".into());
        let fiction = GenreCatalogEntry {
            code: Genre::LitteratureFiction,
            shelf_code: Some("ROM".into()),
            active: true,
            sort_order: 20,
            labels: labels_fiction,
            synonyms: vec![],
        };
        let comic = GenreCatalogEntry {
            code: Genre::LitteratureComic,
            shelf_code: Some("BD".into()),
            active: true,
            sort_order: 30,
            labels: HashMap::new(),
            synonyms: vec![],
        };
        let mut by_code = HashMap::new();
        by_code.insert(Genre::LitteratureFiction as i16, 0);
        by_code.insert(Genre::LitteratureComic as i16, 1);
        install_snapshot(Arc::new(GenreCatalogSnapshot {
            entries: vec![fiction, comic],
            by_code,
            exact,
            contains,
        }));
    }

    #[test]
    fn test_extract_volume_number() {
        assert_eq!(extract_volume_number("1"), Some(1));
        assert_eq!(extract_volume_number("vol. 5"), Some(5));
        assert_eq!(extract_volume_number("tome 12"), Some(12));
        assert_eq!(extract_volume_number("no. 3"), Some(3));
        assert_eq!(extract_volume_number("abc"), None);
        assert_eq!(extract_volume_number(""), None);
    }

    #[test]
    fn test_dewey_from_marc_record() {
        let record = MarcRecord {
            indexing: Indexing {
                classifications: vec![Classification {
                    scheme: ClassificationScheme::Dewey,
                    number: "843.914".to_string(),
                }],
                ..Default::default()
            },
            ..Default::default()
        };

        let biblio = Biblio::from(record);
        assert_eq!(biblio.dewey.as_deref(), Some("843.914"));
        // Dewey 800s map to literature when no 655 genre heading is present.
        assert_eq!(biblio.genre, Some(Genre::LitteratureLitterature));
    }

    #[test]
    fn test_genre_from_marc_655_multilingual() {
        install_test_catalog();
        for heading in ["Romans", "Fiction", "Fiktion", "Ficción", "Novelas"] {
            let record = MarcRecord {
                indexing: Indexing {
                    subjects: vec![Subject {
                        heading_type: SubjectType::Genre,
                        value: heading.to_string(),
                    }],
                    ..Default::default()
                },
                ..Default::default()
            };
            let biblio = Biblio::from(record);
            assert_eq!(
                biblio.genre,
                Some(Genre::LitteratureFiction),
                "heading={heading}"
            );
        }
        let snap = crate::services::genre_catalog::snapshot().expect("catalog");
        for heading in ["Bandes dessinées", "Comics", "Comic", "Manga"] {
            assert_eq!(
                snap.match_heading(heading),
                Some(Genre::LitteratureComic),
                "heading={heading}"
            );
        }
    }

    #[test]
    fn test_genre_to_heading_follows_biblio_language() {
        install_test_catalog();
        assert_eq!(
            genre_to_heading(Genre::LitteratureFiction, Some(Language::French)).as_deref(),
            Some("Romans")
        );
        assert_eq!(
            genre_to_heading(Genre::LitteratureFiction, Some(Language::English)).as_deref(),
            Some("Fiction")
        );
        assert_eq!(
            genre_to_heading(Genre::LitteratureFiction, Some(Language::German)).as_deref(),
            Some("Fiktion")
        );
        assert_eq!(
            genre_to_heading(Genre::LitteratureFiction, Some(Language::Spanish)).as_deref(),
            Some("Ficción")
        );
        assert_eq!(
            genre_to_heading(Genre::LitteratureFiction, None).as_deref(),
            Some("Fiction")
        );
    }

    #[test]
    fn test_genre_655_overrides_dewey() {
        install_test_catalog();
        let record = MarcRecord {
            indexing: Indexing {
                subjects: vec![Subject {
                    heading_type: SubjectType::Genre,
                    value: "Romans policiers".to_string(),
                }],
                classifications: vec![Classification {
                    scheme: ClassificationScheme::Dewey,
                    number: "843.914".to_string(),
                }],
                ..Default::default()
            },
            ..Default::default()
        };
        let biblio = Biblio::from(record);
        assert_eq!(biblio.genre, Some(Genre::LitteratureFiction));
    }

    #[test]
    fn test_genre_from_comics_media_type() {
        use z3950_rs::marc_rs::record::Leader;
        let record = MarcRecord {
            leader: Leader {
                record_type: RecordType::LanguageMaterial,
                ..Default::default()
            },
            ..Default::default()
        };
        assert_eq!(
            genre_from_marc(&record, &MediaType::Comics, None),
            Some(Genre::LitteratureComic)
        );
    }

    #[test]
    fn test_dewey_and_genre_round_trip_to_marc_record() {
        install_test_catalog();
        let biblio = Biblio {
            id: None,
            media_type: MediaType::PrintedText,
            isbn: None,
            issn: None,
            title: None,
            subject: None,
            dewey: Some("843.914".to_string()),
            genre: Some(Genre::LitteratureFiction),
            audience_type: None,
            lang: Some(Language::French),
            lang_orig: None,
            publication_date: None,
            page_extent: None,
            format: None,
            table_of_contents: None,
            accompanying_material: None,
            abstract_: None,
            notes: None,
            keywords: None,
            is_valid: None,
            series_ids: vec![],
            series_volume_numbers: vec![],
            edition_id: None,
            collection_ids: vec![],
            collection_volume_numbers: vec![],
            created_at: None,
            updated_at: None,
            archived_at: None,
            weeding_status: crate::models::item::WeedingStatus::OnShelf,
            holds_count: 0,
            authors: vec![],
            series: vec![],
            collections: vec![],
            edition: None,
            items: vec![],
            marc_record: None,
        };

        let record = MarcRecord::from(&biblio);
        assert_eq!(
            dewey_from_classifications(&record.indexing.classifications).as_deref(),
            Some("843.914")
        );
        let genre_heading = record
            .indexing
            .subjects
            .iter()
            .find(|s| matches!(s.heading_type, SubjectType::Genre))
            .map(|s| s.value.as_str());
        assert_eq!(genre_heading, Some("Romans"));

        let round_trip = Biblio::from(record);
        assert_eq!(round_trip.genre, Some(Genre::LitteratureFiction));
        assert_eq!(round_trip.dewey.as_deref(), Some("843.914"));
    }

    fn person(name: &str, level: Option<ResponsibilityLevel>) -> Agent {
        Agent::Person(Person {
            name: name.into(),
            responsibility_level: level,
            ..Person::default()
        })
    }

    fn author(lastname: &str, responsibility: Option<Responsibility>) -> Author {
        Author {
            id: 0,
            key: None,
            lastname: Some(lastname.into()),
            firstname: None,
            bio: None,
            notes: None,
            function: None,
            responsibility,
        }
    }

    fn responsibilities(biblio: &Biblio) -> Vec<(String, Option<Responsibility>)> {
        biblio
            .authors
            .iter()
            .map(|a| (a.lastname.clone().unwrap_or_default(), a.responsibility))
            .collect()
    }

    #[test]
    fn marc_responsibility_levels_are_imported() {
        let record = MarcRecord {
            responsibility: MarcResponsibility {
                main_entry: Some(person("Main", None)),
                added_entries: vec![
                    person("Co", Some(ResponsibilityLevel::Alternative)),
                    person("Illus", Some(ResponsibilityLevel::Secondary)),
                    person("Unknown", None),
                ],
            },
            ..MarcRecord::default()
        };
        assert_eq!(
            responsibilities(&Biblio::from(record)),
            vec![
                ("Main".into(), Some(Responsibility::Primary)),
                ("Co".into(), Some(Responsibility::Alternative)),
                ("Illus".into(), Some(Responsibility::Secondary)),
                ("Unknown".into(), None),
            ]
        );
    }

    #[test]
    fn unimarc_export_writes_700_701_702_from_responsibility() {
        use z3950_rs::marc_rs::{BinaryReader, Encoding, MarcFormat};

        let mut biblio = Biblio::from(MarcRecord::default());
        biblio.marc_record = None;
        biblio.authors = vec![
            author("Illus", Some(Responsibility::Secondary)),
            author("First", Some(Responsibility::Primary)),
            author("Second", Some(Responsibility::Primary)),
            author("Legacy", None),
        ];
        let record = MarcRecord::from(&biblio);
        let unimarc = MarcFormat::Unimarc(Encoding::Utf8);
        let raw = unimarc.to_raw(&record).unwrap();

        let view = BinaryReader::new(raw.data()).next().unwrap().unwrap();
        let read_back = Biblio::from(unimarc.to_record(view.as_raw()).unwrap());
        assert_eq!(
            responsibilities(&read_back),
            vec![
                ("First".into(), Some(Responsibility::Primary)),
                ("Second".into(), Some(Responsibility::Alternative)),
                ("Legacy".into(), Some(Responsibility::Alternative)),
                ("Illus".into(), Some(Responsibility::Secondary)),
            ]
        );
    }

    #[test]
    fn export_without_responsibility_keeps_first_author_as_main_entry() {
        let mut biblio = Biblio::from(MarcRecord::default());
        biblio.marc_record = None;
        biblio.authors = vec![author("A", None), author("B", None)];
        let record = MarcRecord::from(&biblio);
        assert!(matches!(
            &record.responsibility.main_entry,
            Some(Agent::Person(p)) if p.name == "A"
        ));
        assert_eq!(record.responsibility.added_entries.len(), 1);
    }

    fn record_with_isbn_values(values: &[&str]) -> MarcRecord {
        let mut record = MarcRecord::default();
        for value in values {
            record.identification.isbn.push(MarcIsbn {
                value: (*value).to_string(),
                qualifying: None,
            });
        }
        record
    }

    #[test]
    fn repeated_isbn_fields_are_not_glued_into_one_value() {
        let record = record_with_isbn_values(&["9782070408504", "9780306406157"]);
        let biblio = Biblio::from(record);
        assert_eq!(
            biblio.isbn.as_ref().map(Isbn::as_str),
            Some("9782070408504")
        );
    }

    #[test]
    fn a_glued_isbn_value_keeps_only_the_first_isbn() {
        let glued = [
            "9782070408504",
            "9780306406157",
            "9783161484100",
            "9781402894626",
            "9780131103627",
            "9780262033848",
            "9780596520687",
            "9781491950296",
            "9780201633610",
        ]
        .concat();
        let biblio = Biblio::from(record_with_isbn_values(&[glued.as_str()]));
        assert_eq!(
            biblio.isbn.as_ref().map(Isbn::as_str),
            Some("9782070408504")
        );
    }

    #[test]
    fn a_value_that_is_not_an_isbn_is_dropped_instead_of_stored() {
        let biblio = Biblio::from(record_with_isbn_values(&["12345"]));
        assert!(biblio.isbn.is_none());
    }

    #[test]
    fn a_qualifier_after_the_isbn_is_ignored() {
        let biblio = Biblio::from(record_with_isbn_values(&["2-07-040850-7 (br.)"]));
        assert_eq!(biblio.isbn.as_ref().map(Isbn::as_str), Some("2070408507"));
    }
}
