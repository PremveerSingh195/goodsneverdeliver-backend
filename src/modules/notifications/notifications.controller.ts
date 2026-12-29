import type { Request, Response } from 'express';
import { getValidatedParams, getValidatedQuery } from '../../middleware/validate.middleware.js';
import { sendPaginated, sendSuccess } from '../../utils/response.js';
import type { ListNotificationsQuery } from './notifications.schema.js';
import { notificationsService } from './notifications.service.js';

export class NotificationsController {
  list = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListNotificationsQuery>(req);
    const { notifications, total } = await notificationsService.listForUser(
      req.user!.id,
      req.user!.role,
      query,
    );
    sendPaginated(res, 'Notifications fetched successfully', notifications, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  markRead = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const updated = await notificationsService.markRead(id, req.user!.id, req.user!.role);
    sendSuccess(res, {
      message: 'Notification marked as read',
      data: updated,
    });
  };

  markAllRead = async (req: Request, res: Response): Promise<void> => {
    const result = await notificationsService.markAllRead(req.user!.id, req.user!.role);
    sendSuccess(res, {
      message: 'All notifications marked as read',
      data: result,
    });
  };
}

export const notificationsController = new NotificationsController();
