import type { Request, Response } from 'express';
import { getValidatedBody, getValidatedParams } from '../../middleware/validate.middleware.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import type {
  CalculateShippingInput,
  CreateShippingMethodInput,
  UpdateShippingMethodInput,
} from './shipping.schema.js';
import { shippingService } from './shipping.service.js';

export class ShippingController {
  listActive = async (_req: Request, res: Response): Promise<void> => {
    const methods = await shippingService.listMethods(false);
    sendSuccess(res, {
      message: 'Shipping methods fetched successfully',
      data: methods,
    });
  };

  listAllAdmin = async (_req: Request, res: Response): Promise<void> => {
    const methods = await shippingService.listMethods(true);
    sendSuccess(res, {
      message: 'All shipping methods fetched successfully',
      data: methods,
    });
  };

  calculate = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CalculateShippingInput>(req);
    const quote = await shippingService.calculateShippingQuote(
      body.shippingMethodId,
      body.subtotal,
    );
    sendSuccess(res, {
      message: 'Shipping rate calculated successfully',
      data: quote,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateShippingMethodInput>(req);
    const created = await shippingService.createMethod(body);
    sendCreated(res, 'Shipping method created successfully', created);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<UpdateShippingMethodInput>(req);
    const updated = await shippingService.updateMethod(id, body);
    sendSuccess(res, {
      message: 'Shipping method updated successfully',
      data: updated,
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    await shippingService.deleteMethod(id);
    sendSuccess(res, {
      message: 'Shipping method deleted successfully',
      data: null,
    });
  };
}

export const shippingController = new ShippingController();
