import { z } from 'zod';
import { emailSchema, passwordSchema } from './common';

/** Roles that can be given by invitation or role change. There is one owner, set at sign-up. */
export const ASSIGNABLE_ROLES = ['admin', 'member'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export const inviteMemberSchema = z.object({
  email: emailSchema,
  role: z.enum(ASSIGNABLE_ROLES, { error: 'Choose a role' }),
});
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const changeRoleSchema = z.object({
  role: z.enum(ASSIGNABLE_ROLES, { error: 'Choose a role' }),
});
export type ChangeRoleInput = z.infer<typeof changeRoleSchema>;

export const acceptInviteSchema = z.object({
  token: z.string().min(32).max(256),
  fullName: z.string().trim().min(2, { error: 'Enter your full name' }).max(100),
  password: passwordSchema,
});
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
