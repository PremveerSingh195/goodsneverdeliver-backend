import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { categoriesController } from './categories.controller.js';
import {
  categoryIdOrSlugParamsSchema,
  categoryIdParamsSchema,
  createCategorySchema,
  listCategoriesQuerySchema,
  updateCategorySchema,
} from './categories.schema.js';

const router = Router();

router.get('/', validateRequest({ query: listCategoriesQuerySchema }), categoriesController.list);
router.get(
  '/:idOrSlug',
  validateRequest({ params: categoryIdOrSlugParamsSchema }),
  categoriesController.getDetails,
);

router.post(
  '/',
  authenticate,
  requireAdmin,
  validateRequest({ body: createCategorySchema }),
  categoriesController.create,
);
router.patch(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: categoryIdParamsSchema, body: updateCategorySchema }),
  categoriesController.update,
);
router.delete(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: categoryIdParamsSchema }),
  categoriesController.remove,
);

export const categoriesRoutes = router;
