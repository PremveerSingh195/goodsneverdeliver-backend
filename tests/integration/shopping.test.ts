import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ProductStatus, UserRole } from '../../src/generated/prisma/client.js';
import { prisma } from '../../src/lib/prisma.js';
import { createAuthenticatedAgent, resetDatabase } from '../helpers/db.js';

describe('Phase 5 Cart, Shipping, Coupons, Wishlist & Reviews', () => {
  const app = createApp();

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
  });

  async function seedCatalogFixtures() {
    const category = await prisma.category.create({
      data: { name: 'Audio', slug: 'audio', isActive: true },
    });
    const otherCategory = await prisma.category.create({
      data: { name: 'Accessories', slug: 'accessories', isActive: true },
    });
    const product = await prisma.product.create({
      data: {
        name: 'Wireless Earbuds',
        slug: 'wireless-earbuds',
        description: 'Hi-fi wireless earbuds with USB-C fast charging case.',
        sku: 'EAR-001',
        price: 2000,
        stockQuantity: 10,
        categoryId: category.id,
        status: ProductStatus.ACTIVE,
        variants: {
          create: {
            sku: 'EAR-001-BLK',
            name: 'Obsidian Black',
            price: 2500,
            stockQuantity: 5,
          },
        },
      },
      include: { variants: true },
    });
    const secondProduct = await prisma.product.create({
      data: {
        name: 'USB-C Braided Cable',
        slug: 'usbc-braided-cable',
        description: 'Durable 2m braided USB-C 100W charging cable.',
        sku: 'CAB-001',
        price: 500,
        stockQuantity: 20,
        categoryId: otherCategory.id,
        status: ProductStatus.ACTIVE,
      },
    });
    const shipping = await prisma.shippingMethod.create({
      data: {
        name: 'Standard',
        code: 'STANDARD',
        price: 100,
        freeShippingThreshold: 3000,
        isActive: true,
      },
    });
    return { category, otherCategory, product, secondProduct, shipping };
  }

  it('supports guest cart, server-side pricing, coupon evaluation, shipping & merge on login', async () => {
    const { category, product, secondProduct, shipping } = await seedCatalogFixtures();
    const { agent: adminAgent } = await createAuthenticatedAgent(app, {
      email: 'admin@shop.dev',
      password: 'Password@123',
      role: UserRole.ADMIN,
    });
    const { agent: customerAgent } = await createAuthenticatedAgent(app, {
      email: 'buyer@shop.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });

    // Admin creates category-restricted percentage coupon
    const couponRes = await adminAgent.post('/api/v1/coupons').send({
      code: 'AUDIO20',
      discountType: 'PERCENTAGE',
      discountValue: 20,
      minOrderValue: 2000,
      maxDiscount: 600,
      applicableCategoryIds: [category.id],
    });
    expect(couponRes.status).toBe(201);

    // Guest adds variant to cart
    const guestAdd = await request(app).post('/api/v1/cart/items').send({
      productId: product.id,
      variantId: product.variants[0]!.id,
      quantity: 2,
    });
    expect(guestAdd.status).toBe(200);
    const guestToken = guestAdd.body.meta.guestCartToken as string;
    expect(guestToken).toBeDefined();
    expect(guestAdd.body.data.subtotal).toBe(5000); // 2 * 2500 from DB
    expect(guestAdd.body.data.shipping).toBe(0); // >= freeShippingThreshold 3000

    // Rejects adding quantity exceeding stock (5 available, 2 + 4 = 6)
    const exceedStock = await request(app)
      .post('/api/v1/cart/items')
      .set('X-Cart-Token', guestToken)
      .send({
        productId: product.id,
        variantId: product.variants[0]!.id,
        quantity: 4,
      });
    expect(exceedStock.status).toBe(409);

    // Authenticated user adds different product, then merges guest cart
    await customerAgent.post('/api/v1/cart/items').send({
      productId: secondProduct.id,
      quantity: 1,
    });

    const mergeRes = await customerAgent.post('/api/v1/cart/merge').send({ guestToken });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.data.items).toHaveLength(2);
    expect(mergeRes.body.data.subtotal).toBe(5500);

    // Apply coupon (20% of 5000 eligible Audio item = 1000, capped at maxDiscount 600)
    const applyCouponRes = await customerAgent
      .post('/api/v1/cart/coupon')
      .send({ code: 'AUDIO20' });
    expect(applyCouponRes.status).toBe(200);
    expect(applyCouponRes.body.data.discount).toBe(600);
    expect(applyCouponRes.body.data.total).toBe(4900); // 5500 - 600 + 0 shipping

    // Select explicit shipping method & verify quote endpoint
    const quoteRes = await request(app).post('/api/v1/shipping/calculate').send({
      shippingMethodId: shipping.id,
      subtotal: 1000,
    });
    expect(quoteRes.status).toBe(200);
    expect(quoteRes.body.data.shippingAmount).toBe(100);
  });

  it('prevents duplicate wishlist entries and updates product ratings on reviews', async () => {
    const { product } = await seedCatalogFixtures();
    const { agent: customerAgent } = await createAuthenticatedAgent(app, {
      email: 'rev1@shop.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });
    const { agent: otherCustomerAgent } = await createAuthenticatedAgent(app, {
      email: 'rev2@shop.dev',
      password: 'Password@123',
      role: UserRole.CUSTOMER,
    });

    // Wishlist add + duplicate prevention
    const wish1 = await customerAgent
      .post('/api/v1/wishlist/items')
      .send({ productId: product.id });
    expect(wish1.status).toBe(201);

    const wishDup = await customerAgent
      .post('/api/v1/wishlist/items')
      .send({ productId: product.id });
    expect(wishDup.status).toBe(409);

    // Reviews + average rating aggregation
    const rev1 = await customerAgent.post('/api/v1/reviews').send({
      productId: product.id,
      rating: 5,
      title: 'Great sound',
      comment: 'Crystal clear mids and comfortable fit.',
    });
    expect(rev1.status).toBe(201);

    const rev2 = await otherCustomerAgent.post('/api/v1/reviews').send({
      productId: product.id,
      rating: 3,
      title: 'Good battery',
      comment: 'Decent overall for daily commuting.',
    });
    expect(rev2.status).toBe(201);

    // Cannot edit someone else's review
    const unauthorizedEdit = await customerAgent
      .patch(`/api/v1/reviews/${rev2.body.data.id}`)
      .send({ rating: 1 });
    expect(unauthorizedEdit.status).toBe(403);

    // Product rating reflects (5 + 3) / 2 = 4.0
    const prodRes = await request(app).get(`/api/v1/products/${product.id}`);
    expect(prodRes.status).toBe(200);
    expect(prodRes.body.data.averageRating).toBe(4);
    expect(prodRes.body.data.reviewCount).toBe(2);
  });
});
