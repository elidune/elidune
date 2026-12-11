//! Redis service for managing 2FA codes and temporary data

use redis::{AsyncCommands, Client};

use crate::error::{AppError, AppResult};

#[derive(Clone)]
pub struct RedisService {
    client: Client,
}

impl RedisService {
    /// Create a new Redis service
    pub async fn new(url: &str) -> AppResult<Self> {
        let client = Client::open(url)
            .map_err(|e| AppError::Internal(format!("Failed to create Redis client: {}", e)))?;

        // Test connection
        let mut conn = client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to connect to Redis: {}", e)))?;

        redis::cmd("PING")
            .query_async::<_, String>(&mut conn)
            .await
            .map_err(|e| AppError::Internal(format!("Redis connection test failed: {}", e)))?;

        Ok(Self { client })
    }

    /// Store a 2FA code for a user with expiration (in seconds)
    pub async fn store_2fa_code(
        &self,
        user_id: i64,
        code: &str,
        expiration_seconds: u64,
    ) -> AppResult<()> {
        let mut conn = self
            .client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to get Redis connection: {}", e)))?;

        let key = format!("2fa:email:{}", user_id);
        conn.set_ex::<_, _, ()>(&key, code, expiration_seconds)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to store 2FA code in Redis: {}", e)))?;

        Ok(())
    }

    /// Verify and consume a 2FA code for a user
    pub async fn verify_2fa_code(&self, user_id: i64, code: &str) -> AppResult<bool> {
        let mut conn = self
            .client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to get Redis connection: {}", e)))?;

        let key = format!("2fa:email:{}", user_id);

        // Get the stored code
        let stored_code: Option<String> = conn
            .get(&key)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to get 2FA code from Redis: {}", e)))?;

        match stored_code {
            Some(stored) if stored == code => {
                // Code matches, delete it (one-time use)
                let _: () = conn.del(&key).await.map_err(|e| {
                    AppError::Internal(format!("Failed to delete 2FA code from Redis: {}", e))
                })?;
                Ok(true)
            }
            Some(_) => Ok(false), // Code doesn't match
            None => Ok(false),    // Code not found or expired
        }
    }

    /// Check if a 2FA code exists for a user (without consuming it)
    pub async fn has_2fa_code(&self, user_id: i64) -> AppResult<bool> {
        let mut conn = self
            .client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to get Redis connection: {}", e)))?;

        let key = format!("2fa:email:{}", user_id);
        let exists: bool = conn
            .exists(&key)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to check 2FA code in Redis: {}", e)))?;

        Ok(exists)
    }

    /// Store a trusted device for a user (90 days expiration)
    pub async fn store_trusted_device(&self, user_id: i64, device_id: &str) -> AppResult<()> {
        let mut conn = self
            .client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to get Redis connection: {}", e)))?;

        // 90 days in seconds
        let expiration_seconds = 90 * 24 * 3600;
        let key = format!("trust_device:{}:{}", user_id, device_id);
        conn.set_ex::<_, _, ()>(&key, "1", expiration_seconds)
            .await
            .map_err(|e| {
                AppError::Internal(format!("Failed to store trusted device in Redis: {}", e))
            })?;

        Ok(())
    }

    /// Check if a device is trusted for a user
    pub async fn is_device_trusted(&self, user_id: i64, device_id: &str) -> AppResult<bool> {
        let mut conn = self
            .client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to get Redis connection: {}", e)))?;

        let key = format!("trust_device:{}:{}", user_id, device_id);
        let exists: bool = conn.exists(&key).await.map_err(|e| {
            AppError::Internal(format!("Failed to check trusted device in Redis: {}", e))
        })?;

        Ok(exists)
    }

