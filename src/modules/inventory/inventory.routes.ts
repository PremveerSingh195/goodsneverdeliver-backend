import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { inventoryController } from './inventory.controller.js';
import {
  adjustInventorySchema,
  listLowStockQuerySchema,
  listMovementsQuerySchema,
} from './inventory.schema.js';

const router = Router();

router.use(authenticate, requireAdmin);

router.get(
  '/low-stock',
  validateRequest({ query: listLowStockQuerySchema ?? paginationQuerySchema }),
  inventoryController.lowStock,
);
router.get(
  '/movements',
  validateRequest({ query: listMovementsQuerySchema }),
  inventoryController.movements,
);
router.patch(
  '/adjust',
  validateRequest({ body: adjustInventorySchema }),
  inventoryController.adjust,
);
router.post('/release-expired', inventoryController.releaseExpired);

export const inventoryRoutes = router;
