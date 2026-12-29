import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const orderIdParamsSchema = z.object({
  id: z.uuid(),
});

const addressSnapshotSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(20),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().min(3).max(20),
  country: z.string().trim().min(2).max(3).default('IN'),
});

export const createOrderSchema = z
  .object({
    shippingAddressId: z.uuid().optional(),
    shippingAddress: addressSnapshotSchema.optional(),
    billingAddressId: z.uuid().optional(),
    billingAddress: addressSnapshotSchema.optional(),
    shippingMethodId: z.uuid().optional(),
    couponCode: z.string().trim().min(1).max(40).toUpperCase().optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .refine((data) => Boolean(data.shippingAddressId || data.shippingAddress), {
    message: 'Either shippingAddressId or shippingAddress must be provided',
    path: ['shippingAddressId'],
  });

export const listMyOrdersQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'])
    .optional(),
});

export const adminListOrdersQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'])
    .optional(),
  paymentStatus: z
    .enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'])
    .optional(),
  userId: z.string().min(1).optional(),
  orderNumber: z.string().trim().max(50).optional(),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(3).max(500).default('Cancelled by customer'),
});

export const returnOrderSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

export const adminUpdateOrderStatusSchema = z.object({
  status: z.enum(['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED']),
  note: z.string().trim().max(500).optional(),
  trackingNumber: z.string().trim().max(100).optional(),
  carrier: z.string().trim().max(100).optional(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type ListMyOrdersQuery = z.infer<typeof listMyOrdersQuerySchema>;
export type AdminListOrdersQuery = z.infer<typeof adminListOrdersQuerySchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
export type ReturnOrderInput = z.infer<typeof returnOrderSchema>;
export type AdminUpdateOrderStatusInput = z.infer<typeof adminUpdateOrderStatusSchema>;
