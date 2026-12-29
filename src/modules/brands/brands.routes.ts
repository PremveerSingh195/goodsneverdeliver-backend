import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { brandsController } from './brands.controller.js';
import {
  brandIdOrSlugParamsSchema,
  brandIdParamsSchema,
  createBrandSchema,
  listBrandsQuerySchema,
  updateBrandSchema,
} from './brands.schema.js';

const router = Router();

router.get('/', validateRequest({ query: listBrandsQuerySchema }), brandsController.list);
router.get(
  '/:idOrSlug',
  validateRequest({ params: brandIdOrSlugParamsSchema }),
  brandsController.getDetails,
);

router.post(
  '/',
  authenticate,
  requireAdmin,
  validateRequest({ body: createBrandSchema }),
  brandsController.create,
);
router.patch(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: brandIdParamsSchema, body: updateBrandSchema }),
  brandsController.update,
);
router.delete(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: brandIdParamsSchema }),
  brandsController.remove,
);

export const brandsRoutes = router;
