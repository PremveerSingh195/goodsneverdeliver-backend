import { ProductStatus } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { decimalToNumber } from '../../utils/money.js';
import type { AddWishlistItemInput } from './wishlist.schema.js';
import type { WishlistItemView } from './wishlist.types.js';

export class WishlistService {
  async getWishlist(userId: string): Promise<WishlistItemView[]> {
    const wishlist = await prisma.wishlist.findUnique({
      where: { userId },
      include: {
        items: {
          orderBy: { createdAt: 'desc' },
          include: {
            product: {
              include: {
                images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1 },
                variants: { where: { isActive: true } },
              },
            },
            variant: true,
          },
        },
      },
    });

    if (!wishlist) {
      return [];
    }

    return wishlist.items.map((item) => {
      const activeStock = item.variant
        ? item.variant.stockQuantity - item.variant.reservedQuantity
        : item.product.variants.length > 0
          ? item.product.variants.reduce(
              (sum, v) => sum + Math.max(0, v.stockQuantity - v.reservedQuantity),
              0,
            )
          : item.product.stockQuantity - item.product.reservedQuantity;

      return {
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        productName: item.product.name,
        productSlug: item.product.slug,
        price: decimalToNumber(item.variant?.price ?? item.product.price),
        compareAtPrice: item.product.compareAtPrice
          ? decimalToNumber(item.product.compareAtPrice)
          : null,
        imageUrl: item.product.images[0]?.optimizedUrl ?? null,
        inStock:
          (item.product.status === ProductStatus.ACTIVE ||
            item.product.status === ProductStatus.PUBLISHED) &&
          activeStock > 0,
        addedAt: item.createdAt,
      };
    });
  }

  async addItem(userId: string, input: AddWishlistItemInput): Promise<WishlistItemView[]> {
    const product = await prisma.product.findFirst({
      where: {
        id: input.productId,
        status: { in: [ProductStatus.ACTIVE, ProductStatus.PUBLISHED] },
      },
    });
    if (!product) {
      throw new NotFoundError('Active product not found');
    }

    if (input.variantId) {
      const variant = await prisma.productVariant.findFirst({
        where: { id: input.variantId, productId: product.id, isActive: true },
      });
      if (!variant) {
        throw new NotFoundError('Active product variant not found');
      }
    }

    const wishlist = await prisma.wishlist.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });

    const existing = await prisma.wishlistItem.findUnique({
      where: {
        wishlistId_productId: {
          wishlistId: wishlist.id,
          productId: product.id,
        },
      },
    });

    if (existing) {
      throw new ConflictError('Product is already in your wishlist');
    }

    await prisma.wishlistItem.create({
      data: {
        wishlistId: wishlist.id,
        productId: product.id,
        variantId: input.variantId ?? null,
      },
    });

    return this.getWishlist(userId);
  }

  async removeItem(userId: string, productId: string): Promise<WishlistItemView[]> {
    const wishlist = await prisma.wishlist.findUnique({ where: { userId } });
    if (!wishlist) {
      throw new NotFoundError('Wishlist item not found');
    }

    const existing = await prisma.wishlistItem.findUnique({
      where: {
        wishlistId_productId: {
          wishlistId: wishlist.id,
          productId,
        },
      },
    });
    if (!existing) {
      throw new NotFoundError('Wishlist item not found');
    }

    await prisma.wishlistItem.delete({ where: { id: existing.id } });
    return this.getWishlist(userId);
  }

  async clearWishlist(userId: string): Promise<void> {
    const wishlist = await prisma.wishlist.findUnique({ where: { userId } });
    if (!wishlist) {
      return;
    }
    await prisma.wishlistItem.deleteMany({ where: { wishlistId: wishlist.id } });
  }
}

export const wishlistService = new WishlistService();
