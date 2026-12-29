import { env } from '../../config/env.js';
import { ProductStatus } from '../../generated/prisma/client.js';
import { dispatchAbandonedCartSchedule } from '../../lib/job-dispatcher.js';
import { prisma } from '../../lib/prisma.js';
import { generateOpaqueToken, sha256Hex } from '../../utils/crypto.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { decimalToNumber, fromMinorUnits, toMinorUnits } from '../../utils/money.js';
import { couponsService } from '../coupons/coupons.service.js';
import { shippingService } from '../shipping/shipping.service.js';
import type { AddToCartInput, UpdateCartItemInput } from './cart.schema.js';
import type { CartItemView, CartView } from './cart.types.js';

export interface CartIdentity {
  userId?: string;
  rawGuestToken?: string;
}

export class CartService {
  private async findOrCreateCart(identity: CartIdentity, createIfMissing: boolean) {
    if (identity.userId) {
      const existing = await prisma.cart.findUnique({ where: { userId: identity.userId } });
      if (existing || !createIfMissing) {
        return { cart: existing, issuedGuestToken: undefined };
      }
      const created = await prisma.cart.create({
        data: { userId: identity.userId },
      });
      return { cart: created, issuedGuestToken: undefined };
    }

    if (identity.rawGuestToken) {
      const tokenHash = sha256Hex(identity.rawGuestToken);
      const existing = await prisma.cart.findUnique({ where: { guestToken: tokenHash } });
      if (existing || !createIfMissing) {
        return { cart: existing, issuedGuestToken: undefined };
      }
    }

    if (!createIfMissing) {
      return { cart: null, issuedGuestToken: undefined };
    }

    const rawToken = identity.rawGuestToken ?? generateOpaqueToken(24);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const created = await prisma.cart.create({
      data: {
        guestToken: tokenHash,
        expiresAt,
      },
    });

    return {
      cart: created,
      issuedGuestToken: identity.rawGuestToken ? undefined : rawToken,
    };
  }

  private async scheduleAbandonedCartIfUser(
    cartId: string,
    userId: string | null,
    updatedAt: Date,
  ) {
    if (!userId) {
      return;
    }
    try {
      await dispatchAbandonedCartSchedule(cartId, updatedAt.toISOString());
    } catch {
      // Non-fatal background scheduling
    }
  }

  private async buildCartView(cartId: string | null, userId?: string): Promise<CartView> {
    if (!cartId) {
      return {
        id: 'empty',
        items: [],
        itemCount: 0,
        subtotal: 0,
        discount: 0,
        shipping: 0,
        total: 0,
        currency: env.DEFAULT_CURRENCY,
        appliedCoupon: null,
        couponWarning: null,
        selectedShippingMethod: null,
      };
    }

    const cart = await prisma.cart.findUnique({
      where: { id: cartId },
      include: {
        coupon: true,
        shippingMethod: true,
        items: {
          orderBy: { createdAt: 'asc' },
          include: {
            product: {
              include: {
                images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1 },
              },
            },
            variant: true,
          },
        },
      },
    });

    if (!cart) {
      return this.buildCartView(null, userId);
    }

    const items: CartItemView[] = [];
    const couponLineItems: Array<{
      productId: string;
      categoryId: string;
      lineTotalMinor: number;
    }> = [];
    let subtotalMinor = 0;
    let itemCount = 0;

    for (const item of cart.items) {
      const unitDecimal = item.variant ? item.variant.price : item.product.price;
      const unitMinor = toMinorUnits(unitDecimal);
      const lineTotalMinor = unitMinor * item.quantity;

      const availableStock = item.variant
        ? Math.max(0, item.variant.stockQuantity - item.variant.reservedQuantity)
        : Math.max(0, item.product.stockQuantity - item.product.reservedQuantity);

      const isAvailable =
        (item.product.status === ProductStatus.ACTIVE ||
          item.product.status === ProductStatus.PUBLISHED) &&
        (!item.variant || item.variant.isActive) &&
        availableStock >= item.quantity;

      subtotalMinor += lineTotalMinor;
      itemCount += item.quantity;

      couponLineItems.push({
        productId: item.productId,
        categoryId: item.product.categoryId,
        lineTotalMinor,
      });

      items.push({
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        productName: item.product.name,
        productSlug: item.product.slug,
        variantName: item.variant?.name ?? null,
        sku: item.variant?.sku ?? item.product.sku,
        unitPrice: fromMinorUnits(unitMinor),
        quantity: item.quantity,
        lineTotal: fromMinorUnits(lineTotalMinor),
        availableStock,
        isAvailable,
        imageUrl: item.product.images[0]?.optimizedUrl ?? null,
      });
    }

