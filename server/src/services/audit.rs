//! Audit log service for recording all mutations, auth events, and system events.
//!
//! Most events use a fire-and-forget insert so logging never blocks the caller.
//! Fine money movements and claims-returned resolution use [`AuditService::log_in_tx`]
//! so the audit row commits with the mutation. Sensitive fields are stripped from
//! payloads before insertion.

use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use axum::http::HeaderMap;
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;

use crate::{error::AppError, error::AppResult, repository::Repository};

const AUDIT_MESSAGE_MAX_BYTES: usize = 1000;

/// Outcome stored on each audit row (`audit_log.outcome`).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AuditOutcome {
    Success,
    Failure,
}

impl AuditOutcome {
    fn as_db_str(self) -> &'static str {
        match self {
            Self::Success => "success",
            Self::Failure => "failure",
        }
    }
}

/// HTTP / API error context for an audit row (failure rows populate error fields).
#[derive(Clone, Debug)]
pub struct AuditLogMeta {
    pub outcome: AuditOutcome,
    pub http_status: Option<i16>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

impl AuditLogMeta {
    pub fn success() -> Self {
        Self {
            outcome: AuditOutcome::Success,
            http_status: None,
            error_code: None,
            error_message: None,
        }
    }

    pub fn from_app_error(err: &AppError) -> Self {
        let (st, code, msg) = err.audit_http_fields();
        Self {
            outcome: AuditOutcome::Failure,
            http_status: Some(st as i16),
            error_code: Some(code.to_string()),
            error_message: Some(truncate_audit_message(msg)),
        }
    }

    /// Non-HTTP failures (background jobs, email transport) with a stable code.
    pub fn failure_background(error_code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            outcome: AuditOutcome::Failure,
            http_status: None,
            error_code: Some(error_code.into()),
            error_message: Some(truncate_audit_message(message.into())),
        }
    }
}

fn truncate_audit_message(mut s: String) -> String {
    if s.len() > AUDIT_MESSAGE_MAX_BYTES {
        s.truncate(AUDIT_MESSAGE_MAX_BYTES);
        s.push('…');
    }
    s
}

/// Known audit event type constants (use these instead of raw strings)
pub mod event {
    // Users
    pub const USER_CREATED: &str = "user.created";
    pub const USER_UPDATED: &str = "user.updated";
    pub const USER_DELETED: &str = "user.deleted";
    pub const USER_ACCOUNT_TYPE_CHANGED: &str = "user.account_type_changed";
    pub const USER_CARD_LOST: &str = "user.card_lost";
    pub const USER_CARD_REPLACED: &str = "user.card_replaced";
    pub const ACCOUNT_TYPE_CREATED: &str = "account_type.created";
    pub const ACCOUNT_TYPE_UPDATED: &str = "account_type.updated";
    pub const ACCOUNT_TYPE_DELETED: &str = "account_type.deleted";

    // Biblios
    pub const BIBLIO_CREATED: &str = "biblio.created";
    pub const BIBLIO_UPDATED: &str = "biblio.updated";
    pub const BIBLIO_DELETED: &str = "biblio.deleted";

