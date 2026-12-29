import { CACHE_KEYS, CACHE_TTL } from '../../constants/index.js';
import type { Category } from '../../generated/prisma/client.js';
import { invalidateCategoryCaches } from '../../lib/cache-invalidation.js';
import { prisma } from '../../lib/prisma.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { slugify } from '../../utils/slug.js';
import type {
  CreateCategoryInput,
  ListCategoriesQuery,
  UpdateCategoryInput,
} from './categories.schema.js';
import type { CategoryTreeNode } from './categories.types.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildCategoryTree(
  categories: Array<Category & { _count: { products: number } }>,
): CategoryTreeNode[] {
  const map = new Map<string, CategoryTreeNode>();
  const roots: CategoryTreeNode[] = [];

  for (const cat of categories) {
    const { _count, ...rest } = cat;
    map.set(cat.id, {
      ...rest,
      productCount: _count.products,
      children: [],
    });
  }

  for (const node of map.values()) {
    if (node.parentId && map.has(node.parentId)) {
      map.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

export class CategoriesService {
  async listCategories(query: ListCategoriesQuery) {
    const cacheKey = `${CACHE_KEYS.CATEGORIES_TREE}:${query.tree ? 'tree' : 'flat'}:${query.includeInactive ? 'all' : 'active'}`;
    const cached = await cacheGet<unknown>(cacheKey);
    if (cached) {
      return cached;
    }

    const rows = await prisma.category.findMany({
      where: query.includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: { products: true },
        },
      },
    });

    const result = query.tree
      ? buildCategoryTree(rows)
      : rows.map(({ _count, ...rest }) => ({
          ...rest,
          productCount: _count.products,
        }));

    await cacheSet(cacheKey, result, CACHE_TTL.CATEGORIES);
    return result;
  }

  async getCategoryDetails(idOrSlug: string) {
    const cacheKey = `${CACHE_KEYS.CATEGORY_DETAIL_PREFIX}${idOrSlug}`;
    const cached = await cacheGet<unknown>(cacheKey);
    if (cached) {
      return cached;
    }

    const isUuid = UUID_REGEX.test(idOrSlug);
    const category = await prisma.category.findFirst({
      where: isUuid ? { id: idOrSlug } : { slug: idOrSlug },
      include: {
        parent: true,
        children: {
          where: { isActive: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        },
        _count: {
          select: { products: true },
        },
      },
    });

    if (!category) {
      throw new NotFoundError('Category not found');
    }

    const { _count, ...rest } = category;
    const response = {
      ...rest,
      productCount: _count.products,
    };

    await cacheSet(cacheKey, response, CACHE_TTL.CATEGORIES);
    return response;
  }

  /**
   * Collects the target category ID plus all descendant category IDs recursively so
   * filtering products by a parent category automatically includes subcategory products.
   */
  async getDescendantCategoryIds(idOrSlug: string): Promise<string[]> {
    const isUuid = UUID_REGEX.test(idOrSlug);
    const all = await prisma.category.findMany({
      select: { id: true, slug: true, parentId: true },
    });

    const root = all.find((c) => (isUuid ? c.id === idOrSlug : c.slug === idOrSlug));
    if (!root) {
      throw new NotFoundError('Category not found');
    }

    const collected: string[] = [root.id];
    const queue: string[] = [root.id];

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      for (const candidate of all) {
        if (candidate.parentId === currentId && !collected.includes(candidate.id)) {
          collected.push(candidate.id);
          queue.push(candidate.id);
        }
      }
    }

    return collected;
  }

  async createCategory(input: CreateCategoryInput): Promise<Category> {
    const slug = input.slug ?? slugify(input.name);
    if (!slug) {
      throw new BadRequestError('Unable to derive a valid slug from category name');
    }

    if (input.parentId) {
      const parent = await prisma.category.findUnique({ where: { id: input.parentId } });
      if (!parent) {
        throw new NotFoundError('Parent category not found');
      }
    }

    const created = await prisma.category.create({
      data: {
        name: input.name,
        slug,
        description: input.description ?? null,
        imageUrl: input.imageUrl ?? null,
        parentId: input.parentId ?? null,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });

    await invalidateCategoryCaches(created.id, created.slug);
    return created;
  }

  async updateCategory(id: string, input: UpdateCategoryInput): Promise<Category> {
    const existing = await prisma.category.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Category not found');
    }

    if (input.parentId !== undefined && input.parentId !== null) {
      if (input.parentId === id) {
        throw new BadRequestError('Category cannot be its own parent');
      }
      await this.assertNoCircularParent(id, input.parentId);
    }

    const updated = await prisma.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
        ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    await invalidateCategoryCaches(existing.id, existing.slug);
    if (updated.slug !== existing.slug) {
      await invalidateCategoryCaches(updated.id, updated.slug);
    }
    return updated;
  }

  async deleteCategory(id: string): Promise<void> {
    const existing = await prisma.category.findUnique({
      where: { id },
      include: {
        _count: { select: { products: true, children: true } },
      },
    });
    if (!existing) {
      throw new NotFoundError('Category not found');
    }
    if (existing._count.children > 0) {
      throw new ConflictError('Cannot delete category that still has subcategories');
    }
    if (existing._count.products > 0) {
      throw new ConflictError('Cannot delete category that still contains products');
    }

    await prisma.category.delete({ where: { id } });
    await invalidateCategoryCaches(existing.id, existing.slug);
  }

  private async assertNoCircularParent(
    categoryId: string,
    candidateParentId: string,
  ): Promise<void> {
    let cursorId: string | null = candidateParentId;
    const visited = new Set<string>();

    while (cursorId) {
      if (cursorId === categoryId) {
        throw new BadRequestError('Circular category hierarchy detected');
      }
      if (visited.has(cursorId)) {
        break;
      }
      visited.add(cursorId);

      const parent: { id: string; parentId: string | null } | null =
        await prisma.category.findUnique({
          where: { id: cursorId },
          select: { id: true, parentId: true },
        });
      if (!parent) {
        throw new NotFoundError('Parent category not found');
      }
      cursorId = parent.parentId;
    }
  }
}

export const categoriesService = new CategoriesService();
