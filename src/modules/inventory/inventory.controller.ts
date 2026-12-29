import type { Request, Response } from 'express';
import { getValidatedBody, getValidatedQuery } from '../../middleware/validate.middleware.js';
import type { PaginationQuery } from '../../utils/pagination.js';
import { sendPaginated, sendSuccess } from '../../utils/response.js';
import type { AdjustInventoryInput, ListMovementsQuery } from './inventory.schema.js';
import { inventoryService } from './inventory.service.js';

export class InventoryController {
  adjust = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<AdjustInventoryInput>(req);
    const updated = await inventoryService.adjustStock(body, req.user!.id);
    sendSuccess(res, {
      message: 'Inventory adjusted successfully',
      data: updated,
    });
  };

  movements = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListMovementsQuery>(req);
    const { movements, total } = await inventoryService.listMovements(query);
    sendPaginated(res, 'Inventory movements fetched successfully', movements, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  lowStock = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<PaginationQuery>(req);
    const { items, total } = await inventoryService.listLowStockItems(query.page, query.limit);
    sendPaginated(res, 'Low stock items fetched successfully', items, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  releaseExpired = async (_req: Request, res: Response): Promise<void> => {
    const summary = await inventoryService.releaseExpiredReservations();
    sendSuccess(res, {
      message: 'Expired inventory reservations processed',
      data: summary,
    });
  };
}

export const inventoryController = new InventoryController();