    // Items
    pub const ITEM_CREATED: &str = "item.created";
    pub const ITEM_UPDATED: &str = "item.updated";
    pub const ITEM_DELETED: &str = "item.deleted";
    pub const ITEM_MARKED_LOST: &str = "item.marked_lost";
    pub const ITEM_MARKED_DAMAGED: &str = "item.marked_damaged";
    pub const ITEM_MARKED_MISSING: &str = "item.marked_missing";
    pub const ITEM_CLAIMED_RETURNED: &str = "item.claimed_returned";
    pub const ITEM_CLAIMS_RETURNED_RESOLVED: &str = "item.claims_returned_resolved";
    pub const ITEM_WEEDING_UPDATED: &str = "item.weeding_updated";
    pub const ITEM_WITHDRAWN: &str = "item.withdrawn";
    pub const ITEM_WITHDRAWALS_BATCH: &str = "item.withdrawals_batch";
    pub const ITEM_WITHDRAWAL_CANCELLED: &str = "item.withdrawal_cancelled";
    pub const ITEM_WITHDRAWALS_DISPOSED: &str = "item.withdrawals_disposed";
    pub const ITEM_WITHDRAWAL_COMPLETED: &str = "item.withdrawal_completed";
    pub const ITEM_MARKED_TO_SEARCH: &str = "item.marked_to_search";
    pub const ITEM_FOUND_ON_SHELF: &str = "item.found_on_shelf";
    /// Desk scan of a known copy that has no active loan (informational).
    pub const ITEM_NOT_ON_LOAN: &str = "item.not_on_loan";
    /// Barcode return refused because the copy is lost, damaged, missing, to-search, or withdrawn.
    pub const ITEM_RETURN_BLOCKED_STATUS: &str = "item.return_blocked_status";
    pub const ITEM_LOST_FOUND_SEEN: &str = "item.lost_found_seen";
    pub const ITEM_LOST_FOUND_RESOLVED: &str = "item.lost_found_resolved";
    pub const ITEM_LOST_FOUND_LEFT: &str = "item.lost_found_left";

    // Loans
    pub const LOAN_CREATED: &str = "loan.created";
    pub const LOAN_RETURNED: &str = "loan.returned";
    pub const LOAN_RENEWED: &str = "loan.renewed";
    pub const LOAN_FINE_THRESHOLD_OVERRIDDEN: &str = "loan.fine_threshold_overridden";
    /// Circulation override write checked out or renewed despite `subscription_expired`.
    pub const LOAN_SUBSCRIPTION_EXPIRED_OVERRIDDEN: &str = "loan.subscription_expired_overridden";
    /// Circulation override write checked out a copy held for another patron.
    /// The hold is not cancelled.
    pub const LOAN_HELD_FOR_OTHER_OVERRIDDEN: &str = "loan.held_for_other_overridden";
    /// Staff (`loans_rights` write) renewed despite `account_blocked`, `max_renewals`,
    /// or `renewal_too_early`. Expired subscriptions and fine overrides use their own events.
    pub const LOAN_RENEWAL_FORCED: &str = "loan.renewal_forced";

    // Sources
    pub const SITE_CREATED: &str = "site.created";
    pub const SITE_UPDATED: &str = "site.updated";
    pub const SITE_ARCHIVED: &str = "site.archived";
    pub const SITE_MERGED: &str = "site.merged";

    // Equipment
    pub const EQUIPMENT_CREATED: &str = "equipment.created";
    pub const EQUIPMENT_UPDATED: &str = "equipment.updated";
    pub const EQUIPMENT_DELETED: &str = "equipment.deleted";

    // Cultural events
    pub const EVENT_CREATED: &str = "event.created";
    pub const EVENT_UPDATED: &str = "event.updated";
    pub const EVENT_DELETED: &str = "event.deleted";
    pub const EVENT_ANNOUNCEMENT_SENT: &str = "event.announcement_sent";

    // Public types
    pub const PUBLIC_TYPE_CREATED: &str = "public_type.created";
    pub const PUBLIC_TYPE_UPDATED: &str = "public_type.updated";
    pub const PUBLIC_TYPE_DELETED: &str = "public_type.deleted";
    pub const PUBLIC_TYPE_LOAN_SETTINGS_UPDATED: &str = "public_type.loan_settings_updated";

    // Schedules
    pub const SCHEDULE_PERIOD_CREATED: &str = "schedule.period_created";
    pub const SCHEDULE_PERIOD_UPDATED: &str = "schedule.period_updated";
    pub const SCHEDULE_PERIOD_DELETED: &str = "schedule.period_deleted";
    pub const SCHEDULE_SLOT_CREATED: &str = "schedule.slot_created";
    pub const SCHEDULE_SLOT_DELETED: &str = "schedule.slot_deleted";
    pub const SCHEDULE_CLOSURE_CREATED: &str = "schedule.closure_created";
    pub const SCHEDULE_CLOSURE_DELETED: &str = "schedule.closure_deleted";