    let discountMinor = 0;
    let appliedCoupon: CartView['appliedCoupon'] = null;
    let couponWarning: string | null = null;

    if (cart.coupon && items.length > 0) {
      try {
        const evalResult = await couponsService.evaluateCoupon({
          code: cart.coupon.code,
          userId: userId ?? cart.userId,
          items: couponLineItems,
          subtotalMinor,
        });
        discountMinor = evalResult.discountMinor;
        appliedCoupon = {
          code: evalResult.code,
          discountAmount: evalResult.discountAmount,
        };
      } catch (err) {
        couponWarning = err instanceof Error ? err.message : 'Attached coupon is no longer valid';
      }
    }

    let shippingMethod = cart.shippingMethod;
    if (!shippingMethod || !shippingMethod.isActive) {
      shippingMethod = await prisma.shippingMethod.findFirst({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
      });
    }

    const discountedSubtotalMinor = Math.max(0, subtotalMinor - discountMinor);
    const shippingMinor =
      shippingMethod && items.length > 0
        ? shippingService.computeShippingMinorUnits(shippingMethod, discountedSubtotalMinor)
        : 0;

    const totalMinor = discountedSubtotalMinor + shippingMinor;

    return {
      id: cart.id,
      items,
      itemCount,
      subtotal: fromMinorUnits(subtotalMinor),
      discount: fromMinorUnits(discountMinor),
      shipping: fromMinorUnits(shippingMinor),
      total: fromMinorUnits(totalMinor),
      currency: env.DEFAULT_CURRENCY,
      appliedCoupon,
      couponWarning,
      selectedShippingMethod: shippingMethod
        ? {
            id: shippingMethod.id,
            name: shippingMethod.name,
            code: shippingMethod.code,
            price: decimalToNumber(shippingMethod.price),
          }
        : null,
    };
  }

  async getCart(identity: CartIdentity): Promise<{ cart: CartView; issuedGuestToken?: string }> {
    const { cart } = await this.findOrCreateCart(identity, false);
    const view = await this.buildCartView(cart?.id ?? null, identity.userId);
    return { cart: view };
  }

  async addItem(
    identity: CartIdentity,
    input: AddToCartInput,
  ): Promise<{ cart: CartView; issuedGuestToken?: string }> {
    const { cart: baseCart, issuedGuestToken } = await this.findOrCreateCart(identity, true);
    if (!baseCart) {
      throw new NotFoundError('Cart could not be initialized');
    }

    const updatedCart = await prisma.$transaction(async (tx) => {
      // Lock cart row so concurrent add-to-cart calls cannot create duplicate lines
      await tx.$queryRaw`SELECT id FROM "carts" WHERE id = ${baseCart.id} FOR UPDATE`;

      const product = await tx.product.findUnique({
        where: { id: input.productId },
        include: {
          variants: { where: { isActive: true }, select: { id: true } },
        },
      });

      if (
        !product ||
        (product.status !== ProductStatus.ACTIVE && product.status !== ProductStatus.PUBLISHED)
      ) {
        throw new NotFoundError('Active product not found');
      }

      if (product.variants.length > 0 && !input.variantId) {
        throw new BadRequestError('Please select a product variant before adding to cart');
      }

      let availableStock = Math.max(0, product.stockQuantity - product.reservedQuantity);

      if (input.variantId) {
        const variant = await tx.productVariant.findFirst({
          where: { id: input.variantId, productId: product.id, isActive: true },
        });
        if (!variant) {
          throw new NotFoundError('Selected product variant is unavailable');
        }
        availableStock = Math.max(0, variant.stockQuantity - variant.reservedQuantity);
      }

      const existingItem = await tx.cartItem.findFirst({
        where: {
          cartId: baseCart.id,
          productId: product.id,
          variantId: input.variantId ?? null,
        },
      });

      const nextQuantity = (existingItem?.quantity ?? 0) + input.quantity;
      if (nextQuantity > availableStock) {
        throw new ConflictError(
          `Requested quantity (${nextQuantity}) exceeds available stock (${availableStock})`,
        );
      }

      if (existingItem) {
        await tx.cartItem.update({
          where: { id: existingItem.id },
          data: { quantity: nextQuantity },
        });
      } else {
        await tx.cartItem.create({
          data: {
            cartId: baseCart.id,
            productId: product.id,
            variantId: input.variantId ?? null,
            quantity: input.quantity,
          },
        });
      }

      return tx.cart.update({
        where: { id: baseCart.id },
        data: { updatedAt: new Date(), reminderSentAt: null },
      });
    });

    await this.scheduleAbandonedCartIfUser(
      updatedCart.id,
      updatedCart.userId,
      updatedCart.updatedAt,
    );

    const view = await this.buildCartView(baseCart.id, identity.userId);
    return { cart: view, issuedGuestToken };
  }

  async updateItemQuantity(
    identity: CartIdentity,
    itemId: string,
    input: UpdateCartItemInput,
  ): Promise<CartView> {
    const { cart } = await this.findOrCreateCart(identity, false);
    if (!cart) {
      throw new NotFoundError('Cart not found');
    }

    const updatedCart = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "carts" WHERE id = ${cart.id} FOR UPDATE`;

      const item = await tx.cartItem.findFirst({
        where: { id: itemId, cartId: cart.id },
        include: { product: true, variant: true },
      });
      if (!item) {
        throw new NotFoundError('Cart item not found');
      }

      if (
        item.product.status !== ProductStatus.ACTIVE &&
        item.product.status !== ProductStatus.PUBLISHED
      ) {
        throw new BadRequestError('Product is no longer active');
      }
      if (item.variant && !item.variant.isActive) {
        throw new BadRequestError('Selected variant is no longer available');
      }

      const availableStock = item.variant
        ? Math.max(0, item.variant.stockQuantity - item.variant.reservedQuantity)
        : Math.max(0, item.product.stockQuantity - item.product.reservedQuantity);

      if (input.quantity > availableStock) {
        throw new ConflictError(
          `Requested quantity (${input.quantity}) exceeds available stock (${availableStock})`,
        );
      }

      await tx.cartItem.update({
        where: { id: item.id },
        data: { quantity: input.quantity },
      });

      return tx.cart.update({
        where: { id: cart.id },
        data: { updatedAt: new Date(), reminderSentAt: null },
      });
    });

    await this.scheduleAbandonedCartIfUser(
      updatedCart.id,
      updatedCart.userId,
      updatedCart.updatedAt,
    );

    return this.buildCartView(cart.id, identity.userId);
  }

  async removeItem(identity: CartIdentity, itemId: string): Promise<CartView> {
    const { cart } = await this.findOrCreateCart(identity, false);
    if (!cart) {
      throw new NotFoundError('Cart not found');
    }

    const existing = await prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
    });
    if (!existing) {
      throw new NotFoundError('Cart item not found');
    }

    await prisma.cartItem.delete({ where: { id: itemId } });
    return this.buildCartView(cart.id, identity.userId);
  }

  async clearCart(identity: CartIdentity): Promise<CartView> {
    const { cart } = await this.findOrCreateCart(identity, false);
    if (!cart) {
      return this.buildCartView(null, identity.userId);
    }

    await prisma.$transaction(async (tx) => {
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: { couponId: null },
      });
    });

    return this.buildCartView(cart.id, identity.userId);
  }

  async applyCoupon(identity: CartIdentity, code: string): Promise<CartView> {
    const { cart } = await this.findOrCreateCart(identity, false);
    if (!cart) {
      throw new BadRequestError('Your cart is empty');
    }

    const fullCart = await prisma.cart.findUnique({
      where: { id: cart.id },
      include: {
        items: {
          include: {
            product: { select: { id: true, categoryId: true, price: true } },
            variant: { select: { price: true } },
          },
        },
      },
    });

    if (!fullCart || fullCart.items.length === 0) {
      throw new BadRequestError('Add items to your cart before applying a coupon');
    }

    const lineItems = fullCart.items.map((item) => {
      const unitMinor = toMinorUnits(item.variant?.price ?? item.product.price);
      return {
        productId: item.productId,
        categoryId: item.product.categoryId,
        lineTotalMinor: unitMinor * item.quantity,
      };
    });
    const subtotalMinor = lineItems.reduce((sum, li) => sum + li.lineTotalMinor, 0);

    const evaluation = await couponsService.evaluateCoupon({
      code,
      userId: identity.userId,
      items: lineItems,
      subtotalMinor,
    });

    await prisma.cart.update({
      where: { id: cart.id },
      data: { couponId: evaluation.couponId },
    });

    return this.buildCartView(cart.id, identity.userId);
  }

  async removeCoupon(identity: CartIdentity): Promise<CartView> {
    const { cart } = await this.findOrCreateCart(identity, false);
    if (!cart) {
      return this.buildCartView(null, identity.userId);
    }

    await prisma.cart.update({
      where: { id: cart.id },
      data: { couponId: null },
    });

    return this.buildCartView(cart.id, identity.userId);
  }

  async selectShippingMethod(identity: CartIdentity, shippingMethodId: string): Promise<CartView> {
    const method = await prisma.shippingMethod.findFirst({
      where: { id: shippingMethodId, isActive: true },
    });
    if (!method) {
      throw new NotFoundError('Active shipping method not found');
    }

    const { cart } = await this.findOrCreateCart(identity, true);
    if (!cart) {
      throw new NotFoundError('Cart not found');
    }

    await prisma.cart.update({
      where: { id: cart.id },
      data: { shippingMethodId: method.id },
    });

    return this.buildCartView(cart.id, identity.userId);
  }

  async mergeGuestCartIntoUser(userId: string, rawGuestToken?: string): Promise<CartView> {
    if (!rawGuestToken) {
      const { cart } = await this.findOrCreateCart({ userId }, false);
      return this.buildCartView(cart?.id ?? null, userId);
    }

    const tokenHash = sha256Hex(rawGuestToken);

    const mergedCartId = await prisma.$transaction(async (tx) => {
      const guestCart = await tx.cart.findUnique({
        where: { guestToken: tokenHash },
        include: { items: true },
      });

      let userCart = await tx.cart.findUnique({ where: { userId } });
      if (!guestCart) {
        return userCart?.id ?? null;
      }

      if (!userCart) {
        userCart = await tx.cart.create({ data: { userId } });
      }

      await tx.$queryRaw`SELECT id FROM "carts" WHERE id = ${userCart.id} FOR UPDATE`;

      for (const guestItem of guestCart.items) {
        const product = await tx.product.findUnique({
          where: { id: guestItem.productId },
          select: { id: true, status: true, stockQuantity: true, reservedQuantity: true },
        });
        if (
          !product ||
          (product.status !== ProductStatus.ACTIVE && product.status !== ProductStatus.PUBLISHED)
        ) {
          continue;
        }

        let availableStock = Math.max(0, product.stockQuantity - product.reservedQuantity);
        if (guestItem.variantId) {
          const variant = await tx.productVariant.findUnique({
            where: { id: guestItem.variantId },
            select: { id: true, isActive: true, stockQuantity: true, reservedQuantity: true },
          });
          if (!variant || !variant.isActive) {
            continue;
          }
          availableStock = Math.max(0, variant.stockQuantity - variant.reservedQuantity);
        }

        if (availableStock <= 0) {
          continue;
        }

        const existingUserItem = await tx.cartItem.findFirst({
          where: {
            cartId: userCart.id,
            productId: guestItem.productId,
            variantId: guestItem.variantId ?? null,
          },
        });

        const cappedQuantity = Math.min(
          availableStock,
          (existingUserItem?.quantity ?? 0) + guestItem.quantity,
        );

        if (existingUserItem) {
          await tx.cartItem.update({
            where: { id: existingUserItem.id },
            data: { quantity: cappedQuantity },
          });
        } else {
          await tx.cartItem.create({
            data: {
              cartId: userCart.id,
              productId: guestItem.productId,
              variantId: guestItem.variantId ?? null,
              quantity: cappedQuantity,
            },
          });
        }
      }

      if (!userCart.couponId && guestCart.couponId) {
        await tx.cart.update({
          where: { id: userCart.id },
          data: { couponId: guestCart.couponId },
        });
      }
      if (!userCart.shippingMethodId && guestCart.shippingMethodId) {
        await tx.cart.update({
          where: { id: userCart.id },
          data: { shippingMethodId: guestCart.shippingMethodId },
        });
      }

      await tx.cart.delete({ where: { id: guestCart.id } });
      return userCart.id;
    });

    return this.buildCartView(mergedCartId, userId);
  }
}

export const cartService = new CartService();
