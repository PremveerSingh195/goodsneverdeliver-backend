import { z } from 'zod';

export const shippingMethodIdParamsSchema = z.object({
  id: z.uuid(),
});

export const createShippingMethodSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .toUpperCase()
    .regex(/^[A-Z0-9_-]+$/),
  description: z.string().trim().max(500).optional(),
  carrier: z.string().trim().max(100).optional(),
  price: z.coerce.number().min(0),
  freeShippingThreshold: z.coerce.number().positive().nullable().optional(),
  estimatedDaysMin: z.coerce.number().int().min(0).max(60).default(2),
  estimatedDaysMax: z.coerce.number().int().min(1).max(90).default(5),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.coerce.number().int().min(0).optional().default(0),
});

export const updateShippingMethodSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    carrier: z.string().trim().max(100).nullable().optional(),
    price: z.coerce.number().min(0).optional(),
    freeShippingThreshold: z.coerce.number().positive().nullable().optional(),
    estimatedDaysMin: z.coerce.number().int().min(0).max(60).optional(),
    estimatedDaysMax: z.coerce.number().int().min(1).max(90).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const calculateShippingSchema = z.object({
  shippingMethodId: z.uuid(),
  subtotal: z.coerce.number().min(0),
});

export type CreateShippingMethodInput = z.infer<typeof createShippingMethodSchema>;
export type UpdateShippingMethodInput = z.infer<typeof updateShippingMethodSchema>;
export type CalculateShippingInput = z.infer<typeof calculateShippingSchema>;
