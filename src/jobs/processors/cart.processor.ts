import type { Job } from 'bullmq';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { sendTransactionalEmail } from '../../lib/resend.js';
import { renderAbandonedCartEmail } from '../templates/email-templates.js';

export interface AbandonedCartJobPayload {
  cartId: string;
  expectedUpdatedAt: string;
}

export async function processAbandonedCartJob(job: Job<AbandonedCartJobPayload>): Promise<{
  sent: boolean;
  reason?: string;
}> {
  const { cartId, expectedUpdatedAt } = job.data;

  const cart = await prisma.cart.findUnique({
    where: { id: cartId },
    include: {
      user: { select: { id: true, email: true, name: true, isActive: true } },
      items: { select: { quantity: true } },
    },
  });

  if (!cart || !cart.user || !cart.user.isActive) {
    return { sent: false, reason: 'cart_or_user_missing' };
  }

  if (cart.items.length === 0) {
    return { sent: false, reason: 'cart_empty' };
  }

  if (cart.reminderSentAt !== null) {
    return { sent: false, reason: 'reminder_already_sent' };
  }

  // If the customer modified the cart more recently, let the newer scheduled job handle it
  if (cart.updatedAt.toISOString() !== expectedUpdatedAt) {
    return { sent: false, reason: 'cart_updated_since_schedule' };
  }

  const itemCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const rendered = renderAbandonedCartEmail({
    customerName: cart.user.name,
    itemCount,
    frontendUrl: env.FRONTEND_URL,
  });

  const dateBucket = new Date().toISOString().slice(0, 10);
  await sendTransactionalEmail({
    to: cart.user.email,
    template: 'abandoned-cart',
    ...rendered,
    idempotencyKey: `abandoned-cart:${cart.id}:${dateBucket}`,
  });

  await prisma.cart.update({
    where: { id: cart.id },
    data: { reminderSentAt: new Date() },
  });

  return { sent: true };
}
