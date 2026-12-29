import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const adjustInventorySchema = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullable().optional(),
  quantityDelta: z.coerce
    .number()
    .int()
    .refine((n) => n !== 0, 'quantityDelta cannot be zero'),
  type: z.enum(['RESTOCK', 'ADJUSTMENT']).default('ADJUSTMENT'),
  reason: z.string().trim().min(2).max(255),
});

export const listMovementsQuerySchema = paginationQuerySchema.extend({
  productId: z.uuid().optional(),
  variantId: z.uuid().optional(),
  orderId: z.uuid().optional(),
  type: z
    .enum(['INITIAL', 'RESTOCK', 'ADJUSTMENT', 'RESERVATION', 'RELEASE', 'SALE', 'RETURN'])
    .optional(),
});

export const listLowStockQuerySchema = paginationQuerySchema;

export type AdjustInventoryInput = z.infer<typeof adjustInventorySchema>;
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;
