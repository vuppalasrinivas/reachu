import { SetMetadata } from '@nestjs/common';
import type { MemberRole } from '@wa/shared';

export const MIN_ROLE_KEY = 'minRole';
/** Require at least this role (owner > admin > member) in the active business. */
export const MinRole = (role: MemberRole) => SetMetadata(MIN_ROLE_KEY, role);
