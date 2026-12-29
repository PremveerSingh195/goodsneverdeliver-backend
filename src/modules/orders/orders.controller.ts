import type { Request, Response } from 'express';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { sendPaginated, sendSuccess } from '../../utils/response.js';
import type {
  AdminListOrdersQuery,
  AdminUpdateOrderStatusInput,
  CancelOrderInput,
  CreateOrderInput,
  ListMyOrdersQuery,
  ReturnOrderInput,
} from './orders.schema.js';
import { ordersService } from './orders.service.js';

export class OrdersController {
  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateOrderInput>(req);
    const idempotencyKey = req.header('idempotency-key')?.trim() || undefined;
    const { order, replayed } = await ordersService.createOrder(req.user!.id, body, idempotencyKey);

    sendSuccess(res, {
      statusCode: replayed ? 200 : 201,
      message: replayed ? 'Order retrieved from idempotent request' : 'Order placed successfully',
      data: order,
    });
  };

  myOrders = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListMyOrdersQuery>(req);
    const { orders, total } = await ordersService.getMyOrders(req.user!.id, query);
    sendPaginated(res, 'Orders fetched successfully', orders, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const order = await ordersService.getOrderById(id, req.user!.id, req.user!.role);
    sendSuccess(res, {
      message: 'Order details fetched successfully',
      data: order,
    });
  };

  getStatus = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const status = await ordersService.getOrderStatus(id, req.user!.id, req.user!.role);
    sendSuccess(res, {
      message: 'Order status fetched successfully',
      data: status,
    });
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<CancelOrderInput>(req);
    const order = await ordersService.cancelOrder(id, req.user!.id, req.user!.role, body.reason);
    sendSuccess(res, {
      message: 'Order cancelled successfully',
      data: order,
    });
  };

  requestReturn = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<ReturnOrderInput>(req);
    const order = await ordersService.requestReturn(id, req.user!.id, body.reason);
    sendSuccess(res, {
      message: 'Return request submitted successfully',
      data: order,
    });
  };

  adminList = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<AdminListOrdersQuery>(req);
    const { orders, total } = await ordersService.adminListOrders(query);
    sendPaginated(res, 'All orders fetched successfully', orders, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  adminUpdateStatus = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<AdminUpdateOrderStatusInput>(req);
    const updated = await ordersService.adminUpdateStatus(id, req.user!.id, body);
    sendSuccess(res, {
      message: 'Order status updated successfully',
      data: updated,
    });
  };

  adminProcessReturn = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<ReturnOrderInput>(req);
    const updated = await ordersService.adminUpdateStatus(id, req.user!.id, {
      status: 'RETURNED',
      note: body.reason,
    });
    sendSuccess(res, {
      message: 'Order return processed successfully',
      data: updated,
    });
  };
}

export const ordersController = new OrdersController();
