import Razorpay from 'razorpay';
import {
  validatePaymentVerification,
  validateWebhookSignature,
} from 'razorpay/dist/utils/razorpay-utils.js';
import { env } from '../config/env.js';
import { ExternalServiceError, PaymentError } from '../utils/errors.js';

export interface RazorpayOrderCreateParams {
  amount: number; // integer minor units (e.g. paise)
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

export interface RazorpayPaymentEntity {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  method?: string;
  error_description?: string;
}

export interface RazorpayRefundResponse {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: string;
}

export interface RazorpayGateway {
  createOrder(params: RazorpayOrderCreateParams): Promise<RazorpayOrderResponse>;
  fetchPayment(paymentId: string): Promise<RazorpayPaymentEntity>;
  fetchOrderPayments(razorpayOrderId: string): Promise<RazorpayPaymentEntity[]>;
  createRefund(params: {
    paymentId: string;
    amountMinor?: number;
    notes?: Record<string, string>;
    idempotencyKey?: string;
  }): Promise<RazorpayRefundResponse>;
  verifyCheckoutSignature(params: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }): boolean;
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
}

let cachedClient: Razorpay | null = null;

function getClient(): Razorpay {
  if (!env.RAZORPAY_ENABLED) {
    throw new ExternalServiceError(
      'Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.',
    );
  }
  if (!cachedClient) {
    cachedClient = new Razorpay({
      key_id: env.RAZORPAY_KEY_ID!,
      key_secret: env.RAZORPAY_KEY_SECRET!,
    });
  }
  return cachedClient;
}

const defaultGateway: RazorpayGateway = {
  async createOrder(params) {
    const client = getClient();
    try {
      const order = await client.orders.create({
        amount: params.amount,
        currency: params.currency,
        receipt: params.receipt,
        notes: params.notes,
      });
      return {
        id: order.id,
        amount: Number(order.amount),
        currency: order.currency,
        receipt: order.receipt ?? params.receipt,
        status: order.status,
      };
    } catch (err) {
      throw new PaymentError(
        `Failed to create Razorpay order: ${err instanceof Error ? err.message : 'Unknown error'}`,
        [],
        502,
      );
    }
  },

  async fetchPayment(paymentId) {
    const client = getClient();
    try {
      const payment = await client.payments.fetch(paymentId);
      return {
        id: payment.id,
        order_id: payment.order_id,
        amount: Number(payment.amount),
        currency: payment.currency,
        status: payment.status,
        method: payment.method,
        error_description: payment.error_description ?? undefined,
      };
    } catch (err) {
      throw new PaymentError(
        `Failed to fetch Razorpay payment: ${err instanceof Error ? err.message : 'Unknown error'}`,
        [],
        502,
      );
    }
  },

  async fetchOrderPayments(razorpayOrderId) {
    const client = getClient();
    try {
      const result = await client.orders.fetchPayments(razorpayOrderId);
      return (result.items ?? []).map((payment) => ({
        id: payment.id,
        order_id: payment.order_id,
        amount: Number(payment.amount),
        currency: payment.currency,
        status: payment.status,
        method: payment.method,
        error_description: payment.error_description ?? undefined,
      }));
    } catch (err) {
      throw new PaymentError(
        `Failed to fetch Razorpay order payments: ${err instanceof Error ? err.message : 'Unknown error'}`,
        [],
        502,
      );
    }
  },

  async createRefund(params) {
    const client = getClient();
    try {
      const refundOptions: {
        amount?: number;
        notes?: Record<string, string>;
      } = {};
      if (params.amountMinor !== undefined) {
        refundOptions.amount = params.amountMinor;
      }
      if (params.notes) {
        refundOptions.notes = params.notes;
      }

      const refund = await client.payments.refund(params.paymentId, refundOptions);
      return {
        id: refund.id,
        payment_id: refund.payment_id,
        amount: Number(refund.amount ?? params.amountMinor ?? 0),
        currency: refund.currency,
        status: refund.status,
      };
    } catch (err) {
      throw new PaymentError(
        `Failed to process Razorpay refund: ${err instanceof Error ? err.message : 'Unknown error'}`,
        [],
        502,
      );
    }
  },

  verifyCheckoutSignature(params) {
    if (!env.RAZORPAY_KEY_SECRET) {
      throw new ExternalServiceError('RAZORPAY_KEY_SECRET is not configured');
    }
    return validatePaymentVerification(
      {
        order_id: params.razorpayOrderId,
        payment_id: params.razorpayPaymentId,
      },
      params.razorpaySignature,
      env.RAZORPAY_KEY_SECRET,
    );
  },

  verifyWebhookSignature(rawBody, signature) {
    if (!env.RAZORPAY_WEBHOOK_SECRET) {
      throw new ExternalServiceError('RAZORPAY_WEBHOOK_SECRET is not configured');
    }
    return validateWebhookSignature(rawBody, signature, env.RAZORPAY_WEBHOOK_SECRET);
  },
};

let activeGateway: RazorpayGateway = defaultGateway;

export function setRazorpayGateway(gateway: RazorpayGateway): void {
  activeGateway = gateway;
}

export function resetRazorpayGateway(): void {
  activeGateway = defaultGateway;
}

export function getRazorpayGateway(): RazorpayGateway {
  return activeGateway;
}
