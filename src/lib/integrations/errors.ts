/** Stored credentials could not be decrypted; the account must be reconnected. */
export class DecryptError extends Error {}

export const DECRYPT_REASON = "stored credentials could not be decrypted; reconnect this account";
const REAUTH_REASONS = new Set(["invalid_grant", "no_refresh_token", DECRYPT_REASON]);

/** A Google access token could not be obtained. `reason` is the token layer's reason code. */
export class TokenFailureError extends Error {
  readonly reason: string;
  constructor(message: string, reason: string) {
    super(message);
    this.name = "TokenFailureError";
    this.reason = reason;
  }
  get needsReauth(): boolean {
    return REAUTH_REASONS.has(this.reason);
  }
}
