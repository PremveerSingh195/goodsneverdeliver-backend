import type { PaymentStatus, RefundStatus } from '../../generated/prisma/client.js';

export interface RazorpayCheckoutPayload {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  razorpayOrderId: string;
  amount: number;
  amountMinorUnits: number;
  currency: string;
  keyId: string;
}

export interface PaymentView {
  id: string;
  orderId: string;
  status: PaymentStatus;
  amount: number;
  currency: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  method: string | null;
  paidAt: Date | null;
  failedAt: Date | null;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  refunds: Array<{
    id: string;
    razorpayRefundId: string | null;
    amount: number;
    status: RefundStatus;
    reason: string | null;
    processedAt: Date | null;
    createdAt: Date;
  }>;
}
