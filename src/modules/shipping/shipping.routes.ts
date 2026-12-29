import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { shippingController } from './shipping.controller.js';
import {
  calculateShippingSchema,
  createShippingMethodSchema,
  shippingMethodIdParamsSchema,
  updateShippingMethodSchema,
} from './shipping.schema.js';

const router = Router();

router.get('/methods', shippingController.listActive);
router.post(
  '/calculate',
  validateRequest({ body: calculateShippingSchema }),
  shippingController.calculate,
);

router.get('/admin/methods', authenticate, requireAdmin, shippingController.listAllAdmin);
router.post(
  '/methods',
  authenticate,
  requireAdmin,
  validateRequest({ body: createShippingMethodSchema }),
  shippingController.create,
);
router.patch(
  '/methods/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: shippingMethodIdParamsSchema, body: updateShippingMethodSchema }),
  shippingController.update,
);
router.delete(
  '/methods/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: shippingMethodIdParamsSchema }),
  shippingController.remove,
);

export const shippingRoutes = router;
