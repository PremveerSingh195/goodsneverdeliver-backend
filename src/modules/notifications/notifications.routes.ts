import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { notificationsController } from './notifications.controller.js';
import {
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
} from './notifications.schema.js';

const router = Router();

router.use(authenticate);

router.get(
  '/',
  validateRequest({ query: listNotificationsQuerySchema }),
  notificationsController.list,
);
router.patch('/read-all', notificationsController.markAllRead);
router.patch(
  '/:id/read',
  validateRequest({ params: notificationIdParamsSchema }),
  notificationsController.markRead,
);

export const notificationsRoutes = router;
