//! Authentication and user management service

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use chrono::{NaiveDate, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use std::collections::HashSet;
use subtle::ConstantTimeEq;
use totp_lite::totp_custom;

use crate::{
    auth_policy::validate_password_strength,
    config::UsersConfig,
    error::{error_code, AppError, AppResult},
    models::{
        dto::card::{CardLostReason, ReplaceCardResponse, ReportedLostCard},
        secret::{ExposeSecret, PlaintextPassword},
        user::{
            AccountTypeSlug, EventsConsentSource, GuardianIdPatch, Rights, UpdateProfile, User,
            UserClaims, UserErasureResult, UserPayload, UserQuery, UserShort, UserStatus,
            SCOPE_CHANGE_PASSWORD,
        },
    },
    public_type_age::{age_years_on_date, resolve_public_type_for_age, PublicTypeAgeBand},
    repository::Repository,
};

#[derive(Clone)]
pub struct UsersService {
    repository: Repository,
    config: UsersConfig,
    redis: crate::services::redis::RedisService,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
struct PasswordResetClaims {
    sub: String,
    user_id: i64,
    purpose: String,
    exp: i64,
    iat: i64,
    /// Matches `users.password_reset_nonce` at issue time. A later issue, a
    /// successful reset, or a password change makes this value stale.
    reset_nonce: i64,
}

impl UsersService {
    pub fn new(
        repository: Repository,
        config: UsersConfig,
        redis: crate::services::redis::RedisService,
    ) -> Self {
        Self {
            repository,
            config,
            redis,
        }
    }

    /// Authenticate user by login and return JWT token
    /// Returns (token, user) if 2FA is not enabled, or (None, user) if 2FA is required
    #[tracing::instrument(skip(self), err)]
    pub async fn authenticate(
        &self,
        login: &str,
        password: &PlaintextPassword,
        device_id: Option<&str>,
    ) -> AppResult<(Option<String>, User)> {
        // Authenticate by login (primary method)
        let user = self
            .repository
            .users_get_by_login(login)
            .await?
            .ok_or_else(|| AppError::Authentication("Invalid login or password".to_string()))?;

        // Check if user is blocked or deleted
        if let Some(status) = user.status {
            if status == UserStatus::Blocked {
                return Err(AppError::Authentication("Account is blocked".to_string()));
            }
            if status == UserStatus::Deleted {
                return Err(AppError::Authentication(
                    "Invalid login or password".to_string(),
                ));
            }
        }

        // Check password
        let password_valid = self.verify_password(&user, password)?;
        if !password_valid {
            return Err(AppError::Authentication(
                "Invalid login or password".to_string(),
            ));
        }

        // Check if 2FA is enabled
        if user.two_factor_enabled.unwrap_or(false) {
            // Check if device is trusted (bypass 2FA if trusted)
            if let Some(device) = device_id {
                let is_trusted = self.redis.is_device_trusted(user.id, device).await?;
                if is_trusted {
                    // Device is trusted, skip 2FA and create token directly
                    let token = self.token_respecting_password_policy(&user).await?;
                    return Ok((Some(token), user));
                }
            }
            // Return user without token — 2FA verification required
            return Ok((None, user));
        }

        let token = self.token_respecting_password_policy(&user).await?;
        Ok((Some(token), user))
    }

    /// Guard the staff write paths (`POST /users`, `PUT /users/{id}`) against escalation.
    ///
    /// Administrators are not restricted. Other callers:
    /// - may not create an `admin`, or an account type granting more than their own rights;
    /// - may not change an account type on update (`PUT /users/{id}/account-type` is admin-only);
    /// - may not modify an `admin` account, or one granting more than their own rights;
    /// - may not change the password, login or status of another account that can manage users.
    #[tracing::instrument(skip(self, caller, payload), err)]
    pub async fn authorize_staff_user_write(
        &self,
        caller: &UserClaims,
        target_id: Option<i64>,
        payload: &UserPayload,
    ) -> AppResult<()> {
        if caller.is_admin() {
            return Ok(());
        }
        let Some(target_id) = target_id else {
            return match &payload.account_type {
                Some(requested) => self.ensure_assignable(caller, requested).await,
                None => Ok(()),
            };
        };

        let target = self.repository.users_get_by_id(target_id).await?;
        if payload
            .account_type
            .as_ref()
            .is_some_and(|requested| *requested != target.account_type)
        {
            return Err(AppError::Authorization(
                "Changing the account type requires an administrator".to_string(),
            ));
        }
        if target_id == caller.user_id {
            return Ok(());
        }

        let target_rights = self
            .repository
            .users_get_rights(&target.account_type)
            .await?;
        if target.account_type == AccountTypeSlug::Admin || target_rights.exceeds(&caller.rights) {
            return Err(AppError::Authorization(
                "Only an administrator can modify this account".to_string(),
            ));
        }
        let manages_users = target_rights.users_rights.rank() >= Rights::Write.rank();
        let credentials_change = payload.password.is_some()
            || payload
                .login
                .as_ref()
                .is_some_and(|login| Some(login) != target.login.as_ref())
            || payload
                .status
                .is_some_and(|status| Some(status) != target.status);
        if manages_users && credentials_change {
            return Err(AppError::Authorization(
                "Only an administrator can change a staff account's password, login or status"
                    .to_string(),
            ));
        }
        Ok(())
    }

    async fn ensure_assignable(
        &self,
        caller: &UserClaims,
        requested: &AccountTypeSlug,
    ) -> AppResult<()> {
        let requested_rights = match self.repository.users_get_rights(requested).await {
            Ok(rights) => rights,
            Err(AppError::NotFound(_)) => {
                return Err(AppError::Validation("Unknown account type".to_string()))
            }
            Err(err) => return Err(err),
        };
        if *requested == AccountTypeSlug::Admin || requested_rights.exceeds(&caller.rights) {
            return Err(AppError::Authorization(
                "Only an administrator can assign this account type".to_string(),
            ));
        }
        Ok(())
    }

    /// Start the second-factor step after a valid password.
    ///
    /// Returns an opaque, random challenge token. Only its SHA-256 is stored, bound to
    /// `user_id`, for [`TWO_FACTOR_CHALLENGE_TTL_SECS`].
    #[tracing::instrument(skip(self), err)]
    pub async fn issue_2fa_challenge(&self, user_id: i64) -> AppResult<String> {
        use rand::RngCore;
        let mut bytes = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut bytes);
        let token = URL_SAFE_NO_PAD.encode(bytes);
        self.redis
            .store_2fa_challenge(
                &challenge_key_id(&token),
                user_id,
                TWO_FACTOR_CHALLENGE_TTL_SECS,
            )
            .await?;
        Ok(token)
    }

    /// Resolve a pending challenge to its user, refusing locked accounts.
    async fn open_2fa_challenge(&self, challenge: &str) -> AppResult<(String, User)> {
        let key_id = challenge_key_id(challenge);
        let user_id = self
            .redis
            .get_2fa_challenge(&key_id)
            .await?
            .ok_or_else(invalid_2fa_challenge)?;
        if let Some(retry_after) = self
            .redis
            .second_factor_lock(user_id, TWO_FACTOR_MAX_ACCOUNT_FAILURES)
            .await?
        {
            return Err(AppError::RateLimited { retry_after });
        }
        let user = self.repository.users_get_by_id(user_id).await?;
        if !user.two_factor_enabled.unwrap_or(false) {
            return Err(invalid_2fa_challenge());
        }
        Ok((key_id, user))
    }

    async fn fail_2fa_challenge(&self, key_id: &str, user_id: i64) -> AppResult<()> {
        self.redis
            .record_2fa_challenge_failure(key_id, TWO_FACTOR_MAX_CHALLENGE_ATTEMPTS)
            .await?;
        self.redis
            .record_2fa_account_failure(user_id, TWO_FACTOR_FAILURE_WINDOW_SECS)
            .await
    }

    /// Consume the challenge; only one concurrent verification can win.
    async fn close_2fa_challenge(&self, key_id: &str, user_id: i64) -> AppResult<()> {
        if !self.redis.consume_2fa_challenge(key_id).await? {
            return Err(invalid_2fa_challenge());
        }
        self.redis.clear_2fa_account_failures(user_id).await
    }

    /// Verify a 2FA code for a pending challenge; returns `(user_id, JWT)`.
    #[tracing::instrument(skip(self, challenge, code), err)]
    pub async fn verify_2fa(
        &self,
        challenge: &str,
        code: &str,
        device_id: Option<&str>,
        trust_device: bool,
    ) -> AppResult<(i64, String)> {
        let (key_id, user) = self.open_2fa_challenge(challenge).await?;

        let is_valid = match user.two_factor_method.as_deref().unwrap_or("totp") {
            "totp" => match user.totp_secret.as_deref() {
                Some(secret) => {
                    let secret_bytes =
                        base32::decode(base32::Alphabet::RFC4648 { padding: false }, secret)
                            .ok_or_else(|| {
                                AppError::Internal("Invalid TOTP secret format".to_string())
                            })?;
                    let now = u64::try_from(Utc::now().timestamp()).unwrap_or(0);
                    let expected = totp_custom::<sha1::Sha1>(30, 6, &secret_bytes, now);
                    bool::from(expected.as_bytes().ct_eq(code.as_bytes()))
                }
                None => false,
            },
            "email" => self.redis.verify_2fa_code(user.id, code).await?,
            _ => return Err(AppError::Validation("Invalid 2FA method".to_string())),
        };

        if !is_valid {
            self.fail_2fa_challenge(&key_id, user.id).await?;
            return Err(AppError::Authentication("Invalid 2FA code".to_string()));
        }
        self.close_2fa_challenge(&key_id, user.id).await?;

        if trust_device {
            if let Some(device) = device_id {
                self.redis.store_trusted_device(user.id, device).await?;
            }
        }

        let token = self.token_respecting_password_policy(&user).await?;
        Ok((user.id, token))
    }

    /// Verify a recovery code for a pending challenge; returns `(user_id, JWT)`.
    #[tracing::instrument(skip(self, challenge, code), err)]
    pub async fn verify_recovery_code(
        &self,
        challenge: &str,
        code: &str,
    ) -> AppResult<(i64, String)> {
        let (key_id, user) = self.open_2fa_challenge(challenge).await?;

        let recovery_codes: Vec<String> = user
            .recovery_codes
            .as_ref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();
        let used_codes: HashSet<String> = user
            .recovery_codes_used
            .as_ref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();

        let matched = recovery_codes.iter().fold(false, |found, candidate| {
            found | bool::from(candidate.as_bytes().ct_eq(code.as_bytes()))
        });
        if !matched || used_codes.contains(code) {
            self.fail_2fa_challenge(&key_id, user.id).await?;
            return Err(AppError::Authentication(
                "Invalid recovery code".to_string(),
            ));
        }
        self.close_2fa_challenge(&key_id, user.id).await?;

        let mut new_used_codes = used_codes;
        new_used_codes.insert(code.to_string());
        let used_codes_json = serde_json::to_string(&new_used_codes)
            .map_err(|e| AppError::Internal(format!("Failed to serialize used codes: {}", e)))?;
        self.repository
            .users_mark_recovery_code_used(user.id, &used_codes_json)
            .await?;

        let token = self.token_respecting_password_policy(&user).await?;
        Ok((user.id, token))
    }

    /// Create a full JWT token for a user (no scope restrictions).
    async fn create_token_for_user(&self, user: &User) -> AppResult<String> {
        self.create_token_with_scope(user, None).await
    }

    /// Issue a normal access token (e.g. after bootstrap `POST /first_setup`).
    #[tracing::instrument(skip(self), err)]
    pub async fn issue_access_token(&self, user: &User) -> AppResult<String> {
        self.token_respecting_password_policy(user).await
    }

    /// Create a JWT token, optionally restricting it to a specific scope.
    ///
    /// When `scope` is `Some(SCOPE_CHANGE_PASSWORD)`, the token is short-lived
    /// (1 hour) and can only be used at `POST /auth/change-password`.
    async fn create_token_with_scope(&self, user: &User, scope: Option<&str>) -> AppResult<String> {
        let rights = self.repository.users_get_rights(&user.account_type).await?;

        let now = Utc::now().timestamp();
        let exp = if scope.is_some() {
            now + 3600 // 1-hour window to complete the password change
        } else {
            now + (self.config.jwt_expiration_hours as i64 * 3600)
        };

        let claims = UserClaims {
            sub: user.login.clone().unwrap_or_default(),
            user_id: user.id,
            account_type: user.account_type.clone(),
            rights,
            exp,
            iat: now,
            token_version: user.token_version,
            scope: scope.map(str::to_owned),
        };

        claims
            .create_token(&self.config.jwt_secret)
            .map_err(|e| AppError::Internal(format!("Failed to create token: {}", e)))
    }

    /// Return a scoped token if the user must change their password, otherwise a full token.
    async fn token_respecting_password_policy(&self, user: &User) -> AppResult<String> {
        if user.must_change_password {
            self.create_token_with_scope(user, Some(SCOPE_CHANGE_PASSWORD))
                .await
        } else {
            self.create_token_for_user(user).await
        }
    }

    /// Generate TOTP secret and provisioning URI
    pub fn setup_totp(&self, user: &User) -> AppResult<(String, String)> {
        use rand::Rng;
        let mut rng = rand::thread_rng();
        let mut secret_bytes = [0u8; 20];
        rng.fill(&mut secret_bytes);
        let secret = base32::encode(base32::Alphabet::RFC4648 { padding: false }, &secret_bytes);

        let issuer = "Elidune";
        let account_name = match &user.login {
            Some(login) => login.as_str(),
            None => {
                // Format will be handled in label
                ""
            }
        };
        let label = if account_name.is_empty() {
            format!("{}:user_{}", issuer, user.id)
        } else {
            format!("{}:{}", issuer, account_name)
        };
        let uri = format!(
            "otpauth://totp/{}?secret={}&issuer={}",
            label, secret, issuer
        );

        Ok((secret, uri))
    }

    /// Generate recovery codes
    pub fn generate_recovery_codes(&self, count: usize) -> Vec<String> {
        use rand::Rng;
        let mut rng = rand::thread_rng();
        (0..count)
            .map(|_| {
                let num = rng.gen_range(100000..999999);
                format!("{:06}", num)
            })
            .collect()
    }

    /// Enable 2FA for a user
    #[tracing::instrument(skip(self), err)]
    pub async fn enable_2fa(
        &self,
        user_id: i64,
        method: &str,
        totp_secret: Option<String>,
    ) -> AppResult<Vec<String>> {
        if method != "totp" && method != "email" {
            return Err(AppError::Validation(
                "Invalid 2FA method. Must be 'totp' or 'email'".to_string(),
            ));
        }

        let user = self.get_by_id(user_id).await?;

        if method == "email" && user.email.is_none() {
            return Err(AppError::Validation(
                "Email is required for email-based 2FA".to_string(),
            ));
        }

        let recovery_codes = self.generate_recovery_codes(10);
        let recovery_codes_json = serde_json::to_string(&recovery_codes).map_err(|e| {
            AppError::Internal(format!("Failed to serialize recovery codes: {}", e))
        })?;

        self.repository
            .users_update_2fa_settings(
                user_id,
                true,
                Some(method),
                totp_secret.as_deref(),
                Some(&recovery_codes_json),
            )
            .await?;

        Ok(recovery_codes)
    }

    /// Disable 2FA for a user
    #[tracing::instrument(skip(self, password), err)]
    pub async fn disable_2fa(&self, user_id: i64, password: &PlaintextPassword) -> AppResult<()> {
        let user = self.repository.users_get_by_id(user_id).await?;
        if !self.verify_password(&user, password)? {
            return Err(AppError::Authentication(
                "Invalid login or password".to_string(),
            ));
        }
        self.repository
            .users_update_2fa_settings(user_id, false, None, None, None)
            .await?;

        Ok(())
    }

    /// Verify user password
    fn verify_password(&self, user: &User, password: &PlaintextPassword) -> AppResult<bool> {
        let password = password.expose_secret().as_str();
        // First try the new hashed password
        if let Some(ref hash) = user.password {
            let parsed_hash = PasswordHash::new(hash)
                .map_err(|_| AppError::Internal("Invalid password hash".to_string()))?;
            return Ok(Argon2::default()
                .verify_password(password.as_bytes(), &parsed_hash)
                .is_ok());
        }

        Ok(false)
    }

    /// Hash a password using Argon2
    pub fn hash_password(&self, password: &PlaintextPassword) -> AppResult<String> {
        let salt = SaltString::generate(&mut OsRng);
        let argon2 = Argon2::default();
        let hash = argon2
            .hash_password(password.expose_secret().as_str().as_bytes(), &salt)
            .map_err(|e| AppError::Internal(format!("Failed to hash password: {}", e)))?;
        Ok(hash.to_string())
    }

    /// Get user by ID
    #[tracing::instrument(skip(self), err)]
    pub async fn get_by_id(&self, id: i64) -> AppResult<User> {
        self.repository.users_get_by_id(id).await
    }

    /// Short patron row, including `barcode`. Missing users are `None`.
    pub async fn get_short(&self, id: i64) -> AppResult<Option<UserShort>> {
        self.repository.users_get_short(id).await
    }

    /// Search users
    pub async fn search_users(&self, query: &UserQuery) -> AppResult<(Vec<UserShort>, i64)> {
        self.repository.users_search(query).await
    }

    /// Create a new user.
    ///
    /// This is the only reader-create entry point (`POST /users`, and any future
    /// self-registration handler). There is no separate CSV or batch user import
    /// in the HTTP API.
    ///
    /// `consent_source` is chosen by the caller from the route (`desk` for staff
    /// create, `registration` for a future self-registration handler). It is
    /// stored only when `events_consent` is present and the patron is not a child.
    ///
    /// `language` omitted or null is stored as NULL. A value outside
    /// `english`, `french`, `german`, and `spanish` is HTTP 422.
    #[tracing::instrument(skip(self), err)]
    pub async fn create_user(
        &self,
        mut user: UserPayload,
        consent_source: EventsConsentSource,
    ) -> AppResult<User> {
        let account_type = user.account_type.clone().unwrap_or(AccountTypeSlug::Guest);
        if account_type.derives_public_type_from_birthdate() && user.birthdate.is_none() {
            return Err(birth_date_required());
        }
        user.validate_required_patron_fields()?;
        validate_create_language(user.language.as_deref())?;

        let login = user
            .login
            .take()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::Validation("Login is required".to_string()))?;
        if login.len() < 3 {
            return Err(AppError::Validation(
                "Login must be at least 3 characters".to_string(),
            ));
        }

        if self.repository.users_login_exists(&login, None).await? {
            return Err(AppError::Conflict("Login already exists".to_string()));
        }

        if let Some(raw) = user.barcode.clone() {
            let barcode = normalize_barcode(&raw)?;
            self.ensure_card_number_available(&barcode, None).await?;
            user.barcode = Some(barcode);
        }

        // Email is optional, no uniqueness check needed

        // Hash password if provided
        let password = if let Some(ref password) = user.password {
            validate_password_strength(password.expose_secret().as_str())?;
            Some(self.hash_password(password)?)
        } else {
            None
        };

        user.login = Some(login);

        self.assign_reader_public_type(&account_type, user.birthdate, &mut user.public_type)
            .await?;

        self.ensure_guardian_on_create(&user).await?;

        let requested_consent = user.events_consent;
        let public_type = user.public_type;
        let created = self.repository.users_create(&user, password).await?;
        self.record_events_consent(created.id, public_type, requested_consent, consent_source)
            .await?;
        self.repository.users_get_by_id(created.id).await
    }

    /// Apply `events_consent` unless the patron is a child.
    ///
    /// Child accounts do not store announcement consent. The field is ignored
    /// (the request still succeeds) because the guardian's consent is what the
    /// recipient query checks.
    async fn record_events_consent(
        &self,
        user_id: i64,
        public_type_id: Option<i64>,
        requested: Option<bool>,
        source: EventsConsentSource,
    ) -> AppResult<()> {
        let Some(granted) = requested else {
            return Ok(());
        };
        if self.public_type_requires_guardian(public_type_id).await? {
            return Ok(());
        }
        self.repository
            .users_set_events_consent(user_id, granted, source.as_db_str())
            .await
    }

    async fn public_type_requires_guardian(&self, public_type_id: Option<i64>) -> AppResult<bool> {
        let Some(id) = public_type_id else {
            return Ok(false);
        };
        let pt = self.repository.public_types_get_by_id(id).await?;
        Ok(crate::models::public_type::PublicType::requires_legal_guardian(&pt.name))
    }

    async fn validate_guardian(&self, child_id: Option<i64>, guardian_id: i64) -> AppResult<()> {
        if child_id == Some(guardian_id) {
            return Err(AppError::Validation(
                "guardianId cannot be the same patron".into(),
            ));
        }
        let guardian = match self.repository.users_get_by_id(guardian_id).await {
            Ok(u) => u,
            Err(AppError::NotFound(_)) => {
                return Err(AppError::Validation(
                    "guardianId does not refer to an existing patron".into(),
                ));
            }
            Err(e) => return Err(e),
        };
        if !guardian.is_active() {
            return Err(AppError::Validation(
                "guardian must be an active patron".into(),
            ));
        }
        if let Some(public_type_id) = guardian.public_type {
            let pt = self
                .repository
                .public_types_get_by_id(public_type_id)
                .await?;
            if !crate::models::public_type::PublicType::can_be_legal_guardian(&pt.name) {
                return Err(AppError::Validation(
                    "guardian must be a major patron (not child or school)".into(),
                ));
            }
        }
        Ok(())
    }

    async fn ensure_guardian_on_create(&self, user: &UserPayload) -> AppResult<()> {
        if self.public_type_requires_guardian(user.public_type).await? {
            let Some(guardian_id) = user.guardian_id.as_id() else {
                return Err(AppError::Validation(
                    "guardianId is required for child patrons".into(),
                ));
            };
            self.validate_guardian(None, guardian_id).await?;
        } else if let Some(guardian_id) = user.guardian_id.as_id() {
            self.validate_guardian(None, guardian_id).await?;
        }
        Ok(())
    }

    async fn ensure_guardian_on_update(
        &self,
        id: i64,
        existing: &User,
        user: &UserPayload,
    ) -> AppResult<()> {
        let resulting_type = user.public_type.or(existing.public_type);
        let requires = self.public_type_requires_guardian(resulting_type).await?;

        match user.guardian_id {
            GuardianIdPatch::Set(guardian_id) => {
                self.validate_guardian(Some(id), guardian_id).await?;
            }
            GuardianIdPatch::Clear if requires => {
                return Err(AppError::Validation(
                    "guardianId is required for child patrons".into(),
                ));
            }
            GuardianIdPatch::Unspecified if requires && existing.guardian_id.is_none() => {
                return Err(AppError::Validation(
                    "guardianId is required for child patrons".into(),
                ));
            }
            GuardianIdPatch::Clear | GuardianIdPatch::Unspecified => {}
        }
        Ok(())
    }

    /// Replace a client-sent public type for a reader. Non-readers are unchanged.
    ///
    /// A reader with no birth date keeps the stored type (`public_type` is cleared so the
    /// update does not write the client value). A reader with a birth date gets the band
    /// for their completed years. No matching band is `422 no_public_type_for_age`.
    async fn assign_reader_public_type(
        &self,
        account_type: &AccountTypeSlug,
        birthdate: Option<NaiveDate>,
        public_type: &mut Option<i64>,
    ) -> AppResult<()> {
        if !account_type.derives_public_type_from_birthdate() {
            return Ok(());
        }
        *public_type = self.public_type_for_birthdate(birthdate).await?;
        Ok(())
    }

    /// `None` when the reader has no birth date (caller keeps the stored type).
    /// `Some` is the computed id. No matching band is an error.
    async fn public_type_for_birthdate(
        &self,
        birthdate: Option<NaiveDate>,
    ) -> AppResult<Option<i64>> {
        let Some(birthdate) = birthdate else {
            return Ok(None);
        };
        let today = Utc::now().date_naive();
        let age = age_years_on_date(birthdate, today);
        if age < 0 {
            return Err(no_public_type_for_age(age));
        }
        let bands = self.public_type_age_bands().await?;
        resolve_public_type_for_age(&bands, age)
            .map(Some)
            .ok_or_else(|| no_public_type_for_age(age))
    }

    /// Recompute on a reader modification. A type change into `child` still needs a guardian.
    async fn reader_public_type_for_modification(
        &self,
        existing: &User,
        birthdate: Option<NaiveDate>,
    ) -> AppResult<Option<i64>> {
        if !existing.account_type.derives_public_type_from_birthdate() {
            return Ok(None);
        }
        let resolved = self.public_type_for_birthdate(birthdate).await?;
        if let Some(id) = resolved {
            if Some(id) != existing.public_type
                && self.public_type_requires_guardian(Some(id)).await?
                && existing.guardian_id.is_none()
            {
                return Err(AppError::Validation(
                    "guardianId is required for child patrons".into(),
                ));
            }
        }
        Ok(resolved)
    }

    async fn persist_resolved_public_type(
        &self,
        user_id: i64,
        current: Option<i64>,
        resolved: Option<i64>,
    ) -> AppResult<()> {
        let Some(resolved) = resolved else {
            return Ok(());
        };
        if current == Some(resolved) {
            return Ok(());
        }
        self.repository
            .users_set_public_type(user_id, resolved)
            .await
    }

    async fn public_type_age_bands(&self) -> AppResult<Vec<PublicTypeAgeBand>> {
        let types = self.repository.public_types_list().await?;
        Ok(types
            .iter()
            .map(|public_type| PublicTypeAgeBand {
                id: public_type.id,
                name: public_type.name.clone(),
                label: public_type.label.clone(),
                age_min: public_type.age_min,
                age_max: public_type.age_max,
            })
            .collect())
    }

    /// Update an existing user.
    ///
    /// `consent_source` is `desk` for staff `PUT /users/{id}`.
    #[tracing::instrument(skip(self), err)]
    pub async fn update_user(
        &self,
        id: i64,
        mut user: UserPayload,
        consent_source: EventsConsentSource,
    ) -> AppResult<User> {
        // user.validate_required_patron_fields()?;

        // Check if user exists
        let existing = self.repository.users_get_by_id(id).await?;

        // Check if login already exists for another user (login is required and unique)
        if let Some(ref login) = user.login {
            if self.repository.users_login_exists(login, Some(id)).await? {
                return Err(AppError::Conflict("Login already exists".to_string()));
            }
        }
        // Email is optional, no uniqueness check needed

        if let Some(raw) = user.barcode.clone() {
            let barcode = normalize_barcode(&raw)?;
            self.ensure_card_number_available(&barcode, Some(id))
                .await?;
            user.barcode = Some(barcode);
        }

        let account_type = user
            .account_type
            .clone()
            .unwrap_or_else(|| existing.account_type.clone());
        let birthdate = user.birthdate.or(existing.birthdate);
        self.assign_reader_public_type(&account_type, birthdate, &mut user.public_type)
            .await?;

        self.ensure_guardian_on_update(id, &existing, &user).await?;

        let resulting_type = user.public_type.or(existing.public_type);
        let requested_consent = user.events_consent;

        // Hash password if provided
        let password = if let Some(ref password) = user.password {
            validate_password_strength(password.expose_secret().as_str())?;
            Some(self.hash_password(password)?)
        } else {
            None
        };

        self.repository.users_update(id, &user, password).await?;
        self.record_events_consent(id, resulting_type, requested_consent, consent_source)
            .await?;
        self.repository.users_get_by_id(id).await
    }

    /// Mark the patron's library card lost or stolen. Checkout stays blocked until replacement.
    #[tracing::instrument(skip(self, detail), err)]
    pub async fn report_card_lost(
        &self,
        user_id: i64,
        reason: CardLostReason,
        detail: Option<String>,
    ) -> AppResult<ReportedLostCard> {
        let detail = normalize_card_lost_detail(detail)?;
        self.repository.users_set_card_lost(user_id, true).await?;
        let user = self.repository.users_get_by_id(user_id).await?;
        Ok(ReportedLostCard {
            user_id,
            card_number: user.barcode.filter(|value| !value.trim().is_empty()),
            firstname: user.firstname,
            lastname: user.lastname,
            reason,
            detail,
        })
    }

    /// Assign a new library card number, clear `card_lost`, and retire the previous number.
    #[tracing::instrument(skip(self), err)]
    pub async fn replace_card(
        &self,
        user_id: i64,
        barcode: &str,
        actor_id: i64,
    ) -> AppResult<ReplaceCardResponse> {
        let barcode = normalize_barcode(barcode)?;
        self.ensure_card_number_available(&barcode, Some(user_id))
            .await?;
        let replaced = self
            .repository
            .users_replace_card(user_id, &barcode, actor_id)
            .await?;
        Ok(ReplaceCardResponse {
            user: replaced.user,
            card_lost: false,
            previous_barcode: replaced.previous_barcode,
            barcode: replaced.barcode,
        })
    }

    async fn ensure_card_number_available(
        &self,
        barcode: &str,
        exclude_user_id: Option<i64>,
    ) -> AppResult<()> {
        if self.repository.retired_card_number_exists(barcode).await? {
            return Err(retired_card_error(barcode));
        }
        if self
            .repository
            .users_barcode_taken(barcode, exclude_user_id)
            .await?
        {
            return Err(AppError::Conflict(format!(
                "Card number {barcode} is already assigned"
            )));
        }
        Ok(())
    }

    /// Anonymize a patron for stats (PII scrub + history identity cut).
    #[tracing::instrument(skip(self), err)]
    pub async fn delete_user(&self, id: i64, force: bool) -> AppResult<UserErasureResult> {
        self.repository.users_delete(id, force).await
    }

    /// Auto-erase patrons whose membership expired at least `years_after_expiry` years ago.
    /// Skips patrons with active loans (no force). Returns how many were erased.
    #[tracing::instrument(skip(self), err)]
    pub async fn auto_erase_expired_patrons(&self, years_after_expiry: u32) -> AppResult<u64> {
        if years_after_expiry == 0 {
            return Ok(0);
        }
        let ids = self
            .repository
            .users_list_due_for_auto_erasure(years_after_expiry)
            .await?;
        let mut erased = 0_u64;
        for id in ids {
            match self.repository.users_delete(id, false).await {
                Ok(_) => erased += 1,
                Err(AppError::BusinessRule(_)) => {
                    tracing::info!(
                        user_id = id,
                        "Skipping auto-erasure: patron still has active loans"
                    );
                }
                Err(e) => return Err(e),
            }
        }
        Ok(erased)
    }

    /// Update user's own profile (name, password)
    #[tracing::instrument(skip(self), err)]
    pub async fn update_profile(
        &self,
        user_id: i64,
        mut profile: UpdateProfile,
        submitted_birthdate: &crate::models::own_contact::SubmittedBirthdate,
    ) -> AppResult<User> {
        // Get current user
        let user = self.repository.users_get_by_id(user_id).await?;
        if crate::models::own_contact::self_service_birthdate_differs(
            submitted_birthdate,
            user.birthdate,
        ) {
            return Err(AppError::Authorization(
                "Birth date cannot be changed on your own record".into(),
            ));
        }
        // A repeated date is a no-op. Self-service never writes `birthdate`.
        profile.birthdate = None;

        // Check if login already exists for another user (login is required and unique)
        if let Some(ref login) = profile.login {
            if self
                .repository
                .users_login_exists(login, Some(user_id))
                .await?
            {
                return Err(AppError::Conflict("Login already exists".to_string()));
            }
        }
        // Email is optional, no uniqueness check needed

        // If changing password, verify current password
        if profile.new_password.is_some() {
            let current_password = profile.current_password.as_ref().ok_or_else(|| {
                AppError::Validation("Current password required to change password".to_string())
            })?;

            if !self.verify_password(&user, current_password)? {
                return Err(AppError::Authentication(
                    "Current password is incorrect".to_string(),
                ));
            }
        }

        let requested_consent = profile.events_consent;
        let birthdate = user.birthdate;
        let resolved_public_type = self
            .reader_public_type_for_modification(&user, birthdate)
            .await?;

        // Hash new password if provided
        let password = if let Some(ref new_password) = profile.new_password {
            validate_password_strength(new_password.expose_secret().as_str())?;
            Some(self.hash_password(new_password)?)
        } else {
            None
        };

        // Update only allowed fields
        self.repository
            .users_update_profile(user_id, &profile, password)
            .await?;
        self.persist_resolved_public_type(user_id, user.public_type, resolved_public_type)
            .await?;
        self.record_events_consent(
            user_id,
            resolved_public_type.or(user.public_type),
            requested_consent,
            EventsConsentSource::Profile,
        )
        .await?;
        self.repository.users_get_by_id(user_id).await
    }

    /// Contact details and preferences on the caller's own record.
    ///
    /// Account type, rights, card number, status, and fines are not accepted here.
    #[tracing::instrument(skip(self, patch), err)]
    pub async fn update_own_contact(
        &self,
        user_id: i64,
        patch: crate::models::own_contact::OwnContactPatch,
        submitted_birthdate: &crate::models::own_contact::SubmittedBirthdate,
    ) -> AppResult<User> {
        let existing = self.repository.users_get_by_id(user_id).await?;
        if crate::models::own_contact::self_service_birthdate_differs(
            submitted_birthdate,
            existing.birthdate,
        ) {
            return Err(AppError::Authorization(
                "Birth date cannot be changed on your own record".into(),
            ));
        }
        let resolved_public_type = self
            .reader_public_type_for_modification(&existing, existing.birthdate)
            .await?;
        self.repository
            .users_update_own_contact(user_id, &patch)
            .await?;
        self.persist_resolved_public_type(user_id, existing.public_type, resolved_public_type)
            .await?;
        self.record_events_consent(
            user_id,
            resolved_public_type.or(existing.public_type),
            patch.events_consent,
            EventsConsentSource::Profile,
        )
        .await?;
        self.repository.users_get_by_id(user_id).await
    }

    /// Update user's account type (admin only)
    #[tracing::instrument(skip(self), err)]
    pub async fn update_account_type(
        &self,
        user_id: i64,
        account_type: &AccountTypeSlug,
    ) -> AppResult<User> {
        let existing = self.repository.users_get_by_id(user_id).await?;
        let resolved_public_type = if account_type.derives_public_type_from_birthdate() {
            let resolved = self.public_type_for_birthdate(existing.birthdate).await?;
            if let Some(id) = resolved {
                if self.public_type_requires_guardian(Some(id)).await?
                    && existing.guardian_id.is_none()
                {
                    return Err(AppError::Validation(
                        "guardianId is required for child patrons".into(),
                    ));
                }
            }
            resolved
        } else {
            None
        };

        self.repository
            .users_update_account_type(user_id, account_type)
            .await?;
        self.persist_resolved_public_type(user_id, existing.public_type, resolved_public_type)
            .await?;
        self.repository.users_get_by_id(user_id).await
    }

    /// User id for a login or email, without issuing a reset token.
    ///
    /// `Ok(None)` when no account matches. Blank input is a validation error.
    #[tracing::instrument(skip(self), err)]
    pub async fn find_user_id_by_login_or_email(&self, identifier: &str) -> AppResult<Option<i64>> {
        Ok(self
            .user_by_login_or_email(identifier)
            .await?
            .map(|user| user.id))
    }

    async fn user_by_login_or_email(&self, identifier: &str) -> AppResult<Option<User>> {
        let id = identifier.trim();
        if id.is_empty() {
            return Err(AppError::Validation(
                "identifier must not be empty".to_string(),
            ));
        }
        if let Some(user) = self.repository.users_get_by_login(id).await? {
            return Ok(Some(user));
        }
        self.repository.users_get_by_email(id).await
    }

    /// Request password reset by login or email.
    /// Returns destination email, reset token, and user language for email template.
    #[tracing::instrument(skip(self), err)]
    pub async fn request_password_reset(
        &self,
        identifier: &str,
    ) -> AppResult<(String, String, Option<crate::models::Language>, i64)> {
        let user = self
            .user_by_login_or_email(identifier)
            .await?
            .ok_or_else(|| {
                AppError::NotFound("No account found for this login or email".to_string())
            })?;

        let email = user.email.as_deref().ok_or_else(|| {
            AppError::Validation("No email configured for this account".to_string())
        })?;

        let now = Utc::now().timestamp();
        let exp = now + (30 * 60); // 30 minutes
        let reset_nonce = self
            .repository
            .users_bump_password_reset_nonce(user.id)
            .await?;
        let claims = PasswordResetClaims {
            sub: user
                .login
                .clone()
                .unwrap_or_else(|| format!("user_{}", user.id)),
            user_id: user.id,
            purpose: "password_reset".to_string(),
            exp,
            iat: now,
            reset_nonce,
        };

        let token = encode(
            &Header::default(),
            &claims,
            &EncodingKey::from_secret(self.config.jwt_secret.as_bytes()),
        )
        .map_err(|e| AppError::Internal(format!("Failed to create reset token: {}", e)))?;

        Ok((email.to_string(), token, user.language, user.id))
    }

    /// Login (`sub`) carried by a valid password-reset token, when the signature checks out.
    #[must_use]
    pub fn reset_token_login(&self, token: &str) -> Option<String> {
        let token_data = decode::<PasswordResetClaims>(
            token,
            &DecodingKey::from_secret(self.config.jwt_secret.as_bytes()),
            &Validation::default(),
        )
        .ok()?;
        if token_data.claims.purpose != "password_reset" {
            return None;
        }
        let login = token_data.claims.sub.trim();
        if login.is_empty() {
            None
        } else {
            Some(login.to_string())
        }
    }

    /// Reset password using a reset token and a new password.
    #[tracing::instrument(skip(self), err)]
    pub async fn reset_password(
        &self,
        token: &str,
        new_password: &PlaintextPassword,
    ) -> AppResult<()> {
        let token_data = decode::<PasswordResetClaims>(
            token,
            &DecodingKey::from_secret(self.config.jwt_secret.as_bytes()),
            &Validation::default(),
        )
        .map_err(|_| AppError::Authentication("Invalid or expired reset token".to_string()))?;

        let claims = token_data.claims;
        if claims.purpose != "password_reset" {
            return Err(AppError::Authentication(
                "Invalid reset token purpose".to_string(),
            ));
        }

        let current_nonce = self
            .repository
            .users_get_password_reset_nonce(claims.user_id)
            .await?;
        if current_nonce != claims.reset_nonce {
            return Err(AppError::Authentication(
                "Invalid or expired reset token".to_string(),
            ));
        }

        validate_password_strength(new_password.expose_secret().as_str())?;
        let hash = self.hash_password(new_password)?;
        self.repository
            .users_update_password(claims.user_id, &hash)
            .await
    }

    /// Change the password for a user who has a `change_password_only` scoped token.
    ///
    /// The caller (API handler) must have already validated the scoped token via
    /// the `PasswordChangeUser` extractor. After the password is updated the
    /// must_change_password flag is cleared by the repository layer and a full JWT
    /// is returned.
    #[tracing::instrument(skip(self), err)]
    pub async fn change_password_first_login(
        &self,
        user_id: i64,
        new_password: &PlaintextPassword,
    ) -> AppResult<String> {
        validate_password_strength(new_password.expose_secret().as_str())?;
        let hash = self.hash_password(new_password)?;
        // users_update_password also resets must_change_password = false
        self.repository
            .users_update_password(user_id, &hash)
            .await?;

        let user = self.repository.users_get_by_id(user_id).await?;
        // Issue a full JWT now that the password has been changed
        self.create_token_for_user(&user).await
    }

    /// Load the current JWT revocation counter for token validation.
    pub async fn get_token_version(&self, user_id: i64) -> AppResult<i64> {
        self.repository.users_get_token_version(user_id).await
    }

    /// Force a password change for the given user on next login.
    pub async fn set_must_change_password(&self, user_id: i64, value: bool) -> AppResult<()> {
        // Ensure user exists before updating
        self.repository.users_get_by_id(user_id).await?;
        self.repository
            .users_set_must_change_password(user_id, value)
            .await
    }

    /// Generate a cryptographically random alphanumeric password of the given length.
    #[allow(dead_code)]
    fn generate_random_password(length: usize) -> String {
        use rand::Rng;
        const CHARSET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#%^&*";
        let mut rng = rand::thread_rng();
        (0..length)
            .map(|_| {
                let idx = rng.gen_range(0..CHARSET.len());
                CHARSET[idx] as char
            })
            .collect()
    }
}

