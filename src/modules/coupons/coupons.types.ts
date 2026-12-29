import type { DiscountType } from '../../generated/prisma/client.js';

export interface CouponLineItem {
  productId: string;
  categoryId: string;
  lineTotalMinor: number;
}

export interface CouponEvaluationResult {
  couponId: string;
  code: string;
  discountType: DiscountType;
  discountMinor: number;
  discountAmount: number;
  eligibleSubtotalMinor: number;
}
