import type { Request, Response } from 'express';
import { prisma } from '../../lib/prisma.js';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { BadRequestError } from '../../utils/errors.js';
import { toMinorUnits } from '../../utils/money.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../utils/response.js';
import type {
  CreateCouponInput,
  ListCouponsQuery,
  UpdateCouponInput,
  ValidateCouponInput,
} from './coupons.schema.js';
import { couponsService } from './coupons.service.js';

export class CouponsController {
  list = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListCouponsQuery>(req);
    const { coupons, total } = await couponsService.listCoupons(query);
    sendPaginated(res, 'Coupons fetched successfully', coupons, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const coupon = await couponsService.getCouponById(id);
    sendSuccess(res, {
      message: 'Coupon fetched successfully',
      data: coupon,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateCouponInput>(req);
    const created = await couponsService.createCoupon(body);
    sendCreated(res, 'Coupon created successfully', created);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<UpdateCouponInput>(req);
    const updated = await couponsService.updateCoupon(id, body);
    sendSuccess(res, {
      message: 'Coupon updated successfully',
      data: updated,
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    await couponsService.deleteCoupon(id);
    sendSuccess(res, {
      message: 'Coupon deleted successfully',
      data: null,
    });
  };

  validateForUserCart = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<ValidateCouponInput>(req);
    const cart = await prisma.cart.findUnique({
      where: { userId: req.user!.id },
      include: {
        items: {
          include: {
            product: { select: { id: true, categoryId: true, price: true } },
            variant: { select: { id: true, price: true } },
          },
        },
      },
    });

    if (!cart || cart.items.length === 0) {
      throw new BadRequestError('Add items to your cart before validating a coupon');
    }

    const lineItems = cart.items.map((item) => {
      const unitMinor = toMinorUnits(item.variant?.price ?? item.product.price);
      return {
        productId: item.productId,
        categoryId: item.product.categoryId,
        lineTotalMinor: unitMinor * item.quantity,
      };
    });
    const subtotalMinor = lineItems.reduce((sum, li) => sum + li.lineTotalMinor, 0);

    const evaluation = await couponsService.evaluateCoupon({
      code: body.code,
      userId: req.user!.id,
      items: lineItems,
      subtotalMinor,
    });

    sendSuccess(res, {
      message: 'Coupon is valid',
      data: evaluation,
    });
  };
}

export const couponsController = new CouponsController();
