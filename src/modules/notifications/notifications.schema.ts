import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const notificationIdParamsSchema = z.object({
  id: z.uuid(),
});

export const listNotificationsQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
