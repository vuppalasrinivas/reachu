import type { BusinessDto, UserDto } from '@wa/shared';
import type { Business, User } from '@wa/db';

export function toUserDto(u: User): UserDto {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    phone: u.phoneE164,
    emailVerified: u.emailVerifiedAt !== null,
  };
}

export function toBusinessDto(b: Business): BusinessDto {
  return {
    id: b.id,
    name: b.name,
    slug: b.slug,
    category: b.category,
    phone: b.phoneE164,
    email: b.email,
    city: b.city,
    state: b.state,
    countryCode: b.countryCode,
    timezone: b.timezone,
    gstin: b.gstin,
    createdAt: b.createdAt.toISOString(),
  };
}
