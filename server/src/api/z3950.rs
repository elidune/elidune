//! Z39.50 catalog search endpoints

use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_with::{serde_as, DisplayFromStr};
use utoipa::ToSchema;

use crate::{
    error::AppResult,
    models::{
        biblio::Biblio,
        import_report::{FieldWarning, ImportReport},
        item::Item,
    },
    services::audit,
};

use super::{ApiJson, AuthenticatedUser, ClientIp};

/// Build the Z39.50 routes for this domain.
pub fn router() -> axum::Router<crate::AppState> {
    use axum::routing::{get, post};
    axum::Router::new()
        .route("/z3950/search", get(search))
        .route("/z3950/import", post(import_record))
        .route(
            "/z3950/servers",
            get(get_z3950_servers).put(update_z3950_servers),
        )
}

pub use crate::models::dto::z3950::{ImportItem, Z3950SearchQuery, Z3950ServerConfig};

/// Partial update of Z39.50 server list.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateZ3950ServersRequest {
    pub z3950_servers: Option<Vec<Z3950ServerConfig>>,
}

#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Z3950SearchResponse {
    /// Total results found
    pub total: i32,
    /// List of found bibliographic records
    pub biblios: Vec<Biblio>,
    /// Site server name
    pub source: String,
    /// Fields to check ("à vérifier") per record, keyed by the record `id` of `biblios`.
    /// Records with nothing to check are absent.
    pub field_warnings: std::collections::BTreeMap<String, Vec<FieldWarning>>,
}

/// Z39.50 import request
#[serde_as]
#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Z3950ImportRequest {
    /// Remote biblio ID to import
    #[serde_as(as = "DisplayFromStr")]
    #[schema(value_type = String)]
    pub biblio_id: i64,
    /// Physical items (copies) to create for the imported biblio
    pub items: Option<Vec<ImportItem>>,
    /// Set to the existing biblio ID to confirm replacement of a duplicate
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub confirm_replace_existing_id: Option<i64>,
}

impl From<ImportItem> for Item {
    fn from(s: ImportItem) -> Self {
        let borrowable = s
            .status
            .as_ref()
            .and_then(|st| st.parse::<i16>().ok())
            .map(|v| v == 98)
            .unwrap_or(true);
        let weeding_status = crate::models::item::WeedingStatus::OnShelf;
        let (availability, can_hold_item) = crate::models::item::ItemAvailability::local_pair(
            false,
            borrowable,
            None,
            weeding_status,
        );
        Item {
            id: None,
            biblio_id: None,
            site_id: s.site_id,
            barcode: s.barcode,
            lender_barcode: None,
            call_number: s.call_number,
            volume_designation: None,
            place: s.place,
            borrowable,
            circulation_status: None,
            weeding_status,
            weeding_reason: None,
            public_note: None,
            internal_note: s.notes,
            price: s.price.as_deref().and_then(|raw| {
                crate::models::fine::Cents::parse_euro_text(raw)
                    .ok()
                    .flatten()
            }),
            price_deferred: false,
            created_at: None,
            updated_at: None,
            archived_at: None,
            site_name: None,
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

/// Response body for Z39.50 import (biblio + dedup report)
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Z3950ImportResponse {
    /// The imported or updated bibliographic record
    pub biblio: Biblio,
    /// Deduplication report
    pub import_report: ImportReport,
}

/// Search remote catalogs via Z39.50
#[utoipa::path(
    get,
    path = "/z3950/search",
    tag = "z3950",
    security(("bearer_auth" = [])),
    params(
        ("isbn" = Option<String>, Query, description = "ISBN to search"),
        ("title" = Option<String>, Query, description = "Title to search"),
        ("author" = Option<String>, Query, description = "Author to search"),
        ("max_results" = Option<i32>, Query, description = "Max results (default: 50)")
    ),
    responses(
        (status = 200, description = "Search results. `fieldWarnings` lists, per record id, the fields to check (several ISBNs, several titles, missing or impossible date, no author, no language, series without volume number).", body = Z3950SearchResponse),
        (status = 502, description = "Z39.50 server error")
    )
)]
pub async fn search(
    State(state): State<crate::AppState>,
    AuthenticatedUser(claims): AuthenticatedUser,
    Query(query): Query<Z3950SearchQuery>,
) -> AppResult<Json<Z3950SearchResponse>> {
    claims.require_read_items()?;

    let outcome = state.services.z3950.search(&query).await?;

    Ok(Json(Z3950SearchResponse {
        total: outcome.total,
        biblios: outcome.biblios,
        source: outcome.source,
        field_warnings: outcome.field_warnings,
    }))
}

/// Import a record from Z39.50 search results into local catalog.
/// Applies ISBN deduplication automatically (merge/replace/confirm).
#[utoipa::path(
    post,
    path = "/z3950/import",
    tag = "z3950",
    security(("bearer_auth" = [])),
    request_body = Z3950ImportRequest,
    responses(
        (status = 201, description = "Record imported or merged. `importReport.fieldWarnings` lists the fields to check; the record keeps a single ISBN (the searched one, else the first).", body = Z3950ImportResponse),
        (status = 404, description = "Remote item not found"),
        (status = 409, description = "Duplicate ISBN requires confirmation", body = crate::models::import_report::DuplicateConfirmationRequired)
    )
)]
pub async fn import_record(
    State(state): State<crate::AppState>,
    AuthenticatedUser(claims): AuthenticatedUser,
    ClientIp(ip): ClientIp,
    ApiJson(request): ApiJson<Z3950ImportRequest>,
) -> AppResult<(StatusCode, Json<Z3950ImportResponse>)> {
    claims.require_write_items()?;

    match state
        .services
        .z3950
        .import_record(
            request.biblio_id,
            request.items,
            request.confirm_replace_existing_id,
        )
        .await
    {
        Ok((biblio, import_report)) => {
            state.services.audit.log(
                audit::event::IMPORT_Z3950_RECORD,
                Some(claims.user_id),
                Some("biblio"),
                biblio.id,
                ip.clone(),
                Some(serde_json::json!({
                    "cache_biblio_id": request.biblio_id,
                    "import_report": &import_report,
                    "biblio_id": biblio.id,
                })),
                audit::AuditLogMeta::success(),
            );
            Ok((
                StatusCode::CREATED,
                Json(Z3950ImportResponse {
                    biblio,
                    import_report,
                }),
            ))
        }
        Err(e) => {
            state.services.audit.log(
                audit::event::IMPORT_Z3950_RECORD,
                Some(claims.user_id),
                Some("biblio"),
                Some(request.biblio_id),
                ip,
                Some(serde_json::json!({
                    "cache_biblio_id": request.biblio_id,
                })),
                audit::AuditLogMeta::from_app_error(&e),
            );
            Err(e)
        }
    }
}

