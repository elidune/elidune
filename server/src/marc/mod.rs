//! MARC record parsing and translation
//!
//! This module provides functionality to parse MARC21 and UNIMARC records
//! and translate them into the internal Item structure.

pub mod review;
pub mod translator;

pub use translator::{
    biblio_items_to_marc_items, marc_record_for_loan_export, marc_record_with_copies,
};

use serde::{Deserialize, Serialize};
use serde_with::serde_as;
use utoipa::ToSchema;
use z3950_rs::marc_rs::RecordValidationIssue;
pub use z3950_rs::marc_rs::{MarcFormat, Record as MarcRecord};

use crate::models::BiblioShort;

#[serde_as]
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MarcImportPreview {
    #[serde(flatten)]
    pub biblio: BiblioShort,
    pub validation_issues: Vec<RecordValidationIssue>,
}
