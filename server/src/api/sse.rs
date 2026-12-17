//! Server-Sent Events — real-time notifications for connected clients
//!
//! Clients subscribe with a valid JWT token. The server pushes events
//! (loan created, item returned, hold ready) as they happen.
//!
//! Architecture: a tokio broadcast channel is held in AppState. All handlers
//! that create/modify loans or holds publish to the channel. SSE
//! subscribers receive a filtered stream.

use axum::{
    extract::State,
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse,
    },
};
use tokio_stream::wrappers::BroadcastStream;
use tokio_stream::StreamExt;

use super::AuthenticatedUser;
use crate::models::user::{Rights, UserClaims};

pub use crate::models::dto::sse::SsePayload;

/// Whether `claims` may receive `payload`.
///
/// Staff with `loans_rights` read (loan events) or `holds_rights` read (hold and transit
/// events) see every event of that domain. Other accounts only see loan and hold events
/// about themselves. Unknown event types are staff-only.
fn visible_to(payload: &SsePayload, claims: &UserClaims) -> bool {
    let read = Rights::Read.rank();
    let staff = if payload.event.starts_with("loan.") {
        claims.rights.loans_rights.rank() >= read
    } else if payload.event.starts_with("hold.") || payload.event.starts_with("transit.") {
        claims.rights.holds_rights.rank() >= read
    } else {
        return claims.rights.loans_rights.rank() >= read
            && claims.rights.holds_rights.rank() >= read;
    };
    let own = !payload.event.starts_with("transit.")
        && payload.user_id.as_deref() == Some(claims.user_id.to_string().as_str());
    staff || own
}

/// Subscribe to real-time library events
///
/// Returns a Server-Sent Events stream. Auth via `Authorization: Bearer <token>` header.
/// Staff with read rights on loans / holds receive every event of that domain; other
/// accounts only receive loan and hold events about themselves.
///
/// **Event types published:**
/// - `loan.created` — a new loan was created
/// - `loan.returned` — an item was returned
/// - `loan.renewed` — a loan was renewed
/// - `hold.ready` — a hold is ready for pickup
/// - `transit.requested` / `transit.shipped` / `transit.received` / `transit.cancelled` — hold fulfillment movement
#[utoipa::path(
    get,
    path = "/events/stream",
    tag = "sse",
    security(("bearer_auth" = [])),
    responses(
        (
            status = 200,
            description = "Server-Sent Events stream (non-JSON). Each event `data` field is a JSON-encoded SsePayload; the HTTP body is `text/event-stream`, not `application/json`.",
            content_type = "text/event-stream",
            body = SsePayload
        ),
        (status = 401, description = "Not authenticated", body = crate::error::ErrorResponse)
    )
)]
pub async fn sse_stream(
    State(state): State<crate::AppState>,
    AuthenticatedUser(claims): AuthenticatedUser,
) -> impl IntoResponse {
    let rx = state.event_bus.subscribe();
    let stream = BroadcastStream::new(rx).filter_map(move |msg| {
        msg.ok()
            .filter(|payload| visible_to(payload, &claims))
            .map(|payload: SsePayload| {
                let data = serde_json::to_string(&payload).unwrap_or_default();
                Ok::<_, std::convert::Infallible>(
                    Event::default().event(payload.event.clone()).data(data),
                )
            })
    });

    Sse::new(stream).keep_alive(KeepAlive::default())
}

pub fn router() -> axum::Router<crate::AppState> {
    use axum::routing::get;
    axum::Router::new().route("/events/stream", get(sse_stream))
}

#[cfg(test)]
mod tests {
    use super::{visible_to, SsePayload};
    use crate::models::user::{AccountTypeSlug, Rights, UserClaims, UserRights};

    fn claims(user_id: i64, loans: Rights, holds: Rights) -> UserClaims {
        UserClaims {
            sub: "u".into(),
            user_id,
            account_type: AccountTypeSlug::Reader,
            rights: UserRights {
                loans_rights: loans,
                holds_rights: holds,
                ..UserRights::default()
            },
            exp: 0,
            iat: 0,
            token_version: 0,
            scope: None,
        }
    }

    fn event(name: &str, user_id: Option<i64>) -> SsePayload {
        SsePayload {
            event: name.into(),
            loan_id: Some("1".into()),
            user_id: user_id.map(|id| id.to_string()),
            item_id: Some("2".into()),
            hold_id: None,
            transit_id: None,
        }
    }

    #[test]
    fn patron_does_not_see_other_patrons_loans() {
        let patron = claims(7, Rights::Own, Rights::Own);
        assert!(!visible_to(&event("loan.created", Some(8)), &patron));
        assert!(!visible_to(&event("hold.ready", Some(8)), &patron));
    }

    #[test]
    fn patron_sees_own_events() {
        let patron = claims(7, Rights::Own, Rights::Own);
        assert!(visible_to(&event("loan.returned", Some(7)), &patron));
        assert!(visible_to(&event("hold.ready", Some(7)), &patron));
    }

    #[test]
    fn patron_does_not_see_transits_or_unknown_events() {
        let patron = claims(7, Rights::Own, Rights::Own);
        assert!(!visible_to(&event("transit.shipped", None), &patron));
        assert!(!visible_to(&event("something.new", Some(7)), &patron));
    }

    #[test]
    fn staff_with_read_rights_sees_everything_in_its_domain() {
        let staff = claims(1, Rights::Read, Rights::Read);
        assert!(visible_to(&event("loan.created", Some(8)), &staff));
        assert!(visible_to(&event("hold.ready", Some(8)), &staff));
        assert!(visible_to(&event("transit.received", None), &staff));
        let loans_only = claims(1, Rights::Write, Rights::None);
        assert!(!visible_to(&event("hold.ready", Some(8)), &loans_only));
    }
}
