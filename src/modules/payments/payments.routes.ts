import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { paymentRateLimiter } from '../../middleware/rate-limit.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { paymentsController } from './payments.controller.js';
import {
  createPaymentOrderSchema,
  listPaymentsQuerySchema,
  paymentIdParamsSchema,
  paymentOrderIdParamsSchema,
  refundPaymentSchema,
  verifyPaymentSchema,
} from './payments.schema.js';

const router = Router();

// Public webhook authenticated strictly via raw-body HMAC signature
router.post('/webhook', paymentsController.webhook);

// Authenticated customer/admin routes
router.post(
  '/create-order',
  authenticate,
  paymentRateLimiter,
  validateRequest({ body: createPaymentOrderSchema }),
  paymentsController.createOrder,
);
router.post(
  '/verify',
  authenticate,
  paymentRateLimiter,
  validateRequest({ body: verifyPaymentSchema }),
  paymentsController.verify,
);
router.get(
  '/order/:orderId',
  authenticate,
  validateRequest({ params: paymentOrderIdParamsSchema }),
  paymentsController.getByOrder,
);

// Admin payment management
router.get(
  '/',
  authenticate,
  requireAdmin,
  validateRequest({ query: listPaymentsQuerySchema }),
  paymentsController.adminList,
);
router.post(
  '/:paymentId/reconcile',
  authenticate,
  requireAdmin,
  validateRequest({ params: paymentIdParamsSchema }),
  paymentsController.reconcile,
);
router.post(
  '/:paymentId/refund',
  authenticate,
  requireAdmin,
  paymentRateLimiter,
  validateRequest({ params: paymentIdParamsSchema, body: refundPaymentSchema }),
  paymentsController.refund,
);

export const paymentsRoutes = router;
