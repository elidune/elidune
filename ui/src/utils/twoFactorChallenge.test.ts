import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LoginResponse } from '../types/index.ts';
import { pending2FAFromLogin, verify2FAPayload, verifyRecoveryPayload } from './twoFactorChallenge.ts';

const user = { id: '42', login: 'reader', username: 'reader', accountType: 'reader' } as LoginResponse['user'];

function loginResponse(extra: Partial<LoginResponse>): LoginResponse {
  return { tokenType: 'Bearer', expiresIn: 3600, requires2fa: true, user, ...extra };
}

describe('pending2FAFromLogin', () => {
  it('keeps the challenge token from the login response', () => {
    const pending = pending2FAFromLogin(loginResponse({ challengeToken: 'abc', twoFactorMethod: 'email' }));
    assert.deepEqual(pending, { challengeToken: 'abc', method: 'email', user });
  });

  it('defaults the method to totp', () => {
    assert.equal(pending2FAFromLogin(loginResponse({ challengeToken: 'abc' })).method, 'totp');
  });

  it('refuses a response without a challenge token', () => {
    assert.throws(() => pending2FAFromLogin(loginResponse({})));
  });
});

describe('verify payloads', () => {
  const pending = { challengeToken: 'abc', method: 'totp' as const, user };

  it('sends the challenge token, never the user id', () => {
    const body = verify2FAPayload(pending, '123456', true, 'dev-1');
    assert.deepEqual(body, { challengeToken: 'abc', code: '123456', trustDevice: true, deviceId: 'dev-1' });
    assert.ok(!('userId' in body));
  });

  it('builds the recovery payload from the challenge token', () => {
    assert.deepEqual(verifyRecoveryPayload(pending, 'r1'), { challengeToken: 'abc', code: 'r1' });
  });
});
