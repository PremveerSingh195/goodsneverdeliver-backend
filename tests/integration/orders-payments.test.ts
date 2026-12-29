import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { ProductStatus, UserRole } from '../../src/generated/prisma/client.js';
import { prisma } from '../../src/lib/prisma.js';
import {
  getRazorpayGateway,
  resetRazorpayGateway,
  setRazorpayGateway,
} from '../../src/lib/razorpay.js';
import { createAuthenticatedAgent, resetDatabase } from '../helpers/db.js';

describe('Phase 6 Orders, Inventory Reservations & Razorpay Payments', () => {
  const app = createApp();

  beforeEach(async () => {
    await resetDatabase();
    resetRazorpayGateway();
  });

  afterEach(() => {
    resetRazorpayGateway();
  });

  afterAll(async () => {
    await resetDatabase();
  });

  async function setupOrderFixtures(stockQuantity = 3) {
    const category = await prisma.category.create({
      data: { name: 'Electronics', slug: 'electronics' },
    });
    const product = await prisma.product.create({
      data: {
        name: 'Mechanical Keyboard',
        slug: 'mech-keyboard',
        description: 'Gasket mounted mechanical keyboard.',
        sku: 'KB-001',
        price: 5000,
        stockQuantity,
        lowStockThreshold: 2,
        categoryId: category.id,
        status: ProductStatus.ACTIVE,
      },
    });
    const shipping = await prisma.shippingMethod.create({
      data: {
        name: 'Standard',
        code: 'STANDARD',
        price: 100,
        freeShippingThreshold: 10000,
        isActive: true,
      },
    });
    const coupon = await prisma.coupon.create({
      data: {
        code: 'SAVE500',
        discountType: 'FIXED_AMOUNT',
        discountValue: 500,
        usageLimit: 5,
        perUserLimit: 1,
        isActive: true,
      },
    });

    return { category, product, shipping, coupon };
  }

  it('creates idempotent order, reserves inventory, verifies real Razorpay signature & supports refund', async () => {
    const { product, shipping } = await setupOrderFixtures(5);
    const { agent: adminAgent } = await createAuthenticatedAgent(app, {
      email: 'admin@orders.dev',
      password: 'Password@123',
      role: UserRole.ADMIN,
    });
    const { agent: buyerAgent, user: buyer } = await createAuthenticatedAgent(app, {
      email: 'buyer@orders.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });

    // Save address
    const addrRes = await buyerAgent.post('/api/v1/addresses').send({
      fullName: 'Rohan Mehta',
      phone: '+919900112233',
      line1: '123 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      postalCode: '411001',
    });
    const addressId = addrRes.body.data.id as string;

    // Add 2 items + apply coupon
    await buyerAgent.post('/api/v1/cart/items').send({
      productId: product.id,
      quantity: 2,
    });
    await buyerAgent.post('/api/v1/cart/coupon').send({ code: 'SAVE500' });

    // Place order with Idempotency-Key (subtotal 10000 - 500 = 9500 < free threshold 10000 => +100 shipping = 9600)
    const idempotencyKey = 'checkout-idem-key-001';
    const orderRes1 = await buyerAgent
      .post('/api/v1/orders')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        shippingAddressId: addressId,
        shippingMethodId: shipping.id,
      });

    expect(orderRes1.status).toBe(201);
    expect(orderRes1.body.data.subtotalAmount).toBe(10000);
    expect(orderRes1.body.data.discountAmount).toBe(500);
    expect(orderRes1.body.data.shippingAmount).toBe(100);
    expect(orderRes1.body.data.totalAmount).toBe(9600);
    expect(orderRes1.body.data.status).toBe('PENDING');

    const orderId = orderRes1.body.data.id as string;

    // Retry with same Idempotency-Key returns same order without double-reserving stock
    const orderRes2 = await buyerAgent
      .post('/api/v1/orders')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        shippingAddressId: addressId,
        shippingMethodId: shipping.id,
      });
    expect(orderRes2.status).toBe(200);
    expect(orderRes2.body.data.id).toBe(orderId);

    // Check product stock reserved = 2, stockQuantity = 5
    const midProduct = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(midProduct.stockQuantity).toBe(5);
    expect(midProduct.reservedQuantity).toBe(2);

    // Mock Razorpay network calls while keeping real HMAC signature verification!
    const realGateway = getRazorpayGateway();
    const rpOrderId = 'order_test_999999';
    const rpPaymentId = 'pay_test_888888';

    setRazorpayGateway({
      createOrder: vi.fn().mockResolvedValue({
        id: rpOrderId,
        amount: 960000,
        currency: 'INR',
        receipt: orderRes1.body.data.orderNumber,
        status: 'created',
      }),
      fetchPayment: vi.fn().mockResolvedValue({
        id: rpPaymentId,
        order_id: rpOrderId,
        amount: 960000,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
      }),
      fetchOrderPayments: vi.fn().mockResolvedValue([]),
      createRefund: vi.fn().mockResolvedValue({
        id: 'rfnd_test_111111',
        payment_id: rpPaymentId,
        amount: 960000,
        currency: 'INR',
        status: 'processed',
      }),
      verifyCheckoutSignature: (params) => realGateway.verifyCheckoutSignature(params),
      verifyWebhookSignature: (rawBody, sig) => realGateway.verifyWebhookSignature(rawBody, sig),
    });

    const createPayRes = await buyerAgent.post('/api/v1/payments/create-order').send({ orderId });
    expect(createPayRes.status).toBe(201);
    expect(createPayRes.body.data.razorpayOrderId).toBe(rpOrderId);
    expect(createPayRes.body.data.amountMinorUnits).toBe(960000);
    // Secret must never leak
    expect(JSON.stringify(createPayRes.body)).not.toContain(env.RAZORPAY_KEY_SECRET);

    // Tampered signature must fail
    const badVerify = await buyerAgent.post('/api/v1/payments/verify').send({
      orderId,
      razorpayOrderId: rpOrderId,
      razorpayPaymentId: rpPaymentId,
      razorpaySignature: 'tampered_invalid_signature_hex',
    });
    expect(badVerify.status).toBe(400);

    // Compute genuine HMAC-SHA256 signature with RAZORPAY_KEY_SECRET
    const validSignature = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET!)
      .update(`${rpOrderId}|${rpPaymentId}`)
      .digest('hex');

    const goodVerify = await buyerAgent.post('/api/v1/payments/verify').send({
      orderId,
      razorpayOrderId: rpOrderId,
      razorpayPaymentId: rpPaymentId,
      razorpaySignature: validSignature,
    });
    expect(goodVerify.status).toBe(200);
    expect(goodVerify.body.data.status).toBe('SUCCESS');

    // Stock permanently deducted, reservation consumed, order CONFIRMED
    const afterPayProduct = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(afterPayProduct.stockQuantity).toBe(3);
    expect(afterPayProduct.reservedQuantity).toBe(0);
    expect(afterPayProduct.soldCount).toBe(2);

    const paidOrder = await buyerAgent.get(`/api/v1/orders/${orderId}`);
    expect(paidOrder.body.data.status).toBe('CONFIRMED');
    expect(paidOrder.body.data.paymentStatus).toBe('SUCCESS');

    // Admin transitions order status & processes refund
    const shipRes = await adminAgent
      .patch(`/api/v1/orders/${orderId}/status`)
      .send({ status: 'PROCESSING' });
    expect(shipRes.status).toBe(200);

    const refundRes = await adminAgent
      .post(`/api/v1/payments/${goodVerify.body.data.id}/refund`)
      .send({ reason: 'Customer requested cancellation before dispatch' });
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.data.status).toBe('REFUNDED');

    // Dashboard metrics reflect data cleanly
    const dashRes = await adminAgent.get('/api/v1/admin/dashboard');
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.metrics.totalOrders).toBe(1);
    expect(buyer.id).toBeDefined();
  });

  it('prevents overselling under concurrent checkouts & deduplicates Razorpay webhooks', async () => {
    const { product, shipping } = await setupOrderFixtures(2);
    const { agent: buyer1 } = await createAuthenticatedAgent(app, {
      email: 'race1@orders.dev',
      password: 'Password@123',
    });
    const { agent: buyer2 } = await createAuthenticatedAgent(app, {
      email: 'race2@orders.dev',
      password: 'Password@123',
    });

    const inlineAddr = {
      fullName: 'Test User',
      phone: '+919900112233',
      line1: '45 Race Track Rd',
      city: 'Mumbai',
      state: 'Maharashtra',
      postalCode: '400001',
    };

    // Both buyers add 2 items (only 2 in stock total!)
    await buyer1.post('/api/v1/cart/items').send({ productId: product.id, quantity: 2 });
    await buyer2.post('/api/v1/cart/items').send({ productId: product.id, quantity: 2 });

    // Concurrent order placement — exactly ONE must succeed and ONE must get 409 Conflict!
    const [res1, res2] = await Promise.all([
      buyer1.post('/api/v1/orders').send({
        shippingAddress: inlineAddr,
        shippingMethodId: shipping.id,
      }),
      buyer2.post('/api/v1/orders').send({
        shippingAddress: inlineAddr,
        shippingMethodId: shipping.id,
      }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winningRes = res1.status === 201 ? res1 : res2;
    const winningAgent = res1.status === 201 ? buyer1 : buyer2;
    const winningOrderId = winningRes.body.data.id as string;

    // Create Razorpay order & simulate webhook payment.captured
    const realGateway = getRazorpayGateway();
    const rpOrderId = 'order_wh_001';
    const rpPayId = 'pay_wh_001';

    setRazorpayGateway({
      createOrder: vi.fn().mockResolvedValue({
        id: rpOrderId,
        amount: 1000000,
        currency: 'INR',
        receipt: winningRes.body.data.orderNumber,
        status: 'created',
      }),
      fetchPayment: vi.fn(),
      fetchOrderPayments: vi.fn(),
      createRefund: vi.fn(),
      verifyCheckoutSignature: (p) => realGateway.verifyCheckoutSignature(p),
      verifyWebhookSignature: (raw, sig) => realGateway.verifyWebhookSignature(raw, sig),
    });

    await winningAgent.post('/api/v1/payments/create-order').send({ orderId: winningOrderId });

    const webhookPayload = JSON.stringify({
      event: 'payment.captured',
      created_at: 1766000000,
      payload: {
        payment: {
          entity: {
            id: rpPayId,
            order_id: rpOrderId,
            amount: 1000000,
            currency: 'INR',
            status: 'captured',
            method: 'card',
          },
        },
      },
    });
    const webhookSig = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET!)
      .update(webhookPayload)
      .digest('hex');

    // Invalid webhook signature rejected
    const badWh = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', 'invalid_sig')
      .send(webhookPayload);
    expect(badWh.status).toBe(400);

    // Valid webhook processed once
    const wh1 = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', webhookSig)
      .set('x-razorpay-event-id', 'evt_unique_123')
      .send(webhookPayload);
    expect(wh1.status).toBe(200);
    expect(wh1.body.data.duplicate).toBe(false);

    // Duplicate webhook with same event ID is idempotently ignored
    const wh2 = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', webhookSig)
      .set('x-razorpay-event-id', 'evt_unique_123')
      .send(webhookPayload);
    expect(wh2.status).toBe(200);
    expect(wh2.body.data.duplicate).toBe(true);

    // Verify stock deducted only ONCE (2 -> 0, not negative!)
    const finalProd = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(finalProd.stockQuantity).toBe(0);
    expect(finalProd.reservedQuantity).toBe(0);
  });
});
