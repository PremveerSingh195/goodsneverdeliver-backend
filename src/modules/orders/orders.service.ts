import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { ORDER_STATUS_TRANSITIONS, ROLES, type UserRole } from '../../constants/index.js';
import {
  AddressType,
  InventoryReservationStatus,
  OrderStatus,
  PaymentStatus,
  type Prisma,
  ProductStatus,
  SellerOrderFulfillmentStatus,
  SellerTransactionStatus,
} from '../../generated/prisma/client.js';
import { invalidateProductCaches } from '../../lib/cache-invalidation.js';
import {
  dispatchLowStockAlert,
  dispatchOrderEmail,
  dispatchOrderNotification,
  type LowStockAlertPayload,
} from '../../lib/job-dispatcher.js';
import { createModuleLogger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { sha256Hex } from '../../utils/crypto.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/errors.js';
import { decimalToNumber, fromMinorUnits, toMinorUnits } from '../../utils/money.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import { couponsService } from '../coupons/coupons.service.js';
import { inventoryService } from '../inventory/inventory.service.js';
import { shippingService } from '../shipping/shipping.service.js';
import type {
  AdminListOrdersQuery,
  AdminUpdateOrderStatusInput,
  CreateOrderInput,
  ListMyOrdersQuery,
} from './orders.schema.js';
import type { OrderView } from './orders.types.js';

const log = createModuleLogger('orders-service');

const orderInclude = {
  items: true,
  addresses: true,
  statusHistory: { orderBy: { createdAt: 'asc' } },
  user: { select: { id: true, name: true, email: true } },
} satisfies Prisma.OrderInclude;

type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

function serializeOrder(order: OrderWithRelations): OrderView {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    userId: order.userId,
    status: order.status,
    paymentStatus: order.paymentStatus,
    shippingMethodName: order.shippingMethodName,
    subtotalAmount: decimalToNumber(order.subtotalAmount),
    discountAmount: decimalToNumber(order.discountAmount),
    shippingAmount: decimalToNumber(order.shippingAmount),
    taxAmount: decimalToNumber(order.taxAmount),
    totalAmount: decimalToNumber(order.totalAmount),
    currency: order.currency,
    couponCode: order.couponCode,
    notes: order.notes,
    cancelReason: order.cancelReason,
    returnReason: order.returnReason,
    trackingNumber: order.trackingNumber,
    carrier: order.carrier,
    shippedAt: order.shippedAt,
    deliveredAt: order.deliveredAt,
    cancelledAt: order.cancelledAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantName: item.variantName,
      sku: item.sku,
      unitPrice: decimalToNumber(item.unitPrice),
      quantity: item.quantity,
      totalPrice: decimalToNumber(item.totalPrice),
      imageUrl: item.imageUrl,
    })),
    addresses: order.addresses,
    statusHistory: order.statusHistory.map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      note: h.note,
      createdAt: h.createdAt,
    })),
  };
}

