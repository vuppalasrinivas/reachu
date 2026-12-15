/** Graph error codes that mean the access token is no longer usable. */
const TOKEN_ERROR_CODES = new Set([190, 102]);
/** Throttling codes (app, account, phone number) and Meta's own "try again" codes. */
const RETRYABLE_CODES = new Set([1, 2, 4, 17, 32, 613, 80007, 130429, 131000, 131016, 131056]);
/**
 * Errors about the account or template rather than the recipient: every further send would
 * fail the same way. 368 policy block, 131031 account locked, 131042 payment problem,
 * 132001 template missing, 132015 template paused, 132016 template disabled.
 */
const ACCOUNT_OR_TEMPLATE_CODES = new Set([368, 131031, 131042, 132001, 132015, 132016]);

/**
 * An error from the WhatsApp provider. `message` is safe to show the business and to store:
 * it comes from Meta's error body or our own text, and never contains the access token.
 */
export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    readonly details: {
      httpStatus?: number;
      code?: number;
      subcode?: number;
      fbtraceId?: string;
      /** Network failure or timeout: the provider was not reached. */
      network?: boolean;
      /** The provider rejected the credential itself (e.g. Wati HTTP 401). */
      tokenInvalid?: boolean;
    } = {},
  ) {
    super(message.slice(0, 300));
    this.name = 'WhatsAppApiError';
  }

  get isTokenError(): boolean {
    if (this.details.tokenInvalid) return true;
    return this.details.code !== undefined && TOKEN_ERROR_CODES.has(this.details.code);
  }

  get isRetryable(): boolean {
    const { network, httpStatus, code } = this.details;
    if (network) return true;
    if (code !== undefined && RETRYABLE_CODES.has(code)) return true;
    return httpStatus !== undefined && (httpStatus === 429 || httpStatus >= 500);
  }

  /** Sending must stop for the whole campaign (token or account/template problem). */
  get stopsCampaign(): boolean {
    const { code } = this.details;
    return this.isTokenError || (code !== undefined && ACCOUNT_OR_TEMPLATE_CODES.has(code));
  }

  /**
   * Graph code 100: an id in the request does not exist or is not visible to this token.
   * Subcode 2388339 also uses code 100 but means the object exists and the call is not offered
   * for it (e.g. listing phone numbers of Meta's developer test account).
   */
  get isNotFound(): boolean {
    if (this.isUnsupportedForAccount) return false;
    return this.details.code === 100 || this.details.httpStatus === 404;
  }

  /** "This API is not supported for this WhatsApp Business Account." */
  get isUnsupportedForAccount(): boolean {
    return this.details.code === 100 && this.details.subcode === 2388339;
  }
}
