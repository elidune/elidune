//! User model and related types

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_with::{serde_as, DisplayFromStr};
use sqlx::{Decode, Encode, FromRow, Postgres, Type};
use utoipa::{IntoParams, ToSchema};
use validator::Validate;

use super::secret::PlaintextPassword;
use super::{Language, Sex};
use crate::error::AppError;

/// User rights levels (DB single-letter codes; holds domain also uses `o` = own).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[derive(Default)]
pub enum Rights {
    #[serde(alias = "None")]
    #[default]
    None,
    #[serde(alias = "Own")]
    Own,
    #[serde(alias = "Read")]
    Read,
    #[serde(alias = "Write")]
    Write,
}

impl Rights {
    /// Ordering for `>= Read` / `>= Write` style checks (`Own` is below `Read`).
    #[must_use]
    pub fn rank(self) -> u8 {
        match self {
            Rights::None => 0,
            Rights::Own => 1,
            Rights::Read => 2,
            Rights::Write => 3,
        }
    }
}

impl From<char> for Rights {
    fn from(c: char) -> Self {
        match c.to_ascii_lowercase() {
            'o' => Rights::Own,
            'r' => Rights::Read,
            'w' => Rights::Write,
            _ => Rights::None,
        }
    }
}

impl From<Option<String>> for Rights {
    fn from(s: Option<String>) -> Self {
        s.and_then(|s| s.chars().next())
            .map(Rights::from)
            .unwrap_or(Rights::None)
    }
}

/// Account type code. Built-in codes stay distinct variants. Any other
/// non-empty code is a custom type stored in `account_types`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountTypeSlug {
    Guest,
    Reader,
    Librarian,
    Admin,
    Group,
    Custom(String),
}

impl AccountTypeSlug {
    pub fn as_str(&self) -> &str {
        match self {
            AccountTypeSlug::Guest => "guest",
            AccountTypeSlug::Reader => "reader",
            AccountTypeSlug::Librarian => "librarian",
            AccountTypeSlug::Admin => "admin",
            AccountTypeSlug::Group => "group",
            AccountTypeSlug::Custom(code) => code.as_str(),
        }
    }

    /// This account type is a reader, so `public_type` is derived from the birth date.
    ///
    /// The criterion is the built-in account-type code `reader`, the same row the daily
    /// cleanup selects with `account_type = 'reader'`. Custom codes are not readers.
    /// Rights are not consulted: `users_rights` decides who may edit a record, not who
    /// receives an age-derived public type.
    #[must_use]
    pub fn derives_public_type_from_birthdate(&self) -> bool {
        matches!(self, Self::Reader)
    }
}

impl std::fmt::Display for AccountTypeSlug {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl std::str::FromStr for AccountTypeSlug {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let normalized = s.trim().to_ascii_lowercase();
        if normalized.is_empty() {
            return Err(format!("Invalid account type slug: {s}"));
        }
        match normalized.as_str() {
            "guest" => Ok(AccountTypeSlug::Guest),
            "reader" => Ok(AccountTypeSlug::Reader),
            "librarian" => Ok(AccountTypeSlug::Librarian),
            "admin" => Ok(AccountTypeSlug::Admin),
            "group" => Ok(AccountTypeSlug::Group),
            _ => Ok(AccountTypeSlug::Custom(normalized)),
        }
    }
}

impl Serialize for AccountTypeSlug {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for AccountTypeSlug {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        value.parse().map_err(serde::de::Error::custom)
    }
}

impl<'s> ToSchema<'s> for AccountTypeSlug {
    fn schema() -> (
        &'s str,
        utoipa::openapi::RefOr<utoipa::openapi::schema::Schema>,
    ) {
        (
            "AccountTypeSlug",
            utoipa::openapi::ObjectBuilder::new()
                .schema_type(utoipa::openapi::SchemaType::String)
                .description(Some("Account type code. Built-in codes are guest, reader, librarian, admin, and group. Other codes are custom types."))
                .into(),
        )
    }
}

impl From<String> for AccountTypeSlug {
    fn from(s: String) -> Self {
        s.parse().unwrap_or(AccountTypeSlug::Guest)
    }
}

impl From<&str> for AccountTypeSlug {
    fn from(s: &str) -> Self {
        s.parse().unwrap_or(AccountTypeSlug::Guest)
    }
}

impl From<AccountTypeSlug> for String {
    fn from(slug: AccountTypeSlug) -> Self {
        slug.as_str().to_string()
    }
}

// SQLx conversion for AccountTypeSlug
impl sqlx::Type<Postgres> for AccountTypeSlug {
    fn type_info() -> sqlx::postgres::PgTypeInfo {
        <String as sqlx::Type<Postgres>>::type_info()
    }
}

impl<'r> Decode<'r, Postgres> for AccountTypeSlug {
    fn decode(value: sqlx::postgres::PgValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        let s: String = Decode::<Postgres>::decode(value)?;
        s.parse().map_err(|e: String| e.into())
    }
}

impl Encode<'_, Postgres> for AccountTypeSlug {
    fn encode_by_ref(&self, buf: &mut sqlx::postgres::PgArgumentBuffer) -> sqlx::encode::IsNull {
        let s: String = self.as_str().to_string();
        <String as Encode<Postgres>>::encode(s, buf)
    }
}

/// Fee slug (string identifier)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(untagged)]
pub enum FeeSlug {
    /// Known fee types
    #[serde(rename = "free")]
    Free,
    #[serde(rename = "local")]
    Local,
    #[serde(rename = "foreigner")]
    Foreigner,
    /// Custom fee slug (for user-defined fees)
    Other(String),
}

impl FeeSlug {
    pub fn as_str(&self) -> &str {
        match self {
            FeeSlug::Free => "free",
            FeeSlug::Local => "local",
            FeeSlug::Foreigner => "foreigner",
            FeeSlug::Other(s) => s.as_str(),
        }
    }
}

impl std::fmt::Display for FeeSlug {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl std::str::FromStr for FeeSlug {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "free" => Ok(FeeSlug::Free),
            "local" => Ok(FeeSlug::Local),
            "foreigner" => Ok(FeeSlug::Foreigner),
            other => Ok(FeeSlug::Other(other.to_string())),
        }
    }
}

