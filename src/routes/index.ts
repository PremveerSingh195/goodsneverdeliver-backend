import { Router, type Request, type Response } from 'express';
import { checkDatabaseHealth } from '../lib/prisma.js';
import { checkRedisHealth } from '../lib/redis.js';
import { addressesRoutes } from '../modules/addresses/addresses.routes.js';
import { adminRoutes } from '../modules/admin/admin.routes.js';
import { authRoutes } from '../modules/auth/auth.routes.js';
import { brandsRoutes } from '../modules/brands/brands.routes.js';
import { cartRoutes } from '../modules/cart/cart.routes.js';
import { categoriesRoutes } from '../modules/categories/categories.routes.js';
import { couponsRoutes } from '../modules/coupons/coupons.routes.js';
import { inventoryRoutes } from '../modules/inventory/inventory.routes.js';
import { notificationsRoutes } from '../modules/notifications/notifications.routes.js';
import { ordersRoutes } from '../modules/orders/orders.routes.js';
import { paymentsRoutes } from '../modules/payments/payments.routes.js';
import { productsRoutes } from '../modules/products/products.routes.js';
import { reviewsRoutes } from '../modules/reviews/reviews.routes.js';
import { shippingRoutes } from '../modules/shipping/shipping.routes.js';
import { usersRoutes } from '../modules/users/users.routes.js';
import { wishlistRoutes } from '../modules/wishlist/wishlist.routes.js';
import { sendSuccess } from '../utils/response.js';

const router = Router();

router.get('/health', async (_req: Request, res: Response) => {
  const [databaseStatus, redisStatus] = await Promise.all([
    checkDatabaseHealth(),
    checkRedisHealth(),
  ]);

  const isHealthy = databaseStatus === 'up';
  sendSuccess(res, {
    statusCode: isHealthy ? 200 : 503,
    message: isHealthy ? 'Service is healthy' : 'Service degraded',
    data: {
      status: isHealthy ? 'ok' : 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      services: {
        database: databaseStatus,
        redis: redisStatus,
      },
    },
  });
});

router.use('/auth', authRoutes);
router.use('/users', usersRoutes);
router.use('/addresses', addressesRoutes);
router.use('/categories', categoriesRoutes);
router.use('/brands', brandsRoutes);
router.use('/products', productsRoutes);
router.use('/inventory', inventoryRoutes);
router.use('/shipping', shippingRoutes);
router.use('/coupons', couponsRoutes);
router.use('/cart', cartRoutes);
router.use('/wishlist', wishlistRoutes);
router.use('/reviews', reviewsRoutes);
router.use('/orders', ordersRoutes);
router.use('/payments', paymentsRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/admin', adminRoutes);

export const apiRouter = router;
