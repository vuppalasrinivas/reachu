import { describe, expect, it } from 'vitest';
import { acceptInviteSchema, inviteMemberSchema } from './team';

describe('team schemas', () => {
  it('normalises the invited email and only allows admin or member', () => {
    expect(inviteMemberSchema.parse({ email: ' Asha@Example.COM ', role: 'member' })).toEqual({
      email: 'asha@example.com',
      role: 'member',
    });
    expect(inviteMemberSchema.safeParse({ email: 'a@b.co', role: 'owner' }).success).toBe(false);
  });

  it('requires a name and a strong enough password to accept', () => {
    const token = 'x'.repeat(43);
    expect(
      acceptInviteSchema.safeParse({ token, fullName: 'A', password: 'secret123' }).success,
    ).toBe(false);
    expect(
      acceptInviteSchema.safeParse({ token, fullName: 'Asha', password: 'short' }).success,
    ).toBe(false);
    expect(
      acceptInviteSchema.safeParse({ token, fullName: 'Asha', password: 'secret123' }).success,
    ).toBe(true);
  });
});