fn birth_date_required() -> AppError {
    AppError::coded(
        422,
        error_code::BIRTH_DATE_REQUIRED,
        error_code::BIRTH_DATE_REQUIRED_MESSAGE,
    )
}

fn no_public_type_for_age(age: i32) -> AppError {
    AppError::coded(
        422,
        error_code::NO_PUBLIC_TYPE_FOR_AGE,
        format!("No public type matches age {age}. An administrator must complete the age bands."),
    )
}

fn validate_create_language(language: Option<&str>) -> AppResult<()> {
    let Some(language) = language else {
        return Ok(());
    };
    if crate::email_templates::SUPPORTED_LANGUAGES.contains(&language) {
        return Ok(());
    }
    Err(AppError::coded(
        422,
        error_code::VALIDATION,
        format!(
            "Unsupported language '{language}'. Allowed: {}",
            crate::email_templates::SUPPORTED_LANGUAGES.join(", ")
        ),
    ))
}

fn normalize_barcode(raw: &str) -> AppResult<String> {
    let barcode = raw.trim();
    if barcode.is_empty() {
        return Err(AppError::Validation(
            "barcode must not be empty".to_string(),
        ));
    }
    if barcode.len() > 100 {
        return Err(AppError::Validation(
            "barcode must be at most 100 characters".to_string(),
        ));
    }
    Ok(barcode.to_string())
}

