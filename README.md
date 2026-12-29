# Production-Ready E-Commerce Backend

A secure, scalable, modular monolith e-commerce backend built with **Node.js**, **Express 5**, **TypeScript (strict mode)**, **PostgreSQL**, **Prisma 7**, **Better Auth**, **Redis**, **BullMQ**, **Razorpay**, **Cloudinary**, **Resend**, and **Pino**.

---

## Architecture Overview

This project follows a **Modular Monolith Architecture** organized by domain module:

```text
Client Request ─▶ Express Route ─▶ Middleware (Auth / RBAC / CSRF / Zod / Rate Limit)
                     │
                     ▼
                 Controller (Thin HTTP transport)
                     │
                     ▼
                  Service (Business logic, Prisma transactions, row-level locks)
                     │
          ┌──────────┴──────────┐
          ▼                     ▼
   PostgreSQL / Redis     External Gateways & BullMQ Queues
                         (Razorpay, Cloudinary, Resend)
```

### Folder Structure

```text
├── prisma/
│   ├── schema.prisma          # Normalized relational PostgreSQL schema
│   ├── migrations/            # Prisma migrations
│   └── seed.ts                # Idempotent development seed script
├── src/
│   ├── config/                # Startup Zod env validation, DB, Redis, Cloudinary configs
│   ├── constants/             # Roles, order state transitions, cache keys, queue names
│   ├── jobs/
│   │   ├── queues/            # BullMQ queue definitions with exponential backoff
│   │   ├── processors/        # Retry-safe background processors (email, notifications, inventory, cart)
│   │   ├── templates/         # HTML & text transactional email templates
│   │   ├── workers/           # BullMQ worker registrations & cron schedulers
│   │   ├── register-producers.ts
│   │   └── worker.ts          # Standalone worker process entrypoint
│   ├── lib/                   # Prisma, Better Auth, Redis cache, Razorpay, Resend, Cloudinary, Pino
│   ├── middleware/            # Auth, RBAC, CSRF origin guard, Zod validation, Multer, rate limits, error handler
│   ├── modules/               # Domain modules (controller, service, routes, schema, types)
│   │   ├── addresses/
│   │   ├── admin/
│   │   ├── auth/
│   │   ├── brands/
│   │   ├── cart/
│   │   ├── categories/
│   │   ├── coupons/
│   │   ├── inventory/
│   │   ├── notifications/
│   │   ├── orders/
│   │   ├── payments/
│   │   ├── products/
│   │   ├── reviews/
│   │   ├── shipping/
│   │   ├── users/
│   │   └── wishlist/
│   ├── routes/index.ts        # Versioned /api/v1 router
│   ├── types/express.d.ts     # Express request augmentations
│   ├── utils/                 # Errors, response envelopes, minor-unit money math, slug, crypto, pagination
│   ├── app.ts                 # Express 5 application factory + Better Auth + Swagger UI
│   └── server.ts              # HTTP server bootstrap + graceful shutdown
├── docs/openapi.yaml          # OpenAPI 3.0.3 specification
├── tests/                     # Vitest + Supertest integration & unit suites
├── docker-compose.yml         # Local PostgreSQL 16 & Redis 7
├── prisma.config.ts           # Prisma 7 CLI configuration
└── .env.example
```

---

## Local Development Setup

### 1. Prerequisites

- Node.js `>= 20.0.0`
- PostgreSQL `16+`
- Redis `7+` (with `maxmemory-policy noeviction` recommended for BullMQ)
- Optional: Docker & Docker Compose

### 2. Install & Configure Environment

```bash
npm install
cp .env.example .env
```

Generate a strong `BETTER_AUTH_SECRET`:

```bash
openssl rand -base64 32
```

### 3. Start PostgreSQL and Redis

With Docker Compose:

```bash
docker compose up -d
```

Or ensure local PostgreSQL (`ecommerce_db` and `ecommerce_test_db`) and Redis are running on `localhost:5432` and `localhost:6379`.

### 4. Apply Migrations & Seed Data

```bash
npx prisma migrate deploy
npm run prisma:generate
npm run prisma:seed
```

Seeded development accounts (both pre-verified):

- **Admin**: `admin@acmestore.dev` / `Admin@123456`
- **Customer**: `customer@acmestore.dev` / `Customer@123456`

### 5. Run Server & Background Workers

```bash
# Terminal 1: Express API server (http://localhost:5000)
npm run dev

# Terminal 2: Standalone BullMQ worker process (recommended in production)
npm run worker:dev
```

Interactive Swagger API documentation is available at:

