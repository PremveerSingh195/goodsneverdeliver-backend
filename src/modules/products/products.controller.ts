import type { Request, Response } from 'express';
import { ROLES } from '../../constants/index.js';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../utils/response.js';
import type {
  AdminListProductsQuery,
  CreateProductInput,
  CreateProductVariantInput,
  ListProductsQuery,
  UpdateProductImageInput,
  UpdateProductInput,
  UpdateProductVariantInput,
} from './products.schema.js';
import { productsService } from './products.service.js';

export class ProductsController {
  list = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListProductsQuery>(req);
    const { products, total } = await productsService.listProducts(query);
    sendPaginated(res, 'Products fetched successfully', products, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  adminList = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<AdminListProductsQuery>(req);
    const { products, total } = await productsService.adminListProducts(query);
    sendPaginated(res, 'Admin products fetched successfully', products, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  featured = async (_req: Request, res: Response): Promise<void> => {
    const products = await productsService.getFeaturedProducts();
    sendSuccess(res, {
      message: 'Featured products fetched successfully',
      data: products,
    });
  };

  byCategory = async (req: Request, res: Response): Promise<void> => {
    const { categoryIdOrSlug } = getValidatedParams<{ categoryIdOrSlug: string }>(req);
    const query = getValidatedQuery<ListProductsQuery>(req);
    const { products, total } = await productsService.listProducts({
      ...query,
      category: categoryIdOrSlug,
    });
    sendPaginated(res, 'Category products fetched successfully', products, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  byBrand = async (req: Request, res: Response): Promise<void> => {
    const { brandIdOrSlug } = getValidatedParams<{ brandIdOrSlug: string }>(req);
    const query = getValidatedQuery<ListProductsQuery>(req);
    const { products, total } = await productsService.listProducts({
      ...query,
      brand: brandIdOrSlug,
    });
    sendPaginated(res, 'Brand products fetched successfully', products, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const isAdmin = req.user?.role === ROLES.ADMIN;
    const product = await productsService.getProductById(id, isAdmin);
    sendSuccess(res, {
      message: 'Product fetched successfully',
      data: product,
    });
  };

  getBySlug = async (req: Request, res: Response): Promise<void> => {
    const { slug } = getValidatedParams<{ slug: string }>(req);
    const isAdmin = req.user?.role === ROLES.ADMIN;
    const product = await productsService.getProductBySlug(slug, isAdmin);
    sendSuccess(res, {
      message: 'Product fetched successfully',
      data: product,
    });
  };

  related = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const products = await productsService.getRelatedProducts(id);
    sendSuccess(res, {
      message: 'Related products fetched successfully',
      data: products,
    });
  };

  create = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreateProductInput>(req);
    const created = await productsService.createProduct(body, req.user!.id);
    sendCreated(res, 'Product created successfully', created);
  };

  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<UpdateProductInput>(req);
    const updated = await productsService.updateProduct(id, body);
    sendSuccess(res, {
      message: 'Product updated successfully',
      data: updated,
    });
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    await productsService.deleteProduct(id);
    sendSuccess(res, {
      message: 'Product deleted successfully',
      data: null,
    });
  };

  publish = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const product = await productsService.publishProduct(id);
    sendSuccess(res, {
      message: 'Product published successfully',
      data: product,
    });
  };

  unpublish = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const product = await productsService.unpublishProduct(id, 'DRAFT');
    sendSuccess(res, {
      message: 'Product unpublished successfully',
      data: product,
    });
  };

  addVariant = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const body = getValidatedBody<CreateProductVariantInput>(req);
    const variant = await productsService.addVariant(id, body, req.user!.id);
    sendCreated(res, 'Product variant created successfully', variant);
  };

  updateVariant = async (req: Request, res: Response): Promise<void> => {
    const { id, variantId } = getValidatedParams<{ id: string; variantId: string }>(req);
    const body = getValidatedBody<UpdateProductVariantInput>(req);
    const updated = await productsService.updateVariant(id, variantId, body);
    sendSuccess(res, {
      message: 'Product variant updated successfully',
      data: updated,
    });
  };

  deleteVariant = async (req: Request, res: Response): Promise<void> => {
    const { id, variantId } = getValidatedParams<{ id: string; variantId: string }>(req);
    await productsService.deleteVariant(id, variantId);
    sendSuccess(res, {
      message: 'Product variant deleted successfully',
      data: null,
    });
  };

  uploadImages = async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidatedParams<{ id: string }>(req);
    const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
    const altText =
      typeof (req.body as { altText?: unknown })?.altText === 'string'
        ? (req.body as { altText: string }).altText
        : undefined;
    const images = await productsService.uploadProductImages(id, files, altText);
    sendCreated(res, 'Product images uploaded successfully', images);
  };

  updateImage = async (req: Request, res: Response): Promise<void> => {
    const { id, imageId } = getValidatedParams<{ id: string; imageId: string }>(req);
    const body = getValidatedBody<UpdateProductImageInput>(req);
    const updated = await productsService.updateProductImage(id, imageId, body);
    sendSuccess(res, {
      message: 'Product image updated successfully',
      data: updated,
    });
  };

  deleteImage = async (req: Request, res: Response): Promise<void> => {
    const { id, imageId } = getValidatedParams<{ id: string; imageId: string }>(req);
    await productsService.deleteProductImage(id, imageId);
    sendSuccess(res, {
      message: 'Product image deleted successfully',
      data: null,
    });
  };
}

export const productsController = new ProductsController();
