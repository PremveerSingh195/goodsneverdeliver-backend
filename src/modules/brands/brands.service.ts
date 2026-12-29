import { CACHE_KEYS, CACHE_TTL } from '../../constants/index.js';
import type { Brand } from '../../generated/prisma/client.js';
import { invalidateBrandCaches } from '../../lib/cache-invalidation.js';
import { prisma } from '../../lib/prisma.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { slugify } from '../../utils/slug.js';
import type { CreateBrandInput, ListBrandsQuery, UpdateBrandInput } from './brands.schema.js';
import type { BrandWithProductCount } from './brands.types.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class BrandsService {
  async listBrands(query: ListBrandsQuery): Promise<BrandWithProductCount[]> {
    const cacheKey = `${CACHE_KEYS.BRANDS_LIST}:${query.includeInactive ? 'all' : 'active'}`;
    const cached = await cacheGet<BrandWithProductCount[]>(cacheKey);
    if (cached) {
      return cached;
    }

    const rows = await prisma.brand.findMany({
      where: query.includeInactive ? {} : { isActive: true },
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: { products: true },
        },
      },
    });

    const result = rows.map(({ _count, ...rest }) => ({
      ...rest,
      productCount: _count.products,
    }));

    await cacheSet(cacheKey, result, CACHE_TTL.BRANDS);
    return result;
  }

  async getBrandDetails(idOrSlug: string): Promise<BrandWithProductCount> {
    const cacheKey = `${CACHE_KEYS.BRAND_DETAIL_PREFIX}${idOrSlug}`;
    const cached = await cacheGet<BrandWithProductCount>(cacheKey);
    if (cached) {
      return cached;
    }

    const isUuid = UUID_REGEX.test(idOrSlug);
    const brand = await prisma.brand.findFirst({
      where: isUuid ? { id: idOrSlug } : { slug: idOrSlug },
      include: {
        _count: { select: { products: true } },
      },
    });

    if (!brand) {
      throw new NotFoundError('Brand not found');
    }

    const { _count, ...rest } = brand;
    const result = { ...rest, productCount: _count.products };
    await cacheSet(cacheKey, result, CACHE_TTL.BRANDS);
    return result;
  }

  async createBrand(input: CreateBrandInput): Promise<Brand> {
    const slug = input.slug ?? slugify(input.name);
    if (!slug) {
      throw new BadRequestError('Unable to derive a valid slug from brand name');
    }

    const created = await prisma.brand.create({
      data: {
        name: input.name,
        slug,
        description: input.description ?? null,
        logoUrl: input.logoUrl ?? null,
        isActive: input.isActive,
      },
    });

    await invalidateBrandCaches(created.id, created.slug);
    return created;
  }

  async updateBrand(id: string, input: UpdateBrandInput): Promise<Brand> {
    const existing = await prisma.brand.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Brand not found');
    }

    const updated = await prisma.brand.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    await invalidateBrandCaches(existing.id, existing.slug);
    if (updated.slug !== existing.slug) {
      await invalidateBrandCaches(updated.id, updated.slug);
    }
    return updated;
  }

  async deleteBrand(id: string): Promise<void> {
    const existing = await prisma.brand.findUnique({
      where: { id },
      include: { _count: { select: { products: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Brand not found');
    }
    if (existing._count.products > 0) {
      throw new ConflictError('Cannot delete brand that still has associated products');
    }

    await prisma.brand.delete({ where: { id } });
    await invalidateBrandCaches(existing.id, existing.slug);
  }
}

export const brandsService = new BrandsService();
