import type { Request, Response } from 'express';
import { env } from '../../config/env.js';
import { CART_COOKIE_NAME } from '../../constants/index.js';
import { getValidatedBody, getValidatedParams } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/response.js';
import type {
  AddToCartInput,
  ApplyCartCouponInput,
  MergeCartInput,
  SelectCartShippingInput,
  UpdateCartItemInput,
} from './cart.schema.js';
import { type CartIdentity, cartService } from './cart.service.js';

function getCookieRecord(req: Request): Record<string, string | undefined> {
  return (req.cookies ?? {}) as Record<string, string | undefined>;
}

function resolveCartIdentity(req: Request): CartIdentity {
  const cookies = getCookieRecord(req);
  const rawGuestToken = req.header('x-cart-token') ?? cookies[CART_COOKIE_NAME];
  return {
    userId: req.user?.id,
    rawGuestToken,
  };
}

function setGuestCartCookie(res: Response, token: string): void {
  res.cookie(CART_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: env.IS_PRODUCTION ? 'none' : 'lax',
    secure: env.IS_PRODUCTION,
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export class CartController {
  getCart = async (req: Request, res: Response): Promise<void> => {
    const { cart } = await cartService.getCart(resolveCartIdentity(req));
    sendSuccess(res, {
      message: 'Cart fetched successfully',
      data: cart,
    });
  };

  addItem = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<AddToCartInput>(req);
    const { cart, issuedGuestToken } = await cartService.addItem(resolveCartIdentity(req), body);

    if (issuedGuestToken) {
      setGuestCartCookie(res, issuedGuestToken);
    }

    sendSuccess(res, {
      statusCode: 200,
      message: 'Item added to cart successfully',
      data: cart,
      ...(issuedGuestToken ? { meta: { guestCartToken: issuedGuestToken } } : {}),
    });
  };

  updateItem = async (req: Request, res: Response): Promise<void> => {
    const { itemId } = getValidatedParams<{ itemId: string }>(req);
    const body = getValidatedBody<UpdateCartItemInput>(req);
    const cart = await cartService.updateItemQuantity(resolveCartIdentity(req), itemId, body);
    sendSuccess(res, {
      message: 'Cart item updated successfully',
      data: cart,
    });
  };

  removeItem = async (req: Request, res: Response): Promise<void> => {
    const { itemId } = getValidatedParams<{ itemId: string }>(req);
    const cart = await cartService.removeItem(resolveCartIdentity(req), itemId);
    sendSuccess(res, {
      message: 'Item removed from cart successfully',
      data: cart,
    });
  };

  clearCart = async (req: Request, res: Response): Promise<void> => {
    const cart = await cartService.clearCart(resolveCartIdentity(req));
    sendSuccess(res, {
      message: 'Cart cleared successfully',
      data: cart,
    });
  };

  applyCoupon = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<ApplyCartCouponInput>(req);
    const cart = await cartService.applyCoupon(resolveCartIdentity(req), body.code);
    sendSuccess(res, {
      message: 'Coupon applied to cart successfully',
      data: cart,
    });
  };

  removeCoupon = async (req: Request, res: Response): Promise<void> => {
    const cart = await cartService.removeCoupon(resolveCartIdentity(req));
    sendSuccess(res, {
      message: 'Coupon removed from cart successfully',
      data: cart,
    });
  };

  selectShippingMethod = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<SelectCartShippingInput>(req);
    const cart = await cartService.selectShippingMethod(
      resolveCartIdentity(req),
      body.shippingMethodId,
    );
    sendSuccess(res, {
      message: 'Shipping method selected successfully',
      data: cart,
    });
  };

  mergeGuestCart = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<MergeCartInput>(req);
    const cookies = getCookieRecord(req);
    const rawGuestToken =
      body.guestToken ?? req.header('x-cart-token') ?? cookies[CART_COOKIE_NAME];

    const cart = await cartService.mergeGuestCartIntoUser(req.user!.id, rawGuestToken);
    res.clearCookie(CART_COOKIE_NAME, { path: '/' });

    sendSuccess(res, {
      message: 'Guest cart merged successfully',
      data: cart,
    });
  };
}

export const cartController = new CartController();
