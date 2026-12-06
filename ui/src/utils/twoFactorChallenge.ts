import type {
  LoginResponse,
  TwoFactorMethod,
  Verify2FARequest,
  VerifyRecoveryRequest,
} from '../types/index.ts';

/** Second-factor step waiting for a code after a valid password. */
export interface Pending2FA {
  /** Single-use token from `/auth/login`; the server rejects verification without it. */
  challengeToken: string;
  method: TwoFactorMethod;
  user: LoginResponse['user'];
}

export function pending2FAFromLogin(response: LoginResponse): Pending2FA {
  if (!response.challengeToken) {
    throw new Error('Login response is missing the 2FA challenge token');
  }
  return {
    challengeToken: response.challengeToken,
    method: (response.twoFactorMethod || 'totp') as TwoFactorMethod,
    user: response.user,
  };
}

export function verify2FAPayload(
  pending: Pending2FA,
  code: string,
  trustDevice: boolean,
  deviceId: string | undefined,
): Verify2FARequest {
  return { challengeToken: pending.challengeToken, code, trustDevice, deviceId };
}

export function verifyRecoveryPayload(pending: Pending2FA, code: string): VerifyRecoveryRequest {
  return { challengeToken: pending.challengeToken, code };
}
