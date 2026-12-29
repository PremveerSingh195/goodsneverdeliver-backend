import {
  InventoryMovementType,
  InventoryReservationStatus,
  OrderStatus,
  PaymentStatus,
  type Prisma,
  ProductStatus,
} from '../../generated/prisma/client.js';
import { invalidateProductCaches } from '../../lib/cache-invalidation.js';
import { dispatchLowStockAlert, type LowStockAlertPayload } from '../../lib/job-dispatcher.js';
import { createModuleLogger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import type { AdjustInventoryInput, ListMovementsQuery } from './inventory.schema.js';
import type { LowStockItemView, StockItemRequest } from './inventory.types.js';

const log = createModuleLogger('inventory-service');

interface LockedProductRow {
  id: string;
  sku: string;
  name: string;
  slug: string;
  status: ProductStatus;
  stockQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
}

interface LockedVariantRow {
  id: string;
  productId: string;
  sku: string;
  name: string;
  isActive: boolean;
  stockQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
}

export class InventoryService {
  private async lockProductForUpdate(
    tx: Prisma.TransactionClient,
    productId: string,
  ): Promise<LockedProductRow> {
    const rows = await tx.$queryRaw<LockedProductRow[]>`
      SELECT id, sku, name, slug, status, "stockQuantity", "reservedQuantity", "lowStockThreshold"
      FROM "products"
      WHERE id = ${productId}
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row) {
      throw new NotFoundError(`Product ${productId} not found`);
    }
    return row;
  }

  private async lockVariantForUpdate(
    tx: Prisma.TransactionClient,
    variantId: string,
  ): Promise<LockedVariantRow> {
    const rows = await tx.$queryRaw<LockedVariantRow[]>`
      SELECT id, "productId", sku, name, "isActive", "stockQuantity", "reservedQuantity", "lowStockThreshold"
      FROM "product_variants"
      WHERE id = ${variantId}
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row) {
      throw new NotFoundError(`Product variant ${variantId} not found`);
    }
    return row;
  }

  /**
   * Acquires `FOR UPDATE` locks on products/variants in deterministic sorted order and verifies
   * available stock BEFORE inserting `OrderItem` rows (preventing FK `FOR KEY SHARE` -> `FOR UPDATE`
   * lock-upgrade deadlocks under concurrent checkouts).
   */
  async lockAndVerifyStock(
    tx: Prisma.TransactionClient,
    items: StockItemRequest[],
  ): Promise<StockItemRequest[]> {
    const aggregated = new Map<string, StockItemRequest>();
    for (const item of items) {
      const key = `${item.productId}:${item.variantId ?? 'base'}`;
      const existing = aggregated.get(key);
      if (existing) {
        existing.quantity += item.quantity;
      } else {
        aggregated.set(key, { ...item });
      }
    }

    const sortedItems = Array.from(aggregated.values()).sort((a, b) => {
      const keyA = `${a.productId}:${a.variantId ?? ''}`;
      const keyB = `${b.productId}:${b.variantId ?? ''}`;
      return keyA.localeCompare(keyB);
    });

    for (const item of sortedItems) {
      const product = await this.lockProductForUpdate(tx, item.productId);
      if (product.status !== ProductStatus.ACTIVE && product.status !== ProductStatus.PUBLISHED) {
        throw new BadRequestError(`Product "${product.name}" is not available for purchase`);
      }

      if (item.variantId) {
        const variant = await this.lockVariantForUpdate(tx, item.variantId);
        if (variant.productId !== item.productId) {
          throw new BadRequestError('Variant does not belong to the specified product');
        }
        if (!variant.isActive) {
          throw new BadRequestError(`Variant "${variant.name}" is currently unavailable`);
        }
        const available = variant.stockQuantity - variant.reservedQuantity;
        if (available < item.quantity) {
          throw new ConflictError(
            `Insufficient stock for ${product.name} (${variant.name}). Available: ${Math.max(0, available)}, requested: ${item.quantity}`,
          );
        }
      } else {
        const available = product.stockQuantity - product.reservedQuantity;
        if (available < item.quantity) {
          throw new ConflictError(
            `Insufficient stock for ${product.name}. Available: ${Math.max(0, available)}, requested: ${item.quantity}`,
          );
        }
      }
    }

    return sortedItems;
  }

  /**
   * Reserves stock inside an active Prisma transaction using row-level `FOR UPDATE` locks
   * acquired in deterministic sorted key order to prevent overselling and deadlocks.
   */
  async reserveStock(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      items: StockItemRequest[];
      expiresAt: Date;
      actorUserId?: string;
    },
  ): Promise<LowStockAlertPayload[]> {
    const sortedItems = await this.lockAndVerifyStock(tx, params.items);
    const lowStockAlerts: LowStockAlertPayload[] = [];

    for (const item of sortedItems) {
      if (item.variantId) {
        const product = await this.lockProductForUpdate(tx, item.productId);
        if (product.status !== ProductStatus.ACTIVE && product.status !== ProductStatus.PUBLISHED) {
          throw new BadRequestError(`Product "${product.name}" is not available for purchase`);
        }

        const variant = await this.lockVariantForUpdate(tx, item.variantId);
        if (variant.productId !== item.productId) {
          throw new BadRequestError('Variant does not belong to the specified product');
        }
        if (!variant.isActive) {
          throw new BadRequestError(`Variant "${variant.name}" is currently unavailable`);
        }

        const available = variant.stockQuantity - variant.reservedQuantity;
        if (available < item.quantity) {
          throw new ConflictError(
            `Insufficient stock for ${product.name} (${variant.name}). Available: ${Math.max(0, available)}, requested: ${item.quantity}`,
          );
        }

        await tx.productVariant.update({
          where: { id: variant.id },
          data: { reservedQuantity: { increment: item.quantity } },
        });

        await tx.inventoryReservation.create({
          data: {
            orderId: params.orderId,
            productId: item.productId,
            variantId: variant.id,
            quantity: item.quantity,
            status: InventoryReservationStatus.ACTIVE,
            expiresAt: params.expiresAt,
          },
        });

        await tx.inventoryMovement.create({
          data: {
            productId: item.productId,
            variantId: variant.id,
            orderId: params.orderId,
            actorUserId: params.actorUserId ?? null,
            type: InventoryMovementType.RESERVATION,
            quantityChange: -item.quantity,
            stockBefore: available,
            stockAfter: available - item.quantity,
            reason: 'Checkout stock reservation',
          },
        });

        const remaining = available - item.quantity;
        if (remaining <= variant.lowStockThreshold) {
          lowStockAlerts.push({
            productId: product.id,
            variantId: variant.id,
            sku: variant.sku,
            name: `${product.name} - ${variant.name}`,
            availableStock: remaining,
            threshold: variant.lowStockThreshold,
          });
        }
      } else {
        const product = await this.lockProductForUpdate(tx, item.productId);
        if (product.status !== ProductStatus.ACTIVE && product.status !== ProductStatus.PUBLISHED) {
          throw new BadRequestError(`Product "${product.name}" is not available for purchase`);
        }

        const available = product.stockQuantity - product.reservedQuantity;
        if (available < item.quantity) {
          throw new ConflictError(
            `Insufficient stock for ${product.name}. Available: ${Math.max(0, available)}, requested: ${item.quantity}`,
          );
        }

        await tx.product.update({
          where: { id: product.id },
          data: { reservedQuantity: { increment: item.quantity } },
        });

        await tx.inventoryReservation.create({
          data: {
            orderId: params.orderId,
            productId: product.id,
            variantId: null,
            quantity: item.quantity,
            status: InventoryReservationStatus.ACTIVE,
            expiresAt: params.expiresAt,
          },
        });

        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            variantId: null,
            orderId: params.orderId,
            actorUserId: params.actorUserId ?? null,
            type: InventoryMovementType.RESERVATION,
            quantityChange: -item.quantity,
            stockBefore: available,
            stockAfter: available - item.quantity,
            reason: 'Checkout stock reservation',
          },
        });

        const remaining = available - item.quantity;
        if (remaining <= product.lowStockThreshold) {
          lowStockAlerts.push({
            productId: product.id,
            variantId: null,
            sku: product.sku,
            name: product.name,
            availableStock: remaining,
            threshold: product.lowStockThreshold,
          });
        }
      }
    }

    return lowStockAlerts;
  }

  /**
   * Converts ACTIVE reservations into permanent stock deductions when payment succeeds.
   */
  async consumeOrderReservations(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<{ fulfilled: boolean; lowStockAlerts: LowStockAlertPayload[] }> {
    const reservations = await tx.inventoryReservation.findMany({
      where: { orderId },
      orderBy: [{ productId: 'asc' }, { variantId: 'asc' }],
    });

    const lowStockAlerts: LowStockAlertPayload[] = [];
    const activeReservations = reservations.filter(
      (r) => r.status === InventoryReservationStatus.ACTIVE,
    );

    if (activeReservations.length === 0) {
      // Check if already consumed idempotently
      const alreadyConsumed =
        reservations.length > 0 &&
        reservations.every((r) => r.status === InventoryReservationStatus.CONSUMED);
      if (alreadyConsumed) {
        return { fulfilled: true, lowStockAlerts };
      }

      // If reservations expired prior to delayed webhook capture, attempt fresh deduction from order items
      const orderItems = await tx.orderItem.findMany({
        where: { orderId },
        orderBy: [{ productId: 'asc' }, { variantId: 'asc' }],
      });

      for (const item of orderItems) {
        if (item.variantId) {
          const variant = await this.lockVariantForUpdate(tx, item.variantId);
          const available = variant.stockQuantity - variant.reservedQuantity;
          if (available < item.quantity) {
            return { fulfilled: false, lowStockAlerts };
          }
        } else {
          const product = await this.lockProductForUpdate(tx, item.productId);
          const available = product.stockQuantity - product.reservedQuantity;
          if (available < item.quantity) {
            return { fulfilled: false, lowStockAlerts };
          }
        }
      }

      for (const item of orderItems) {
        if (item.variantId) {
          const variant = await this.lockVariantForUpdate(tx, item.variantId);
          const before = variant.stockQuantity;
          await tx.productVariant.update({
            where: { id: variant.id },
            data: { stockQuantity: { decrement: item.quantity } },
          });
          await tx.product.update({
            where: { id: item.productId },
            data: { soldCount: { increment: item.quantity } },
          });
          await tx.inventoryMovement.create({
            data: {
              productId: item.productId,
              variantId: variant.id,
              orderId,
              type: InventoryMovementType.SALE,
              quantityChange: -item.quantity,
              stockBefore: before,
              stockAfter: before - item.quantity,
              reason: 'Payment captured after reservation expiry',
            },
          });
        } else {
          const product = await this.lockProductForUpdate(tx, item.productId);
          const before = product.stockQuantity;
          await tx.product.update({
            where: { id: product.id },
            data: {
              stockQuantity: { decrement: item.quantity },
              soldCount: { increment: item.quantity },
            },
          });
          await tx.inventoryMovement.create({
            data: {
              productId: product.id,
              orderId,
              type: InventoryMovementType.SALE,
              quantityChange: -item.quantity,
              stockBefore: before,
              stockAfter: before - item.quantity,
              reason: 'Payment captured after reservation expiry',
            },
          });
        }
      }

      return { fulfilled: true, lowStockAlerts };
    }

    for (const resv of activeReservations) {
      if (resv.variantId) {
        const product = await this.lockProductForUpdate(tx, resv.productId);
        const variant = await this.lockVariantForUpdate(tx, resv.variantId);
        const stockBefore = variant.stockQuantity;
        const releaseReserve = Math.min(variant.reservedQuantity, resv.quantity);

        await tx.productVariant.update({
          where: { id: variant.id },
          data: {
            stockQuantity: { decrement: resv.quantity },
            reservedQuantity: { decrement: releaseReserve },
          },
        });
        await tx.product.update({
          where: { id: resv.productId },
          data: { soldCount: { increment: resv.quantity } },
        });
        await tx.inventoryReservation.update({
          where: { id: resv.id },
          data: { status: InventoryReservationStatus.CONSUMED, releasedAt: new Date() },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: resv.productId,
            variantId: variant.id,
            orderId,
            type: InventoryMovementType.SALE,
            quantityChange: -resv.quantity,
            stockBefore,
            stockAfter: stockBefore - resv.quantity,
            reason: 'Order payment confirmed',
          },
        });

        const availableAfter =
          variant.stockQuantity - resv.quantity - (variant.reservedQuantity - releaseReserve);
        if (availableAfter <= variant.lowStockThreshold) {
          lowStockAlerts.push({
            productId: product.id,
            variantId: variant.id,
            sku: variant.sku,
            name: `${product.name} - ${variant.name}`,
            availableStock: Math.max(0, availableAfter),
            threshold: variant.lowStockThreshold,
          });
        }
      } else {
        const product = await this.lockProductForUpdate(tx, resv.productId);
        const stockBefore = product.stockQuantity;
        const releaseReserve = Math.min(product.reservedQuantity, resv.quantity);

        await tx.product.update({
          where: { id: product.id },
          data: {
            stockQuantity: { decrement: resv.quantity },
            reservedQuantity: { decrement: releaseReserve },
            soldCount: { increment: resv.quantity },
          },
        });
        await tx.inventoryReservation.update({
          where: { id: resv.id },
          data: { status: InventoryReservationStatus.CONSUMED, releasedAt: new Date() },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            orderId,
            type: InventoryMovementType.SALE,
            quantityChange: -resv.quantity,
            stockBefore,
            stockAfter: stockBefore - resv.quantity,
            reason: 'Order payment confirmed',
          },
        });

        const availableAfter =
          product.stockQuantity - resv.quantity - (product.reservedQuantity - releaseReserve);
        if (availableAfter <= product.lowStockThreshold) {
          lowStockAlerts.push({
            productId: product.id,
            variantId: null,
            sku: product.sku,
            name: product.name,
            availableStock: Math.max(0, availableAfter),
            threshold: product.lowStockThreshold,
          });
        }
      }
    }

    return { fulfilled: true, lowStockAlerts };
  }

  /**
   * Releases ACTIVE reservations back to available inventory (e.g., failed payment, expiry, cancel).
   */
  async releaseOrderReservations(
    tx: Prisma.TransactionClient,
    orderId: string,
    reason: string,
    targetStatus: 'RELEASED' | 'EXPIRED' = 'RELEASED',
  ): Promise<number> {
    const activeReservations = await tx.inventoryReservation.findMany({
      where: { orderId, status: InventoryReservationStatus.ACTIVE },
      orderBy: [{ productId: 'asc' }, { variantId: 'asc' }],
    });

    for (const resv of activeReservations) {
      if (resv.variantId) {
        const variant = await this.lockVariantForUpdate(tx, resv.variantId);
        const releaseQty = Math.min(variant.reservedQuantity, resv.quantity);
        const availableBefore = variant.stockQuantity - variant.reservedQuantity;

        await tx.productVariant.update({
          where: { id: variant.id },
          data: { reservedQuantity: { decrement: releaseQty } },
        });
        await tx.inventoryReservation.update({
          where: { id: resv.id },
          data: {
            status:
              targetStatus === 'EXPIRED'
                ? InventoryReservationStatus.EXPIRED
                : InventoryReservationStatus.RELEASED,
            releasedAt: new Date(),
          },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: resv.productId,
            variantId: variant.id,
            orderId,
            type: InventoryMovementType.RELEASE,
            quantityChange: releaseQty,
            stockBefore: availableBefore,
            stockAfter: availableBefore + releaseQty,
            reason,
          },
        });
      } else {
        const product = await this.lockProductForUpdate(tx, resv.productId);
        const releaseQty = Math.min(product.reservedQuantity, resv.quantity);
        const availableBefore = product.stockQuantity - product.reservedQuantity;

        await tx.product.update({
          where: { id: product.id },
          data: { reservedQuantity: { decrement: releaseQty } },
        });
        await tx.inventoryReservation.update({
          where: { id: resv.id },
          data: {
            status:
              targetStatus === 'EXPIRED'
                ? InventoryReservationStatus.EXPIRED
                : InventoryReservationStatus.RELEASED,
            releasedAt: new Date(),
          },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            orderId,
            type: InventoryMovementType.RELEASE,
            quantityChange: releaseQty,
            stockBefore: availableBefore,
            stockAfter: availableBefore + releaseQty,
            reason,
          },
        });
      }
    }

    return activeReservations.length;
  }

  /**
   * Restocks items when a paid/consumed order is cancelled or returned.
   */
  async restockConsumedOrderItems(
    tx: Prisma.TransactionClient,
    orderId: string,
    actorUserId: string | undefined,
    type: 'RETURN' | 'RELEASE',
    reason: string,
  ): Promise<void> {
    const orderItems = await tx.orderItem.findMany({
      where: { orderId },
      orderBy: [{ productId: 'asc' }, { variantId: 'asc' }],
    });

    for (const item of orderItems) {
      if (item.variantId) {
        const variant = await this.lockVariantForUpdate(tx, item.variantId);
        const stockBefore = variant.stockQuantity;
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { stockQuantity: { increment: item.quantity } },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: item.productId,
            variantId: variant.id,
            orderId,
            actorUserId: actorUserId ?? null,
            type: type === 'RETURN' ? InventoryMovementType.RETURN : InventoryMovementType.RELEASE,
            quantityChange: item.quantity,
            stockBefore,
            stockAfter: stockBefore + item.quantity,
            reason,
          },
        });
      } else {
        const product = await this.lockProductForUpdate(tx, item.productId);
        const stockBefore = product.stockQuantity;
        await tx.product.update({
          where: { id: product.id },
          data: { stockQuantity: { increment: item.quantity } },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            orderId,
            actorUserId: actorUserId ?? null,
            type: type === 'RETURN' ? InventoryMovementType.RETURN : InventoryMovementType.RELEASE,
            quantityChange: item.quantity,
            stockBefore,
            stockAfter: stockBefore + item.quantity,
            reason,
          },
        });
      }
    }
  }

  /**
   * Sweeps expired ACTIVE reservations using SKIP LOCKED so multiple workers never clash.
   */
  async releaseExpiredReservations(): Promise<{
    releasedReservations: number;
    cancelledOrders: number;
  }> {
    const result = await prisma.$transaction(async (tx) => {
      const expiredRows = await tx.$queryRaw<Array<{ id: string; orderId: string }>>`
        SELECT id, "orderId"
        FROM "inventory_reservations"
        WHERE status = 'ACTIVE' AND "expiresAt" < NOW()
        ORDER BY "expiresAt" ASC
        LIMIT 100
        FOR UPDATE SKIP LOCKED
      `;

      if (expiredRows.length === 0) {
        return { releasedReservations: 0, cancelledOrders: 0, productIds: [] as string[] };
      }

      const uniqueOrderIds = Array.from(new Set(expiredRows.map((row) => row.orderId)));
      let releasedReservations = 0;
      let cancelledOrders = 0;

      for (const orderId of uniqueOrderIds) {
        const count = await this.releaseOrderReservations(
          tx,
          orderId,
          'Reservation expired due to payment timeout',
          'EXPIRED',
        );
        releasedReservations += count;

        const order = await tx.order.findUnique({
          where: { id: orderId },
          select: { id: true, status: true, paymentStatus: true },
        });
        if (
          order &&
          order.status === OrderStatus.PENDING &&
          order.paymentStatus !== PaymentStatus.SUCCESS
        ) {
          await tx.order.update({
            where: { id: orderId },
            data: {
              status: OrderStatus.CANCELLED,
              paymentStatus:
                order.paymentStatus === PaymentStatus.PENDING
                  ? PaymentStatus.FAILED
                  : order.paymentStatus,
              cancelReason: 'Payment window expired',
              cancelledAt: new Date(),
            },
          });
          await tx.orderStatusHistory.create({
            data: {
              orderId,
              fromStatus: OrderStatus.PENDING,
              toStatus: OrderStatus.CANCELLED,
              note: 'Automatically cancelled after reservation timeout',
            },
          });
          cancelledOrders += 1;
        }
      }

      return { releasedReservations, cancelledOrders, productIds: uniqueOrderIds };
    });

    if (result.releasedReservations > 0) {
      await invalidateProductCaches();
      log.info(
        {
          releasedReservations: result.releasedReservations,
          cancelledOrders: result.cancelledOrders,
        },
        'Expired inventory reservations released',
      );
    }

    return {
      releasedReservations: result.releasedReservations,
      cancelledOrders: result.cancelledOrders,
    };
  }

  async adjustStock(input: AdjustInventoryInput, actorUserId: string) {
    const { updated, alert, productSlug, productId } = await prisma.$transaction(async (tx) => {
      const product = await this.lockProductForUpdate(tx, input.productId);
      let lowStockAlert: LowStockAlertPayload | null = null;

      if (input.variantId) {
        const variant = await this.lockVariantForUpdate(tx, input.variantId);
        if (variant.productId !== product.id) {
          throw new BadRequestError('Variant does not belong to the specified product');
        }

        const nextStock = variant.stockQuantity + input.quantityDelta;
        if (nextStock < variant.reservedQuantity) {
          throw new ConflictError(
            `Stock cannot drop below reserved quantity (${variant.reservedQuantity})`,
          );
        }

        const updatedVariant = await tx.productVariant.update({
          where: { id: variant.id },
          data: { stockQuantity: nextStock },
        });

        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            variantId: variant.id,
            actorUserId,
            type:
              input.type === 'RESTOCK'
                ? InventoryMovementType.RESTOCK
                : InventoryMovementType.ADJUSTMENT,
            quantityChange: input.quantityDelta,
            stockBefore: variant.stockQuantity,
            stockAfter: nextStock,
            reason: input.reason,
          },
        });

        const available = nextStock - variant.reservedQuantity;
        if (available <= variant.lowStockThreshold) {
          lowStockAlert = {
            productId: product.id,
            variantId: variant.id,
            sku: variant.sku,
            name: `${product.name} - ${variant.name}`,
            availableStock: available,
            threshold: variant.lowStockThreshold,
          };
        }

        return {
          updated: updatedVariant,
          alert: lowStockAlert,
          productSlug: product.slug,
          productId: product.id,
        };
      }

      const nextStock = product.stockQuantity + input.quantityDelta;
      if (nextStock < product.reservedQuantity) {
        throw new ConflictError(
          `Stock cannot drop below reserved quantity (${product.reservedQuantity})`,
        );
      }

      const updatedProduct = await tx.product.update({
        where: { id: product.id },
        data: { stockQuantity: nextStock },
      });

      await tx.inventoryMovement.create({
        data: {
          productId: product.id,
          actorUserId,
          type:
            input.type === 'RESTOCK'
              ? InventoryMovementType.RESTOCK
              : InventoryMovementType.ADJUSTMENT,
          quantityChange: input.quantityDelta,
          stockBefore: product.stockQuantity,
          stockAfter: nextStock,
          reason: input.reason,
        },
      });

      const available = nextStock - product.reservedQuantity;
      if (available <= product.lowStockThreshold) {
        lowStockAlert = {
          productId: product.id,
          variantId: null,
          sku: product.sku,
          name: product.name,
          availableStock: available,
          threshold: product.lowStockThreshold,
        };
      }

      return {
        updated: updatedProduct,
        alert: lowStockAlert,
        productSlug: product.slug,
        productId: product.id,
      };
    });

    await invalidateProductCaches(productId, productSlug);
    if (alert) {
      await dispatchLowStockAlert(alert);
    }

    return updated;
  }

  async listMovements(query: ListMovementsQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const where: Prisma.InventoryMovementWhereInput = {
      ...(query.productId ? { productId: query.productId } : {}),
      ...(query.variantId ? { variantId: query.variantId } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.type ? { type: query.type } : {}),
    };

    const [movements, total] = await Promise.all([
      prisma.inventoryMovement.findMany({
        where,
        include: {
          product: { select: { id: true, name: true, sku: true } },
          variant: { select: { id: true, name: true, sku: true } },
          actor: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.inventoryMovement.count({ where }),
    ]);

    return { movements, total };
  }

  async listLowStockItems(page: number, limit: number) {
    const { skip, take } = getPaginationOffset(page, limit);

    const rows = await prisma.$queryRaw<LowStockItemView[]>`
      SELECT * FROM (
        SELECT
          'VARIANT'::text AS kind,
          p.id AS "productId",
          v.id AS "variantId",
          v.sku,
          (p.name || ' - ' || v.name) AS name,
          v."stockQuantity",
          v."reservedQuantity",
          (v."stockQuantity" - v."reservedQuantity") AS "availableQuantity",
          v."lowStockThreshold"
        FROM "product_variants" v
        INNER JOIN "products" p ON p.id = v."productId"
        WHERE v."isActive" = true
          AND (v."stockQuantity" - v."reservedQuantity") <= v."lowStockThreshold"
        UNION ALL
        SELECT
          'PRODUCT'::text AS kind,
          p.id AS "productId",
          NULL::text AS "variantId",
          p.sku,
          p.name,
          p."stockQuantity",
          p."reservedQuantity",
          (p."stockQuantity" - p."reservedQuantity") AS "availableQuantity",
          p."lowStockThreshold"
        FROM "products" p
        WHERE p.status = 'ACTIVE'
          AND NOT EXISTS (SELECT 1 FROM "product_variants" v WHERE v."productId" = p.id)
          AND (p."stockQuantity" - p."reservedQuantity") <= p."lowStockThreshold"
      ) AS low_stock_items
      ORDER BY "availableQuantity" ASC
      LIMIT ${take} OFFSET ${skip}
    `;

    const countRows = await prisma.$queryRaw<Array<{ total: bigint }>>`
      SELECT (
        (SELECT COUNT(*) FROM "product_variants" v
         WHERE v."isActive" = true AND (v."stockQuantity" - v."reservedQuantity") <= v."lowStockThreshold")
        +
        (SELECT COUNT(*) FROM "products" p
         WHERE p.status = 'ACTIVE'
           AND NOT EXISTS (SELECT 1 FROM "product_variants" v WHERE v."productId" = p.id)
           AND (p."stockQuantity" - p."reservedQuantity") <= p."lowStockThreshold")
      ) AS total
    `;

    return {
      items: rows,
      total: Number(countRows[0]?.total ?? 0),
    };
  }
}

export const inventoryService = new InventoryService();
