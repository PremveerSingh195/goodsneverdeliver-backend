import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const reviewIdParamsSchema = z.object({
  id: z.uuid(),
});

export const reviewProductParamsSchema = z.object({
  productId: z.uuid(),
});

export const listProductReviewsQuerySchema = paginationQuerySchema.extend({
  rating: z.coerce.number().int().min(1).max(5).optional(),
});

export const createReviewSchema = z.object({
  productId: z.uuid(),
  rating: z.coerce.number().int().min(1).max(5),
  title: z.string().trim().min(2).max(150).optional(),
  comment: z.string().trim().min(5).max(2000).optional(),
});

export const updateReviewSchema = z
  .object({
    rating: z.coerce.number().int().min(1).max(5).optional(),
    title: z.string().trim().min(2).max(150).nullable().optional(),
    comment: z.string().trim().min(5).max(2000).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export type ListProductReviewsQuery = z.infer<typeof listProductReviewsQuerySchema>;
export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type UpdateReviewInput = z.infer<typeof updateReviewSchema>;
