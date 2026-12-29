import { z } from 'zod';

export const addressIdParamsSchema = z.object({
  id: z.uuid(),
});

export const createAddressSchema = z.object({
  label: z.string().trim().min(1).max(50).default('Home'),
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(20),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().min(3).max(20),
  country: z.string().trim().min(2).max(3).default('IN'),
  isDefault: z.boolean().optional().default(false),
});

export const updateAddressSchema = z
  .object({
    label: z.string().trim().min(1).max(50).optional(),
    fullName: z.string().trim().min(2).max(100).optional(),
    phone: z.string().trim().min(7).max(20).optional(),
    line1: z.string().trim().min(3).max(200).optional(),
    line2: z.string().trim().max(200).nullable().optional(),
    city: z.string().trim().min(2).max(100).optional(),
    state: z.string().trim().min(2).max(100).optional(),
    postalCode: z.string().trim().min(3).max(20).optional(),
    country: z.string().trim().min(2).max(3).optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export type CreateAddressInput = z.infer<typeof createAddressSchema>;
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;