impl From<String> for FeeSlug {
    fn from(s: String) -> Self {
        s.parse().unwrap_or(FeeSlug::Free)
    }
}

impl From<Option<String>> for FeeSlug {
    fn from(s: Option<String>) -> Self {
        s.map(|s| s.parse().unwrap_or(FeeSlug::Free))
            .unwrap_or(FeeSlug::Free)
    }
}

impl From<&str> for FeeSlug {
    fn from(s: &str) -> Self {
        s.parse().unwrap_or(FeeSlug::Free)
    }
}

impl From<FeeSlug> for Option<String> {
    fn from(slug: FeeSlug) -> Self {
        Some(slug.as_str().to_string())
    }
}

// Note: FeeSlug conversions are handled manually in repository code
// because SQLx doesn't support custom Decode/Encode for enums with Other(String) variant

/// User account status (persisted as camelCase strings in PostgreSQL: `active`, `blocked`, `deleted`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub enum UserStatus {
    Active,
    Blocked,
    Deleted,
}

impl UserStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            UserStatus::Active => "active",
            UserStatus::Blocked => "blocked",
            UserStatus::Deleted => "deleted",
        }
    }
}

impl std::fmt::Display for UserStatus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl std::str::FromStr for UserStatus {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "" | "active" => Ok(UserStatus::Active),
            "blocked" => Ok(UserStatus::Blocked),
            "deleted" => Ok(UserStatus::Deleted),
            _ => Err(format!("Invalid user status: {}", s)),
        }
    }
}

impl Type<Postgres> for UserStatus {
    fn type_info() -> sqlx::postgres::PgTypeInfo {
        <String as Type<Postgres>>::type_info()
    }

    fn compatible(ty: &sqlx::postgres::PgTypeInfo) -> bool {
        <String as Type<Postgres>>::compatible(ty)
    }
}

impl<'r> Decode<'r, Postgres> for UserStatus {
    fn decode(value: sqlx::postgres::PgValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        let s: String = Decode::<Postgres>::decode(value)?;
        s.parse().map_err(|e: String| e.into())
    }
}

impl Encode<'_, Postgres> for UserStatus {
    fn encode_by_ref(&self, buf: &mut sqlx::postgres::PgArgumentBuffer) -> sqlx::encode::IsNull {
        let s: String = self.as_str().to_string();
        <String as Encode<Postgres>>::encode(s, buf)
    }
}

/// Internal row structure for database queries (with String fields)
#[derive(Debug, Clone, FromRow)]
pub struct UserRow {
    id: i64,
    group_id: Option<i64>,
    barcode: Option<String>,
    login: Option<String>,
    password: Option<String>,
    firstname: Option<String>,
    lastname: Option<String>,
    email: Option<String>,
    addr_street: Option<String>,
    addr_zip_code: Option<i32>,
    addr_city: Option<String>,
    phone: Option<String>,
    birthdate: Option<NaiveDate>,
    created_at: Option<DateTime<Utc>>,
    update_at: Option<DateTime<Utc>>,
    expiry_at: Option<DateTime<Utc>>,
    account_type: String,
    fee: Option<String>,
    public_type: Option<i64>,
    notes: Option<String>,
    status: Option<UserStatus>,
    archived_at: Option<DateTime<Utc>>,
    language: Option<Language>,
    sex: Option<Sex>,
    staff_type: Option<i16>,
    hours_per_week: Option<f32>,
    staff_start_date: Option<chrono::NaiveDate>,
    staff_end_date: Option<chrono::NaiveDate>,
    two_factor_enabled: Option<bool>,
    two_factor_method: Option<String>,
    totp_secret: Option<String>,
    recovery_codes: Option<String>,
    recovery_codes_used: Option<String>,
    receive_reminders: Option<bool>,
    must_change_password: Option<bool>,
    token_version: i64,
    events_consent_at: Option<DateTime<Utc>>,
    events_consent_source: Option<String>,
    /// Last consent change. Kept on withdrawal for audit. Not part of the public read model.
    #[allow(dead_code)]
    events_consent_changed_at: Option<DateTime<Utc>>,
    /// When the one-time migration explanation was queued. Not part of the public read model.
    #[allow(dead_code)]
    events_consent_notice_at: Option<DateTime<Utc>>,
}

impl From<UserRow> for User {
    fn from(row: UserRow) -> Self {
        let birth_date_missing = AccountTypeSlug::from(row.account_type.as_str())
            .derives_public_type_from_birthdate()
            && row.birthdate.is_none();
        User {
            id: row.id,
            group_id: row.group_id,
            barcode: row.barcode,
            login: row.login,
            password: row.password,
            firstname: row.firstname,
            lastname: row.lastname,
            email: row.email,
            addr_street: row.addr_street,
            addr_zip_code: row.addr_zip_code,
            addr_city: row.addr_city,
            phone: row.phone,
            birthdate: row.birthdate,
            created_at: row.created_at,
            update_at: row.update_at,
            expiry_at: row.expiry_at,
            account_type: row.account_type.parse().unwrap_or(AccountTypeSlug::Guest),
            fee: row.fee.map(|f| f.parse().unwrap_or(FeeSlug::Free)),
            public_type: row.public_type,
            notes: row.notes,
            status: row.status,
            archived_at: row.archived_at,
            language: row.language,
            sex: row.sex,
            staff_type: row.staff_type,
            hours_per_week: row.hours_per_week.map(|v| v as f64),
            staff_start_date: row.staff_start_date.map(|d| d.to_string()),
            staff_end_date: row.staff_end_date.map(|d| d.to_string()),
            two_factor_enabled: row.two_factor_enabled,
            two_factor_method: row.two_factor_method,
            totp_secret: row.totp_secret,
            recovery_codes: row.recovery_codes,
            recovery_codes_used: row.recovery_codes_used,
            receive_reminders: row.receive_reminders.unwrap_or(true),
            must_change_password: row.must_change_password.unwrap_or(false),
            token_version: row.token_version,
            guardian_id: None,
            events_consent: row.events_consent_at.is_some(),
            events_consent_at: row.events_consent_at,
            events_consent_source: row
                .events_consent_source
                .as_deref()
                .and_then(EventsConsentSource::parse),
            birth_date_missing,
        }
    }
}

