import crypto from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { hashPassword } from 'better-auth/crypto';
import 'dotenv/config';
import pg from 'pg';
import {
  DiscountType,
  InventoryMovementType,
  PrismaClient,
  ProductStatus,
  UserRole,
} from '../src/generated/prisma/client.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL must be set before running prisma/seed.ts');
}

const pool = new pg.Pool({ connectionString });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function seedUser(params: {
  email: string;
  name: string;
  password: string;
  role: UserRole;
  phone: string;
}) {
  const existing = await prisma.user.findUnique({ where: { email: params.email } });
  if (existing) {
    return existing;
  }

  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(params.password);

  return prisma.user.create({
    data: {
      id: userId,
      email: params.email,
      name: params.name,
      emailVerified: true,
      role: params.role,
      phone: params.phone,
      isActive: true,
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

async function main(): Promise<void> {
  // 1. Seed Users
  const adminEmail = process.env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase() || 'admin@acmestore.dev';
  const adminPassword = process.env.PLATFORM_ADMIN_PASSWORD || 'Admin@123456';
  const adminName = process.env.PLATFORM_ADMIN_NAME?.trim() || 'Store Administrator';

  const adminUser = await seedUser({
    email: adminEmail,
    name: adminName,
    password: adminPassword,
    role: UserRole.ADMIN,
    phone: '+919800000001',
  });

  const customerUser = await seedUser({
    email: 'customer@acmestore.dev',
    name: 'Aarav Sharma',
    password: 'Customer@123456',
    role: UserRole.CUSTOMER,
    phone: '+919800000002',
  });

  // 2. Seed Customer Addresses
  const existingAddr = await prisma.userAddress.findFirst({ where: { userId: customerUser.id } });
  if (!existingAddr) {
    await prisma.userAddress.createMany({
      data: [
        {
          userId: customerUser.id,
          label: 'Home',
          fullName: 'Aarav Sharma',
          phone: '+919800000002',
          line1: '42 MG Road, Indiranagar',
          line2: 'Near Metro Station',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560038',
          country: 'IN',
          isDefault: true,
        },
        {
          userId: customerUser.id,
          label: 'Office',
          fullName: 'Aarav Sharma',
          phone: '+919800000002',
          line1: '100 Tech Park Tower B',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560103',
          country: 'IN',
          isDefault: false,
        },
      ],
    });
  }

  // 3. Seed Categories (Hierarchical)
  const electronics = await prisma.category.upsert({
    where: { slug: 'electronics' },
    update: {},
    create: {
      name: 'Electronics',
      slug: 'electronics',
      description: 'Consumer electronics, audio gear, and computing accessories',
      isActive: true,
      sortOrder: 1,
    },
  });

  const audio = await prisma.category.upsert({
    where: { slug: 'audio-headphones' },
    update: {},
    create: {
      name: 'Audio & Headphones',
      slug: 'audio-headphones',
      description: 'Wireless headphones, studio monitors, and earbuds',
      parentId: electronics.id,
      isActive: true,
      sortOrder: 1,
    },
  });

  const apparel = await prisma.category.upsert({
    where: { slug: 'apparel' },
    update: {},
    create: {
      name: 'Apparel',
      slug: 'apparel',
      description: 'Performance footwear and activewear',
      isActive: true,
      sortOrder: 2,
    },
  });

  const footwear = await prisma.category.upsert({
    where: { slug: 'mens-footwear' },
    update: {},
    create: {
      name: "Men's Footwear",
      slug: 'mens-footwear',
      description: 'Running shoes and everyday sneakers',
      parentId: apparel.id,
      isActive: true,
      sortOrder: 1,
    },
  });

  // 4. Seed Brands
  const apexAudio = await prisma.brand.upsert({
    where: { slug: 'apex-audio' },
    update: {},
    create: {
      name: 'Apex Audio',
      slug: 'apex-audio',
      description: 'Precision acoustic engineering for studio and everyday listening',
      isActive: true,
    },
  });

  const strideLab = await prisma.brand.upsert({
    where: { slug: 'stridelab' },
    update: {},
    create: {
      name: 'StrideLab',
      slug: 'stridelab',
      description: 'Lightweight cushioned running footwear',
      isActive: true,
    },
  });

  const novaTech = await prisma.brand.upsert({
    where: { slug: 'novatech' },
    update: {},
    create: {
      name: 'NovaTech',
      slug: 'novatech',
      description: 'Minimalist USB-C hubs, mechanical keyboards, and desk accessories',
      isActive: true,
    },
  });

  // 5. Seed Products with Variants, Images, Attributes & Initial Inventory Movements
  const headphones = await prisma.product.upsert({
    where: { slug: 'apex-anc-studio-headphones' },
    update: {},
    create: {
      name: 'Apex ANC Studio Headphones',
      slug: 'apex-anc-studio-headphones',
      description:
        'Flagship active noise-cancelling over-ear wireless headphones with 45-hour battery life, multipoint Bluetooth 5.4, and memory foam ear cushions.',
      shortDescription: '45h ANC wireless over-ear headphones',
      sku: 'APEX-ANC-001',
      price: 12999.0,
      compareAtPrice: 15999.0,
      stockQuantity: 45,
      reservedQuantity: 0,
      lowStockThreshold: 5,
      categoryId: audio.id,
      brandId: apexAudio.id,
      status: ProductStatus.ACTIVE,
      isFeatured: true,
      images: {
        create: [
          {
            url: 'https://res.cloudinary.com/demo/image/upload/v1/samples/ecommerce/headphones-black.jpg',
            optimizedUrl:
              'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1/samples/ecommerce/headphones-black.jpg',
            publicId: 'seed/apex-anc-black',
            altText: 'Apex ANC Studio Headphones in Matte Black',
            sortOrder: 0,
            isPrimary: true,
          },
        ],
      },
      attributes: {
        create: [
          { name: 'Battery Life', value: '45 Hours', sortOrder: 0 },
          { name: 'Connectivity', value: 'Bluetooth 5.4 + USB-C Audio', sortOrder: 1 },
          { name: 'Warranty', value: '2 Years', sortOrder: 2 },
        ],
      },
      variants: {
        create: [
          {
            sku: 'APEX-ANC-001-BLK',
            name: 'Matte Black',
            color: 'Black',
            attributes: { finish: 'Matte' },
            price: 12999.0,
            compareAtPrice: 15999.0,
            stockQuantity: 25,
            lowStockThreshold: 5,
          },
          {
            sku: 'APEX-ANC-001-SLV',
            name: 'Silver Mist',
            color: 'Silver',
            attributes: { finish: 'Brushed' },
            price: 13499.0,
            compareAtPrice: 16499.0,
            stockQuantity: 20,
            lowStockThreshold: 5,
          },
        ],
      },
    },
    include: { variants: true },
  });

  const existingMovementCount = await prisma.inventoryMovement.count({
    where: { productId: headphones.id },
  });
  if (existingMovementCount === 0) {
    for (const variant of headphones.variants) {
      await prisma.inventoryMovement.create({
        data: {
          productId: headphones.id,
          variantId: variant.id,
          actorUserId: adminUser.id,
          type: InventoryMovementType.INITIAL,
          quantityChange: variant.stockQuantity,
          stockBefore: 0,
          stockAfter: variant.stockQuantity,
          reason: 'Initial seed stock',
        },
      });
    }
  }

  const runningShoes = await prisma.product.upsert({
    where: { slug: 'stridelab-velocity-pro-runner' },
    update: {},
    create: {
      name: 'StrideLab Velocity Pro Runner',
      slug: 'stridelab-velocity-pro-runner',
      description:
        'Nitrogen-infused midsole running shoes engineered for daily road mileage with breathable engineered mesh upper.',
      shortDescription: 'Nitrogen-cushioned road running shoe',
      sku: 'STRIDE-VEL-001',
      price: 5499.0,
      compareAtPrice: 6999.0,
      stockQuantity: 60,
      reservedQuantity: 0,
      lowStockThreshold: 8,
      categoryId: footwear.id,
      brandId: strideLab.id,
      status: ProductStatus.ACTIVE,
      isFeatured: true,
      images: {
        create: [
          {
            url: 'https://res.cloudinary.com/demo/image/upload/v1/samples/shoe.jpg',
            optimizedUrl:
              'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1/samples/shoe.jpg',
            publicId: 'seed/stridelab-velocity-shoe',
            altText: 'StrideLab Velocity Pro Runner',
            sortOrder: 0,
            isPrimary: true,
          },
        ],
      },
      attributes: {
        create: [
          { name: 'Drop', value: '8mm', sortOrder: 0 },
          { name: 'Weight', value: '245g (UK 9)', sortOrder: 1 },
        ],
      },
      variants: {
        create: [
          {
            sku: 'STRIDE-VEL-001-NVY-8',
            name: 'Cobalt Navy / UK 8',
            color: 'Navy',
            size: 'UK 8',
            price: 5499.0,
            compareAtPrice: 6999.0,
            stockQuantity: 20,
            lowStockThreshold: 5,
          },
          {
            sku: 'STRIDE-VEL-001-NVY-9',
            name: 'Cobalt Navy / UK 9',
            color: 'Navy',
            size: 'UK 9',
            price: 5499.0,
            compareAtPrice: 6999.0,
            stockQuantity: 25,
            lowStockThreshold: 5,
          },
          {
            sku: 'STRIDE-VEL-001-WHT-10',
            name: 'Cloud White / UK 10',
            color: 'White',
            size: 'UK 10',
            price: 5499.0,
            compareAtPrice: 6999.0,
            stockQuantity: 15,
            lowStockThreshold: 5,
          },
        ],
      },
    },
    include: { variants: true },
  });

  const mechKeyboard = await prisma.product.upsert({
    where: { slug: 'novatech-k75-mechanical-keyboard' },
    update: {},
    create: {
      name: 'NovaTech K75 Mechanical Keyboard',
      slug: 'novatech-k75-mechanical-keyboard',
      description:
        '75% gasket-mounted wireless mechanical keyboard with hot-swappable tactile switches and CNC aluminum frame.',
      shortDescription: '75% CNC wireless mechanical keyboard',
      sku: 'NOVA-K75-001',
      price: 8999.0,
      compareAtPrice: 10499.0,
      stockQuantity: 30,
      reservedQuantity: 0,
      lowStockThreshold: 5,
      categoryId: electronics.id,
      brandId: novaTech.id,
      status: ProductStatus.ACTIVE,
      isFeatured: false,
      images: {
        create: [
          {
            url: 'https://res.cloudinary.com/demo/image/upload/v1/samples/ecommerce/accessories-bag.jpg',
            optimizedUrl:
              'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1/samples/ecommerce/accessories-bag.jpg',
            publicId: 'seed/novatech-k75',
            altText: 'NovaTech K75 Mechanical Keyboard',
            sortOrder: 0,
            isPrimary: true,
          },
        ],
      },
      attributes: {
        create: [
          { name: 'Layout', value: '75% (84 Keys)', sortOrder: 0 },
          { name: 'Switch Type', value: 'Hot-swappable Tactile', sortOrder: 1 },
        ],
      },
    },
  });

  // 6. Seed Shipping Methods
  await prisma.shippingMethod.upsert({
    where: { code: 'STANDARD' },
    update: {},
    create: {
      name: 'Standard Delivery',
      code: 'STANDARD',
      description: 'Reliable ground shipping (free on orders above INR 1,499)',
      carrier: 'Delhivery',
      price: 99.0,
      freeShippingThreshold: 1499.0,
      estimatedDaysMin: 3,
      estimatedDaysMax: 6,
      isActive: true,
      sortOrder: 1,
    },
  });

  await prisma.shippingMethod.upsert({
    where: { code: 'EXPRESS' },
    update: {},
    create: {
      name: 'Express Air Delivery',
      code: 'EXPRESS',
      description: 'Priority 1-2 business day air delivery',
      carrier: 'BlueDart Air',
      price: 249.0,
      freeShippingThreshold: null,
      estimatedDaysMin: 1,
      estimatedDaysMax: 2,
      isActive: true,
      sortOrder: 2,
    },
  });

  // 7. Seed Coupons
  const nextYear = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  await prisma.coupon.upsert({
    where: { code: 'WELCOME10' },
    update: {},
    create: {
      code: 'WELCOME10',
      description: '10% off up to INR 1,500 on orders above INR 999',
      discountType: DiscountType.PERCENTAGE,
      discountValue: 10.0,
      minOrderValue: 999.0,
      maxDiscount: 1500.0,
      expiresAt: nextYear,
      usageLimit: 1000,
      perUserLimit: 1,
      isActive: true,
    },
  });

  await prisma.coupon.upsert({
    where: { code: 'FLAT500' },
    update: {},
    create: {
      code: 'FLAT500',
      description: 'Flat INR 500 off on orders above INR 3,999',
      discountType: DiscountType.FIXED_AMOUNT,
      discountValue: 500.0,
      minOrderValue: 3999.0,
      expiresAt: nextYear,
      usageLimit: 500,
      perUserLimit: 2,
      isActive: true,
    },
  });

  // 8. Seed Sample Product Review & Rating Aggregate
  const existingReview = await prisma.productReview.findUnique({
    where: {
      productId_userId: {
        productId: headphones.id,
        userId: customerUser.id,
      },
    },
  });
  if (!existingReview) {
    await prisma.productReview.create({
      data: {
        productId: headphones.id,
        userId: customerUser.id,
        rating: 5,
        title: 'Superb noise cancellation and battery',
        comment:
          'Worn on multiple flights with zero ear fatigue and crisp audio clarity across lows and vocals.',
        isVerifiedPurchase: true,
        isApproved: true,
      },
    });
    await prisma.product.update({
      where: { id: headphones.id },
      data: { averageRating: 5.0, reviewCount: 1 },
    });
  }

  console.warn(
    `Seed completed: admin=${adminUser.email}, customer=${customerUser.email}, products=[${headphones.slug}, ${runningShoes.slug}, ${mechKeyboard.slug}]`,
  );
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