function generateOrderNumber(): string {
  const now = new Date();
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ORD-${datePart}-${randomPart}`;
}

export class OrdersService {
  private async resolveAddressSnapshot(
    tx: Prisma.TransactionClient,
    userId: string,
    addressId?: string,
    inlineAddress?: CreateOrderInput['shippingAddress'],
  ) {
    if (addressId) {
      const addr = await tx.userAddress.findFirst({
        where: { id: addressId, userId },
      });
      if (!addr) {
        throw new NotFoundError('Selected address not found');
      }
      return {
        fullName: addr.fullName,
        phone: addr.phone,
        line1: addr.line1,
        line2: addr.line2,
        city: addr.city,
        state: addr.state,
        postalCode: addr.postalCode,
        country: addr.country,
      };
    }

    if (inlineAddress) {
      return {
        fullName: inlineAddress.fullName,
        phone: inlineAddress.phone,
        line1: inlineAddress.line1,
        line2: inlineAddress.line2 ?? null,
        city: inlineAddress.city,
        state: inlineAddress.state,
        postalCode: inlineAddress.postalCode,
        country: inlineAddress.country.toUpperCase(),
      };
    }

    throw new BadRequestError('Address details are required');
  }

  async createOrder(
    userId: string,
    input: CreateOrderInput,
    idempotencyKey?: string,
  ): Promise<{ order: OrderView; replayed: boolean }> {
    const endpoint = 'POST:/orders';
    const requestHash = sha256Hex(JSON.stringify(input));

    if (idempotencyKey) {
      const existingRecord = await prisma.idempotencyRecord.findUnique({
        where: {
          key_userId_endpoint: {
            key: idempotencyKey,
            userId,
            endpoint,
          },
        },
      });

      if (existingRecord && existingRecord.expiresAt > new Date()) {
        if (existingRecord.requestHash !== requestHash) {
          throw new ConflictError('Idempotency-Key was already used with a different payload');
        }
        return {
          order: existingRecord.responseBody as unknown as OrderView,
          replayed: true,
        };
      }
    }

    let lowStockAlerts: LowStockAlertPayload[] = [];
    let userEmail = '';
    let userName = '';

    const createdOrder = await prisma.$transaction(async (tx) => {
      // Lock user's cart to prevent concurrent duplicate checkout from the same cart
      const cartRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "carts" WHERE "userId" = ${userId} FOR UPDATE
      `;
      const cartRow = cartRows[0];
      if (!cartRow) {
        throw new BadRequestError('Your cart is empty');
      }

      const cart = await tx.cart.findUnique({
        where: { id: cartRow.id },
        include: {
          coupon: true,
          items: {
            include: {
              product: {
                include: {
                  images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1 },
                  seller: { select: { id: true, status: true, commissionRateOverride: true } },
                },
              },
              variant: true,
            },
          },
        },
      });

      if (!cart || cart.items.length === 0) {
        throw new BadRequestError('Your cart is empty');
      }

      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, email: true, name: true },
      });
      userEmail = user.email;
      userName = user.name;

      const shippingAddress = await this.resolveAddressSnapshot(
        tx,
        userId,
        input.shippingAddressId,
        input.shippingAddress,
      );

      const billingAddress =
        input.billingAddressId || input.billingAddress
          ? await this.resolveAddressSnapshot(
              tx,
              userId,
              input.billingAddressId,
              input.billingAddress,
            )
          : shippingAddress;

      const chosenShippingMethodId = input.shippingMethodId ?? cart.shippingMethodId;
      const shippingMethod = chosenShippingMethodId
        ? await tx.shippingMethod.findFirst({
            where: { id: chosenShippingMethodId, isActive: true },
          })
        : await tx.shippingMethod.findFirst({
            where: { isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
          });

      if (!shippingMethod) {
        throw new BadRequestError('No active shipping method available');
      }

      const platformSettings = await tx.platformSettings.findUnique({
        where: { id: 'default' },
        select: { defaultCommissionPct: true },
      });
      const defaultCommissionPct = platformSettings
        ? decimalToNumber(platformSettings.defaultCommissionPct)
        : 10;

      const orderItemsData: Array<{
        productId: string;
        variantId: string | null;
        sellerId: string | null;
        productName: string;
        variantName: string | null;
        sku: string;
        unitPrice: number;
        quantity: number;
        totalPrice: number;
        commissionRate: number | null;
        commissionAmount: number | null;
        sellerNetAmount: number | null;
        imageUrl: string | null;
        categoryId: string;
        lineTotalMinor: number;
        commissionMinor: number;
        netMinor: number;
      }> = [];

      let subtotalMinor = 0;

      for (const item of cart.items) {
        if (
          item.product.status !== ProductStatus.ACTIVE &&
          item.product.status !== ProductStatus.PUBLISHED
        ) {
          throw new BadRequestError(`Product "${item.product.name}" is no longer available`);
        }
        if (item.variantId && (!item.variant || !item.variant.isActive)) {
          throw new BadRequestError(
            `Selected variant for "${item.product.name}" is no longer available`,
          );
        }

        const unitDecimal = item.variant ? item.variant.price : item.product.price;
        const unitMinor = toMinorUnits(unitDecimal);
        const lineTotalMinor = unitMinor * item.quantity;
        subtotalMinor += lineTotalMinor;

        const sellerId = item.product.sellerId ?? null;
        const commissionPct = sellerId
          ? item.product.seller?.commissionRateOverride !== null &&
            item.product.seller?.commissionRateOverride !== undefined
            ? decimalToNumber(item.product.seller.commissionRateOverride)
            : defaultCommissionPct
          : null;
        const commissionMinor =
          commissionPct !== null ? Math.round((lineTotalMinor * commissionPct) / 100) : 0;
        const netMinor = sellerId ? Math.max(0, lineTotalMinor - commissionMinor) : 0;

        orderItemsData.push({
          productId: item.productId,
          variantId: item.variantId,
          sellerId,
          productName: item.product.name,
          variantName: item.variant?.name ?? null,
          sku: item.variant?.sku ?? item.product.sku,
          unitPrice: fromMinorUnits(unitMinor),
          quantity: item.quantity,
          totalPrice: fromMinorUnits(lineTotalMinor),
          commissionRate: commissionPct,
          commissionAmount: sellerId ? fromMinorUnits(commissionMinor) : null,
          sellerNetAmount: sellerId ? fromMinorUnits(netMinor) : null,
          imageUrl: item.product.images[0]?.optimizedUrl ?? null,
          categoryId: item.product.categoryId,
          lineTotalMinor,
          commissionMinor,
          netMinor,
        });
      }

      const effectiveCouponCode = input.couponCode ?? cart.coupon?.code;
      let discountMinor = 0;
      let appliedCouponId: string | null = null;
      let appliedCouponCode: string | null = null;

      if (effectiveCouponCode) {
        const evalResult = await couponsService.evaluateCoupon({
          code: effectiveCouponCode,
          userId,
          items: orderItemsData.map((oi) => ({
            productId: oi.productId,
            categoryId: oi.categoryId,
            lineTotalMinor: oi.lineTotalMinor,
          })),
          subtotalMinor,
          tx,
          lockForRedemption: true,
        });
        discountMinor = evalResult.discountMinor;
        appliedCouponId = evalResult.couponId;
        appliedCouponCode = evalResult.code;
      }

      const discountedSubtotalMinor = Math.max(0, subtotalMinor - discountMinor);
      const shippingMinor = shippingService.computeShippingMinorUnits(
        shippingMethod,
        discountedSubtotalMinor,
      );
      const totalMinor = discountedSubtotalMinor + shippingMinor;

      const orderId = crypto.randomUUID();
      const orderNumber = generateOrderNumber();

      // Acquire FOR UPDATE locks on products/variants BEFORE creating OrderItem FK references
      await inventoryService.lockAndVerifyStock(
        tx,
        orderItemsData.map((oi) => ({
          productId: oi.productId,
          variantId: oi.variantId,
          quantity: oi.quantity,
        })),
      );

      // Create Order row + addresses + initial status history before SellerOrders & OrderItems
      await tx.order.create({
        data: {
          id: orderId,
          orderNumber,
          userId,
          status: OrderStatus.PENDING,
          paymentStatus: PaymentStatus.PENDING,
          shippingMethodId: shippingMethod.id,
          shippingMethodName: shippingMethod.name,
          subtotalAmount: fromMinorUnits(subtotalMinor),
          discountAmount: fromMinorUnits(discountMinor),
          shippingAmount: fromMinorUnits(shippingMinor),
          taxAmount: 0,
          totalAmount: fromMinorUnits(totalMinor),
          currency: env.DEFAULT_CURRENCY,
          couponId: appliedCouponId,
          couponCode: appliedCouponCode,
          idempotencyKey: idempotencyKey ?? null,
          notes: input.notes ?? null,
          addresses: {
            create: [
              { type: AddressType.SHIPPING, ...shippingAddress },
              { type: AddressType.BILLING, ...billingAddress },
            ],
          },
          statusHistory: {
            create: {
              fromStatus: null,
              toStatus: OrderStatus.PENDING,
              changedByUserId: userId,
              note: 'Order placed, awaiting payment confirmation',
            },
          },
        },
      });

      // Create per-seller fulfillment sub-orders before inserting OrderItems
      const sellerTotals = new Map<
        string,
        { subtotalMinor: number; commissionMinor: number; netMinor: number }
      >();
      for (const oi of orderItemsData) {
        if (!oi.sellerId) continue;
        const current = sellerTotals.get(oi.sellerId) ?? {
          subtotalMinor: 0,
          commissionMinor: 0,
          netMinor: 0,
        };
        current.subtotalMinor += oi.lineTotalMinor;
        current.commissionMinor += oi.commissionMinor;
        current.netMinor += oi.netMinor;
        sellerTotals.set(oi.sellerId, current);
      }

      const sellerOrderIdBySeller = new Map<string, string>();
      const sellerOrderEntries = Array.from(sellerTotals.entries());
      for (let idx = 0; idx < sellerOrderEntries.length; idx += 1) {
        const [sellerId, totals] = sellerOrderEntries[idx]!;
        const sellerOrderId = crypto.randomUUID();
        sellerOrderIdBySeller.set(sellerId, sellerOrderId);
        await tx.sellerOrder.create({
          data: {
            id: sellerOrderId,
            sellerOrderNumber: `${orderNumber}-S${idx + 1}`,
            orderId,
            sellerId,
            status: SellerOrderFulfillmentStatus.PENDING,
            subtotalAmount: fromMinorUnits(totals.subtotalMinor),
            commissionAmount: fromMinorUnits(totals.commissionMinor),
            netAmount: fromMinorUnits(totals.netMinor),
            currency: env.DEFAULT_CURRENCY,
            statusHistory: {
              create: {
                fromStatus: null,
                toStatus: SellerOrderFulfillmentStatus.PENDING,
                changedByUserId: userId,
                note: 'Sub-order created at checkout',
              },
            },
          },
        });
      }

      await tx.orderItem.createMany({
        data: orderItemsData.map((oi) => ({
          orderId,
          productId: oi.productId,
          variantId: oi.variantId,
          sellerId: oi.sellerId,
          sellerOrderId: oi.sellerId ? (sellerOrderIdBySeller.get(oi.sellerId) ?? null) : null,
          productName: oi.productName,
          variantName: oi.variantName,
          sku: oi.sku,
          unitPrice: oi.unitPrice,
          quantity: oi.quantity,
          totalPrice: oi.totalPrice,
          commissionRate: oi.commissionRate,
          commissionAmount: oi.commissionAmount,
          sellerNetAmount: oi.sellerNetAmount,
          imageUrl: oi.imageUrl,
        })),
      });

      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: orderInclude,
      });

      // Reserve inventory atomically with row-level locks
      const expiresAt = new Date(Date.now() + env.INVENTORY_RESERVATION_TTL_MINUTES * 60 * 1000);
      lowStockAlerts = await inventoryService.reserveStock(tx, {
        orderId: order.id,
        items: orderItemsData.map((oi) => ({
          productId: oi.productId,
          variantId: oi.variantId,
          quantity: oi.quantity,
        })),
        expiresAt,
        actorUserId: userId,
      });

      if (appliedCouponId) {
        await tx.couponUsage.create({
          data: {
            couponId: appliedCouponId,
            userId,
            orderId: order.id,
            discountAmount: fromMinorUnits(discountMinor),
          },
        });
        await tx.coupon.update({
          where: { id: appliedCouponId },
          data: { usageCount: { increment: 1 } },
        });
      }

      // Clear cart after converting to order
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: { couponId: null },
      });

      const serialized = serializeOrder(order);

      if (idempotencyKey) {
        await tx.idempotencyRecord.create({
          data: {
            key: idempotencyKey,
            userId,
            endpoint,
            requestHash,
            statusCode: 201,
            responseBody: serialized as unknown as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
      }

      return serialized;
    });

    await invalidateProductCaches();

    for (const alert of lowStockAlerts) {
      await dispatchLowStockAlert(alert);
    }

    log.info(
      { orderId: createdOrder.id, orderNumber: createdOrder.orderNumber, userId },
      'Order created with inventory reservation',
    );

    await Promise.allSettled([
      dispatchOrderEmail({
        type: 'order-confirmation',
        orderId: createdOrder.id,
        orderNumber: createdOrder.orderNumber,
        to: userEmail,
        customerName: userName,
        totalAmount: createdOrder.totalAmount,
        currency: createdOrder.currency,
      }),
      dispatchOrderNotification({
        userId,
        orderId: createdOrder.id,
        orderNumber: createdOrder.orderNumber,
        title: `Order ${createdOrder.orderNumber} placed`,
        message: `Your order for ${createdOrder.currency} ${createdOrder.totalAmount.toFixed(2)} has been received.`,
        status: createdOrder.status,
      }),
    ]);

    return { order: createdOrder, replayed: false };
  }

  async getMyOrders(userId: string, query: ListMyOrdersQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const where: Prisma.OrderWhereInput = {
      userId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.order.count({ where }),
    ]);

    return { orders: orders.map(serializeOrder), total };
  }

  async getOrderById(
    orderId: string,
    actorUserId: string,
    actorRole: UserRole,
  ): Promise<OrderView> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: orderInclude,
    });
    if (!order) {
      throw new NotFoundError('Order not found');
    }
    if (order.userId !== actorUserId && actorRole !== ROLES.ADMIN) {
      throw new ForbiddenError('You do not have permission to view this order');
    }
    return serializeOrder(order);
  }

  async getOrderStatus(orderId: string, actorUserId: string, actorRole: UserRole) {
    const order = await this.getOrderById(orderId, actorUserId, actorRole);
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentStatus: order.paymentStatus,
      trackingNumber: order.trackingNumber,
      carrier: order.carrier,
      statusHistory: order.statusHistory,
    };
  }

  async adminListOrders(query: AdminListOrdersQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const where: Prisma.OrderWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.orderNumber
        ? { orderNumber: { contains: query.orderNumber, mode: 'insensitive' } }
        : {}),
    };

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.order.count({ where }),
    ]);

    return { orders: orders.map(serializeOrder), total };
  }

  async cancelOrder(
    orderId: string,
    actorUserId: string,
    actorRole: UserRole,
    reason: string,
  ): Promise<OrderView> {
    const updatedOrder = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: OrderStatus; userId: string }>>`
        SELECT id, status, "userId" FROM "orders" WHERE id = ${orderId} FOR UPDATE
      `;
      const row = locked[0];
      if (!row) {
        throw new NotFoundError('Order not found');
      }

      if (row.userId !== actorUserId && actorRole !== ROLES.ADMIN) {
        throw new ForbiddenError('You do not have permission to cancel this order');
      }

      const customerAllowed: OrderStatus[] = [OrderStatus.PENDING, OrderStatus.CONFIRMED];
      const adminAllowed: OrderStatus[] = [
        OrderStatus.PENDING,
        OrderStatus.CONFIRMED,
        OrderStatus.PROCESSING,
      ];

      const allowed = actorRole === ROLES.ADMIN ? adminAllowed : customerAllowed;
      if (!allowed.includes(row.status)) {
        throw new ConflictError(`Order in "${row.status}" status can no longer be cancelled`);
      }

      // Release ACTIVE reservations or restock CONSUMED items
      const activeCount = await tx.inventoryReservation.count({
        where: { orderId, status: InventoryReservationStatus.ACTIVE },
      });
      if (activeCount > 0) {
        await inventoryService.releaseOrderReservations(tx, orderId, reason, 'RELEASED');
      } else {
        const consumedCount = await tx.inventoryReservation.count({
          where: { orderId, status: InventoryReservationStatus.CONSUMED },
        });
        if (consumedCount > 0) {
          await inventoryService.restockConsumedOrderItems(
            tx,
            orderId,
            actorUserId,
            'RELEASE',
            reason,
          );
        }
      }

      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { couponId: true },
      });

      if (order.couponId) {
        const usage = await tx.couponUsage.findUnique({ where: { orderId } });
        if (usage) {
          await tx.couponUsage.delete({ where: { id: usage.id } });
          await tx.coupon.update({
            where: { id: order.couponId },
            data: { usageCount: { decrement: 1 } },
          });
        }
      }

      const saved = await tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.CANCELLED,
          cancelReason: reason,
          cancelledAt: new Date(),
          statusHistory: {
            create: {
              fromStatus: row.status,
              toStatus: OrderStatus.CANCELLED,
              changedByUserId: actorUserId,
              note: reason,
            },
          },
        },
        include: orderInclude,
      });

      await tx.sellerOrder.updateMany({
        where: {
          orderId,
          status: { not: SellerOrderFulfillmentStatus.CANCELLED },
        },
        data: {
          status: SellerOrderFulfillmentStatus.CANCELLED,
          cancellationReason: reason,
          cancelledAt: new Date(),
        },
      });

      await tx.sellerTransaction.updateMany({
        where: {
          orderId,
          status: SellerTransactionStatus.PENDING,
        },
        data: {
          status: SellerTransactionStatus.REVERSED,
        },
      });

      return saved;
    });

    await invalidateProductCaches();

    await Promise.allSettled([
      dispatchOrderEmail({
        type: 'cancellation-confirmation',
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        to: updatedOrder.user.email,
        customerName: updatedOrder.user.name,
        reason,
      }),
      dispatchOrderNotification({
        userId: updatedOrder.userId,
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        title: `Order ${updatedOrder.orderNumber} cancelled`,
        message: reason,
        status: updatedOrder.status,
      }),
    ]);

    return serializeOrder(updatedOrder);
  }

  async requestReturn(orderId: string, userId: string, reason: string): Promise<OrderView> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: orderInclude,
    });
    if (!order) {
      throw new NotFoundError('Order not found');
    }
    if (order.userId !== userId) {
      throw new ForbiddenError('You do not have permission to request a return for this order');
    }
    if (order.status !== OrderStatus.DELIVERED) {
      throw new ConflictError('Only delivered orders are eligible for a return request');
    }

    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        returnReason: reason,
        statusHistory: {
          create: {
            fromStatus: order.status,
            toStatus: order.status,
            changedByUserId: userId,
            note: `Return requested by customer: ${reason}`,
          },
        },
      },
      include: orderInclude,
    });

    return serializeOrder(updated);
  }

  async adminUpdateStatus(
    orderId: string,
    adminUserId: string,
    input: AdminUpdateOrderStatusInput,
  ): Promise<OrderView> {
    if (input.status === 'CANCELLED') {
      return this.cancelOrder(
        orderId,
        adminUserId,
        ROLES.ADMIN,
        input.note ?? 'Cancelled by administrator',
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: OrderStatus }>>`
        SELECT id, status FROM "orders" WHERE id = ${orderId} FOR UPDATE
      `;
      const row = locked[0];
      if (!row) {
        throw new NotFoundError('Order not found');
      }

      const allowedTargets = ORDER_STATUS_TRANSITIONS[row.status] ?? [];
      if (!allowedTargets.includes(input.status)) {
        throw new ConflictError(
          `Invalid order status transition from "${row.status}" to "${input.status}"`,
        );
      }

      if (row.status === OrderStatus.PENDING && input.status === OrderStatus.CONFIRMED) {
        const consumed = await inventoryService.consumeOrderReservations(tx, orderId);
        if (!consumed.fulfilled) {
          throw new ConflictError(
            'Unable to confirm order because reserved stock is no longer available',
          );
        }
      }

      if (input.status === OrderStatus.RETURNED) {
        await inventoryService.restockConsumedOrderItems(
          tx,
          orderId,
          adminUserId,
          'RETURN',
          input.note ?? 'Order returned and restocked',
        );
      }

      const updatedOrder = await tx.order.update({
        where: { id: orderId },
        data: {
          status: input.status,
          ...(input.trackingNumber !== undefined ? { trackingNumber: input.trackingNumber } : {}),
          ...(input.carrier !== undefined ? { carrier: input.carrier } : {}),
          ...(input.status === OrderStatus.SHIPPED ? { shippedAt: new Date() } : {}),
          ...(input.status === OrderStatus.DELIVERED ? { deliveredAt: new Date() } : {}),
          ...(input.status === OrderStatus.RETURNED && input.note
            ? { returnReason: input.note }
            : {}),
          statusHistory: {
            create: {
              fromStatus: row.status,
              toStatus: input.status,
              changedByUserId: adminUserId,
              note: input.note ?? `Order status updated to ${input.status}`,
            },
          },
        },
        include: orderInclude,
      });

      if (input.status === OrderStatus.DELIVERED) {
        await tx.sellerOrder.updateMany({
          where: {
            orderId,
            status: { notIn: [SellerOrderFulfillmentStatus.CANCELLED, SellerOrderFulfillmentStatus.DELIVERED] },
          },
          data: {
            status: SellerOrderFulfillmentStatus.DELIVERED,
            deliveredAt: new Date(),
          },
        });
        await tx.sellerTransaction.updateMany({
          where: {
            orderId,
            status: SellerTransactionStatus.PENDING,
          },
          data: {
            status: SellerTransactionStatus.AVAILABLE,
            settledAt: new Date(),
          },
        });
      }

      return updatedOrder;
    });

    if (updated.status === OrderStatus.CONFIRMED || updated.status === OrderStatus.RETURNED) {
      await invalidateProductCaches();
    }

    if (updated.status === OrderStatus.SHIPPED) {
      await dispatchOrderEmail({
        type: 'shipping-notification',
        orderId: updated.id,
        orderNumber: updated.orderNumber,
        to: updated.user.email,
        customerName: updated.user.name,
        trackingNumber: updated.trackingNumber,
        carrier: updated.carrier,
      });
    } else if (updated.status === OrderStatus.DELIVERED) {
      await dispatchOrderEmail({
        type: 'delivery-confirmation',
        orderId: updated.id,
        orderNumber: updated.orderNumber,
        to: updated.user.email,
        customerName: updated.user.name,
      });
    }

    await dispatchOrderNotification({
      userId: updated.userId,
      orderId: updated.id,
      orderNumber: updated.orderNumber,
      title: `Order ${updated.orderNumber} is ${updated.status}`,
      message: input.note ?? `Your order status is now ${updated.status}.`,
      status: updated.status,
    });

    return serializeOrder(updated);
  }
}

export const ordersService = new OrdersService();