/// Who recorded an event-announcement consent change.
///
/// The client never sends this value. The route stamps it:
/// a future self-registration handler uses `registration`,
/// `POST /users` and `PUT /users/{id}` use `desk`,
/// `PUT /auth/profile` uses `profile`,
/// the migration backfill uses `migration`,
/// and `POST /events/unsubscribe` uses `unsubscribe`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub enum EventsConsentSource {
    #[serde(rename = "registration")]
    Registration,
    #[serde(rename = "desk")]
    Desk,
    #[serde(rename = "profile")]
    Profile,
    #[serde(rename = "migration")]
    Migration,
    #[serde(rename = "unsubscribe")]
    Unsubscribe,
}

impl EventsConsentSource {
    #[must_use]
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Registration => "registration",
            Self::Desk => "desk",
            Self::Profile => "profile",
            Self::Migration => "migration",
            Self::Unsubscribe => "unsubscribe",
        }
    }

    /// Parse the database CHECK values. Unknown strings are rejected.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "registration" => Some(Self::Registration),
            "desk" => Some(Self::Desk),
            "profile" => Some(Self::Profile),
            "migration" => Some(Self::Migration),
            "unsubscribe" => Some(Self::Unsubscribe),
            _ => None,
        }
    }
}

/// Full user model from database
#[serde_as]
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct User {
    #[serde_as(as = "DisplayFromStr")]
    #[schema(value_type = String)]
    pub id: i64,
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub group_id: Option<i64>,
    pub barcode: Option<String>,
    pub login: Option<String>,
    /// Hashed password (argon2)
    #[serde(skip_serializing)]
    pub password: Option<String>,
    pub firstname: Option<String>,
    pub lastname: Option<String>,
    pub email: Option<String>,
    pub addr_street: Option<String>,
    pub addr_zip_code: Option<i32>,
    pub addr_city: Option<String>,
    pub phone: Option<String>,
    /// ISO calendar date (`YYYY-MM-DD` in JSON).
    pub birthdate: Option<NaiveDate>,
    pub created_at: Option<DateTime<Utc>>,
    pub update_at: Option<DateTime<Utc>>,
    /// Membership / subscription expiry (UTC); borrowing may be denied after this date.
    pub expiry_at: Option<DateTime<Utc>>,
    pub account_type: AccountTypeSlug,
    pub fee: Option<FeeSlug>,
    /// Stored public type id. For a reader this is computed from `birthdate` and is read-only on input.
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub public_type: Option<i64>,
    /// `true` when this is a reader and `birthdate` is null. The stored public type is kept
    /// until a birth date is saved. The UI uses this to ask for the missing birth date.
    #[serde(default)]
    pub birth_date_missing: bool,
    pub notes: Option<String>,
    pub status: Option<UserStatus>,
    pub archived_at: Option<DateTime<Utc>>,
    /// User preferred language
    pub language: Option<Language>,
    /// Sex: `"m"` or `"f"` in JSON; null = unknown / not set.
    pub sex: Option<Sex>,
    /// Staff type (NULL=not staff, 0=employee, 1=volunteer)
    pub staff_type: Option<i16>,
    /// Contractual hours per week (for ETPT calculation)
    pub hours_per_week: Option<f64>,
    /// Staff start date (YYYY-MM-DD)
    pub staff_start_date: Option<String>,
    /// Staff end date (YYYY-MM-DD)
    pub staff_end_date: Option<String>,
    // 2FA fields
    pub two_factor_enabled: Option<bool>,
    pub two_factor_method: Option<String>,
    #[serde(skip_serializing)]
    pub totp_secret: Option<String>,
    #[serde(skip_serializing)]
    pub recovery_codes: Option<String>,
    #[serde(skip_serializing)]
    pub recovery_codes_used: Option<String>,
    /// Whether the user wants to receive overdue reminder emails
    pub receive_reminders: bool,
    /// When true, the user must change their password on next login
    pub must_change_password: bool,
    /// Incremented on password, role, or 2FA changes to revoke existing JWTs.
    #[serde(skip_serializing)]
    pub token_version: i64,
    /// Derived: `events_consent_at IS NOT NULL`. False for a child, whose consent is not stored.
    pub events_consent: bool,
    /// When the patron consented to event announcements. Null means no consent.
    pub events_consent_at: Option<DateTime<Utc>>,
    /// Route that recorded the latest consent change. Null when consent was never set.
    pub events_consent_source: Option<EventsConsentSource>,
    /// Linked legal guardian (`user_guardians.guardian_id`). Required when `publicType`
    /// is `child`. Stored as a patron-to-patron relation, not a `users` column.
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub guardian_id: Option<i64>,
}

impl User {
    pub fn is_active(&self) -> bool {
        self.status == Some(UserStatus::Active) && self.archived_at.is_none()
    }

    pub fn can_borrow(&self) -> bool {
        self.is_active() && self.account_type != AccountTypeSlug::Guest
    }
}

/// Internal row structure for UserShort queries
#[derive(Debug, Clone, FromRow)]
pub struct UserShortRow {
    id: i64,
    login: Option<String>,
    /// Set when the query selects `users.barcode` (staff user search, loan borrower).
    /// Queries that omit the column leave it empty.
    #[sqlx(default)]
    barcode: Option<String>,
    firstname: Option<String>,
    lastname: Option<String>,
    account_type: Option<String>,
    public_type: Option<i64>,
    nb_loans: Option<i64>,
    nb_late_loans: Option<i64>,
    status: Option<UserStatus>,
    created_at: Option<DateTime<Utc>>,
    expiry_at: Option<DateTime<Utc>>,
}

impl From<UserShortRow> for UserShort {
    fn from(row: UserShortRow) -> Self {
        UserShort {
            id: row.id,
            login: row.login,
            barcode: row.barcode,
            firstname: row.firstname,
            lastname: row.lastname,
            account_type: row
                .account_type
                .map(|s| s.parse().unwrap_or(AccountTypeSlug::Guest)),
            public_type: row.public_type,
            nb_loans: row.nb_loans,
            nb_late_loans: row.nb_late_loans,
            status: row.status,
            created_at: row.created_at,
            expiry_at: row.expiry_at,
        }
    }
}

