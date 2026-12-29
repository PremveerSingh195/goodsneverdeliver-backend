import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { adminController } from './admin.controller.js';

const router = Router();

router.use(authenticate, requireAdmin);

router.get('/dashboard', adminController.dashboard);

export const adminRoutes = router;
