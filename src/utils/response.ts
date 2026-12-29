import type { Response } from 'express';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface ApiResponse<T, M = Record<string, unknown>> {
  success: boolean;
  message: string;
  data: T;
  meta?: M;
}

export function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1;
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

export function sendSuccess<T, M = Record<string, unknown>>(
  res: Response,
  options: {
    statusCode?: number;
    message: string;
    data: T;
    meta?: M;
  },
): Response {
  const payload: ApiResponse<T, M> = {
    success: true,
    message: options.message,
    data: options.data,
    ...(options.meta !== undefined ? { meta: options.meta } : {}),
  };

  return res.status(options.statusCode ?? 200).json(payload);
}

export function sendCreated<T>(res: Response, message: string, data: T): Response {
  return sendSuccess(res, { statusCode: 201, message, data });
}

export function sendPaginated<T>(
  res: Response,
  message: string,
  data: T[],
  pagination: { page: number; limit: number; total: number },
): Response {
  return sendSuccess(res, {
    statusCode: 200,
    message,
    data,
    meta: buildPaginationMeta(pagination.page, pagination.limit, pagination.total),
  });
}
