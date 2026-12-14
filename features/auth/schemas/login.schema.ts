import { z } from 'zod';

export const AUTH_MIN_PASSWORD_LENGTH = 6;
export const AUTH_MAX_PASSWORD_LENGTH = 500;

export const authEmailSchema = z
  .string()
  .trim()
  .email('Valid work email is required.')
  .max(200)
  .transform((v) => v.toLowerCase());

export const authRoleSchema = z.enum([
  'Admin',
  'IT',
  'Marketing',
  'Operation',
  'Backend',
  'Finance',
  'HR',
  'Other',
]);

export const loginInputSchema = z.object({
  email: authEmailSchema,
  password: z
    .string()
    .min(1, 'Work email and password are required.')
    .max(AUTH_MAX_PASSWORD_LENGTH),
  role: authRoleSchema.optional(),
});

export const changeTemporaryPasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, 'Current temporary password is required.')
      .max(AUTH_MAX_PASSWORD_LENGTH),
    newPassword: z
      .string()
      .min(
        AUTH_MIN_PASSWORD_LENGTH,
        `New password must be at least ${AUTH_MIN_PASSWORD_LENGTH} characters.`
      )
      .max(AUTH_MAX_PASSWORD_LENGTH),
    confirmPassword: z
      .string()
      .min(1, 'Please confirm your new password.')
      .max(AUTH_MAX_PASSWORD_LENGTH),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'New password and confirmation do not match.',
    path: ['confirmPassword'],
  });

export type LoginInput = z.infer<typeof loginInputSchema>;
export type ChangeTemporaryPasswordInput = z.infer<
  typeof changeTemporaryPasswordSchema
>;
