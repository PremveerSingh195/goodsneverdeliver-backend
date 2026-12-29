import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response.js';
import { adminService } from './admin.service.js';

export class AdminController {
  dashboard = async (_req: Request, res: Response): Promise<void> => {
    const summary = await adminService.getDashboardSummary();
    sendSuccess(res, {
      message: 'Admin dashboard summary fetched successfully',
      data: summary,
    });
  };
}

export const adminController = new AdminController();
