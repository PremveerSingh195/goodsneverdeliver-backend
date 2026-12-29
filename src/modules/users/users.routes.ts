import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { usersController } from './users.controller.js';
import {
  adminListUsersQuerySchema,
  adminUpdateUserSchema,
  adminUserIdParamsSchema,
  updateMyProfileSchema,
} from './users.schema.js';

const router = Router();

router.use(authenticate);

router.get('/me', usersController.getMe);
router.patch('/me', validateRequest({ body: updateMyProfileSchema }), usersController.updateMe);

router.get(
  '/',
  requireAdmin,
  validateRequest({ query: adminListUsersQuerySchema }),
  usersController.listUsers,
);
router.get(
  '/:id',
  requireAdmin,
  validateRequest({ params: adminUserIdParamsSchema }),
  usersController.getUserById,
);
router.patch(
  '/:id',
  requireAdmin,
  validateRequest({ params: adminUserIdParamsSchema, body: adminUpdateUserSchema }),
  usersController.updateUserById,
);

export const usersRoutes = router;
