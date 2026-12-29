import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { reviewsController } from './reviews.controller.js';
import {
  createReviewSchema,
  listProductReviewsQuerySchema,
  reviewIdParamsSchema,
  reviewProductParamsSchema,
  updateReviewSchema,
} from './reviews.schema.js';

const router = Router();

router.get(
  '/product/:productId',
  validateRequest({ params: reviewProductParamsSchema, query: listProductReviewsQuerySchema }),
  reviewsController.listByProduct,
);

router.post(
  '/',
  authenticate,
  validateRequest({ body: createReviewSchema }),
  reviewsController.create,
);
router.patch(
  '/:id',
  authenticate,
  validateRequest({ params: reviewIdParamsSchema, body: updateReviewSchema }),
  reviewsController.update,
);
router.delete(
  '/:id',
  authenticate,
  validateRequest({ params: reviewIdParamsSchema }),
  reviewsController.remove,
);

export const reviewsRoutes = router;
