import { z } from 'zod';

import { parseDecimalInput } from '@/utils/format';

// Les messages sont des clés de traduction (voir src/i18n), traduites à l'affichage.

export const loginSchema = z.object({
  email: z.string().email('validation.emailInvalid'),
  password: z.string().min(1, 'validation.passwordRequired'),
  rememberMe: z.boolean(),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const PASSWORD_MISMATCH_MESSAGE = 'validation.passwordMismatch';

/** Limite de BCrypt côté API : au-delà de 72 octets (UTF-8), le mot de passe serait tronqué. */
export const PASSWORD_MAX_BYTES = 72;

/** Taille des colonnes prénom et nom côté API. */
export const NAME_MAX_LENGTH = 100;

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

const newPasswordField = z
  .string()
  .min(8, 'validation.passwordTooShort')
  .refine((value) => utf8ByteLength(value) <= PASSWORD_MAX_BYTES, {
    message: 'validation.passwordTooLong',
  });
const passwordConfirmationField = z.string().min(1, 'validation.passwordConfirmationRequired');

export const registerSchema = z
  .object({
    firstName: z
      .string()
      .min(1, 'validation.firstNameRequired')
      .max(NAME_MAX_LENGTH, 'validation.firstNameTooLong'),
    lastName: z
      .string()
      .min(1, 'validation.lastNameRequired')
      .max(NAME_MAX_LENGTH, 'validation.lastNameTooLong'),
    email: z.string().email('validation.emailInvalid'),
    password: newPasswordField,
    confirmPassword: passwordConfirmationField,
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: PASSWORD_MISMATCH_MESSAGE,
    path: ['confirmPassword'],
  });

export type RegisterFormValues = z.infer<typeof registerSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'profile.currentPasswordRequired'),
    newPassword: newPasswordField,
    confirmPassword: passwordConfirmationField,
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: PASSWORD_MISMATCH_MESSAGE,
    path: ['confirmPassword'],
  });

export type ChangePasswordFormValues = z.infer<typeof changePasswordSchema>;

export const resendConfirmationSchema = z.object({
  email: z.string().email('validation.emailInvalid'),
});

export type ResendConfirmationFormValues = z.infer<typeof resendConfirmationSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().email('validation.emailInvalid'),
});

export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

const NON_NEGATIVE_NUMBER_PATTERN = /^\d+(?:[.,]\d+)?$/;
const POSITIVE_INTEGER_PATTERN = /^\d+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const notificationSettingsSchema = z.object({
  expirationAlertDays: z
    .string()
    .trim()
    .min(1, 'validation.alertDaysRequired')
    .regex(POSITIVE_INTEGER_PATTERN, 'validation.positiveInteger')
    .transform((value) => Number.parseInt(value, 10))
    .refine((value) => value >= 1, {
      message: 'validation.alertDaysMin',
    }),
});

export type NotificationSettingsFormValues = z.input<typeof notificationSettingsSchema>;

export const stockFormSchema = z.object({
  productName: z.string().trim().min(1, 'validation.productNameRequired'),
  categoryId: z.string().min(1, 'validation.categoryRequired'),
  quantityTypeId: z.string().optional(),
  baseUnitId: z.string().optional(),
  quantity: z
    .string()
    .trim()
    .min(1, 'validation.quantityRequired')
    .refine((value) => NON_NEGATIVE_NUMBER_PATTERN.test(value), {
      message: 'validation.quantityInvalid',
    }),
  lowThreshold: z
    .string()
    .trim()
    .optional()
    .refine((value) => !value || NON_NEGATIVE_NUMBER_PATTERN.test(value), {
      message: 'validation.lowThresholdInvalid',
    }),
  expirationDate: z
    .string()
    .trim()
    .optional()
    .refine((value) => !value || ISO_DATE_PATTERN.test(value), {
      message: 'validation.dateFormat',
    }),
});

export type StockFormValues = z.infer<typeof stockFormSchema>;

export const categoryFormSchema = z.object({
  name: z.string().trim().min(1, 'validation.categoryNameRequired'),
  color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/, 'validation.colorRequired'),
});

export type CategoryFormValues = z.infer<typeof categoryFormSchema>;

export const recipeIngredientFormSchema = z.object({
  productId: z.string().min(1, 'validation.productRequired'),
  productName: z.string().min(1, 'validation.productRequired'),
  quantity: z
    .string()
    .trim()
    .min(1, 'validation.quantityRequired')
    .refine((value) => NON_NEGATIVE_NUMBER_PATTERN.test(value), {
      message: 'validation.quantityInvalid',
    })
    .refine((value) => parseDecimalInput(value) > 0, {
      message: 'validation.quantityPositive',
    }),
  unitId: z.string().min(1, 'validation.unitRequired'),
  unitLabel: z.string().min(1, 'validation.unitRequired'),
});

export const recipeFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'validation.recipeNameRequired')
    .max(200, 'validation.recipeNameTooLong'),
  ingredients: z.array(recipeIngredientFormSchema).min(1, 'validation.ingredientsRequired'),
});

export type RecipeIngredientFormValues = z.infer<typeof recipeIngredientFormSchema>;
export type RecipeFormValues = z.infer<typeof recipeFormSchema>;
