import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { couponsController } from './coupons.controller.js';
import {
  couponIdParamsSchema,
  createCouponSchema,
  listCouponsQuerySchema,
  updateCouponSchema,
  validateCouponSchema,
} from './coupons.schema.js';

const router = Router();

router.post(
  '/validate',
  authenticate,
  validateRequest({ body: validateCouponSchema }),
  couponsController.validateForUserCart,
);

router.get(
  '/',
  authenticate,
  requireAdmin,
  validateRequest({ query: listCouponsQuerySchema }),
  couponsController.list,
);
router.get(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: couponIdParamsSchema }),
  couponsController.getById,
);
router.post(
  '/',
  authenticate,
  requireAdmin,
  validateRequest({ body: createCouponSchema }),
  couponsController.create,
);
router.patch(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: couponIdParamsSchema, body: updateCouponSchema }),
  couponsController.update,
);
router.delete(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: couponIdParamsSchema }),
  couponsController.remove,
);

export const couponsRoutes = router;