/// Short user representation for lists
#[serde_as]
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserShort {
    #[serde_as(as = "DisplayFromStr")]
    #[schema(value_type = String)]
    pub id: i64,
    /// Carried for [`crate::models::catalog_view::UserShortStaff`]. Not part of this type's JSON.
    #[serde(skip)]
    pub login: Option<String>,
    /// Card number for the staff user list. Not part of this type's JSON.
    #[serde(skip)]
    pub barcode: Option<String>,
    pub firstname: Option<String>,
    pub lastname: Option<String>,
    pub account_type: Option<AccountTypeSlug>,
    pub public_type: Option<i64>,
    pub nb_loans: Option<i64>,
    pub nb_late_loans: Option<i64>,
    pub status: Option<UserStatus>,
    pub created_at: Option<DateTime<Utc>>,
    pub expiry_at: Option<DateTime<Utc>>,
}

/// User query parameters
#[derive(Debug, Deserialize, IntoParams, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserQuery {
    pub name: Option<String>,
    pub barcode: Option<String>,
    pub account_type: Option<AccountTypeSlug>,
    pub public_type: Option<i64>,
    /// When `true`, patrons whose subscription end date is strictly in the past.
    pub subscription_expired: Option<bool>,
    /// When `true`, patrons with at least one open loan past its due date.
    pub overdue_loans: Option<bool>,
    /// When `true`, patrons with a positive unpaid fine balance.
    pub unpaid_fines: Option<bool>,
    /// Sort column (default `name`: last name then first name).
    pub sort: Option<UserSort>,
    /// `asc` (default) or `desc`.
    pub direction: Option<super::ListDirection>,
    pub page: Option<i64>,
    pub per_page: Option<i64>,
}

/// Column used to sort `GET /users`.
#[derive(Debug, Clone, Copy, Deserialize, ToSchema, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UserSort {
    #[default]
    Name,
    Barcode,
    PublicType,
    Loans,
    LateLoans,
    ExpiryAt,
    CreatedAt,
}

impl UserQuery {
    /// `ORDER BY` expressions for the staff user list. The SQL is chosen from the query
    /// enums, never from raw input. `id` keeps the order stable across pages.
    #[must_use]
    pub fn order_sql(&self) -> String {
        let dir = self.direction.unwrap_or_default().sql();
        let tiebreak = "lower(u.lastname), lower(u.firstname), u.id";
        match self.sort.unwrap_or_default() {
            UserSort::Name => {
                format!("lower(u.lastname) {dir}, lower(u.firstname) {dir}, u.id {dir}")
            }
            UserSort::Barcode => format!("u.barcode {dir} NULLS LAST, u.id {dir}"),
            UserSort::PublicType => format!("pt.label {dir} NULLS LAST, {tiebreak}"),
            UserSort::Loans => format!("nb_loans {dir}, {tiebreak}"),
            UserSort::LateLoans => format!("nb_late_loans {dir}, {tiebreak}"),
            UserSort::ExpiryAt => format!("u.expiry_at {dir} NULLS LAST, {tiebreak}"),
            UserSort::CreatedAt => format!("u.created_at {dir} NULLS LAST, u.id {dir}"),
        }
    }
}

/// `guardianId` on create/update payloads.
///
/// Distinguishes omit (no change on update) from JSON `null` (clear the link).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, ToSchema)]
pub enum GuardianIdPatch {
    /// Field omitted.
    #[default]
    Unspecified,
    /// Explicit `null` (or empty string): clear the guardian link.
    Clear,
    /// Set or replace with this patron id.
    Set(i64),
}

impl GuardianIdPatch {
    #[must_use]
    pub fn is_unspecified(&self) -> bool {
        matches!(self, Self::Unspecified)
    }

    #[must_use]
    pub fn as_id(&self) -> Option<i64> {
        match self {
            Self::Set(id) => Some(*id),
            Self::Unspecified | Self::Clear => None,
        }
    }
}

impl Serialize for GuardianIdPatch {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Unspecified | Self::Clear => serializer.serialize_none(),
            Self::Set(id) => serializer.serialize_str(&id.to_string()),
        }
    }
}

impl<'de> Deserialize<'de> for GuardianIdPatch {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Visitor;

        impl serde::de::Visitor<'_> for Visitor {
            type Value = GuardianIdPatch;

            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a patron id string, or null to clear")
            }

            fn visit_unit<E: serde::de::Error>(self) -> Result<Self::Value, E> {
                Ok(GuardianIdPatch::Clear)
            }

            fn visit_none<E: serde::de::Error>(self) -> Result<Self::Value, E> {
                Ok(GuardianIdPatch::Clear)
            }

            fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Self::Value, E> {
                let v = v.trim();
                if v.is_empty() {
                    return Ok(GuardianIdPatch::Clear);
                }
                v.parse::<i64>()
                    .map(GuardianIdPatch::Set)
                    .map_err(|_| E::custom("guardianId must be a patron id"))
            }

            fn visit_string<E: serde::de::Error>(self, v: String) -> Result<Self::Value, E> {
                self.visit_str(&v)
            }

            fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<Self::Value, E> {
                Ok(GuardianIdPatch::Set(v))
            }

            fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<Self::Value, E> {
                i64::try_from(v)
                    .map(GuardianIdPatch::Set)
                    .map_err(|_| E::custom("guardianId out of range"))
            }
        }

        deserializer.deserialize_any(Visitor)
    }
}

