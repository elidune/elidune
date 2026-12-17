//! Server-Sent Events payload types.

use serde::Serialize;
use utoipa::ToSchema;

/// JSON object placed in each SSE `data:` field (not the HTTP response body type).
///
/// Field names are currently snake_case on the wire (historical); other public
/// JSON APIs use camelCase. Aligning SSE keys is a separate contract change.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SsePayload {
    /// Event name (also used as the SSE `event:` field), e.g. `loan.created`.
    pub event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loan_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hold_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transit_id: Option<String>,
}
