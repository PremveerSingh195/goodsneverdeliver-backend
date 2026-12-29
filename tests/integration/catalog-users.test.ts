import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { UserRole } from '../../src/generated/prisma/client.js';
import { createAuthenticatedAgent, resetDatabase } from '../helpers/db.js';

describe('Phase 4 Users, Addresses, Catalog & Inventory', () => {
  const app = createApp();

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
  });

  it('enforces user isolation, RBAC, and address default switching', async () => {
    const { agent: adminAgent, user: admin } = await createAuthenticatedAgent(app, {
      email: 'admin@test.dev',
      password: 'Password@123',
      role: UserRole.ADMIN,
    });
    const { agent: customerAgent, user: customer } = await createAuthenticatedAgent(app, {
      email: 'cust1@test.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });
    const { agent: otherCustomerAgent } = await createAuthenticatedAgent(app, {
      email: 'cust2@test.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });

    // Customer updates own profile
    const meRes = await customerAgent
      .patch('/api/v1/users/me')
      .send({ name: 'Updated Customer', phone: '+919876543210' });
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.name).toBe('Updated Customer');

    // Customer cannot access admin user listing or another user by ID
    const forbiddenList = await customerAgent.get('/api/v1/users');
    expect(forbiddenList.status).toBe(403);
    const forbiddenGet = await customerAgent.get(`/api/v1/users/${admin.id}`);
    expect(forbiddenGet.status).toBe(403);

    // Admin can inspect user & cannot demote self
    const adminGet = await adminAgent.get(`/api/v1/users/${customer.id}`);
    expect(adminGet.status).toBe(200);
    expect(adminGet.body.data.email).toBe('cust1@test.dev');

    const selfDemote = await adminAgent
      .patch(`/api/v1/users/${admin.id}`)
      .send({ role: 'CUSTOMER' });
    expect(selfDemote.status).toBe(400);

    // Addresses CRUD & cross-user protection
    const addr1 = await customerAgent.post('/api/v1/addresses').send({
      label: 'Home',
      fullName: 'Cust One',
      phone: '+919876543210',
      line1: '10 Residency Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
    });
    expect(addr1.status).toBe(201);
    expect(addr1.body.data.isDefault).toBe(true);

    const addr2 = await customerAgent.post('/api/v1/addresses').send({
      label: 'Office',
      fullName: 'Cust One',
      phone: '+919876543210',
      line1: '20 Outer Ring Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560103',
      isDefault: true,
    });
    expect(addr2.status).toBe(201);
    expect(addr2.body.data.isDefault).toBe(true);

    // Customer 2 cannot modify customer 1's address
    const hijack = await otherCustomerAgent
      .patch(`/api/v1/addresses/${addr1.body.data.id}`)
      .send({ city: 'Mumbai' });
    expect(hijack.status).toBe(404);

    // Deleting default address promotes remaining address to default
    const delRes = await customerAgent.delete(`/api/v1/addresses/${addr2.body.data.id}`);
    expect(delRes.status).toBe(200);

    const listRes = await customerAgent.get('/api/v1/addresses');
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].isDefault).toBe(true);
  });

  it('manages hierarchical categories, brands, products, variants, filtering & inventory', async () => {
    const { agent: adminAgent } = await createAuthenticatedAgent(app, {
      email: 'admin@catalog.dev',
      password: 'Password@123',
      role: UserRole.ADMIN,
    });
    const { agent: customerAgent } = await createAuthenticatedAgent(app, {
      email: 'buyer@catalog.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });

    // Customer blocked from creating categories
    const blockedCat = await customerAgent.post('/api/v1/categories').send({ name: 'Books' });
    expect(blockedCat.status).toBe(403);

    // Create parent and child category
    const parentCat = await adminAgent.post('/api/v1/categories').send({ name: 'Electronics' });
    expect(parentCat.status).toBe(201);

    const childCat = await adminAgent.post('/api/v1/categories').send({
      name: 'Headphones',
      parentId: parentCat.body.data.id,
    });
    expect(childCat.status).toBe(201);

    // Circular parent check
    const circularRes = await adminAgent
      .patch(`/api/v1/categories/${parentCat.body.data.id}`)
      .send({ parentId: childCat.body.data.id });
    expect(circularRes.status).toBe(400);

    // Tree listing
    const treeRes = await request(app).get('/api/v1/categories?tree=true');
    expect(treeRes.status).toBe(200);
    expect(treeRes.body.data).toHaveLength(1);
    expect(treeRes.body.data[0].children).toHaveLength(1);

    // Brand creation
    const brandRes = await adminAgent.post('/api/v1/brands').send({ name: 'Apex Audio' });
    expect(brandRes.status).toBe(201);

    // Create DRAFT product with variant
    const productRes = await adminAgent.post('/api/v1/products').send({
      name: 'Studio Monitor Headphones',
      description: 'Reference closed-back studio headphones for mixing and mastering.',
      sku: 'MON-HP-100',
      price: 4999,
      compareAtPrice: 5999,
      categoryId: childCat.body.data.id,
      brandId: brandRes.body.data.id,
      isFeatured: true,
      attributes: [{ name: 'Impedance', value: '32 Ohm' }],
      variants: [
        {
          sku: 'MON-HP-100-BLK',
          name: 'Black',
          color: 'Black',
          price: 4999,
          stockQuantity: 4,
          lowStockThreshold: 5,
        },
      ],
    });
    expect(productRes.status).toBe(201);
    const productId = productRes.body.data.id as string;
    const variantId = productRes.body.data.variants[0].id as string;

    // Public list hides DRAFT products
    const publicBeforePublish = await request(app).get('/api/v1/products');
    expect(publicBeforePublish.status).toBe(200);
    expect(publicBeforePublish.body.data).toHaveLength(0);

    // Publish product
    const publishRes = await adminAgent.patch(`/api/v1/products/${productId}/publish`);
    expect(publishRes.status).toBe(200);
    expect(publishRes.body.data.status).toBe('ACTIVE');

    // Filter by parent category slug includes subcategory product
    const filtered = await request(app)
      .get('/api/v1/products')
      .query({ category: 'electronics', minPrice: 4000, maxPrice: 6000, inStock: 'true' });
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.meta.total).toBe(1);

    // Low stock endpoint reports variant with stock 4 <= threshold 5
    const lowStockRes = await adminAgent.get('/api/v1/inventory/low-stock');
    expect(lowStockRes.status).toBe(200);
    expect(lowStockRes.body.data).toHaveLength(1);
    expect(lowStockRes.body.data[0].sku).toBe('MON-HP-100-BLK');

    // Adjust inventory (+10 restock)
    const adjustRes = await adminAgent.patch('/api/v1/inventory/adjust').send({
      productId,
      variantId,
      quantityDelta: 10,
      type: 'RESTOCK',
      reason: 'Supplier shipment received',
    });
    expect(adjustRes.status).toBe(200);
    expect(adjustRes.body.data.stockQuantity).toBe(14);

    // Audit movements recorded INITIAL + RESTOCK
    const movementsRes = await adminAgent.get('/api/v1/inventory/movements').query({ productId });
    expect(movementsRes.status).toBe(200);
    expect(movementsRes.body.data).toHaveLength(2);
  });
});
