import type { MemberRole } from '@wa/shared';

/** Identity attached to the request by JwtAuthGuard. */
export interface AuthUser {
  userId: string;
  businessId: string;
  role: MemberRole;
  sessionId: string;
}

/** Client metadata recorded on sessions and audit logs. */
export interface RequestContext {
  ip?: string;
  userAgent?: string;
}

export interface AccessTokenClaims {
  sub: string;
  bid: string;
  role: MemberRole;
  sid: string;
}
