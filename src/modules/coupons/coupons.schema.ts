import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const couponIdParamsSchema = z.object({
  id: z.uuid(),
});

export const listCouponsQuerySchema = paginationQuerySchema.extend({
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  search: z.string().trim().max(50).optional(),
});

export const createCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .toUpperCase()
    .regex(/^[A-Z0-9_-]+$/, 'Coupon code may only contain uppercase letters, numbers, - and _'),
  description: z.string().trim().max(500).optional(),
  discountType: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
  discountValue: z.coerce.number().positive(),
  minOrderValue: z.coerce.number().min(0).nullable().optional(),
  maxDiscount: z.coerce.number().positive().nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  usageLimit: z.coerce.number().int().positive().nullable().optional(),
  perUserLimit: z.coerce.number().int().positive().nullable().optional().default(1),
  isActive: z.boolean().optional().default(true),
  applicableCategoryIds: z.array(z.uuid()).optional().default([]),
  applicableProductIds: z.array(z.uuid()).optional().default([]),
});

export const updateCouponSchema = z
  .object({
    description: z.string().trim().max(500).nullable().optional(),
    discountType: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']).optional(),
    discountValue: z.coerce.number().positive().optional(),
    minOrderValue: z.coerce.number().min(0).nullable().optional(),
    maxDiscount: z.coerce.number().positive().nullable().optional(),
    startsAt: z.coerce.date().nullable().optional(),
    expiresAt: z.coerce.date().nullable().optional(),
    usageLimit: z.coerce.number().int().positive().nullable().optional(),
    perUserLimit: z.coerce.number().int().positive().nullable().optional(),
    isActive: z.boolean().optional(),
    applicableCategoryIds: z.array(z.uuid()).optional(),
    applicableProductIds: z.array(z.uuid()).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const validateCouponSchema = z.object({
  code: z.string().trim().min(1).max(40).toUpperCase(),
});

export type ListCouponsQuery = z.infer<typeof listCouponsQuerySchema>;
export type CreateCouponInput = z.infer<typeof createCouponSchema>;
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;
export type ValidateCouponInput = z.infer<typeof validateCouponSchema>;
