//! Z39.50 DTOs shared by API and services.

use serde::{Deserialize, Serialize};
use serde_with::{serde_as, DisplayFromStr};
use utoipa::{IntoParams, ToSchema};

use crate::models::PlaintextPassword;

fn default_z3950_encoding() -> String {
    "utf-8".to_string()
}

#[serde_as]
#[derive(Debug, Serialize, Deserialize, ToSchema, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Z3950ServerConfig {
    #[serde_as(as = "DisplayFromStr")]
    #[schema(value_type = String)]
    pub id: i64,
    pub name: String,
    pub address: String,
    pub port: i32,
    pub database: Option<String>,
    pub format: Option<String>,
    /// Hidden from accounts without `settings_rights` write.
    pub login: Option<String>,
    /// Write-only. Never returned; omit it (or send an empty string) to keep the stored one.
    #[serde(default, skip_serializing)]
    #[schema(value_type = Option<String>, write_only)]
    pub password: Option<PlaintextPassword>,
    /// Write-only. When true, the stored password is removed.
    #[serde(default, skip_serializing)]
    #[schema(write_only)]
    pub clear_password: bool,
    /// Read-only. A password is stored for this server.
    #[serde(default)]
    #[schema(read_only)]
    pub has_password: bool,
    #[serde(default = "default_z3950_encoding")]
    pub encoding: String,
    pub is_active: bool,
}

#[serde_as]
#[derive(Deserialize, IntoParams, ToSchema, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Z3950SearchQuery {
    pub query: String,
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub server_id: Option<i64>,
    pub max_results: Option<i32>,
}

#[serde_as]
#[derive(Debug, Deserialize, ToSchema, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImportItem {
    pub barcode: Option<String>,
    pub call_number: Option<String>,
    pub status: Option<String>,
    pub place: Option<i16>,
    /// Staff import text. Stored on the copy as `internalNote`, not `publicNote`.
    pub notes: Option<String>,
    pub price: Option<String>,
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub site_id: Option<i64>,
}