/// User create/update body. On create, the following fields are required:
/// `login`, `firstname`, `lastname`, `sex`, `addrCity`.
/// `birthdate` is required only for a reader (`AccountTypeSlug::derives_public_type_from_birthdate`).
/// Staff and other account types may omit it; their `publicType` is stored as sent.
/// `publicType` is required for every account type except `reader`.
/// For a reader it is ignored: the server computes it from `birthdate`.
#[serde_as]
#[derive(Debug, Clone, Default, Serialize, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserPayload {
    pub barcode: Option<String>,
    /// Login (username); required on create and on admin update
    pub login: Option<String>,
    #[schema(value_type = Option<String>)]
    pub password: Option<PlaintextPassword>,
    pub firstname: Option<String>,
    pub lastname: Option<String>,
    #[validate(email(message = "Invalid email format"))]
    pub email: Option<String>,
    pub addr_street: Option<String>,
    pub addr_zip_code: Option<i32>,
    pub addr_city: Option<String>,
    pub phone: Option<String>,
    /// ISO calendar date (`YYYY-MM-DD` in JSON).
    pub birthdate: Option<NaiveDate>,
    pub account_type: Option<AccountTypeSlug>,
    pub fee: Option<FeeSlug>,
    /// Ignored when `accountType` is `reader`. The server sets the public type from `birthdate`
    /// and the age bands. A client value is discarded and is not an error.
    /// Required on create for every other account type. On update, omit it to leave a non-reader unchanged.
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub public_type: Option<i64>,
    pub notes: Option<String>,
    #[serde_as(as = "Option<DisplayFromStr>")]
    #[schema(value_type = Option<String>)]
    pub group_id: Option<i64>,
    /// User status; for updates only (ignored on create)
    pub status: Option<UserStatus>,
    /// Sex: `"m"` or `"f"`; omit for no change on update.
    pub sex: Option<Sex>,
    /// Staff type (NULL=not staff, 0=employee, 1=volunteer)
    pub staff_type: Option<i16>,
    /// Contractual hours per week
    pub hours_per_week: Option<f64>,
    /// Staff start date (YYYY-MM-DD)
    pub staff_start_date: Option<String>,
    /// Staff end date (YYYY-MM-DD)
    pub staff_end_date: Option<String>,
    /// Membership / subscription expiry (UTC); borrowing may be denied after this date.
    pub expiry_at: Option<DateTime<Utc>>,
    /// Legal guardian patron id. Required on create when `publicType` is `child`.
    /// On update: omit to leave the link unchanged; send a new id to replace it;
    /// send `null` to clear (rejected with 400 while the resulting type is still `child`).
    #[serde(default, skip_serializing_if = "GuardianIdPatch::is_unspecified")]
    #[schema(value_type = Option<String>)]
    pub guardian_id: GuardianIdPatch,
    /// Event-announcement opt-in. Absent on create means no consent.
    /// On update, absent leaves the stored choice unchanged.
    /// `true` when already consented does not reset `eventsConsentAt`.
    /// `false` clears `eventsConsentAt`, keeps this route as `eventsConsentSource`,
    /// and refreshes the change timestamp.
    /// Ignored when the patron's public type is `child`: consent belongs to the guardian
    /// and is not stored on the child. Sending the field for a child does not fail the request.
    #[serde(default)]
    pub events_consent: Option<bool>,
    /// Preferred notice language, stored on create.
    ///
    /// Wire values match user read and update: `english`, `french`, `german`, `spanish`.
    /// Omit the field or send `null` to store no preference, so notices use the library
    /// language and then French. Any other value is rejected with HTTP 422.
    /// Update leaves the stored language unchanged.
    #[serde(default)]
    #[schema(value_type = Option<UserNoticeLanguage>)]
    pub language: Option<String>,
}

/// Patron notice language on the user wire (`english`, `french`, `german`, `spanish`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum UserNoticeLanguage {
    English,
    French,
    German,
    Spanish,
}

impl UserPayload {
    /// Validates required patron identity fields for admin create and full user update.
    pub fn validate_required_patron_fields(&self) -> Result<(), AppError> {
        let login = self
            .login
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if login.is_none() {
            return Err(AppError::Validation("login is required".into()));
        }

        let firstname = self
            .firstname
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if firstname.is_none() {
            return Err(AppError::Validation("firstname is required".into()));
        }

        let lastname = self
            .lastname
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if lastname.is_none() {
            return Err(AppError::Validation("lastname is required".into()));
        }

        if self.sex.is_none() {
            return Err(AppError::Validation("sex is required".into()));
        }

        let reader = self
            .account_type
            .as_ref()
            .is_some_and(AccountTypeSlug::derives_public_type_from_birthdate);
        // Readers are rejected earlier with 422 `birth_date_required`. Other account
        // types keep the previous create rules: birth date optional, public type required.
        if self.public_type.is_none() && !reader {
            return Err(AppError::Validation("publicType is required".into()));
        }

        let city = self
            .addr_city
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if city.is_none() {
            return Err(AppError::Validation("addrCity is required".into()));
        }

        Ok(())
    }
}

/// Update own profile request (for authenticated users)
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProfile {
    /// First name
    pub firstname: Option<String>,
    /// Last name
    pub lastname: Option<String>,
    /// Email address (must be unique)
    #[validate(email(message = "Invalid email format"))]
    pub email: Option<String>,
    /// Login/username (must be unique if provided)
    #[validate(length(min = 3, message = "Login must be at least 3 characters"))]
    pub login: Option<String>,
    /// Street address
    pub addr_street: Option<String>,
    /// Zip code
    pub addr_zip_code: Option<i32>,
    /// City
    pub addr_city: Option<String>,
    /// Phone number
    pub phone: Option<String>,
    /// Birth date (ISO `YYYY-MM-DD`).
    ///
    /// Self-service (`PUT /auth/profile`) may repeat the stored value. A different
    /// value is rejected before this struct is applied. Staff change the date with
    /// `PUT /users/{id}` and `users_rights` write.
    pub birthdate: Option<NaiveDate>,
    /// Current password (required to change password)
    #[schema(value_type = Option<String>)]
    pub current_password: Option<PlaintextPassword>,
    /// New password
    #[schema(value_type = Option<String>)]
    pub new_password: Option<PlaintextPassword>,
    /// Preferred language
    pub language: Option<Language>,
    /// Event-announcement opt-in edited by the patron.
    /// Absent leaves the stored choice unchanged.
    /// Ignored when this patron's public type is `child` (consent belongs to the guardian).
    /// The server stamps source `profile`.
    #[serde(default)]
    pub events_consent: Option<bool>,
}

/// Update account type request (settings write).
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAccountType {
    /// Account type code. Built-in or custom codes from `account_types`.
    pub account_type: AccountTypeSlug,
}

