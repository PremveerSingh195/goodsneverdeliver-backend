import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const productIdParamsSchema = z.object({
  id: z.uuid(),
});

export const productSlugParamsSchema = z.object({
  slug: z.string().trim().min(1),
});

export const productCategoryParamsSchema = z.object({
  categoryIdOrSlug: z.string().trim().min(1),
});

export const productBrandParamsSchema = z.object({
  brandIdOrSlug: z.string().trim().min(1),
});

export const productVariantParamsSchema = z.object({
  id: z.uuid(),
  variantId: z.uuid(),
});

export const productImageParamsSchema = z.object({
  id: z.uuid(),
  imageId: z.uuid(),
});

const optionalBooleanParam = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));

export const listProductsQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(150).optional(),
  search: z.string().trim().max(150).optional(),
  category: z.string().trim().min(1).optional(),
  brand: z.string().trim().min(1).optional(),
  seller: z.string().trim().min(1).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  inStock: optionalBooleanParam,
  featured: optionalBooleanParam,
  sort: z
    .enum(['newest', 'price_asc', 'price_desc', 'popularity', 'rating'])
    .optional()
    .default('newest'),
});

export const adminListProductsQuerySchema = listProductsQuerySchema.extend({
  status: z
    .enum(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHED', 'ACTIVE', 'ARCHIVED'])
    .optional(),
});

export const productAttributeInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(255),
  sortOrder: z.coerce.number().int().min(0).optional().default(0),
});

export const createProductVariantSchema = z.object({
  sku: z.string().trim().min(2).max(100),
  name: z.string().trim().min(1).max(120),
  color: z.string().trim().max(50).optional(),
  size: z.string().trim().max(50).optional(),
  attributes: z.record(z.string(), z.string()).optional(),
  price: z.coerce.number().positive(),
  compareAtPrice: z.coerce.number().positive().nullable().optional(),
  stockQuantity: z.coerce.number().int().min(0).default(0),
  lowStockThreshold: z.coerce.number().int().min(0).default(5),
  isActive: z.boolean().optional().default(true),
});

export const updateProductVariantSchema = z
  .object({
    sku: z.string().trim().min(2).max(100).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    color: z.string().trim().max(50).nullable().optional(),
    size: z.string().trim().max(50).nullable().optional(),
    attributes: z.record(z.string(), z.string()).nullable().optional(),
    price: z.coerce.number().positive().optional(),
    compareAtPrice: z.coerce.number().positive().nullable().optional(),
    lowStockThreshold: z.coerce.number().int().min(0).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const createProductSchema = z.object({
  name: z.string().trim().min(2).max(200),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(220)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  description: z.string().trim().min(5).max(10000),
  shortDescription: z.string().trim().max(500).optional(),
  sku: z.string().trim().min(2).max(100),
  price: z.coerce.number().positive(),
  compareAtPrice: z.coerce.number().positive().nullable().optional(),
  stockQuantity: z.coerce.number().int().min(0).default(0),
  lowStockThreshold: z.coerce.number().int().min(0).default(5),
  categoryId: z.uuid(),
  brandId: z.uuid().nullable().optional(),
  status: z
    .enum(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHED', 'ACTIVE', 'ARCHIVED'])
    .optional()
    .default('DRAFT'),
  isFeatured: z.boolean().optional().default(false),
  attributes: z.array(productAttributeInputSchema).optional(),
  variants: z.array(createProductVariantSchema).optional(),
});

export const updateProductSchema = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(220)
      .regex(/^[a-z0-9-]+$/)
      .optional(),
    description: z.string().trim().min(5).max(10000).optional(),
    shortDescription: z.string().trim().max(500).nullable().optional(),
    sku: z.string().trim().min(2).max(100).optional(),
    price: z.coerce.number().positive().optional(),
    compareAtPrice: z.coerce.number().positive().nullable().optional(),
    lowStockThreshold: z.coerce.number().int().min(0).optional(),
    categoryId: z.uuid().optional(),
    brandId: z.uuid().nullable().optional(),
    isFeatured: z.boolean().optional(),
    attributes: z.array(productAttributeInputSchema).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const updateProductImageSchema = z
  .object({
    altText: z.string().trim().max(200).nullable().optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
    isPrimary: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type AdminListProductsQuery = z.infer<typeof adminListProductsQuerySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type CreateProductVariantInput = z.infer<typeof createProductVariantSchema>;
export type UpdateProductVariantInput = z.infer<typeof updateProductVariantSchema>;
export type UpdateProductImageInput = z.infer<typeof updateProductImageSchema>;
