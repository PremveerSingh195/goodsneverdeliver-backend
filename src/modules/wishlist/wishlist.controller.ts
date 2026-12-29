import type { Request, Response } from 'express';
import { getValidatedBody, getValidatedParams } from '../../middleware/validate.middleware.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import type { AddWishlistItemInput } from './wishlist.schema.js';
import { wishlistService } from './wishlist.service.js';

export class WishlistController {
  get = async (req: Request, res: Response): Promise<void> => {
    const items = await wishlistService.getWishlist(req.user!.id);
    sendSuccess(res, {
      message: 'Wishlist fetched successfully',
      data: items,
    });
  };

  add = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<AddWishlistItemInput>(req);
    const items = await wishlistService.addItem(req.user!.id, body);
    sendCreated(res, 'Product added to wishlist', items);
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { productId } = getValidatedParams<{ productId: string }>(req);
    const items = await wishlistService.removeItem(req.user!.id, productId);
    sendSuccess(res, {
      message: 'Product removed from wishlist',
      data: items,
    });
  };

  clear = async (req: Request, res: Response): Promise<void> => {
    await wishlistService.clearWishlist(req.user!.id);
    sendSuccess(res, {
      message: 'Wishlist cleared successfully',
      data: [],
    });
  };
}

export const wishlistController = new WishlistController();