/// User rights structure
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserRights {
    pub items_rights: Rights,
    pub users_rights: Rights,
    pub loans_rights: Rights,
    /// Holds + item transits: `n` / `o` / `r` / `w` from `account_types.holds_rights`. Circulation uses `loans_rights`.
    #[serde(rename = "holdsRights", alias = "borrowsRights")]
    pub holds_rights: Rights,
    pub settings_rights: Rights,
    /// Cultural events (`/events`): read list/detail vs write (create/update/delete/announce).
    #[serde(default)]
    pub events_rights: Rights,
    /// Acquisitions (`/acquisitions`): vendors, funds, orders, receipt. Distinct from cataloging.
    #[serde(default)]
    pub acquisitions_rights: Rights,
    /// Serials (`/serials`): frequencies, numbering patterns, serial subscriptions.
    /// Distinct from cataloging and from acquisitions.
    #[serde(default)]
    pub serials_rights: Rights,
    /// Weeding: write withdraws, read lists and exports. Distinct from cataloging and deletion.
    #[serde(default)]
    pub weeding_rights: Rights,
    /// Cancel an active withdrawal. Distinct from `weeding_rights`.
    #[serde(default)]
    pub weeding_cancel_rights: Rights,
    /// Delete a physical copy (`DELETE /items/{id}`). Distinct from weeding.
    #[serde(default)]
    pub items_archive_rights: Rights,
    /// Force checkout past another patron's hold, and force checkout or renewal
    /// past `subscription_expired`. Write is required. Distinct from `settings_rights`.
    /// The account-type name is not consulted.
    #[serde(default)]
    pub circulation_override_rights: Rights,
}

impl UserRights {
    /// Every domain level. Destructured without `..` so a new field must be listed here.
    fn levels(&self) -> [Rights; 12] {
        let Self {
            items_rights,
            users_rights,
            loans_rights,
            holds_rights,
            settings_rights,
            events_rights,
            acquisitions_rights,
            serials_rights,
            weeding_rights,
            weeding_cancel_rights,
            items_archive_rights,
            circulation_override_rights,
        } = self;
        [
            *items_rights,
            *users_rights,
            *loans_rights,
            *holds_rights,
            *settings_rights,
            *events_rights,
            *acquisitions_rights,
            *serials_rights,
            *weeding_rights,
            *weeding_cancel_rights,
            *items_archive_rights,
            *circulation_override_rights,
        ]
    }

    /// `true` when `self` grants more than `other` in at least one domain.
    #[must_use]
    pub fn exceeds(&self, other: &Self) -> bool {
        self.levels()
            .iter()
            .zip(other.levels())
            .any(|(mine, theirs)| mine.rank() > theirs.rank())
    }
}

impl Default for UserRights {
    fn default() -> Self {
        Self {
            items_rights: Rights::None,
            users_rights: Rights::None,
            loans_rights: Rights::None,
            holds_rights: Rights::None,
            settings_rights: Rights::None,
            events_rights: Rights::None,
            acquisitions_rights: Rights::None,
            serials_rights: Rights::None,
            weeding_rights: Rights::None,
            weeding_cancel_rights: Rights::None,
            items_archive_rights: Rights::None,
            circulation_override_rights: Rights::None,
        }
    }
}

/// Scoped JWT for users who must change their password before full access.
pub const SCOPE_CHANGE_PASSWORD: &str = "change_password_only";

/// JWT Claims for authenticated users
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserClaims {
    pub sub: String,
    pub user_id: i64,
    pub account_type: AccountTypeSlug,
    pub rights: UserRights,
    pub exp: i64,
    pub iat: i64,
    /// Must match `users.token_version` at request time; bumped on credential/role/2FA changes.
    #[serde(default)]
    pub token_version: i64,
    /// When set to `SCOPE_CHANGE_PASSWORD`, the token may only be used to
    /// call `POST /auth/change-password`. All other endpoints reject it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
}

impl UserClaims {
    /// Returns true when this is a password-change-only scoped token.
    pub fn is_password_change_scope(&self) -> bool {
        self.scope.as_deref() == Some(SCOPE_CHANGE_PASSWORD)
    }

    fn hs256_header() -> jsonwebtoken::Header {
        use jsonwebtoken::{Algorithm, Header};
        Header {
            alg: Algorithm::HS256,
            ..Default::default()
        }
    }

    fn hs256_validation() -> jsonwebtoken::Validation {
        use jsonwebtoken::{Algorithm, Validation};
        let mut validation = Validation::default();
        validation.algorithms = vec![Algorithm::HS256];
        validation
    }

    /// Create a new JWT token (HS256 only).
    pub fn create_token(&self, secret: &str) -> Result<String, jsonwebtoken::errors::Error> {
        use jsonwebtoken::{encode, EncodingKey};
        encode(
            &Self::hs256_header(),
            self,
            &EncodingKey::from_secret(secret.as_bytes()),
        )
    }

    /// Parse JWT token (HS256 only).
    pub fn from_token(token: &str, secret: &str) -> Result<Self, jsonwebtoken::errors::Error> {
        use jsonwebtoken::{decode, DecodingKey};
        let token_data = decode::<Self>(
            token,
            &DecodingKey::from_secret(secret.as_bytes()),
            &Self::hs256_validation(),
        )?;
        Ok(token_data.claims)
    }

    /// Reject tokens issued before the user's current `token_version` (session revocation).
    pub fn check_token_version(&self, current: i64) -> Result<(), AppError> {
        if self.token_version != current {
            return Err(AppError::Authentication(
                "Token has been revoked".to_string(),
            ));
        }
        Ok(())
    }

