import { z } from 'zod';
import { BUSINESS_CATEGORIES } from '../enums';
import { emailSchema, optionalPhoneSchema, passwordSchema } from './common';

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, { error: 'Enter your full name' }).max(100),
  email: emailSchema,
  password: passwordSchema,
  businessName: z.string().trim().min(2, { error: 'Enter your business name' }).max(120),
  businessCategory: z.enum(BUSINESS_CATEGORIES, { error: 'Choose a business type' }),
  phone: optionalPhoneSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, { error: 'Enter your password' }).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(32).max(256),
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const verifyEmailSchema = z.object({ token: z.string().min(32).max(256) });
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
