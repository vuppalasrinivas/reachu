import { z } from 'zod';
import { optionalPhoneSchema, passwordSchema } from './common';

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2, { error: 'Enter your full name' }).max(100),
  phone: optionalPhoneSchema.transform((v) => v ?? null),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, { error: 'Enter your current password' }).max(128),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    error: 'Choose a password different from your current one',
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
