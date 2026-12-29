import type { Request, Response } from 'express';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../utils/response.js';
import type {
  CreateReviewInput,
  ListProductReviewsQuery,
  UpdateReviewInput,
} from './reviews.schema.js';
import { reviewsService } from './reviews.service.js';

export class ReviewsController {
  listByProduct = async (req: Request, res: Response): Promise<void> => {
    const { productId } = getValidatedParams<{ productId: string }>(req);
    const query = getValidatedQuery<ListProductReviewsQuery>(req);
    const { reviews, total } = await reviewsService.listByProduct(productId, query);
    sendPaginated(res, 'Product reviews fetched successfully', reviews, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateReviewInput>(req);
    const created = await reviewsService.createReview(req.user!.id, body);
    sendCreated(res, 'Review submitted successfully', created);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<UpdateReviewInput>(req);
    const updated = await reviewsService.updateReview(id, req.user!.id, req.user!.role, body);
    sendSuccess(res, {
      message: 'Review updated successfully',
      data: updated,
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    await reviewsService.deleteReview(id, req.user!.id, req.user!.role);
    sendSuccess(res, {
      message: 'Review deleted successfully',
      data: null,
    });
  };
}

export const reviewsController = new ReviewsController();