fn normalize_card_lost_detail(detail: Option<String>) -> AppResult<Option<String>> {
    let Some(detail) = detail else {
        return Ok(None);
    };
    let detail = detail.trim();
    if detail.is_empty() {
        return Ok(None);
    }
    if detail.len() > 500 {
        return Err(AppError::Validation(
            "detail must be at most 500 characters".to_string(),
        ));
    }
    Ok(Some(detail.to_string()))
}

fn retired_card_error(barcode: &str) -> AppError {
    AppError::coded(
        409,
        error_code::CARD_NUMBER_RETIRED,
        format!("Card number {barcode} was retired and cannot be assigned again"),
    )
}

/// Lifetime of a pending second-factor challenge issued by `/auth/login`.
pub const TWO_FACTOR_CHALLENGE_TTL_SECS: u64 = 300;
/// Wrong codes accepted on one challenge before it is dropped.
pub const TWO_FACTOR_MAX_CHALLENGE_ATTEMPTS: u64 = 5;
/// Wrong codes per account within [`TWO_FACTOR_FAILURE_WINDOW_SECS`] before a lock.
pub const TWO_FACTOR_MAX_ACCOUNT_FAILURES: u64 = 10;
/// Sliding window for the per-account second-factor failure counter.
pub const TWO_FACTOR_FAILURE_WINDOW_SECS: u64 = 900;

fn challenge_key_id(token: &str) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(token.as_bytes()))
}

fn invalid_2fa_challenge() -> AppError {
    AppError::Authentication(
        "Sign-in session expired or invalid. Please sign in again.".to_string(),
    )
}
