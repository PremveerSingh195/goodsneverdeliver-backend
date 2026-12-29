import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response.js';
import { authService } from './auth.service.js';

export class AuthController {
  getSession = (req: Request, res: Response): void => {
    const view = authService.getSessionView(req.user, req.authSession);
    sendSuccess(res, {
      message: view.authenticated ? 'Active session retrieved' : 'No active session',
      data: view,
    });
  };

  getProviders = (_req: Request, res: Response): void => {
    const providers = authService.getEnabledProviders();
    sendSuccess(res, {
      message: 'Authentication providers fetched successfully',
      data: providers,
    });
  };
}

export const authController = new AuthController();