    // Authorization checks
    pub fn require_read_items(&self) -> Result<(), AppError> {
        if self.rights.items_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read items".to_string(),
            ))
        }
    }

    pub fn require_write_items(&self) -> Result<(), AppError> {
        if self.rights.items_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to write items".to_string(),
            ))
        }
    }

    /// List and export withdrawals (`weeding_rights` read or write).
    pub fn require_read_weeding(&self) -> Result<(), AppError> {
        if self.rights.weeding_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to view weeding".to_string(),
            ))
        }
    }

    /// Withdraw a copy or complete a legacy withdrawal.
    pub fn require_weeding(&self) -> Result<(), AppError> {
        if self.rights.weeding_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to weed copies".to_string(),
            ))
        }
    }

    /// Cancel an active withdrawal. Separate from [`Self::require_weeding`].
    pub fn require_cancel_withdrawal(&self) -> Result<(), AppError> {
        if self.rights.weeding_cancel_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to cancel a withdrawal".to_string(),
            ))
        }
    }

    /// Delete a physical copy. Separate from weeding (`items_archive_rights`).
    pub fn require_delete_items(&self) -> Result<(), AppError> {
        if self.rights.items_archive_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to delete copies".to_string(),
            ))
        }
    }

    pub fn require_read_users(&self) -> Result<(), AppError> {
        if self.rights.users_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read users".to_string(),
            ))
        }
    }

    pub fn require_write_users(&self) -> Result<(), AppError> {
        if self.rights.users_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to write users".to_string(),
            ))
        }
    }

    /// Report a library card lost. Users write or loans write. The route only sets `card_lost`.
    pub fn require_report_card_lost(&self) -> Result<(), AppError> {
        if self.rights.users_rights.rank() >= Rights::Write.rank()
            || self.rights.loans_rights.rank() >= Rights::Write.rank()
        {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to report a lost library card".to_string(),
            ))
        }
    }

    pub fn require_read_catalog(&self) -> Result<(), AppError> {
        if self.rights.items_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read catalog".to_string(),
            ))
        }
    }

    /// Holds management and item transits (`holds_rights >= write`). Circulation uses `require_write_loans`.
    pub fn require_write_holds(&self) -> Result<(), AppError> {
        if self.rights.holds_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights for circulation/hold management".to_string(),
            ))
        }
    }

    /// Read access to hold queues and staff hold listings (`r` or `w`, not `o`).
    pub fn require_read_holds_staff(&self) -> Result<(), AppError> {
        if self.rights.holds_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to view hold queues".to_string(),
            ))
        }
    }

    pub fn require_read_loans(&self) -> Result<(), AppError> {
        if self.rights.loans_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read loans".to_string(),
            ))
        }
    }

    pub fn require_write_loans(&self) -> Result<(), AppError> {
        if self.rights.loans_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to write loans".to_string(),
            ))
        }
    }

    pub fn require_read_settings(&self) -> Result<(), AppError> {
        if self.rights.settings_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read settings".to_string(),
            ))
        }
    }

    pub fn require_write_settings(&self) -> Result<(), AppError> {
        if self.rights.settings_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to write settings".to_string(),
            ))
        }
    }

    pub fn require_read_events(&self) -> Result<(), AppError> {
        if self.rights.events_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read events".to_string(),
            ))
        }
    }

    pub fn require_write_events(&self) -> Result<(), AppError> {
        if self.rights.events_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to manage events".to_string(),
            ))
        }
    }

    pub fn require_read_acquisitions(&self) -> Result<(), AppError> {
        if self.rights.acquisitions_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read acquisitions".to_string(),
            ))
        }
    }

    pub fn require_write_acquisitions(&self) -> Result<(), AppError> {
        if self.rights.acquisitions_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to manage acquisitions".to_string(),
            ))
        }
    }

    pub fn require_read_serials(&self) -> Result<(), AppError> {
        if self.rights.serials_rights.rank() >= Rights::Read.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to read serials".to_string(),
            ))
        }
    }

    pub fn require_write_serials(&self) -> Result<(), AppError> {
        if self.rights.serials_rights.rank() >= Rights::Write.rank() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to manage serials".to_string(),
            ))
        }
    }

    pub fn require_list_holds(&self) -> Result<(), AppError> {
        if self.rights.holds_rights.rank() >= Rights::Read.rank()
            || self.rights.holds_rights == Rights::Own
        {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to list holds".into(),
            ))
        }
    }

    pub fn require_create_hold(&self) -> Result<(), AppError> {
        if self.rights.holds_rights.rank() >= Rights::Write.rank()
            || self.rights.holds_rights == Rights::Own
        {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to place a hold".into(),
            ))
        }
    }

    pub fn require_cancel_hold(&self) -> Result<(), AppError> {
        if self.rights.holds_rights.rank() >= Rights::Write.rank()
            || self.rights.holds_rights == Rights::Own
        {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Insufficient rights to cancel a hold".into(),
            ))
        }
    }

    /// Check if user is admin (account_type = "admin")
    pub fn is_admin(&self) -> bool {
        self.account_type == AccountTypeSlug::Admin
    }

    /// Check if user is librarian or admin
    pub fn is_librarian(&self) -> bool {
        matches!(
            self.account_type,
            AccountTypeSlug::Librarian | AccountTypeSlug::Admin
        )
    }

    /// Require admin privileges
    pub fn require_admin(&self) -> Result<(), AppError> {
        if self.is_admin() {
            Ok(())
        } else {
            Err(AppError::Authorization(
                "Administrator privileges required".to_string(),
            ))
        }
    }

    /// Allow access only when the caller is the target user, or a librarian/admin.
    pub fn require_self_or_staff(&self, target_user_id: i64) -> Result<(), AppError> {
        if self.user_id == target_user_id || self.is_librarian() {
            Ok(())
        } else {
            Err(AppError::Authorization("Access denied".to_string()))
        }
    }

    /// Allow access only when the caller is the target user, or an admin.
    pub fn require_self_or_admin(&self, target_user_id: i64) -> Result<(), AppError> {
        if self.user_id == target_user_id || self.is_admin() {
            Ok(())
        } else {
            Err(AppError::Authorization("Access denied".to_string()))
        }
    }
}

/// Non-identifying counters from patron erasure (never includes erased PII).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserErasureResult {
    pub force: bool,
    pub loans_force_returned: u64,
    pub holds_cancelled: u64,
    pub archives_unlinked: u64,
    pub fines_unlinked: u64,
}

/// Age band stored on `loans_archives` (same buckets as stats `users.age_band`).
#[must_use]
pub fn borrower_age_band(birthdate: NaiveDate, on: NaiveDate) -> Option<&'static str> {
    let mut years = on.year() - birthdate.year();
    if on.month() < birthdate.month()
        || (on.month() == birthdate.month() && on.day() < birthdate.day())
    {
        years -= 1;
    }
    if years < 0 {
        return None;
    }
    Some(match years {
        0..=17 => "0-17",
        18..=29 => "18-29",
        30..=49 => "30-49",
        50..=64 => "50-64",
        _ => "65+",
    })
}

