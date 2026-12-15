import { BadRequestException } from '@nestjs/common';
import { normalizePhone } from '@wa/shared';

/** Normalises or throws a 400 with the reason attached to the given field. */
export function requirePhone(
  input: string,
  defaultCountry: string,
  field = 'phone',
): { e164: string; country: string | null } {
  const result = normalizePhone(input, defaultCountry);
  if (!result.ok) {
    throw new BadRequestException({
      message: result.reason,
      fieldErrors: { [field]: [result.reason] },
    });
  }
  return { e164: result.e164, country: result.country };
}