    // Visitor counts
    pub const VISITOR_COUNT_CREATED: &str = "visitor_count.created";
    pub const VISITOR_COUNT_DELETED: &str = "visitor_count.deleted";

    // Settings
    pub const SETTINGS_UPDATED: &str = "settings.updated";
    /// One-time initial library setup (first admin, library info, optional email override)
    pub const FIRST_SETUP_COMPLETED: &str = "system.first_setup_completed";

    // Library info
    pub const LIBRARY_INFO_UPDATED: &str = "library_info.updated";

    // Email
    pub const EMAIL_OVERDUE_REMINDER_QUEUED: &str = "email.overdue_reminder_queued";
    pub const EMAIL_OVERDUE_REMINDER_SENT: &str = "email.overdue_reminder_sent";
    pub const EMAIL_2FA_CODE_SENT: &str = "email.2fa_code_sent";
    pub const EMAIL_RECOVERY_CODE_SENT: &str = "email.recovery_code_sent";
    pub const EMAIL_PASSWORD_RESET_SENT: &str = "email.password_reset_sent";
    pub const EMAIL_TEST_SENT: &str = "email.test_sent";
    pub const EMAIL_TEMPLATE_UPDATED: &str = "email_template.updated";
    pub const EMAIL_HOLD_READY_SENT: &str = "email.hold_ready_sent";
    pub const EMAIL_INVENTORY_LOAN_CLOSED: &str = "email.inventory_loan_closed";

    // Auth
    pub const AUTH_LOGIN_SUCCESS: &str = "auth.login_success";
    pub const AUTH_LOGIN_FAILED: &str = "auth.login_failed";
    pub const AUTH_2FA_VERIFIED: &str = "auth.2fa_verified";
    pub const AUTH_2FA_FAILED: &str = "auth.2fa_failed";
    pub const AUTH_PASSWORD_RESET_REQUESTED: &str = "auth.password_reset_requested";
    pub const AUTH_PASSWORD_CHANGED: &str = "auth.password_changed";
    pub const AUTH_2FA_ENABLED: &str = "auth.2fa_enabled";
    pub const AUTH_2FA_DISABLED: &str = "auth.2fa_disabled";
    pub const AUTH_RATE_LIMIT_CLEARED: &str = "auth.rate_limit_cleared";

    // Config
    pub const CONFIG_SECTION_UPDATED: &str = "config.section_updated";
    pub const CONFIG_SECTION_RESET: &str = "config.section_reset";

    // Import
    pub const IMPORT_MARC_BATCH: &str = "import.marc_batch";
    pub const IMPORT_MARC_UPLOAD: &str = "import.marc_upload";
    pub const IMPORT_Z3950_RECORD: &str = "import.z3950_record";

    // Holds
    pub const HOLD_CREATED: &str = "hold.created";
    pub const HOLD_CANCELLED: &str = "hold.cancelled";
    pub const HOLD_FULFILLED: &str = "hold.fulfilled";
    pub const HOLD_READY: &str = "hold.ready";
    pub const HOLD_EXPIRED: &str = "hold.expired";
    pub const HOLD_MAX_OVERRIDDEN: &str = "hold.max_overridden";
    pub const HOLD_POLICY_UPDATED: &str = "hold.policy_updated";
    pub const TRANSIT_REQUESTED: &str = "transit.requested";
    pub const TRANSIT_SHIPPED: &str = "transit.shipped";
    pub const TRANSIT_RECEIVED: &str = "transit.received";
    pub const TRANSIT_CANCELLED: &str = "transit.cancelled";