#[cfg(test)]
mod erasure_tests {
    use super::borrower_age_band;
    use chrono::NaiveDate;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).expect("valid date")
    }

    #[test]
    fn acquisitions_rights_are_distinct_from_cataloging() {
        use crate::models::user::{AccountTypeSlug, Rights, UserClaims, UserRights};

        let cataloger = UserClaims {
            sub: "1".into(),
            user_id: 1,
            account_type: AccountTypeSlug::Librarian,
            rights: UserRights {
                items_rights: Rights::Write,
                acquisitions_rights: Rights::None,
                ..UserRights::default()
            },
            exp: 0,
            iat: 0,
            token_version: 1,
            scope: None,
        };
        assert!(cataloger.require_write_items().is_ok());
        assert!(cataloger.require_write_acquisitions().is_err());

        let selector = UserClaims {
            sub: "2".into(),
            user_id: 2,
            account_type: AccountTypeSlug::Librarian,
            rights: UserRights {
                items_rights: Rights::None,
                acquisitions_rights: Rights::Write,
                ..UserRights::default()
            },
            exp: 0,
            iat: 0,
            token_version: 1,
            scope: None,
        };
        assert!(selector.require_write_acquisitions().is_ok());
        assert!(selector.require_write_items().is_err());
        assert!(selector.require_write_serials().is_err());

        let serials = UserClaims {
            sub: "3".into(),
            user_id: 3,
            account_type: AccountTypeSlug::Librarian,
            rights: UserRights {
                items_rights: Rights::None,
                acquisitions_rights: Rights::None,
                serials_rights: Rights::Write,
                ..UserRights::default()
            },
            exp: 0,
            iat: 0,
            token_version: 1,
            scope: None,
        };
        assert!(serials.require_write_serials().is_ok());
        assert!(serials.require_read_serials().is_ok());
        assert!(serials.require_write_items().is_err());
        assert!(serials.require_write_acquisitions().is_err());
    }

    #[test]
    fn weeding_cancel_and_delete_are_separate_rights() {
        use crate::models::user::{AccountTypeSlug, Rights, UserClaims, UserRights};

        let weeder = UserClaims {
            sub: "1".into(),
            user_id: 1,
            account_type: AccountTypeSlug::Librarian,
            rights: UserRights {
                weeding_rights: Rights::Write,
                weeding_cancel_rights: Rights::None,
                items_archive_rights: Rights::None,
                items_rights: Rights::Write,
                ..UserRights::default()
            },
            exp: 0,
            iat: 0,
            token_version: 1,
            scope: None,
        };
        assert!(weeder.require_weeding().is_ok());
        assert!(weeder.require_read_weeding().is_ok());
        assert!(weeder.require_cancel_withdrawal().is_err());
        assert!(weeder.require_delete_items().is_err());

        let canceller = UserClaims {
            sub: "2".into(),
            user_id: 2,
            account_type: AccountTypeSlug::Librarian,
            rights: UserRights {
                weeding_rights: Rights::Read,
                weeding_cancel_rights: Rights::Write,
                items_archive_rights: Rights::Write,
                items_rights: Rights::None,
                ..UserRights::default()
            },
            exp: 0,
            iat: 0,
            token_version: 1,
            scope: None,
        };
        assert!(canceller.require_weeding().is_err());
        assert!(canceller.require_read_weeding().is_ok());
        assert!(canceller.require_cancel_withdrawal().is_ok());
        assert!(canceller.require_delete_items().is_ok());
        assert!(canceller.require_write_items().is_err());
    }

    #[test]
    fn borrower_age_band_matches_stats_buckets() {
        assert_eq!(
            borrower_age_band(d(2010, 6, 1), d(2026, 6, 1)),
            Some("0-17")
        );
        assert_eq!(
            borrower_age_band(d(2000, 6, 1), d(2026, 6, 1)),
            Some("18-29")
        );
        assert_eq!(
            borrower_age_band(d(1990, 6, 1), d(2026, 6, 1)),
            Some("30-49")
        );
        assert_eq!(
            borrower_age_band(d(1965, 1, 1), d(2026, 1, 1)),
            Some("50-64")
        );
        assert_eq!(borrower_age_band(d(1950, 1, 1), d(2026, 1, 1)), Some("65+"));
        assert_eq!(borrower_age_band(d(2030, 1, 1), d(2026, 1, 1)), None);
    }

    #[test]
    fn guardian_id_patch_distinguishes_omit_null_and_set() {
        use super::{GuardianIdPatch, UserPayload};

        let omitted: UserPayload = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(omitted.guardian_id, GuardianIdPatch::Unspecified);

        let cleared: UserPayload =
            serde_json::from_value(serde_json::json!({ "guardianId": null })).unwrap();
        assert_eq!(cleared.guardian_id, GuardianIdPatch::Clear);

        let set: UserPayload =
            serde_json::from_value(serde_json::json!({ "guardianId": "42" })).unwrap();
        assert_eq!(set.guardian_id, GuardianIdPatch::Set(42));
    }
}

#[cfg(test)]
mod rights_order_tests {
    use super::{Rights, UserRights};

    #[test]
    fn exceeds_detects_any_higher_domain() {
        let base = UserRights::default();
        let higher = UserRights {
            circulation_override_rights: Rights::Write,
            ..UserRights::default()
        };
        assert!(higher.exceeds(&base));
        assert!(!base.exceeds(&higher));
        assert!(!base.exceeds(&base.clone()));
    }
}

#[cfg(test)]
mod user_query_order_tests {
    use super::{UserQuery, UserSort};
    use crate::models::ListDirection;

    fn query(sort: Option<UserSort>, direction: Option<ListDirection>) -> UserQuery {
        let mut q: UserQuery =
            serde_json::from_value(serde_json::json!({})).unwrap_or_else(|_| unreachable!());
        q.sort = sort;
        q.direction = direction;
        q
    }

    #[test]
    fn default_is_name_ascending() {
        assert_eq!(
            query(None, None).order_sql(),
            "lower(u.lastname) ASC, lower(u.firstname) ASC, u.id ASC"
        );
    }

    #[test]
    fn numeric_column_descending_keeps_name_tiebreak() {
        assert_eq!(
            query(Some(UserSort::LateLoans), Some(ListDirection::Desc)).order_sql(),
            "nb_late_loans DESC, lower(u.lastname), lower(u.firstname), u.id"
        );
    }

    #[test]
    fn query_string_names() {
        let q: UserQuery =
            serde_json::from_value(serde_json::json!({"sort": "expiryAt", "direction": "desc"}))
                .unwrap_or_else(|_| unreachable!());
        assert_eq!(q.sort, Some(UserSort::ExpiryAt));
        assert_eq!(q.direction, Some(ListDirection::Desc));
    }
}
