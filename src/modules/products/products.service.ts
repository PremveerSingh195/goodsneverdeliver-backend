import { CACHE_KEYS, CACHE_TTL } from '../../constants/index.js';
import {
  InventoryMovementType,
  type Prisma,
  ProductStatus,
  SellerAccountStatus,
} from '../../generated/prisma/client.js';
import { invalidateProductCaches } from '../../lib/cache-invalidation.js';
import {
  deleteCloudinaryImage,
  uploadImageBuffer,
  type UploadedImageResult,
} from '../../lib/cloudinary.js';
import { createModuleLogger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { sha256Hex } from '../../utils/crypto.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { decimalToNumber } from '../../utils/money.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import { slugify } from '../../utils/slug.js';
import { categoriesService } from '../categories/categories.service.js';
import type {
  AdminListProductsQuery,
  CreateProductInput,
  CreateProductVariantInput,
  ListProductsQuery,
  UpdateProductImageInput,
  UpdateProductInput,
  UpdateProductVariantInput,
} from './products.schema.js';
import type { ProductView } from './products.types.js';

const log = createModuleLogger('products-service');
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const productInclude = {
  category: { select: { id: true, name: true, slug: true } },
  brand: { select: { id: true, name: true, slug: true } },
  seller: {
    select: {
      id: true,
      sellerCode: true,
      store: {
        select: {
          storeName: true,
          storeSlug: true,
          logoUrl: true,
        },
      },
    },
  },
  images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
  variants: { orderBy: { createdAt: 'asc' } },
  attributes: { orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.ProductInclude;

type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

function serializeProduct(product: ProductWithRelations): ProductView {
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    description: product.description,
    shortDescription: product.shortDescription,
    sku: product.sku,
    price: decimalToNumber(product.price),
    compareAtPrice: product.compareAtPrice ? decimalToNumber(product.compareAtPrice) : null,
    stockQuantity: product.stockQuantity,
    reservedQuantity: product.reservedQuantity,
    availableQuantity: Math.max(0, product.stockQuantity - product.reservedQuantity),
    lowStockThreshold: product.lowStockThreshold,
    category: product.category,
    brand: product.brand,
    seller: product.seller?.store
      ? {
          id: product.seller.id,
          sellerCode: product.seller.sellerCode,
          storeName: product.seller.store.storeName,
          storeSlug: product.seller.store.storeSlug,
          logoUrl: product.seller.store.logoUrl,
        }
      : null,
    status: product.status,
    isFeatured: product.isFeatured,
    averageRating: decimalToNumber(product.averageRating),
    reviewCount: product.reviewCount,
    soldCount: product.soldCount,
    images: product.images.map((img) => ({
      id: img.id,
      url: img.url,
      optimizedUrl: img.optimizedUrl,
      publicId: img.publicId,
      altText: img.altText,
      sortOrder: img.sortOrder,
      isPrimary: img.isPrimary,
    })),
    variants: product.variants.map((v) => ({
      id: v.id,
      productId: v.productId,
      sku: v.sku,
      name: v.name,
      color: v.color,
      size: v.size,
      attributes: v.attributes,
      price: decimalToNumber(v.price),
      compareAtPrice: v.compareAtPrice ? decimalToNumber(v.compareAtPrice) : null,
      stockQuantity: v.stockQuantity,
      reservedQuantity: v.reservedQuantity,
      availableQuantity: Math.max(0, v.stockQuantity - v.reservedQuantity),
      lowStockThreshold: v.lowStockThreshold,
      isActive: v.isActive,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    })),
    attributes: product.attributes.map((a) => ({
      id: a.id,
      name: a.name,
      value: a.value,
      sortOrder: a.sortOrder,
    })),
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

function buildOrderBy(sort: ListProductsQuery['sort']): Prisma.ProductOrderByWithRelationInput[] {
  switch (sort) {
    case 'price_asc':
      return [{ price: 'asc' }, { createdAt: 'desc' }];
    case 'price_desc':
      return [{ price: 'desc' }, { createdAt: 'desc' }];
    case 'popularity':
      return [{ soldCount: 'desc' }, { createdAt: 'desc' }];
    case 'rating':
      return [{ averageRating: 'desc' }, { reviewCount: 'desc' }, { createdAt: 'desc' }];
    case 'newest':
    default:
      return [{ createdAt: 'desc' }];
  }
}

const PUBLIC_VISIBLE_STATUSES: ProductStatus[] = [
  ProductStatus.ACTIVE,
  ProductStatus.PUBLISHED,
];

const PUBLIC_STOREFRONT_FILTER: Prisma.ProductWhereInput = {
  status: { in: PUBLIC_VISIBLE_STATUSES },
  OR: [{ sellerId: null }, { seller: { status: SellerAccountStatus.ACTIVE } }],
};

export class ProductsService {
  private async hydrateLiveInventory(product: ProductView): Promise<ProductView> {
    const live = await prisma.product.findUnique({
      where: { id: product.id },
      select: {
        stockQuantity: true,
        reservedQuantity: true,
        variants: {
          select: { id: true, stockQuantity: true, reservedQuantity: true, isActive: true },
        },
      },
    });
    if (!live) {
      return product;
    }

    const variantMap = new Map(live.variants.map((v) => [v.id, v]));
    return {
      ...product,
      stockQuantity: live.stockQuantity,
      reservedQuantity: live.reservedQuantity,
      availableQuantity: Math.max(0, live.stockQuantity - live.reservedQuantity),
      variants: product.variants.map((v) => {
        const fresh = variantMap.get(v.id);
        if (!fresh) return v;
        return {
          ...v,
          stockQuantity: fresh.stockQuantity,
          reservedQuantity: fresh.reservedQuantity,
          availableQuantity: Math.max(0, fresh.stockQuantity - fresh.reservedQuantity),
          isActive: fresh.isActive,
        };
      }),
    };
  }

  async listProducts(
    query: ListProductsQuery,
    options?: { includeNonActive?: boolean; status?: ProductStatus },
  ) {
    const isPublicQuery = !options?.includeNonActive && !options?.status;
    const cacheKey = isPublicQuery
      ? `${CACHE_KEYS.PRODUCTS_LIST_PREFIX}${sha256Hex(JSON.stringify(query))}`
      : null;

    if (cacheKey) {
      const cached = await cacheGet<{ products: ProductView[]; total: number }>(cacheKey);
      if (cached) {
        return cached;
      }
    }

    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const searchTerm = query.q ?? query.search;

    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    ) {
      throw new BadRequestError('minPrice cannot be greater than maxPrice');
    }

    let categoryIds: string[] | undefined;
    if (query.category) {
      categoryIds = await categoriesService.getDescendantCategoryIds(query.category);
    }

    let brandId: string | undefined;
    if (query.brand) {
      const isUuid = UUID_REGEX.test(query.brand);
      const brand = await prisma.brand.findFirst({
        where: isUuid ? { id: query.brand } : { slug: query.brand },
        select: { id: true },
      });
      if (!brand) {
        return { products: [], total: 0 };
      }
      brandId = brand.id;
    }

    let sellerId: string | undefined;
    if (query.seller) {
      const isUuid = UUID_REGEX.test(query.seller);
      const seller = await prisma.seller.findFirst({
        where: {
          ...(isPublicQuery ? { status: SellerAccountStatus.ACTIVE } : {}),
          ...(isUuid
            ? { id: query.seller }
            : {
                OR: [
                  { store: { storeSlug: query.seller } },
                  { sellerCode: query.seller },
                ],
              }),
        },
        select: { id: true },
      });
      if (!seller) {
        return { products: [], total: 0 };
      }
      sellerId = seller.id;
    }

    const andConditions: Prisma.ProductWhereInput[] = [];
    if (options?.status) {
      andConditions.push({ status: options.status });
    } else if (!options?.includeNonActive) {
      andConditions.push(PUBLIC_STOREFRONT_FILTER);
    }

    if (searchTerm) {
      andConditions.push({
        OR: [
          { name: { contains: searchTerm, mode: 'insensitive' } },
          { shortDescription: { contains: searchTerm, mode: 'insensitive' } },
          { description: { contains: searchTerm, mode: 'insensitive' } },
          { sku: { contains: searchTerm, mode: 'insensitive' } },
        ],
      });
    }

    if (query.inStock === true) {
      andConditions.push({
        OR: [
          {
            variants: {
              some: { isActive: true, stockQuantity: { gt: 0 } },
            },
          },
          {
            variants: { none: {} },
            stockQuantity: { gt: 0 },
          },
        ],
      });
    }

    const where: Prisma.ProductWhereInput = {
      ...(andConditions.length > 0 ? { AND: andConditions } : {}),
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(brandId ? { brandId } : {}),
      ...(sellerId ? { sellerId } : {}),
      ...(query.minPrice !== undefined || query.maxPrice !== undefined
        ? {
            price: {
              ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
              ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
            },
          }
        : {}),
      ...(query.minRating !== undefined ? { averageRating: { gte: query.minRating } } : {}),
      ...(query.featured !== undefined ? { isFeatured: query.featured } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: productInclude,
        orderBy: buildOrderBy(query.sort),
        skip,
        take,
      }),
      prisma.product.count({ where }),
    ]);

    const serialized = rows.map(serializeProduct);
    // Filter exact available quantity if inStock=true when reservations consume stock
    const finalProducts =
      query.inStock === true
        ? serialized.filter((p) =>
            p.variants.length > 0
              ? p.variants.some((v) => v.isActive && v.availableQuantity > 0)
              : p.availableQuantity > 0,
          )
        : serialized;

    const result = { products: finalProducts, total };
    if (cacheKey) {
      await cacheSet(cacheKey, result, CACHE_TTL.PRODUCTS_LIST);
    }
    return result;
  }

  async adminListProducts(query: AdminListProductsQuery) {
    return this.listProducts(query, {
      includeNonActive: true,
      status: query.status,
    });
  }

  async getFeaturedProducts(limit = 12): Promise<ProductView[]> {
    const cacheKey = `${CACHE_KEYS.FEATURED_PRODUCTS}:${limit}`;
    const cached = await cacheGet<ProductView[]>(cacheKey);
    if (cached) {
      return cached;
    }

    const rows = await prisma.product.findMany({
      where: { ...PUBLIC_STOREFRONT_FILTER, isFeatured: true },
      include: productInclude,
      orderBy: [{ soldCount: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });

    const result = rows.map(serializeProduct);
    await cacheSet(cacheKey, result, CACHE_TTL.FEATURED_PRODUCTS);
    return result;
  }

  async getProductById(id: string, includeNonActive = false): Promise<ProductView> {
    const cacheKey = !includeNonActive ? `${CACHE_KEYS.PRODUCT_DETAIL_PREFIX}${id}` : null;
    if (cacheKey) {
      const cached = await cacheGet<ProductView>(cacheKey);
      if (cached) {
        return this.hydrateLiveInventory(cached);
      }
    }

    const product = await prisma.product.findFirst({
      where: includeNonActive ? { id } : { id, ...PUBLIC_STOREFRONT_FILTER },
      include: productInclude,
    });

    if (!product) {
      throw new NotFoundError('Product not found');
    }

    const serialized = serializeProduct(product);
    if (cacheKey) {
      await cacheSet(cacheKey, serialized, CACHE_TTL.PRODUCT_DETAIL);
    }
    return serialized;
  }

  async getProductBySlug(slug: string, includeNonActive = false): Promise<ProductView> {
    const cacheKey = !includeNonActive ? `${CACHE_KEYS.PRODUCT_DETAIL_PREFIX}slug:${slug}` : null;
    if (cacheKey) {
      const cached = await cacheGet<ProductView>(cacheKey);
      if (cached) {
        return this.hydrateLiveInventory(cached);
      }
    }

    const product = await prisma.product.findFirst({
      where: includeNonActive ? { slug } : { slug, ...PUBLIC_STOREFRONT_FILTER },
      include: productInclude,
    });

    if (!product) {
      throw new NotFoundError('Product not found');
    }

    const serialized = serializeProduct(product);
    if (cacheKey) {
      await cacheSet(cacheKey, serialized, CACHE_TTL.PRODUCT_DETAIL);
    }
    return serialized;
  }

  async getRelatedProducts(productId: string, limit = 6): Promise<ProductView[]> {
    const base = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, categoryId: true, brandId: true },
    });
    if (!base) {
      throw new NotFoundError('Product not found');
    }

    const rows = await prisma.product.findMany({
      where: {
        id: { not: base.id },
        AND: [
          PUBLIC_STOREFRONT_FILTER,
          {
            OR: [
              { categoryId: base.categoryId },
              ...(base.brandId ? [{ brandId: base.brandId }] : []),
            ],
          },
        ],
      },
      include: productInclude,
      orderBy: [{ soldCount: 'desc' }, { averageRating: 'desc' }],
      take: limit,
    });

    return rows.map(serializeProduct);
  }

  async createProduct(input: CreateProductInput, actorUserId: string): Promise<ProductView> {
    const slug = input.slug ?? slugify(input.name);
    if (!slug) {
      throw new BadRequestError('Unable to derive a valid slug from product name');
    }

    const category = await prisma.category.findUnique({ where: { id: input.categoryId } });
    if (!category) {
      throw new NotFoundError('Category not found');
    }

    if (input.brandId) {
      const brand = await prisma.brand.findUnique({ where: { id: input.brandId } });
      if (!brand) {
        throw new NotFoundError('Brand not found');
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      const variants = input.variants ?? [];
      const aggregateStock =
        variants.length > 0
          ? variants.reduce((sum, v) => sum + v.stockQuantity, 0)
          : input.stockQuantity;

      const product = await tx.product.create({
        data: {
          name: input.name,
          slug,
          description: input.description,
          shortDescription: input.shortDescription ?? null,
          sku: input.sku,
          price: input.price,
          compareAtPrice: input.compareAtPrice ?? null,
          stockQuantity: aggregateStock,
          lowStockThreshold: input.lowStockThreshold,
          categoryId: input.categoryId,
          brandId: input.brandId ?? null,
          status: input.status,
          isFeatured: input.isFeatured,
          ...(input.attributes && input.attributes.length > 0
            ? {
                attributes: {
                  create: input.attributes.map((attr, idx) => ({
                    name: attr.name,
                    value: attr.value,
                    sortOrder: attr.sortOrder ?? idx,
                  })),
                },
              }
            : {}),
          ...(variants.length > 0
            ? {
                variants: {
                  create: variants.map((v) => ({
                    sku: v.sku,
                    name: v.name,
                    color: v.color ?? null,
                    size: v.size ?? null,
                    attributes: v.attributes ?? undefined,
                    price: v.price,
                    compareAtPrice: v.compareAtPrice ?? null,
                    stockQuantity: v.stockQuantity,
                    lowStockThreshold: v.lowStockThreshold,
                    isActive: v.isActive,
                  })),
                },
              }
            : {}),
        },
        include: productInclude,
      });

      if (product.variants.length > 0) {
        for (const variant of product.variants) {
          if (variant.stockQuantity > 0) {
            await tx.inventoryMovement.create({
              data: {
                productId: product.id,
                variantId: variant.id,
                actorUserId,
                type: InventoryMovementType.INITIAL,
                quantityChange: variant.stockQuantity,
                stockBefore: 0,
                stockAfter: variant.stockQuantity,
                reason: 'Initial product variant stock',
              },
            });
          }
        }
      } else if (product.stockQuantity > 0) {
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            actorUserId,
            type: InventoryMovementType.INITIAL,
            quantityChange: product.stockQuantity,
            stockBefore: 0,
            stockAfter: product.stockQuantity,
            reason: 'Initial product stock',
          },
        });
      }

      return product;
    });

    await invalidateProductCaches(created.id, created.slug);
    return serializeProduct(created);
  }

  async updateProduct(id: string, input: UpdateProductInput): Promise<ProductView> {
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Product not found');
    }

    if (input.categoryId) {
      const category = await prisma.category.findUnique({ where: { id: input.categoryId } });
      if (!category) {
        throw new NotFoundError('Category not found');
      }
    }

    if (input.brandId) {
      const brand = await prisma.brand.findUnique({ where: { id: input.brandId } });
      if (!brand) {
        throw new NotFoundError('Brand not found');
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (input.attributes) {
        await tx.productAttribute.deleteMany({ where: { productId: id } });
        if (input.attributes.length > 0) {
          await tx.productAttribute.createMany({
            data: input.attributes.map((attr, idx) => ({
              productId: id,
              name: attr.name,
              value: attr.value,
              sortOrder: attr.sortOrder ?? idx,
            })),
          });
        }
      }

      return tx.product.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.slug !== undefined ? { slug: input.slug } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.shortDescription !== undefined
            ? { shortDescription: input.shortDescription }
            : {}),
          ...(input.sku !== undefined ? { sku: input.sku } : {}),
          ...(input.price !== undefined ? { price: input.price } : {}),
          ...(input.compareAtPrice !== undefined ? { compareAtPrice: input.compareAtPrice } : {}),
          ...(input.lowStockThreshold !== undefined
            ? { lowStockThreshold: input.lowStockThreshold }
            : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.brandId !== undefined ? { brandId: input.brandId } : {}),
          ...(input.isFeatured !== undefined ? { isFeatured: input.isFeatured } : {}),
        },
        include: productInclude,
      });
    });

    await invalidateProductCaches(existing.id, existing.slug);
    if (updated.slug !== existing.slug) {
      await invalidateProductCaches(updated.id, updated.slug);
    }
    return serializeProduct(updated);
  }

  async deleteProduct(id: string): Promise<void> {
    const existing = await prisma.product.findUnique({
      where: { id },
      include: {
        images: true,
        _count: { select: { orderItems: true } },
      },
    });
    if (!existing) {
      throw new NotFoundError('Product not found');
    }

    if (existing._count.orderItems > 0) {
      throw new ConflictError(
        'Product has historical orders and cannot be hard-deleted; unpublish or archive it instead',
      );
    }

    await prisma.product.delete({ where: { id } });
    await invalidateProductCaches(existing.id, existing.slug);

    for (const img of existing.images) {
      try {
        await deleteCloudinaryImage(img.publicId);
      } catch (err) {
        log.warn(
          { publicId: img.publicId, err },
          'Failed to clean up Cloudinary asset after product delete',
        );
      }
    }
  }

  async publishProduct(id: string): Promise<ProductView> {
    const existing = await prisma.product.findUnique({
      where: { id },
      include: { variants: true },
    });
    if (!existing) {
      throw new NotFoundError('Product not found');
    }

    const updated = await prisma.product.update({
      where: { id },
      data: { status: ProductStatus.ACTIVE },
      include: productInclude,
    });

    await invalidateProductCaches(updated.id, updated.slug);
    return serializeProduct(updated);
  }

  async unpublishProduct(
    id: string,
    targetStatus: 'DRAFT' | 'ARCHIVED' = 'DRAFT',
  ): Promise<ProductView> {
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Product not found');
    }

    const updated = await prisma.product.update({
      where: { id },
      data: {
        status: targetStatus === 'ARCHIVED' ? ProductStatus.ARCHIVED : ProductStatus.DRAFT,
      },
      include: productInclude,
    });

    await invalidateProductCaches(updated.id, updated.slug);
    return serializeProduct(updated);
  }

  async addVariant(productId: string, input: CreateProductVariantInput, actorUserId: string) {
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new NotFoundError('Product not found');
    }

    const variant = await prisma.$transaction(async (tx) => {
      const created = await tx.productVariant.create({
        data: {
          productId,
          sku: input.sku,
          name: input.name,
          color: input.color ?? null,
          size: input.size ?? null,
          attributes: input.attributes ?? undefined,
          price: input.price,
          compareAtPrice: input.compareAtPrice ?? null,
          stockQuantity: input.stockQuantity,
          lowStockThreshold: input.lowStockThreshold,
          isActive: input.isActive,
        },
      });

      if (created.stockQuantity > 0) {
        await tx.inventoryMovement.create({
          data: {
            productId,
            variantId: created.id,
            actorUserId,
            type: InventoryMovementType.INITIAL,
            quantityChange: created.stockQuantity,
            stockBefore: 0,
            stockAfter: created.stockQuantity,
            reason: 'Initial variant stock',
          },
        });
      }

      return created;
    });

    await invalidateProductCaches(product.id, product.slug);
    return {
      ...variant,
      price: decimalToNumber(variant.price),
      compareAtPrice: variant.compareAtPrice ? decimalToNumber(variant.compareAtPrice) : null,
      availableQuantity: Math.max(0, variant.stockQuantity - variant.reservedQuantity),
    };
  }

  async updateVariant(productId: string, variantId: string, input: UpdateProductVariantInput) {
    const existing = await prisma.productVariant.findFirst({
      where: { id: variantId, productId },
      include: { product: { select: { id: true, slug: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Product variant not found');
    }

    const updated = await prisma.productVariant.update({
      where: { id: variantId },
      data: {
        ...(input.sku !== undefined ? { sku: input.sku } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.size !== undefined ? { size: input.size } : {}),
        ...(input.attributes !== undefined ? { attributes: input.attributes ?? undefined } : {}),
        ...(input.price !== undefined ? { price: input.price } : {}),
        ...(input.compareAtPrice !== undefined ? { compareAtPrice: input.compareAtPrice } : {}),
        ...(input.lowStockThreshold !== undefined
          ? { lowStockThreshold: input.lowStockThreshold }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    await invalidateProductCaches(existing.product.id, existing.product.slug);
    return {
      ...updated,
      price: decimalToNumber(updated.price),
      compareAtPrice: updated.compareAtPrice ? decimalToNumber(updated.compareAtPrice) : null,
      availableQuantity: Math.max(0, updated.stockQuantity - updated.reservedQuantity),
    };
  }

  async deleteVariant(productId: string, variantId: string): Promise<void> {
    const existing = await prisma.productVariant.findFirst({
      where: { id: variantId, productId },
      include: {
        product: { select: { id: true, slug: true } },
        _count: { select: { orderItems: true } },
      },
    });
    if (!existing) {
      throw new NotFoundError('Product variant not found');
    }
    if (existing.reservedQuantity > 0) {
      throw new ConflictError('Cannot delete variant with active inventory reservations');
    }
    if (existing._count.orderItems > 0) {
      throw new ConflictError('Variant has historical orders; mark it inactive instead');
    }

    await prisma.productVariant.delete({ where: { id: variantId } });
    await invalidateProductCaches(existing.product.id, existing.product.slug);
  }

  async uploadProductImages(productId: string, files: Express.Multer.File[], altText?: string) {
    const product = await prisma.product.findUnique({
      where: { id: productId },
      include: { images: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!product) {
      throw new NotFoundError('Product not found');
    }

    const uploadedResults: UploadedImageResult[] = [];
    for (const file of files) {
      const uploaded = await uploadImageBuffer(file.buffer, {
        folder: `ecommerce/products/${product.id}`,
      });
      uploadedResults.push(uploaded);
    }

    const hasPrimaryAlready = product.images.some((img) => img.isPrimary);
    const startSortOrder = product.images.length;

    const createdImages = await prisma.$transaction(async (tx) => {
      const rows = [];
      for (let i = 0; i < uploadedResults.length; i += 1) {
        const up = uploadedResults[i]!;
        const created = await tx.productImage.create({
          data: {
            productId: product.id,
            url: up.url,
            optimizedUrl: up.optimizedUrl,
            publicId: up.publicId,
            altText: altText ?? product.name,
            sortOrder: startSortOrder + i,
            isPrimary: !hasPrimaryAlready && i === 0,
          },
        });
        rows.push(created);
      }
      return rows;
    });

    await invalidateProductCaches(product.id, product.slug);
    return createdImages;
  }

  async updateProductImage(productId: string, imageId: string, input: UpdateProductImageInput) {
    const existing = await prisma.productImage.findFirst({
      where: { id: imageId, productId },
      include: { product: { select: { id: true, slug: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Product image not found');
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (input.isPrimary === true) {
        await tx.productImage.updateMany({
          where: { productId, isPrimary: true, id: { not: imageId } },
          data: { isPrimary: false },
        });
      }

      return tx.productImage.update({
        where: { id: imageId },
        data: {
          ...(input.altText !== undefined ? { altText: input.altText } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(input.isPrimary !== undefined ? { isPrimary: input.isPrimary } : {}),
        },
      });
    });

    await invalidateProductCaches(existing.product.id, existing.product.slug);
    return updated;
  }

  async deleteProductImage(productId: string, imageId: string): Promise<void> {
    const existing = await prisma.productImage.findFirst({
      where: { id: imageId, productId },
      include: { product: { select: { id: true, slug: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Product image not found');
    }

    await prisma.$transaction(async (tx) => {
      await tx.productImage.delete({ where: { id: imageId } });

      if (existing.isPrimary) {
        const nextImg = await tx.productImage.findFirst({
          where: { productId },
          orderBy: { sortOrder: 'asc' },
        });
        if (nextImg) {
          await tx.productImage.update({
            where: { id: nextImg.id },
            data: { isPrimary: true },
          });
        }
      }
    });

    await invalidateProductCaches(existing.product.id, existing.product.slug);

    try {
      await deleteCloudinaryImage(existing.publicId);
    } catch (err) {
      log.warn({ publicId: existing.publicId, err }, 'Failed to delete image from Cloudinary');
    }
  }
}

export const productsService = new ProductsService();
