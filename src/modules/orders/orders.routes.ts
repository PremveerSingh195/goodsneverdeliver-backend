import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { ordersController } from './orders.controller.js';
import {
  adminListOrdersQuerySchema,
  adminUpdateOrderStatusSchema,
  cancelOrderSchema,
  createOrderSchema,
  listMyOrdersQuerySchema,
  orderIdParamsSchema,
  returnOrderSchema,
} from './orders.schema.js';

const router = Router();

router.use(authenticate);

// Customer routes
router.post('/', validateRequest({ body: createOrderSchema }), ordersController.create);
router.get('/my', validateRequest({ query: listMyOrdersQuerySchema }), ordersController.myOrders);

// Admin list route (must precede /:id)
router.get(
  '/',
  requireAdmin,
  validateRequest({ query: adminListOrdersQuerySchema }),
  ordersController.adminList,
);

router.get('/:id', validateRequest({ params: orderIdParamsSchema }), ordersController.getById);
router.get(
  '/:id/status',
  validateRequest({ params: orderIdParamsSchema }),
  ordersController.getStatus,
);
router.post(
  '/:id/cancel',
  validateRequest({ params: orderIdParamsSchema, body: cancelOrderSchema }),
  ordersController.cancel,
);
router.post(
  '/:id/return',
  validateRequest({ params: orderIdParamsSchema, body: returnOrderSchema }),
  ordersController.requestReturn,
);

// Admin management routes
router.patch(
  '/:id/status',
  requireAdmin,
  validateRequest({ params: orderIdParamsSchema, body: adminUpdateOrderStatusSchema }),
  ordersController.adminUpdateStatus,
);
router.post(
  '/:id/process-return',
  requireAdmin,
  validateRequest({ params: orderIdParamsSchema, body: returnOrderSchema }),
  ordersController.adminProcessReturn,
);

export const ordersRoutes = router;
