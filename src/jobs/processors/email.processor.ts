import type { Job } from 'bullmq';
import { env } from '../../config/env.js';
import type { AuthEmailJob } from '../../lib/email-dispatcher.js';
import type { OrderEmailPayload } from '../../lib/job-dispatcher.js';
import { sendTransactionalEmail } from '../../lib/resend.js';
import { sha256Hex } from '../../utils/crypto.js';
import {
  renderAbandonedCartEmail,
  renderCancellationConfirmationEmail,
  renderDeliveryConfirmationEmail,
  renderOrderConfirmationEmail,
  renderPasswordResetEmail,
  renderPaymentConfirmationEmail,
  renderRefundConfirmationEmail,
  renderShippingNotificationEmail,
  renderVerificationEmail,
  renderWelcomeEmail,
} from '../templates/email-templates.js';

export type EmailQueuePayload =
  | AuthEmailJob
  | OrderEmailPayload
  | {
      type: 'abandoned-cart';
      cartId: string;
      to: string;
      customerName: string;
      itemCount: number;
      reminderBucket: string;
    };

export async function processEmailJob(job: Job<EmailQueuePayload>): Promise<void> {
  const data = job.data;

  switch (data.type) {
    case 'welcome': {
      const rendered = renderWelcomeEmail({ name: data.name });
      await sendTransactionalEmail({
        to: data.to,
        template: 'welcome',
        ...rendered,
        idempotencyKey: `welcome:${data.userId}`,
      });
      return;
    }

    case 'verification': {
      const rendered = renderVerificationEmail({ name: data.name, url: data.url });
      await sendTransactionalEmail({
        to: data.to,
        template: 'verification',
        ...rendered,
        idempotencyKey: `verify:${sha256Hex(data.token)}`,
      });
      return;
    }

    case 'password-reset': {
      const rendered = renderPasswordResetEmail({ name: data.name, url: data.url });
      await sendTransactionalEmail({
        to: data.to,
        template: 'password-reset',
        ...rendered,
        idempotencyKey: `reset:${sha256Hex(data.token)}`,
      });
      return;
    }

    case 'order-confirmation': {
      const rendered = renderOrderConfirmationEmail({
        customerName: data.customerName,
        orderNumber: data.orderNumber,
        totalAmount: data.totalAmount ?? 0,
        currency: data.currency ?? env.DEFAULT_CURRENCY,
      });
      await sendTransactionalEmail({
        to: data.to,
        template: 'order-confirmation',
        ...rendered,
        idempotencyKey: `order-confirm:${data.orderId}`,
      });
      return;
    }

    case 'payment-confirmation': {
      const rendered = renderPaymentConfirmationEmail({
        customerName: data.customerName,
        orderNumber: data.orderNumber,
        totalAmount: data.totalAmount ?? 0,
        currency: data.currency ?? env.DEFAULT_CURRENCY,
      });
      await sendTransactionalEmail({
        to: data.to,
        template: 'payment-confirmation',
        ...rendered,
        idempotencyKey: `payment-confirm:${data.orderId}`,
      });
      return;
    }

    case 'shipping-notification': {
      const rendered = renderShippingNotificationEmail({
        customerName: data.customerName,
        orderNumber: data.orderNumber,
        trackingNumber: data.trackingNumber,
        carrier: data.carrier,
      });
      await sendTransactionalEmail({
        to: data.to,
        template: 'shipping-notification',
        ...rendered,
        idempotencyKey: `shipping:${data.orderId}:${data.trackingNumber ?? 'none'}`,
      });
      return;
    }

    case 'delivery-confirmation': {
      const rendered = renderDeliveryConfirmationEmail({
        customerName: data.customerName,
        orderNumber: data.orderNumber,
      });
      await sendTransactionalEmail({
        to: data.to,
        template: 'delivery-confirmation',
        ...rendered,
        idempotencyKey: `delivery:${data.orderId}`,
      });
      return;
    }

    case 'cancellation-confirmation': {
      const rendered = renderCancellationConfirmationEmail({
        customerName: data.customerName,
        orderNumber: data.orderNumber,
        reason: data.reason,
      });
      await sendTransactionalEmail({
        to: data.to,
        template: 'cancellation-confirmation',
        ...rendered,
        idempotencyKey: `cancel:${data.orderId}`,
      });
      return;
    }

    case 'refund-confirmation': {
      const rendered = renderRefundConfirmationEmail({
        customerName: data.customerName,
        orderNumber: data.orderNumber,
        refundAmount: data.refundAmount ?? 0,
        currency: data.currency ?? env.DEFAULT_CURRENCY,
        reason: data.reason,
      });
      await sendTransactionalEmail({
        to: data.to,
        template: 'refund-confirmation',
        ...rendered,
        idempotencyKey: `refund:${data.orderId}:${data.refundAmount ?? 0}`,
      });
      return;
    }

    case 'abandoned-cart': {
      const rendered = renderAbandonedCartEmail({
        customerName: data.customerName,
        itemCount: data.itemCount,
        frontendUrl: env.FRONTEND_URL,
      });
      await sendTransactionalEmail({
        to: data.to,
        template: 'abandoned-cart',
        ...rendered,
        idempotencyKey: `abandoned-cart:${data.cartId}:${data.reminderBucket}`,
      });
      return;
    }
  }
}
