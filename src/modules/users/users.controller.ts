import type { Request, Response } from 'express';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { sendPaginated, sendSuccess } from '../../utils/response.js';
import type {
  AdminListUsersQuery,
  AdminUpdateUserInput,
  UpdateMyProfileInput,
} from './users.schema.js';
import { usersService } from './users.service.js';

export class UsersController {
  getMe = async (req: Request, res: Response): Promise<void> => {
    const profile = await usersService.getMyProfile(req.user!.id);
    sendSuccess(res, {
      message: 'User profile fetched successfully',
      data: profile,
    });
  };

  updateMe = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<UpdateMyProfileInput>(req);
    const updated = await usersService.updateMyProfile(req.user!.id, body);
    sendSuccess(res, {
      message: 'User profile updated successfully',
      data: updated,
    });
  };

  listUsers = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<AdminListUsersQuery>(req);
    const { users, total } = await usersService.listUsers(query);
    sendPaginated(res, 'Users fetched successfully', users, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  getUserById = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const user = await usersService.getUserById(id);
    sendSuccess(res, {
      message: 'User details fetched successfully',
      data: user,
    });
  };

  updateUserById = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<AdminUpdateUserInput>(req);
    const updated = await usersService.adminUpdateUser(id, req.user!.id, body);
    sendSuccess(res, {
      message: 'User updated successfully',
      data: updated,
    });
  };
}

export const usersController = new UsersController();