/// List Z39.50 server definitions (staff).
#[utoipa::path(
    get,
    path = "/z3950/servers",
    tag = "z3950",
    security(("bearer_auth" = [])),
    responses(
        (status = 200, description = "Z39.50 servers", body = Vec<Z3950ServerConfig>),
        (status = 403, description = "Insufficient permissions")
    )
)]
pub async fn get_z3950_servers(
    State(state): State<crate::AppState>,
    AuthenticatedUser(claims): AuthenticatedUser,
) -> AppResult<Json<Vec<Z3950ServerConfig>>> {
    claims.require_read_settings()?;
    let include_login = claims.require_write_settings().is_ok();
    let rows = state
        .services
        .z3950
        .get_servers_for_settings(include_login)
        .await?;
    Ok(Json(rows))
}

/// Update Z39.50 server definitions (staff).
#[utoipa::path(
    put,
    path = "/z3950/servers",
    tag = "z3950",
    security(("bearer_auth" = [])),
    request_body = UpdateZ3950ServersRequest,
    responses(
        (status = 200, description = "Updated servers", body = Vec<Z3950ServerConfig>),
        (status = 403, description = "Insufficient permissions")
    )
)]
pub async fn update_z3950_servers(
    State(state): State<crate::AppState>,
    AuthenticatedUser(claims): AuthenticatedUser,
    ClientIp(ip): ClientIp,
    Json(body): Json<UpdateZ3950ServersRequest>,
) -> AppResult<Json<Vec<Z3950ServerConfig>>> {
    claims.require_write_settings()?;
    let Some(servers) = body.z3950_servers else {
        let rows = state.services.z3950.get_servers_for_settings(true).await?;
        return Ok(Json(rows));
    };
    let rows = state
        .services
        .z3950
        .update_servers_for_settings(servers)
        .await?;

    state.services.audit.log(
        audit::event::SETTINGS_UPDATED,
        Some(claims.user_id),
        None,
        None,
        ip,
        Some(serde_json::json!({ "scope": "z3950", "z3950Servers": rows })),
        audit::AuditLogMeta::success(),
    );

    Ok(Json(rows))
}
