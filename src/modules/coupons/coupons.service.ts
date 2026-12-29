import { type Coupon, DiscountType, type Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { decimalToNumber, fromMinorUnits, toMinorUnits } from '../../utils/money.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import type { CreateCouponInput, ListCouponsQuery, UpdateCouponInput } from './coupons.schema.js';
import type { CouponEvaluationResult, CouponLineItem } from './coupons.types.js';

function serializeCoupon(coupon: Coupon) {
  return {
    ...coupon,
    discountValue: decimalToNumber(coupon.discountValue),
    minOrderValue: coupon.minOrderValue ? decimalToNumber(coupon.minOrderValue) : null,
    maxDiscount: coupon.maxDiscount ? decimalToNumber(coupon.maxDiscount) : null,
  };
}

export class CouponsService {
  private validateCouponDefinition(input: {
    discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
    discountValue: number;
    startsAt?: Date | null;
    expiresAt?: Date | null;
  }): void {
    if (input.discountType === 'PERCENTAGE' && input.discountValue > 100) {
      throw new BadRequestError('Percentage discount cannot exceed 100%');
    }
    if (input.startsAt && input.expiresAt && input.expiresAt <= input.startsAt) {
      throw new BadRequestError('Coupon expiration date must be after start date');
    }
  }

  /**
   * Authoritatively evaluates a coupon against server-computed line items and usage limits.
   * When `dbClient` is a transaction client and `lockForRedemption` is true, locks the coupon row.
   */
  async evaluateCoupon(params: {
    code: string;
    userId?: string | null;
    items: CouponLineItem[];
    subtotalMinor: number;
    tx?: Prisma.TransactionClient;
    lockForRedemption?: boolean;
  }): Promise<CouponEvaluationResult> {
    const normalizedCode = params.code.trim().toUpperCase();
    const db = params.tx ?? prisma;

    let coupon: Coupon | null;
    if (params.tx && params.lockForRedemption) {
      const rows = await params.tx.$queryRaw<Coupon[]>`
        SELECT * FROM "coupons" WHERE code = ${normalizedCode} FOR UPDATE
      `;
      coupon = rows[0] ?? null;
    } else {
      coupon = await db.coupon.findUnique({ where: { code: normalizedCode } });
    }

    if (!coupon) {
      throw new NotFoundError(`Coupon "${normalizedCode}" does not exist`);
    }

    if (!coupon.isActive) {
      throw new BadRequestError(`Coupon "${normalizedCode}" is currently inactive`);
    }

    const now = new Date();
    if (coupon.startsAt && coupon.startsAt > now) {
      throw new BadRequestError(`Coupon "${normalizedCode}" is not active yet`);
    }
    if (coupon.expiresAt && coupon.expiresAt < now) {
      throw new BadRequestError(`Coupon "${normalizedCode}" has expired`);
    }

    if (coupon.usageLimit !== null && coupon.usageCount >= coupon.usageLimit) {
      throw new ConflictError(`Coupon "${normalizedCode}" has reached its maximum usage limit`);
    }

    if (params.userId && coupon.perUserLimit !== null) {
      const userUsages = await db.couponUsage.count({
        where: { couponId: coupon.id, userId: params.userId },
      });
      if (userUsages >= coupon.perUserLimit) {
        throw new ConflictError(
          `You have already used coupon "${normalizedCode}" the maximum number of times`,
        );
      }
    }

    if (coupon.minOrderValue !== null) {
      const minOrderMinor = toMinorUnits(coupon.minOrderValue);
      if (params.subtotalMinor < minOrderMinor) {
        throw new BadRequestError(
          `Minimum order value of ${decimalToNumber(coupon.minOrderValue)} is required for coupon "${normalizedCode}"`,
        );
      }
    }

    const hasCategoryRestrictions = coupon.applicableCategoryIds.length > 0;
    const hasProductRestrictions = coupon.applicableProductIds.length > 0;

    let eligibleSubtotalMinor = params.subtotalMinor;
    if (hasCategoryRestrictions || hasProductRestrictions) {
      const categorySet = new Set(coupon.applicableCategoryIds);
      const productSet = new Set(coupon.applicableProductIds);

      eligibleSubtotalMinor = params.items
        .filter(
          (item) =>
            (hasProductRestrictions && productSet.has(item.productId)) ||
            (hasCategoryRestrictions && categorySet.has(item.categoryId)),
        )
        .reduce((sum, item) => sum + item.lineTotalMinor, 0);

      if (eligibleSubtotalMinor <= 0) {
        throw new BadRequestError(
          `Coupon "${normalizedCode}" is not applicable to any items in your cart`,
        );
      }
    }

    let discountMinor: number;
    if (coupon.discountType === DiscountType.PERCENTAGE) {
      const percent = decimalToNumber(coupon.discountValue);
      discountMinor = Math.round((eligibleSubtotalMinor * percent) / 100);
      if (coupon.maxDiscount !== null) {
        discountMinor = Math.min(discountMinor, toMinorUnits(coupon.maxDiscount));
      }
    } else {
      const fixedMinor = toMinorUnits(coupon.discountValue);
      discountMinor = Math.min(fixedMinor, eligibleSubtotalMinor);
    }

    discountMinor = Math.max(0, Math.min(discountMinor, params.subtotalMinor));

    return {
      couponId: coupon.id,
      code: coupon.code,
      discountType: coupon.discountType,
      discountMinor,
      discountAmount: fromMinorUnits(discountMinor),
      eligibleSubtotalMinor,
    };
  }

  async listCoupons(query: ListCouponsQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const where: Prisma.CouponWhereInput = {
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search ? { code: { contains: query.search, mode: 'insensitive' } } : {}),
    };

    const [coupons, total] = await Promise.all([
      prisma.coupon.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.coupon.count({ where }),
    ]);

    return {
      coupons: coupons.map(serializeCoupon),
      total,
    };
  }

  async getCouponById(id: string) {
    const coupon = await prisma.coupon.findUnique({ where: { id } });
    if (!coupon) {
      throw new NotFoundError('Coupon not found');
    }
    return serializeCoupon(coupon);
  }

  async createCoupon(input: CreateCouponInput) {
    this.validateCouponDefinition(input);

    const created = await prisma.coupon.create({
      data: {
        code: input.code,
        description: input.description ?? null,
        discountType: input.discountType,
        discountValue: input.discountValue,
        minOrderValue: input.minOrderValue ?? null,
        maxDiscount: input.maxDiscount ?? null,
        startsAt: input.startsAt ?? null,
        expiresAt: input.expiresAt ?? null,
        usageLimit: input.usageLimit ?? null,
        perUserLimit: input.perUserLimit ?? null,
        isActive: input.isActive,
        applicableCategoryIds: input.applicableCategoryIds,
        applicableProductIds: input.applicableProductIds,
      },
    });
    return serializeCoupon(created);
  }

  async updateCoupon(id: string, input: UpdateCouponInput) {
    const existing = await prisma.coupon.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Coupon not found');
    }

    this.validateCouponDefinition({
      discountType: input.discountType ?? existing.discountType,
      discountValue: input.discountValue ?? decimalToNumber(existing.discountValue),
      startsAt: input.startsAt === undefined ? existing.startsAt : input.startsAt,
      expiresAt: input.expiresAt === undefined ? existing.expiresAt : input.expiresAt,
    });

    const updated = await prisma.coupon.update({
      where: { id },
      data: {
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.discountType !== undefined ? { discountType: input.discountType } : {}),
        ...(input.discountValue !== undefined ? { discountValue: input.discountValue } : {}),
        ...(input.minOrderValue !== undefined ? { minOrderValue: input.minOrderValue } : {}),
        ...(input.maxDiscount !== undefined ? { maxDiscount: input.maxDiscount } : {}),
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
        ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
        ...(input.usageLimit !== undefined ? { usageLimit: input.usageLimit } : {}),
        ...(input.perUserLimit !== undefined ? { perUserLimit: input.perUserLimit } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.applicableCategoryIds !== undefined
          ? { applicableCategoryIds: input.applicableCategoryIds }
          : {}),
        ...(input.applicableProductIds !== undefined
          ? { applicableProductIds: input.applicableProductIds }
          : {}),
      },
    });

    return serializeCoupon(updated);
  }

  async deleteCoupon(id: string): Promise<void> {
    const existing = await prisma.coupon.findUnique({
      where: { id },
      include: { _count: { select: { usages: true, orders: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Coupon not found');
    }
    if (existing._count.usages > 0 || existing._count.orders > 0) {
      throw new ConflictError(
        'Coupon has already been redeemed in orders; deactivate it instead of deleting',
      );
    }

    await prisma.coupon.delete({ where: { id } });
  }
}

export const couponsService = new CouponsService();
