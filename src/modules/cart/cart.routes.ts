import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../middleware/auth.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { cartController } from './cart.controller.js';
import {
  addToCartSchema,
  applyCartCouponSchema,
  cartItemIdParamsSchema,
  mergeCartSchema,
  selectCartShippingSchema,
  updateCartItemSchema,
} from './cart.schema.js';

const router = Router();

router.get('/', optionalAuthenticate, cartController.getCart);
router.post(
  '/items',
  optionalAuthenticate,
  validateRequest({ body: addToCartSchema }),
  cartController.addItem,
);
router.patch(
  '/items/:itemId',
  optionalAuthenticate,
  validateRequest({ params: cartItemIdParamsSchema, body: updateCartItemSchema }),
  cartController.updateItem,
);
router.delete(
  '/items/:itemId',
  optionalAuthenticate,
  validateRequest({ params: cartItemIdParamsSchema }),
  cartController.removeItem,
);
router.delete('/', optionalAuthenticate, cartController.clearCart);
router.post(
  '/coupon',
  optionalAuthenticate,
  validateRequest({ body: applyCartCouponSchema }),
  cartController.applyCoupon,
);
router.delete('/coupon', optionalAuthenticate, cartController.removeCoupon);
router.patch(
  '/shipping-method',
  optionalAuthenticate,
  validateRequest({ body: selectCartShippingSchema }),
  cartController.selectShippingMethod,
);

router.post(
  '/merge',
  authenticate,
  validateRequest({ body: mergeCartSchema }),
  cartController.mergeGuestCart,
);

export const cartRoutes = router;