    /// Store a pending second-factor challenge (`key_id` is a hash of the client token).
    pub async fn store_2fa_challenge(
        &self,
        key_id: &str,
        user_id: i64,
        expiration_seconds: u64,
    ) -> AppResult<()> {
        let mut conn = self.get_connection().await?;
        let key = challenge_key(key_id);
        redis::pipe()
            .atomic()
            .hset(&key, "user_id", user_id)
            .ignore()
            .expire(&key, expiration_seconds as i64)
            .ignore()
            .query_async::<_, ()>(&mut conn)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to store 2FA challenge: {}", e)))
    }

    /// User bound to a pending second-factor challenge, if it still exists.
    pub async fn get_2fa_challenge(&self, key_id: &str) -> AppResult<Option<i64>> {
        let mut conn = self.get_connection().await?;
        conn.hget(challenge_key(key_id), "user_id")
            .await
            .map_err(|e| AppError::Internal(format!("Failed to read 2FA challenge: {}", e)))
    }

    /// Count a failed code against a challenge; drop it after `max_attempts` failures.
    pub async fn record_2fa_challenge_failure(
        &self,
        key_id: &str,
        max_attempts: u64,
    ) -> AppResult<()> {
        let mut conn = self.get_connection().await?;
        let key = challenge_key(key_id);
        let attempts: u64 = conn
            .hincr(&key, "attempts", 1)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to update 2FA challenge: {}", e)))?;
        if attempts >= max_attempts {
            conn.del::<_, ()>(&key)
                .await
                .map_err(|e| AppError::Internal(format!("Failed to drop 2FA challenge: {}", e)))?;
        }
        Ok(())
    }

    /// Delete a challenge. Returns `false` when it was already consumed or expired,
    /// so two concurrent verifications cannot both succeed.
    pub async fn consume_2fa_challenge(&self, key_id: &str) -> AppResult<bool> {
        let mut conn = self.get_connection().await?;
        let removed: u64 = conn
            .del(challenge_key(key_id))
            .await
            .map_err(|e| AppError::Internal(format!("Failed to consume 2FA challenge: {}", e)))?;
        Ok(removed == 1)
    }

    /// Count a failed second-factor code for an account within `window_seconds`.
    pub async fn record_2fa_account_failure(
        &self,
        user_id: i64,
        window_seconds: u64,
    ) -> AppResult<()> {
        let mut conn = self.get_connection().await?;
        let key = account_failures_key(user_id);
        let failures: u64 = conn
            .incr(&key, 1)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to count 2FA failure: {}", e)))?;
        if failures == 1 {
            conn.expire::<_, ()>(&key, window_seconds as i64)
                .await
                .map_err(|e| AppError::Internal(format!("Failed to count 2FA failure: {}", e)))?;
        }
        Ok(())
    }

    /// Seconds until the account may retry, when it reached `max_failures`.
    pub async fn second_factor_lock(
        &self,
        user_id: i64,
        max_failures: u64,
    ) -> AppResult<Option<u64>> {
        let mut conn = self.get_connection().await?;
        let key = account_failures_key(user_id);
        let failures: Option<u64> = conn
            .get(&key)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to read 2FA failures: {}", e)))?;
        if failures.unwrap_or(0) < max_failures {
            return Ok(None);
        }
        let ttl: i64 = conn
            .ttl(&key)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to read 2FA failures: {}", e)))?;
        Ok(Some(u64::try_from(ttl).unwrap_or(1).max(1)))
    }

    /// Reset the account failure counter after a successful second factor.
    pub async fn clear_2fa_account_failures(&self, user_id: i64) -> AppResult<()> {
        let mut conn = self.get_connection().await?;
        conn.del::<_, ()>(account_failures_key(user_id))
            .await
            .map_err(|e| AppError::Internal(format!("Failed to clear 2FA failures: {}", e)))
    }

    /// Get a Redis connection (for advanced operations)
    pub async fn get_connection(&self) -> AppResult<redis::aio::MultiplexedConnection> {
        self.client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to get Redis connection: {}", e)))
    }
}

fn challenge_key(key_id: &str) -> String {
    format!("2fa:challenge:{key_id}")
}

fn account_failures_key(user_id: i64) -> String {
    format!("2fa:failures:{user_id}")
}