    // Fines
    pub const FINE_CREATED: &str = "fine.created";
    pub const FINE_ACCRUED: &str = "fine.accrued";
    pub const FINE_PAID: &str = "fine.paid";
    pub const FINE_WAIVED: &str = "fine.waived";
    pub const FINE_CANCELLED: &str = "fine.cancelled";
    pub const FINE_REFUNDED: &str = "fine.refunded";
    pub const FINE_RULE_UPDATED: &str = "fine_rule.updated";
    pub const FINE_POLICY_UPDATED: &str = "fine.policy_updated";

    // Acquisitions
    pub const VENDOR_CREATED: &str = "vendor.created";
    pub const VENDOR_UPDATED: &str = "vendor.updated";
    pub const VENDOR_ARCHIVED: &str = "vendor.archived";
    pub const FUND_CREATED: &str = "fund.created";
    pub const FUND_UPDATED: &str = "fund.updated";
    pub const PURCHASE_ORDER_CREATED: &str = "purchase_order.created";
    pub const PURCHASE_ORDER_UPDATED: &str = "purchase_order.updated";
    pub const PURCHASE_ORDER_SUBMITTED: &str = "purchase_order.submitted";
    pub const PURCHASE_ORDER_CANCELLED: &str = "purchase_order.cancelled";
    pub const PURCHASE_ORDER_RECEIVED: &str = "purchase_order.received";
    pub const PURCHASE_ORDER_LINE_ADDED: &str = "purchase_order.line_added";
    pub const PURCHASE_ORDER_LINE_UPDATED: &str = "purchase_order.line_updated";
    pub const PURCHASE_ORDER_LINE_REMOVED: &str = "purchase_order.line_removed";
    pub const PURCHASE_SUGGESTION_CREATED: &str = "purchase_suggestion.created";
    pub const PURCHASE_SUGGESTION_ACCEPTED: &str = "purchase_suggestion.accepted";
    pub const PURCHASE_SUGGESTION_REFUSED: &str = "purchase_suggestion.refused";

    // Serials
    pub const SERIAL_FREQUENCY_CREATED: &str = "serial_frequency.created";
    pub const SERIAL_FREQUENCY_UPDATED: &str = "serial_frequency.updated";
    pub const SERIAL_FREQUENCY_DELETED: &str = "serial_frequency.deleted";
    pub const SERIAL_NUMBERING_PATTERN_CREATED: &str = "serial_numbering_pattern.created";
    pub const SERIAL_NUMBERING_PATTERN_UPDATED: &str = "serial_numbering_pattern.updated";
    pub const SERIAL_NUMBERING_PATTERN_DELETED: &str = "serial_numbering_pattern.deleted";
    pub const SERIAL_SUBSCRIPTION_CREATED: &str = "serial_subscription.created";
    pub const SERIAL_SUBSCRIPTION_UPDATED: &str = "serial_subscription.updated";
    pub const SERIAL_SUBSCRIPTION_DELETED: &str = "serial_subscription.deleted";
    pub const SERIAL_SUBSCRIPTION_ISSUES_GENERATED: &str = "serial_subscription.issues_generated";
    pub const SERIAL_ISSUE_RECEIVED: &str = "serial_issue.received";
    pub const SERIAL_ISSUE_STATUS_CHANGED: &str = "serial_issue.status_changed";
    pub const SERIAL_ISSUE_SUPPLEMENT_CREATED: &str = "serial_issue.supplement_created";
    pub const SERIAL_ISSUES_MARKED_LATE: &str = "serial_issue.marked_late";

    // Collections
    pub const COLLECTION_CREATED: &str = "collection.created";
    pub const COLLECTION_UPDATED: &str = "collection.updated";
    pub const COLLECTION_DELETED: &str = "collection.deleted";

