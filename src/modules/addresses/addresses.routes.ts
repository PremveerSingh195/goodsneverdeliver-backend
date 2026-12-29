import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { addressesController } from './addresses.controller.js';
import {
  addressIdParamsSchema,
  createAddressSchema,
  updateAddressSchema,
} from './addresses.schema.js';

const router = Router();

router.use(authenticate);

router.get('/', addressesController.list);
router.post('/', validateRequest({ body: createAddressSchema }), addressesController.create);
router.patch(
  '/:id',
  validateRequest({ params: addressIdParamsSchema, body: updateAddressSchema }),
  addressesController.update,
);
router.delete(
  '/:id',
  validateRequest({ params: addressIdParamsSchema }),
  addressesController.remove,
);
router.patch(
  '/:id/default',
  validateRequest({ params: addressIdParamsSchema }),
  addressesController.setDefault,
);

export const addressesRoutes = router;
