import type { Request, Response } from 'express';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import type { CreateBrandInput, ListBrandsQuery, UpdateBrandInput } from './brands.schema.js';
import { brandsService } from './brands.service.js';

export class BrandsController {
  list = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListBrandsQuery>(req);
    const brands = await brandsService.listBrands(query);
    sendSuccess(res, {
      message: 'Brands fetched successfully',
      data: brands,
    });
  };

  getDetails = async (req: Request, res: Response): Promise<void> => {
    const { idOrSlug } = getValidatedParams<{ idOrSlug: string }>(req);
    const brand = await brandsService.getBrandDetails(idOrSlug);
    sendSuccess(res, {
      message: 'Brand details fetched successfully',
      data: brand,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateBrandInput>(req);
    const created = await brandsService.createBrand(body);
    sendCreated(res, 'Brand created successfully', created);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<UpdateBrandInput>(req);
    const updated = await brandsService.updateBrand(id, body);
    sendSuccess(res, {
      message: 'Brand updated successfully',
      data: updated,
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    await brandsService.deleteBrand(id);
    sendSuccess(res, {
      message: 'Brand deleted successfully',
      data: null,
    });
  };
}

export const brandsController = new BrandsController();