    // Incoming deposits (copies lent to us)
    pub const LENDER_CREATED: &str = "lender.created";
    pub const LENDER_UPDATED: &str = "lender.updated";
    pub const LENDER_ARCHIVED: &str = "lender.archived";
    pub const DEPOSIT_BATCH_CREATED: &str = "deposit_batch.created";
    pub const DEPOSIT_BATCH_UPDATED: &str = "deposit_batch.updated";
    pub const DEPOSIT_BATCH_RETURN_STARTED: &str = "deposit_batch.return_started";
    pub const DEPOSIT_BATCH_RETURN_CANCELLED: &str = "deposit_batch.return_cancelled";
    pub const DEPOSIT_BATCH_SCANNED_OUT: &str = "deposit_batch.scanned_out";
    pub const DEPOSIT_BATCH_CLOSED: &str = "deposit_batch.closed";
    /// One historical copy moved onto a deposit batch by the `reclassify-deposits` script.
    /// `user_id` is null. Payload `actorType` is `script` and includes `lenderId`, `batchId`,
    /// `oldSiteId`, and `newSiteId`.
    pub const DEPOSIT_BATCH_RECLASSIFIED: &str = "deposit_batch_reclassified";
    /// Loss or damage of a deposit copy. Payload includes `lenderId` so the lender can be notified.
    pub const DEPOSIT_ITEM_LOST: &str = "deposit_item_lost";
    /// Deposit MARC import re-attached a returned archived copy to a new batch.
    pub const DEPOSIT_ITEM_REACTIVATED: &str = "deposit_item_reactivated";
    /// Staff recorded that the lender was told about one lost or damaged deposit copy.
    ///
    /// Payload includes `lenderId` and `itemId`. A second notice for the same copy
    /// is refused (`deposit_loss_already_notified`) and does not write this event again.
    pub const DEPOSIT_LOSS_NOTIFIED: &str = "deposit_loss_notified";

    // Series
    pub const SERIES_CREATED: &str = "series.created";
    pub const SERIES_UPDATED: &str = "series.updated";
    pub const SERIES_DELETED: &str = "series.deleted";

    // Search
    pub const ADMIN_REINDEX_SEARCH: &str = "admin.reindex_search";
    pub const SEARCH_INDEX_SYNC_FAILED: &str = "search.index_sync_failed";

    // Inventory
    pub const INVENTORY_SESSION_CREATED: &str = "inventory.session_created";
    pub const INVENTORY_SESSION_CLOSED: &str = "inventory.session_closed";
    pub const INVENTORY_SESSION_CONSOLIDATED: &str = "inventory.session_consolidated";

    // Maintenance
    pub const MAINTENANCE_RUN: &str = "maintenance.run";
    pub const MAINTENANCE_DATABASE_DUMP: &str = "maintenance.database_dump";
    pub const MAINTENANCE_DATABASE_RESTORE: &str = "maintenance.database_restore";

    // System
    pub const SYSTEM_STARTUP: &str = "system.startup";
    pub const SYSTEM_REMINDERS_BATCH_COMPLETED: &str = "system.reminders_batch_completed";
    pub const SYSTEM_FINES_ACCRUAL_BATCH_COMPLETED: &str = "system.fines_accrual_batch_completed";
    pub const SYSTEM_HOLD_EXPIRY_BATCH_COMPLETED: &str = "system.hold_expiry_batch_completed";
    pub const SYSTEM_AUDIT_CLEANUP: &str = "system.audit_cleanup";
    pub const SYSTEM_PRIVACY_AUTO_ERASURE: &str = "system.privacy_auto_erasure";
    pub const SYSTEM_TASK_COMPLETED: &str = "system.task_completed";
    pub const SYSTEM_TASK_FAILED: &str = "system.task_failed";
}

pub use crate::models::audit::{AuditLogEntry, AuditLogPage, AuditQueryParams};

#[derive(Clone)]
pub struct AuditService {
    repository: Repository,
    /// Next [`Self::log_in_tx`] insert uses an outcome the check constraint rejects.
    fail_next_tx_insert: Arc<AtomicBool>,
}

