import { z } from 'zod';

export const wishlistProductParamsSchema = z.object({
  productId: z.uuid(),
});

export const addWishlistItemSchema = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullable().optional(),
});

export type AddWishlistItemInput = z.infer<typeof addWishlistItemSchema>;
