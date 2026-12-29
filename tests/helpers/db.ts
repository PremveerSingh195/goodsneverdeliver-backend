import crypto from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import request from 'supertest';
import type { Express } from 'express';
import { UserRole } from '../../src/generated/prisma/client.js';
import { prisma } from '../../src/lib/prisma.js';

export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "audit_logs",
      "seller_notifications",
      "seller_transactions",
      "seller_payouts",
      "refund_request_history",
      "refund_requests",
      "return_comments",
      "return_requests",
      "seller_order_status_history",
      "seller_orders",
      "product_approval_history",
      "seller_status_history",
      "seller_verification_documents",
      "seller_stores",
      "seller_profiles",
      "sellers",
      "seller_applications",
      "idempotency_records",
      "email_logs",
      "notifications",
      "inventory_movements",
      "inventory_reservations",
      "webhook_events",
      "refunds",
      "payment_transactions",
      "payments",
      "order_status_history",
      "order_addresses",
      "order_items",
      "orders",
      "coupon_usages",
      "coupons",
      "shipping_methods",
      "wishlist_items",
      "wishlists",
      "cart_items",
      "carts",
      "product_reviews",
      "product_attributes",
      "product_variants",
      "product_images",
      "products",
      "brands",
      "categories",
      "user_addresses",
      "verification",
      "account",
      "session",
      "user"
    CASCADE;
  `);
}

export async function createTestUser(params: {
  email: string;
  password: string;
  name?: string;
  role?: UserRole;
  emailVerified?: boolean;
  isActive?: boolean;
}) {
  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(params.password);

  return prisma.user.create({
    data: {
      id: userId,
      email: params.email,
      name: params.name ?? 'Test User',
      emailVerified: params.emailVerified ?? true,
      role: params.role ?? UserRole.CUSTOMER,
      isActive: params.isActive ?? true,
      accounts: {
        create: {
          id: crypto.randomUUID(),
          accountId: userId,
          providerId: 'credential',
          password: passwordHash,
        },
      },
    },
  });
}

export async function createAuthenticatedAgent(
  app: Express,
  params: { email: string; password: string; name?: string; role?: UserRole },
) {
  const user = await createTestUser({
    email: params.email,
    password: params.password,
    name: params.name,
    role: params.role,
    emailVerified: true,
  });

  const agent = request.agent(app);
  const res = await agent.post('/api/auth/sign-in/email').send({
    email: params.email,
    password: params.password,
  });

  if (res.status !== 200) {
    throw new Error(`Failed to authenticate test user ${params.email}: ${res.status}`);
  }

  return { agent, user };
}
