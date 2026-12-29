import { Router } from 'express';
import { optionalAuthenticate } from '../../middleware/auth.middleware.js';
import { authController } from './auth.controller.js';

const router = Router();

router.get('/session', optionalAuthenticate, authController.getSession);
router.get('/providers', authController.getProviders);

export const authRoutes = router;