impl AuditService {
    pub fn new(repository: Repository) -> Self {
        Self {
            repository,
            fail_next_tx_insert: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Fail the next transactional audit insert inside the database.
    ///
    /// The insert violates `audit_log_outcome_check`, so the caller's
    /// transaction rolls back. Shared by every clone of this service.
    #[doc(hidden)]
    pub fn fail_next_transactional_insert(&self) {
        self.fail_next_tx_insert.store(true, Ordering::SeqCst);
    }

    /// Fire-and-forget audit log insertion. Never blocks the caller.
    /// Payload is JSON-serialized on the caller stack, then sensitive fields are stripped before insert.
    #[allow(clippy::too_many_arguments)]
    pub fn log<P: Serialize>(
        &self,
        event_type: &'static str,
        user_id: Option<i64>,
        entity_type: Option<&'static str>,
        entity_id: Option<i64>,
        ip_address: Option<String>,
        payload: Option<P>,
        meta: AuditLogMeta,
    ) {
        let repository = self.repository.clone();
        let event_type = event_type.to_string();
        let entity_type: Option<String> = entity_type.map(|s| s.to_string());
        let payload = audit_payload(&event_type, payload);

        let outcome_db = meta.outcome.as_db_str().to_string();
        let http_st = meta.http_status;
        let err_code = meta.error_code.clone();
        let err_msg = meta.error_message.clone();

        trace_audit(&event_type, &outcome_db, http_st, err_code.as_deref());

        tokio::spawn(async move {
            let result = repository
                .audit_insert(
                    &event_type,
                    user_id,
                    entity_type.as_deref(),
                    entity_id,
                    ip_address.as_deref(),
                    payload,
                    &outcome_db,
                    http_st,
                    err_code.as_deref(),
                    err_msg.as_deref(),
                )
                .await;

            if let Err(e) = result {
                tracing::warn!("Failed to write audit log entry '{}': {}", event_type, e);
            }
        });
    }

    /// Insert an audit row on `tx`. An insert error is returned so the caller
    /// can roll the surrounding mutation back.
    #[allow(clippy::too_many_arguments)]
    pub async fn log_in_tx<P: Serialize>(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        event_type: &'static str,
        user_id: Option<i64>,
        entity_type: Option<&'static str>,
        entity_id: Option<i64>,
        ip_address: Option<String>,
        payload: Option<P>,
        meta: AuditLogMeta,
    ) -> AppResult<()> {
        let event_type = event_type.to_string();
        let entity_type: Option<String> = entity_type.map(|s| s.to_string());
        let payload = audit_payload(&event_type, payload);
        let mut outcome_db = meta.outcome.as_db_str().to_string();
        if self.fail_next_tx_insert.swap(false, Ordering::SeqCst) {
            // Rejected by audit_log_outcome_check. The statement aborts `tx`.
            outcome_db = "forced-failure".to_string();
        }
        let http_st = meta.http_status;
        let err_code = meta.error_code.clone();
        let err_msg = meta.error_message.clone();

        trace_audit(&event_type, &outcome_db, http_st, err_code.as_deref());

        Repository::audit_insert_tx(
            tx,
            &event_type,
            user_id,
            entity_type.as_deref(),
            entity_id,
            ip_address.as_deref(),
            payload,
            &outcome_db,
            http_st,
            err_code.as_deref(),
            err_msg.as_deref(),
        )
        .await?;
        Ok(())
    }

    /// Query audit log entries with filters and pagination.
    #[tracing::instrument(skip(self), err)]
    pub async fn query(&self, params: AuditQueryParams) -> AppResult<AuditLogPage> {
        self.repository.audit_query_page(params).await
    }

    /// Export audit log entries for a date range (unbounded, for CSV/JSON export).
    #[tracing::instrument(skip(self), err)]
    pub async fn export(
        &self,
        from_date: Option<DateTime<Utc>>,
        to_date: Option<DateTime<Utc>>,
        event_type: Option<&str>,
    ) -> AppResult<Vec<AuditLogEntry>> {
        self.repository
            .audit_export(from_date, to_date, event_type)
            .await
    }

    /// Delete audit log entries older than `retention_days` days.
    /// Returns the number of deleted rows.
    #[tracing::instrument(skip(self), err)]
    pub async fn cleanup(&self, retention_days: u32) -> AppResult<u64> {
        self.repository.audit_cleanup(retention_days).await
    }
}

fn audit_payload<P: Serialize>(event_type: &str, payload: Option<P>) -> Option<Value> {
    payload.and_then(|p| match serde_json::to_value(p) {
        Ok(v) => Some(mask_sensitive_fields(v)),
        Err(e) => {
            tracing::warn!(
                "audit log payload serialization failed for '{}': {}",
                event_type,
                e
            );
            None
        }
    })
}

fn trace_audit(
    event_type: &str,
    outcome: &str,
    http_status: Option<i16>,
    error_code: Option<&str>,
) {
    tracing::info!(
        target: "audit",
        event_type = %event_type,
        outcome = %outcome,
        http_status = http_status,
        error_code = error_code,
        "audit event"
    );
}

/// Redact sensitive values in a JSONB payload before storing, at any depth
/// (objects, arrays and tuple payloads such as `[id, body]`).
pub fn mask_sensitive_fields(value: Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(key, v)| {
                    let v = if is_sensitive_key(&key) {
                        Value::String("[redacted]".to_string())
                    } else {
                        mask_sensitive_fields(v)
                    };
                    (key, v)
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.into_iter().map(mask_sensitive_fields).collect()),
        other => other,
    }
}

/// Case- and separator-insensitive match (`newPassword`, `new_password`, `smtp-password`).
fn is_sensitive_key(key: &str) -> bool {
    const SUFFIXES: &[&str] = &["password", "secret", "token", "database64"];
    const EXACT: &[&str] = &["recoverycodes", "recoverycodesused"];
    let normalized: String = key
        .chars()
        .filter(|c| *c != '_' && *c != '-')
        .flat_map(char::to_lowercase)
        .collect();
    EXACT.contains(&normalized.as_str())
        || SUFFIXES.iter().any(|suffix| normalized.ends_with(suffix))
}

/// X-Forwarded-For (first IP) → X-Real-IP → optional TCP peer address.
pub fn resolve_client_ip(headers: &HeaderMap, peer_addr: Option<SocketAddr>) -> Option<String> {
    extract_client_ip(headers).or_else(|| peer_addr.map(|a| a.ip().to_string()))
}

/// Extract client IP address from request headers, in priority order:
/// X-Forwarded-For (first IP) → X-Real-IP → None
pub fn extract_client_ip(headers: &HeaderMap) -> Option<String> {
    if let Some(xff) = headers.get("x-forwarded-for") {
        if let Ok(s) = xff.to_str() {
            if let Some(first) = s.split(',').next() {
                let ip = first.trim().to_string();
                if !ip.is_empty() {
                    return Some(ip);
                }
            }
        }
    }
    if let Some(xri) = headers.get("x-real-ip") {
        if let Ok(s) = xri.to_str() {
            let ip = s.trim().to_string();
            if !ip.is_empty() {
                return Some(ip);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::event;

    mod masking {
        use super::super::mask_sensitive_fields;
        use serde_json::json;

        const R: &str = "[redacted]";

        #[test]
        fn masks_object_inside_tuple_array() {
            let masked = mask_sensitive_fields(json!([42, { "login": "x", "password": "p" }]));
            assert_eq!(masked, json!([42, { "login": "x", "password": R }]));
        }

        #[test]
        fn masks_objects_nested_in_arrays_and_objects() {
            let masked = mask_sensitive_fields(json!({
                "items": [{ "a": [{ "smtpPassword": "p" }] }],
                "outer": { "inner": { "totp_secret": "s" } }
            }));
            assert_eq!(masked["items"][0]["a"][0]["smtpPassword"], R);
            assert_eq!(masked["outer"]["inner"]["totp_secret"], R);
        }

        #[test]
        fn masks_camel_and_snake_case_variants() {
            let masked = mask_sensitive_fields(json!({
                "newPassword": "a",
                "current_password": "b",
                "recoveryCodes": ["1"],
                "jwtSecret": "c",
                "challengeToken": "d",
                "logoDataBase64": "e"
            }));
            for key in [
                "newPassword",
                "current_password",
                "recoveryCodes",
                "jwtSecret",
                "challengeToken",
                "logoDataBase64",
            ] {
                assert_eq!(masked[key], R, "{key}");
            }
        }

        #[test]
        fn keeps_non_sensitive_fields() {
            let input =
                json!({ "login": "x", "tokenVersion": 3, "passwordChanged": true, "ids": [1, 2] });
            assert_eq!(mask_sensitive_fields(input.clone()), input);
        }
    }

    #[test]
    fn internal_audit_event_constants_have_expected_values() {
        assert_eq!(event::EMAIL_HOLD_READY_SENT, "email.hold_ready_sent");
        assert_eq!(event::HOLD_READY, "hold.ready");
        assert_eq!(event::TRANSIT_SHIPPED, "transit.shipped");
        assert_eq!(event::TRANSIT_RECEIVED, "transit.received");
        assert_eq!(
            event::SYSTEM_HOLD_EXPIRY_BATCH_COMPLETED,
            "system.hold_expiry_batch_completed"
        );
        assert_eq!(event::IMPORT_MARC_UPLOAD, "import.marc_upload");
        assert_eq!(event::ADMIN_REINDEX_SEARCH, "admin.reindex_search");
        assert_eq!(event::SEARCH_INDEX_SYNC_FAILED, "search.index_sync_failed");
        assert_eq!(event::SYSTEM_TASK_COMPLETED, "system.task_completed");
        assert_eq!(event::COLLECTION_CREATED, "collection.created");
        assert_eq!(event::PURCHASE_ORDER_RECEIVED, "purchase_order.received");
        assert_eq!(event::VENDOR_CREATED, "vendor.created");
        assert_eq!(event::SERIAL_FREQUENCY_CREATED, "serial_frequency.created");
        assert_eq!(
            event::SERIAL_SUBSCRIPTION_CREATED,
            "serial_subscription.created"
        );
        assert_eq!(
            event::SERIAL_SUBSCRIPTION_ISSUES_GENERATED,
            "serial_subscription.issues_generated"
        );
        assert_eq!(event::SERIAL_ISSUE_RECEIVED, "serial_issue.received");
        assert_eq!(
            event::SERIAL_ISSUE_STATUS_CHANGED,
            "serial_issue.status_changed"
        );
        assert_eq!(
            event::SERIAL_ISSUE_SUPPLEMENT_CREATED,
            "serial_issue.supplement_created"
        );
        assert_eq!(event::SERIAL_ISSUES_MARKED_LATE, "serial_issue.marked_late");
        assert_eq!(event::FINE_RULE_UPDATED, "fine_rule.updated");
        assert_eq!(
            event::LOAN_FINE_THRESHOLD_OVERRIDDEN,
            "loan.fine_threshold_overridden"
        );
        assert_eq!(
            event::LOAN_SUBSCRIPTION_EXPIRED_OVERRIDDEN,
            "loan.subscription_expired_overridden"
        );
        assert_eq!(event::LOAN_RENEWAL_FORCED, "loan.renewal_forced");
        assert_eq!(
            event::LOAN_HELD_FOR_OTHER_OVERRIDDEN,
            "loan.held_for_other_overridden"
        );
        assert_eq!(event::FINE_ACCRUED, "fine.accrued");
        assert_eq!(
            event::SYSTEM_FINES_ACCRUAL_BATCH_COMPLETED,
            "system.fines_accrual_batch_completed"
        );
        assert_eq!(
            event::SYSTEM_PRIVACY_AUTO_ERASURE,
            "system.privacy_auto_erasure"
        );
        assert_eq!(
            event::DEPOSIT_BATCH_RECLASSIFIED,
            "deposit_batch_reclassified"
        );
    }
}
