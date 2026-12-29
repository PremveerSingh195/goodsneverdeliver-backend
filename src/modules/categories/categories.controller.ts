import type { Request, Response } from 'express';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import type {
  CreateCategoryInput,
  ListCategoriesQuery,
  UpdateCategoryInput,
} from './categories.schema.js';
import { categoriesService } from './categories.service.js';

export class CategoriesController {
  list = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListCategoriesQuery>(req);
    const categories = await categoriesService.listCategories(query);
    sendSuccess(res, {
      message: 'Categories fetched successfully',
      data: categories,
    });
  };

  getDetails = async (req: Request, res: Response): Promise<void> => {
    const { idOrSlug } = getValidatedParams<{ idOrSlug: string }>(req);
    const category = await categoriesService.getCategoryDetails(idOrSlug);
    sendSuccess(res, {
      message: 'Category details fetched successfully',
      data: category,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateCategoryInput>(req);
    const created = await categoriesService.createCategory(body);
    sendCreated(res, 'Category created successfully', created);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<UpdateCategoryInput>(req);
    const updated = await categoriesService.updateCategory(id, body);
    sendSuccess(res, {
      message: 'Category updated successfully',
      data: updated,
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    await categoriesService.deleteCategory(id);
    sendSuccess(res, {
      message: 'Category deleted successfully',
      data: null,
    });
  };
}

export const categoriesController = new CategoriesController();
