import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ProductStatus, UserRole } from '../../src/generated/prisma/client.js';
import { prisma } from '../../src/lib/prisma.js';
import { cacheDelete, cacheGet, cacheSet } from '../../src/lib/redis.js';
import { createAuthenticatedAgent, resetDatabase } from '../helpers/db.js';

describe('Phase 8 & 9 OpenAPI Docs, Security Guards, Order Lifecycle & Caching', () => {
  const app = createApp();

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
  });

  it('serves interactive Swagger UI at /api-docs and valid OpenAPI JSON at /api-docs.json', async () => {
    const jsonRes = await request(app).get('/api-docs.json');
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.body.openapi).toBe('3.0.3');
    expect(jsonRes.body.paths['/api/v1/orders']).toBeDefined();
    expect(jsonRes.body.paths['/api/v1/payments/webhook']).toBeDefined();

    const uiRes = await request(app).get('/api-docs/');
    expect(uiRes.status).toBe(200);
    expect(uiRes.text).toContain('swagger-ui');
    expect(uiRes.text).toContain('E-Commerce Backend API Docs');
  });

  it('blocks untrusted cross-origin cookie-authenticated mutations (CSRF origin check)', async () => {
    const { agent } = await createAuthenticatedAgent(app, {
      email: 'csrf@security.dev',
      password: 'Password@123',
    });

    const blockedRes = await agent
      .post('/api/v1/addresses')
      .set('Origin', 'https://evil-attacker.example')
      .send({
        fullName: 'Attacker',
        phone: '+919999999999',
        line1: '1 Evil St',
        city: 'Nowhere',
        state: 'NA',
        postalCode: '000000',
      });
    expect(blockedRes.status).toBe(403);

    const allowedRes = await agent
      .post('/api/v1/addresses')
      .set('Origin', 'http://localhost:3000')
      .send({
        fullName: 'Valid User',
        phone: '+919999999999',
        line1: '1 Good St',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
      });
    expect(allowedRes.status).toBe(201);
  });

  it('releases reserved stock on order cancellation and restocks on delivered return', async () => {
    const { agent: adminAgent } = await createAuthenticatedAgent(app, {
      email: 'admin@lifecycle.dev',
      password: 'Password@123',
      role: UserRole.ADMIN,
    });
    const { agent: buyerAgent } = await createAuthenticatedAgent(app, {
      email: 'buyer@lifecycle.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });

    const category = await prisma.category.create({
      data: { name: 'Wearables', slug: 'wearables' },
    });
    const product = await prisma.product.create({
      data: {
        name: 'Fitness Band',
        slug: 'fitness-band',
        description: 'AMOLED fitness tracker with heart rate monitor.',
        sku: 'BAND-001',
        price: 2999,
        stockQuantity: 10,
        categoryId: category.id,
        status: ProductStatus.ACTIVE,
      },
    });
    const shipping = await prisma.shippingMethod.create({
      data: { name: 'Standard', code: 'STD', price: 0, isActive: true },
    });

    const inlineAddress = {
      fullName: 'Maya Rao',
      phone: '+919811112222',
      line1: '77 Park Street',
      city: 'Kolkata',
      state: 'West Bengal',
      postalCode: '700016',
    };

    // 1. Place order then cancel while PENDING -> releases reservation back to available stock
    await buyerAgent.post('/api/v1/cart/items').send({ productId: product.id, quantity: 3 });
    const order1 = await buyerAgent.post('/api/v1/orders').send({
      shippingAddress: inlineAddress,
      shippingMethodId: shipping.id,
    });
    expect(order1.status).toBe(201);

    const cancelRes = await buyerAgent
      .post(`/api/v1/orders/${order1.body.data.id}/cancel`)
      .send({ reason: 'Changed my mind' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');

    const afterCancelProd = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(afterCancelProd.reservedQuantity).toBe(0);
    expect(afterCancelProd.stockQuantity).toBe(10);

    // 2. Place another order, mark CONFIRMED -> SHIPPED -> DELIVERED -> RETURNED -> restocks
    await buyerAgent.post('/api/v1/cart/items').send({ productId: product.id, quantity: 2 });
    const order2 = await buyerAgent.post('/api/v1/orders').send({
      shippingAddress: inlineAddress,
      shippingMethodId: shipping.id,
    });
    const order2Id = order2.body.data.id as string;

    // Invalid direct jump PENDING -> DELIVERED blocked by state machine
    const badTransition = await adminAgent
      .patch(`/api/v1/orders/${order2Id}/status`)
      .send({ status: 'DELIVERED' });
    expect(badTransition.status).toBe(409);

    await adminAgent.patch(`/api/v1/orders/${order2Id}/status`).send({ status: 'CONFIRMED' });
    await adminAgent.patch(`/api/v1/orders/${order2Id}/status`).send({ status: 'PROCESSING' });
    await adminAgent
      .patch(`/api/v1/orders/${order2Id}/status`)
      .send({ status: 'SHIPPED', trackingNumber: 'TRK123', carrier: 'BlueDart' });
    await adminAgent.patch(`/api/v1/orders/${order2Id}/status`).send({ status: 'DELIVERED' });

    const returnReq = await buyerAgent
      .post(`/api/v1/orders/${order2Id}/return`)
      .send({ reason: 'Size did not fit comfortably' });
    expect(returnReq.status).toBe(200);

    const processReturn = await adminAgent
      .post(`/api/v1/orders/${order2Id}/process-return`)
      .send({ reason: 'Item inspected and restocked' });
    expect(processReturn.status).toBe(200);
    expect(processReturn.body.data.status).toBe('RETURNED');

    const afterReturnProd = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(afterReturnProd.stockQuantity).toBe(10);
    expect(afterReturnProd.reservedQuantity).toBe(0);

    const movements = await prisma.inventoryMovement.findMany({ where: { orderId: order2Id } });
    expect(movements.some((m) => m.type === 'SALE')).toBe(true);
    expect(movements.some((m) => m.type === 'RETURN')).toBe(true);
  });

  it('degrades Redis cache operations gracefully when Redis is disconnected', async () => {
    await expect(cacheSet('test:key', { hello: 'world' }, 60)).resolves.toBeUndefined();
    await expect(cacheGet('test:key')).resolves.toBeNull();
    await expect(cacheDelete('test:key')).resolves.toBeUndefined();
  });
});
