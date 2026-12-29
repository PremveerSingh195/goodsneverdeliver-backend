import { ROLES, type UserRole } from '../../constants/index.js';
import { OrderStatus, type Prisma, ProductStatus } from '../../generated/prisma/client.js';
import { invalidateProductCaches } from '../../lib/cache-invalidation.js';
import { prisma } from '../../lib/prisma.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import type {
  CreateReviewInput,
  ListProductReviewsQuery,
  UpdateReviewInput,
} from './reviews.schema.js';

export class ReviewsService {
  private async recalculateProductRating(
    tx: Prisma.TransactionClient,
    productId: string,
  ): Promise<string | null> {
    const agg = await tx.productReview.aggregate({
      where: { productId, isApproved: true },
      _avg: { rating: true },
      _count: { rating: true },
    });

    const avg = agg._avg.rating ? Number(agg._avg.rating.toFixed(2)) : 0;
    const count = agg._count.rating;

    const updated = await tx.product.update({
      where: { id: productId },
      data: { averageRating: avg, reviewCount: count },
      select: { slug: true },
    });
    return updated.slug;
  }

  async listByProduct(productId: string, query: ListProductReviewsQuery) {
    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!product) {
      throw new NotFoundError('Product not found');
    }

    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const where: Prisma.ProductReviewWhereInput = {
      productId,
      isApproved: true,
      ...(query.rating ? { rating: query.rating } : {}),
    };

    const [reviews, total] = await Promise.all([
      prisma.productReview.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, image: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.productReview.count({ where }),
    ]);

    return { reviews, total };
  }

  async createReview(userId: string, input: CreateReviewInput) {
    const product = await prisma.product.findFirst({
      where: {
        id: input.productId,
        status: { in: [ProductStatus.ACTIVE, ProductStatus.PUBLISHED] },
      },
      select: { id: true, slug: true },
    });
    if (!product) {
      throw new NotFoundError('Active product not found');
    }

    const existing = await prisma.productReview.findUnique({
      where: {
        productId_userId: { productId: input.productId, userId },
      },
    });
    if (existing) {
      throw new ConflictError('You have already reviewed this product');
    }

    const deliveredPurchase = await prisma.orderItem.findFirst({
      where: {
        productId: input.productId,
        order: { userId, status: OrderStatus.DELIVERED },
      },
      select: { id: true },
    });

    const created = await prisma.$transaction(async (tx) => {
      const review = await tx.productReview.create({
        data: {
          productId: input.productId,
          userId,
          rating: input.rating,
          title: input.title ?? null,
          comment: input.comment ?? null,
          isVerifiedPurchase: Boolean(deliveredPurchase),
          isApproved: true,
        },
        include: {
          user: { select: { id: true, name: true, image: true } },
        },
      });

      await this.recalculateProductRating(tx, input.productId);
      return review;
    });

    await invalidateProductCaches(product.id, product.slug);
    return created;
  }

  async updateReview(
    reviewId: string,
    actorUserId: string,
    actorRole: UserRole,
    input: UpdateReviewInput,
  ) {
    const existing = await prisma.productReview.findUnique({
      where: { id: reviewId },
      include: { product: { select: { id: true, slug: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Review not found');
    }

    if (existing.userId !== actorUserId && actorRole !== ROLES.ADMIN) {
      throw new ForbiddenError('You can only edit your own reviews');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const review = await tx.productReview.update({
        where: { id: reviewId },
        data: {
          ...(input.rating !== undefined ? { rating: input.rating } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.comment !== undefined ? { comment: input.comment } : {}),
        },
        include: {
          user: { select: { id: true, name: true, image: true } },
        },
      });

      await this.recalculateProductRating(tx, existing.productId);
      return review;
    });

    await invalidateProductCaches(existing.product.id, existing.product.slug);
    return updated;
  }

  async deleteReview(reviewId: string, actorUserId: string, actorRole: UserRole): Promise<void> {
    const existing = await prisma.productReview.findUnique({
      where: { id: reviewId },
      include: { product: { select: { id: true, slug: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Review not found');
    }

    if (existing.userId !== actorUserId && actorRole !== ROLES.ADMIN) {
      throw new ForbiddenError('You can only delete your own reviews');
    }

    await prisma.$transaction(async (tx) => {
      await tx.productReview.delete({ where: { id: reviewId } });
      await this.recalculateProductRating(tx, existing.productId);
    });

    await invalidateProductCaches(existing.product.id, existing.product.slug);
  }
}

export const reviewsService = new ReviewsService();
