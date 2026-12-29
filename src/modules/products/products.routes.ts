import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../middleware/auth.middleware.js';
import { requireAdmin } from '../../middleware/role.middleware.js';
import {
  uploadMultipleProductImages,
  validateUploadedImages,
} from '../../middleware/upload.middleware.js';
import { validateRequest } from '../../middleware/validate.middleware.js';
import { productsController } from './products.controller.js';
import {
  adminListProductsQuerySchema,
  createProductSchema,
  createProductVariantSchema,
  listProductsQuerySchema,
  productBrandParamsSchema,
  productCategoryParamsSchema,
  productIdParamsSchema,
  productImageParamsSchema,
  productSlugParamsSchema,
  productVariantParamsSchema,
  updateProductImageSchema,
  updateProductSchema,
  updateProductVariantSchema,
} from './products.schema.js';

const router = Router();

// Public catalog routes (static paths must precede /:id)
router.get('/', validateRequest({ query: listProductsQuerySchema }), productsController.list);
router.get('/featured', productsController.featured);
router.get(
  '/admin/list',
  authenticate,
  requireAdmin,
  validateRequest({ query: adminListProductsQuerySchema }),
  productsController.adminList,
);
router.get(
  '/category/:categoryIdOrSlug',
  validateRequest({ params: productCategoryParamsSchema, query: listProductsQuerySchema }),
  productsController.byCategory,
);
router.get(
  '/brand/:brandIdOrSlug',
  validateRequest({ params: productBrandParamsSchema, query: listProductsQuerySchema }),
  productsController.byBrand,
);
router.get(
  '/slug/:slug',
  optionalAuthenticate,
  validateRequest({ params: productSlugParamsSchema }),
  productsController.getBySlug,
);
router.get(
  '/:id/related',
  validateRequest({ params: productIdParamsSchema }),
  productsController.related,
);
router.get(
  '/:id',
  optionalAuthenticate,
  validateRequest({ params: productIdParamsSchema }),
  productsController.getById,
);

// Admin product & variant management
router.post(
  '/',
  authenticate,
  requireAdmin,
  validateRequest({ body: createProductSchema }),
  productsController.create,
);
router.patch(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: productIdParamsSchema, body: updateProductSchema }),
  productsController.update,
);
router.delete(
  '/:id',
  authenticate,
  requireAdmin,
  validateRequest({ params: productIdParamsSchema }),
  productsController.remove,
);
router.patch(
  '/:id/publish',
  authenticate,
  requireAdmin,
  validateRequest({ params: productIdParamsSchema }),
  productsController.publish,
);
router.patch(
  '/:id/unpublish',
  authenticate,
  requireAdmin,
  validateRequest({ params: productIdParamsSchema }),
  productsController.unpublish,
);

// Variant management
router.post(
  '/:id/variants',
  authenticate,
  requireAdmin,
  validateRequest({ params: productIdParamsSchema, body: createProductVariantSchema }),
  productsController.addVariant,
);
router.patch(
  '/:id/variants/:variantId',
  authenticate,
  requireAdmin,
  validateRequest({ params: productVariantParamsSchema, body: updateProductVariantSchema }),
  productsController.updateVariant,
);
router.delete(
  '/:id/variants/:variantId',
  authenticate,
  requireAdmin,
  validateRequest({ params: productVariantParamsSchema }),
  productsController.deleteVariant,
);

// Image management
router.post(
  '/:id/images',
  authenticate,
  requireAdmin,
  validateRequest({ params: productIdParamsSchema }),
  uploadMultipleProductImages,
  validateUploadedImages,
  productsController.uploadImages,
);
router.patch(
  '/:id/images/:imageId',
  authenticate,
  requireAdmin,
  validateRequest({ params: productImageParamsSchema, body: updateProductImageSchema }),
  productsController.updateImage,
);
router.delete(
  '/:id/images/:imageId',
  authenticate,
  requireAdmin,
  validateRequest({ params: productImageParamsSchema }),
  productsController.deleteImage,
);

export const productsRoutes = router;
