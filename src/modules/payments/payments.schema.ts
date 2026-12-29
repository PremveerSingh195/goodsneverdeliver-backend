import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const paymentIdParamsSchema = z.object({
  paymentId: z.uuid(),
});

export const paymentOrderIdParamsSchema = z.object({
  orderId: z.uuid(),
});

export const createPaymentOrderSchema = z.object({
  orderId: z.uuid(),
});

export const verifyPaymentSchema = z.object({
  orderId: z.uuid(),
  razorpayOrderId: z.string().trim().min(5).max(100),
  razorpayPaymentId: z.string().trim().min(5).max(100),
  razorpaySignature: z.string().trim().min(10).max(256),
});

export const refundPaymentSchema = z.object({
  amount: z.coerce.number().positive().optional(),
  reason: z.string().trim().min(3).max(500).optional(),
  idempotencyKey: z.string().trim().min(10).max(100).optional(),
});

export const listPaymentsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED']).optional(),
  orderId: z.uuid().optional(),
});

export type CreatePaymentOrderInput = z.infer<typeof createPaymentOrderSchema>;
export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;
export type RefundPaymentInput = z.infer<typeof refundPaymentSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
