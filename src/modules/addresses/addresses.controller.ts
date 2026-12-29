import type { Request, Response } from 'express';
import { getValidatedBody, getValidatedParams } from '../../middleware/validate.middleware.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import type { CreateAddressInput, UpdateAddressInput } from './addresses.schema.js';
import { addressesService } from './addresses.service.js';

export class AddressesController {
  list = async (req: Request, res: Response): Promise<void> => {
    const addresses = await addressesService.listUserAddresses(req.user!.id);
    sendSuccess(res, {
      message: 'Addresses fetched successfully',
      data: addresses,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateAddressInput>(req);
    const created = await addressesService.createAddress(req.user!.id, body);
    sendCreated(res, 'Address added successfully', created);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<UpdateAddressInput>(req);
    const updated = await addressesService.updateAddress(req.user!.id, id, body);
    sendSuccess(res, {
      message: 'Address updated successfully',
      data: updated,
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    await addressesService.deleteAddress(req.user!.id, id);
    sendSuccess(res, {
      message: 'Address deleted successfully',
      data: null,
    });
  };

  setDefault = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const updated = await addressesService.setDefaultAddress(req.user!.id, id);
    sendSuccess(res, {
      message: 'Default address updated successfully',
      data: updated,
    });
  };
}

export const addressesController = new AddressesController();