- **Swagger UI**: `http://localhost:5000/api-docs`
- **OpenAPI JSON**: `http://localhost:5000/api-docs.json`

---

## External Service Credentials Setup

### Google OAuth 2.0 (Better Auth)

1. Go to **Google Cloud Console → APIs & Services → Credentials**.
2. Create an **OAuth 2.0 Client ID** (Application type: **Web application**).
3. Add **Authorized JavaScript origins**:
   - Local: `http://localhost:3000` and `http://localhost:5000`
4. Add **Authorized redirect URIs** pointing to your **Express backend callback**:
   - Local: `http://localhost:5000/api/auth/callback/google`
   - Production: `https://api.yourdomain.com/api/auth/callback/google`
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`.

### Razorpay (Test Mode & Webhooks)

1. Sign in to the **Razorpay Dashboard** and toggle **Test Mode** on.
2. Navigate to **Account & Settings → API Keys** and generate a Test Key Pair (`RAZORPAY_KEY_ID` starting with `rzp_test_...` and `RAZORPAY_KEY_SECRET`).
3. Navigate to **Account & Settings → Webhooks → Add New Webhook**:
   - **Webhook URL**: `https://<your-public-tunnel-or-domain>/api/v1/payments/webhook`
   - **Secret**: Set a strong secret and copy it to `RAZORPAY_WEBHOOK_SECRET`.
   - **Active Events**: `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.
4. Never expose `RAZORPAY_KEY_SECRET` or `RAZORPAY_WEBHOOK_SECRET` to the frontend.

### Cloudinary

1. Open **Cloudinary Console → Settings → API Keys**.
2. Copy **Cloud Name**, **API Key**, and **API Secret** into `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.

### Resend

1. Open **Resend Dashboard → API Keys** and create an API key (`RESEND_API_KEY`).
2. Verify your sending domain under **Domains** (for local testing you can use Resend's sandbox `onboarding@resend.dev`) and configure `EMAIL_FROM`.

---

## Next.js Frontend Integration Guide

The backend is designed for a separate **Next.js + TypeScript + Redux Toolkit (RTK Query) + Better Auth client + React Hook Form + Zod** frontend.

### 1. Better Auth Client (`lib/auth-client.ts`)

```ts
import { createAuthClient } from 'better-auth/react';
import { inferAdditionalFields } from 'better-auth/client/plugins';
import type { BetterAuthInstance } from './types/auth'; // Optional type import

export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_API_URL, // e.g. http://localhost:5000
  fetchOptions: {
    credentials: 'include',
  },
  plugins: [inferAdditionalFields<BetterAuthInstance>()],
});
```

Example Social Login & Account Linking calls:

```ts
// Google Sign-In / Sign-Up
await authClient.signIn.social({
  provider: 'google',
  callbackURL: `${process.env.NEXT_PUBLIC_FRONTEND_URL}/account`,
});

// Link Google to an existing email/password account
await authClient.linkSocial({
  provider: 'google',
  callbackURL: `${process.env.NEXT_PUBLIC_FRONTEND_URL}/account/security`,
});
```

### 2. RTK Query Base API (`store/api.ts`)

```ts
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export const ecommerceApi = createApi({
  reducerPath: 'ecommerceApi',
  baseQuery: fetchBaseQuery({
    baseUrl: `${process.env.NEXT_PUBLIC_API_URL}/api/v1`,
    credentials: 'include', // Required for Better Auth cookies & guest cart cookie
  }),
  tagTypes: ['Cart', 'Wishlist', 'Orders', 'Products', 'Addresses'],
  endpoints: () => ({}),
});
```

### 3. Checkout & Razorpay Flow

1. `POST /api/v1/orders` with header `Idempotency-Key: <uuid>` creates an order, snapshots addresses/prices, and reserves inventory for 15 minutes.
2. `POST /api/v1/payments/create-order` with `{ orderId }` returns `{ razorpayOrderId, amountMinorUnits, currency, keyId }`.
3. Open Razorpay Checkout modal in Next.js using `keyId` and `razorpayOrderId`.
4. On Razorpay handler success, call `POST /api/v1/payments/verify` with `{ orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature }`.
5. Razorpay also delivers asynchronous webhooks to `POST /api/v1/payments/webhook` for full reconciliation and retry safety.

---

## Testing & Quality Checks

```bash
# Run full Vitest + Supertest suite against TEST_DATABASE_URL
npm test

# TypeScript strict check
npm run typecheck

# ESLint & Prettier checks
npm run lint
npm run format:check

# Production build
npm run build
```
