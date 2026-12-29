import type { Job } from 'bullmq';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import {
  InventoryReservationStatus,
  OrderStatus,
  PaymentStatus,
  ProductStatus,
  UserRole,
} from '../../src/generated/prisma/client.js';
import { processAbandonedCartJob } from '../../src/jobs/processors/cart.processor.js';
import { processEmailJob } from '../../src/jobs/processors/email.processor.js';
import { processInventoryJob } from '../../src/jobs/processors/inventory.processor.js';
import { processNotificationJob } from '../../src/jobs/processors/notification.processor.js';
import { prisma } from '../../src/lib/prisma.js';
import { resetEmailSenderAdapter, setEmailSenderAdapter } from '../../src/lib/resend.js';
import { createAuthenticatedAgent, resetDatabase } from '../helpers/db.js';

describe('Phase 7 Background Jobs, Resend Emails, Notifications & Upload Security', () => {
  const app = createApp();

  beforeEach(async () => {
    await resetDatabase();
    resetEmailSenderAdapter();
  });

  afterEach(() => {
    resetEmailSenderAdapter();
  });

  afterAll(async () => {
    await resetDatabase();
  });

  it('delivers transactional emails idempotently via Resend adapter & handles retries safely', async () => {
    const sendSpy = vi.fn().mockResolvedValue({ messageId: 'msg_test_001' });
    setEmailSenderAdapter({ send: sendSpy });

    const job = {
      data: {
        type: 'order-confirmation' as const,
        orderId: '11111111-1111-4111-8111-111111111111',
        orderNumber: 'ORD-20261218-TEST01',
        to: 'customer@example.com',
        customerName: 'Aarav',
        totalAmount: 2499,
        currency: 'INR',
      },
    } as Job<Parameters<typeof processEmailJob>[0]['data']>;

    await processEmailJob(job);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Retry with identical job/idempotencyKey must NOT resend email
    await processEmailJob(job);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    const logRow = await prisma.emailLog.findUniqueOrThrow({
      where: { idempotencyKey: 'order-confirm:11111111-1111-4111-8111-111111111111' },
    });
    expect(logRow.status).toBe('SENT');
    expect(logRow.providerMessageId).toBe('msg_test_001');
  });

  it('releases expired inventory reservations & cancels unpaid PENDING orders', async () => {
    const { user } = await createAuthenticatedAgent(app, {
      email: 'expired@orders.dev',
      password: 'Password@123',
    });

    const category = await prisma.category.create({
      data: { name: 'Gadgets', slug: 'gadgets' },
    });
    const product = await prisma.product.create({
      data: {
        name: 'Smart Lamp',
        slug: 'smart-lamp',
        description: 'Wi-Fi connected smart desk lamp.',
        sku: 'LAMP-001',
        price: 1500,
        stockQuantity: 10,
        reservedQuantity: 3,
        categoryId: category.id,
        status: ProductStatus.ACTIVE,
      },
    });

    const order = await prisma.order.create({
      data: {
        orderNumber: 'ORD-EXPIRED-001',
        userId: user.id,
        status: OrderStatus.PENDING,
        paymentStatus: PaymentStatus.PENDING,
        shippingMethodName: 'Standard',
        subtotalAmount: 4500,
        totalAmount: 4500,
      },
    });

    await prisma.inventoryReservation.create({
      data: {
        orderId: order.id,
        productId: product.id,
        quantity: 3,
        status: InventoryReservationStatus.ACTIVE,
        expiresAt: new Date(Date.now() - 60_000), // Already expired 1 minute ago
      },
    });

    const result = await processInventoryJob({
      data: { task: 'release-expired-reservations' },
    } as Job<{ task: 'release-expired-reservations' }>);

    expect(result.releasedReservations).toBe(1);
    expect(result.cancelledOrders).toBe(1);

    const refreshedProduct = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(refreshedProduct.reservedQuantity).toBe(0);
    expect(refreshedProduct.stockQuantity).toBe(10);

    const refreshedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(refreshedOrder.status).toBe(OrderStatus.CANCELLED);
  });

  it('processes low-stock notifications, abandoned cart reminders & rejects spoofed image uploads', async () => {
    const sendSpy = vi.fn().mockResolvedValue({ messageId: 'msg_cart_001' });
    setEmailSenderAdapter({ send: sendSpy });

    const { agent: adminAgent } = await createAuthenticatedAgent(app, {
      email: 'admin@notif.dev',
      password: 'Password@123',
      role: UserRole.ADMIN,
    });
    const { agent: buyerAgent, user: buyer } = await createAuthenticatedAgent(app, {
      email: 'buyer@notif.dev',
      password: 'Password@123',
    });

    const category = await prisma.category.create({
      data: { name: 'Peripherals', slug: 'peripherals' },
    });
    const product = await prisma.product.create({
      data: {
        name: 'USB Hub',
        slug: 'usb-hub',
        description: '7-in-1 aluminum USB-C hub.',
        sku: 'HUB-001',
        price: 1200,
        stockQuantity: 10,
        categoryId: category.id,
        status: ProductStatus.ACTIVE,
      },
    });

    // Reject fake JPEG (plain text disguised as image/jpeg)
    const fakeImageUpload = await adminAgent
      .post(`/api/v1/products/${product.id}/images`)
      .attach('images', Buffer.from('not-a-real-jpeg-file-payload'), {
        filename: 'payload.jpg',
        contentType: 'image/jpeg',
      });
    expect(fakeImageUpload.status).toBe(400);

    // Low-stock notification deduplication
    const lowStockJob = {
      data: {
        kind: 'low-stock' as const,
        payload: {
          productId: product.id,
          sku: 'HUB-001',
          name: 'USB Hub',
          availableStock: 2,
          threshold: 5,
        },
      },
    } as Job<Parameters<typeof processNotificationJob>[0]['data']>;

    await processNotificationJob(lowStockJob);
    await processNotificationJob(lowStockJob);

    const adminNotifs = await adminAgent.get('/api/v1/notifications');
    expect(adminNotifs.status).toBe(200);
    expect(adminNotifs.body.data).toHaveLength(1);

    await adminAgent.patch('/api/v1/notifications/read-all');

    // Abandoned cart processor
    await buyerAgent.post('/api/v1/cart/items').send({ productId: product.id, quantity: 1 });
    const cart = await prisma.cart.findUniqueOrThrow({ where: { userId: buyer.id } });

    const cartResult = await processAbandonedCartJob({
      data: {
        cartId: cart.id,
        expectedUpdatedAt: cart.updatedAt.toISOString(),
      },
    } as Job<{ cartId: string; expectedUpdatedAt: string }>);

    expect(cartResult.sent).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Re-running does not send duplicate reminder
    const secondCartResult = await processAbandonedCartJob({
      data: {
        cartId: cart.id,
        expectedUpdatedAt: cart.updatedAt.toISOString(),
      },
    } as Job<{ cartId: string; expectedUpdatedAt: string }>);
    expect(secondCartResult.sent).toBe(false);
    expect(secondCartResult.reason).toBe('reminder_already_sent');
  });
});
