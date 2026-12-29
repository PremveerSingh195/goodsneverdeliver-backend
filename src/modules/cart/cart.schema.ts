import { z } from 'zod';

export const cartItemIdParamsSchema = z.object({
  itemId: z.uuid(),
});

export const addToCartSchema = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullable().optional(),
  quantity: z.coerce.number().int().min(1).max(50).default(1),
});

export const updateCartItemSchema = z.object({
  quantity: z.coerce.number().int().min(1).max(50),
});

export const applyCartCouponSchema = z.object({
  code: z.string().trim().min(1).max(40).toUpperCase(),
});

export const selectCartShippingSchema = z.object({
  shippingMethodId: z.uuid(),
});

export const mergeCartSchema = z.object({
  guestToken: z.string().trim().min(16).max(200).optional(),
});

export type AddToCartInput = z.infer<typeof addToCartSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
export type ApplyCartCouponInput = z.infer<typeof applyCartCouponSchema>;
export type SelectCartShippingInput = z.infer<typeof selectCartShippingSchema>;
export type MergeCartInput = z.infer<typeof mergeCartSchema>;
