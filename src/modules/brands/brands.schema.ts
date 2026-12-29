import { z } from 'zod';

export const brandIdParamsSchema = z.object({
  id: z.uuid(),
});

export const brandIdOrSlugParamsSchema = z.object({
  idOrSlug: z.string().trim().min(1),
});

export const listBrandsQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const createBrandSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  description: z.string().trim().max(1000).optional(),
  logoUrl: z.url().optional(),
  isActive: z.boolean().optional().default(true),
});

export const updateBrandSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .regex(/^[a-z0-9-]+$/)
      .optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    logoUrl: z.url().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export type ListBrandsQuery = z.infer<typeof listBrandsQuerySchema>;
export type CreateBrandInput = z.infer<typeof createBrandSchema>;
export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;
