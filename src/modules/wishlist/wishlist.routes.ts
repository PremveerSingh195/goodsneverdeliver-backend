import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { wishlistController } from './wishlist.controller.js';
import { addWishlistItemSchema, wishlistProductParamsSchema } from './wishlist.schema.js';

const router = Router();

router.use(authenticate);

router.get('/', wishlistController.get);
router.post('/items', validateRequest({ body: addWishlistItemSchema }), wishlistController.add);
router.delete(
  '/items/:productId',
  validateRequest({ params: wishlistProductParamsSchema }),
  wishlistController.remove,
);
router.delete('/', wishlistController.clear);

export const wishlistRoutes = router;
