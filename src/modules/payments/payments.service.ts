import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { ROLES, type UserRole } from '../../constants/index.js';
import {
  NotificationType,
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  type Prisma,
  RefundRequestStatus,
  RefundStatus,
  SellerNotificationType,
  SellerTransactionStatus,
  SellerTransactionType,
  WebhookEventStatus,
} from '../../generated/prisma/client.js';
import { invalidateProductCaches } from '../../lib/cache-invalidation.js';
import {
  dispatchLowStockAlert,
  dispatchOrderEmail,
  dispatchOrderNotification,
  type LowStockAlertPayload,
  type OrderEmailPayload,
} from '../../lib/job-dispatcher.js';
import { createModuleLogger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { getRazorpayGateway } from '../../lib/razorpay.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PaymentError,
} from '../../utils/errors.js';
import { decimalToNumber, fromMinorUnits, toMinorUnits } from '../../utils/money.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import { inventoryService } from '../inventory/inventory.service.js';
import type {
  ListPaymentsQuery,
  RefundPaymentInput,
  VerifyPaymentInput,
} from './payments.schema.js';
import type { PaymentView, RazorpayCheckoutPayload } from './payments.types.js';

const log = createModuleLogger('payments-service');

interface RazorpayWebhookBody {
  event?: string;
  created_at?: number;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        method?: string;
        error_description?: string;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
      };
    };
  };
}

function serializePayment(
  payment: Prisma.PaymentGetPayload<{ include: { refunds: true } }>,
): PaymentView {
  return {
    id: payment.id,
    orderId: payment.orderId,
    status: payment.status,
    amount: decimalToNumber(payment.amount),
    currency: payment.currency,
    razorpayOrderId: payment.razorpayOrderId,
    razorpayPaymentId: payment.razorpayPaymentId,
    method: payment.method,
    paidAt: payment.paidAt,
    failedAt: payment.failedAt,
    failureReason: payment.failureReason,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
    refunds: payment.refunds.map((r) => ({
      id: r.id,
      razorpayRefundId: r.razorpayRefundId,
      amount: decimalToNumber(r.amount),
      status: r.status,
      reason: r.reason,
      processedAt: r.processedAt,
      createdAt: r.createdAt,
    })),
  };
}

export class PaymentsService {
  async createRazorpayOrder(
    userId: string,
    role: UserRole,
    orderId: string,
  ): Promise<RazorpayCheckoutPayload> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!order) {
      throw new NotFoundError('Order not found');
    }
    if (order.userId !== userId && role !== ROLES.ADMIN) {
      throw new ForbiddenError('You do not have permission to pay for this order');
    }
    if (order.paymentStatus === PaymentStatus.SUCCESS) {
      throw new ConflictError('Order has already been paid');
    }
    if (order.status !== OrderStatus.PENDING) {
      throw new ConflictError(`Cannot initiate payment for order in "${order.status}" status`);
    }

    const totalMinor = toMinorUnits(order.totalAmount);
    if (totalMinor <= 0) {
      throw new BadRequestError('Order total must be positive to initiate payment');
    }

    // Reuse an existing PENDING payment order if amount/currency match
    const latestPayment = order.payments[0];
    if (
      latestPayment &&
      latestPayment.status === PaymentStatus.PENDING &&
      toMinorUnits(latestPayment.amount) === totalMinor
    ) {
      return {
        paymentId: latestPayment.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        razorpayOrderId: latestPayment.razorpayOrderId,
        amount: decimalToNumber(latestPayment.amount),
        amountMinorUnits: totalMinor,
        currency: latestPayment.currency,
        keyId: env.RAZORPAY_KEY_ID ?? '',
      };
    }

    const gateway = getRazorpayGateway();
    const rpOrder = await gateway.createOrder({
      amount: totalMinor,
      currency: order.currency,
      receipt: order.orderNumber,
      notes: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        userId: order.userId,
      },
    });

    const createdPayment = await prisma.payment.create({
      data: {
        orderId: order.id,
        provider: PaymentProvider.RAZORPAY,
        status: PaymentStatus.PENDING,
        amount: order.totalAmount,
        currency: order.currency,
        razorpayOrderId: rpOrder.id,
        metadata: { receipt: rpOrder.receipt, razorpayStatus: rpOrder.status },
        transactions: {
          create: {
            eventType: 'ORDER_CREATED',
            status: rpOrder.status,
            amount: order.totalAmount,
            currency: order.currency,
            rawPayload: rpOrder as unknown as Prisma.InputJsonValue,
          },
        },
      },
    });

    log.info(
      { paymentId: createdPayment.id, orderId: order.id, razorpayOrderId: rpOrder.id },
      'Razorpay payment order created',
    );

    return {
      paymentId: createdPayment.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      razorpayOrderId: rpOrder.id,
      amount: decimalToNumber(createdPayment.amount),
      amountMinorUnits: totalMinor,
      currency: createdPayment.currency,
      keyId: env.RAZORPAY_KEY_ID ?? '',
    };
  }

  /**
   * Shared transaction-safe helper used by verification, webhooks, and reconciliation
   * to idempotently mark a payment captured and consume reserved inventory.
   */
  private async markPaymentCapturedInTx(
    tx: Prisma.TransactionClient,
    params: {
      razorpayOrderId: string;
      razorpayPaymentId: string;
      razorpaySignature?: string;
      method?: string;
      amountMinor: number;
      providerEventId?: string;
      rawPayload?: unknown;
    },
  ): Promise<{
    payment: Prisma.PaymentGetPayload<{ include: { refunds: true } }>;
    alreadyProcessed: boolean;
    lowStockAlerts: LowStockAlertPayload[];
    emailPayload?: OrderEmailPayload;
    notification?: { userId: string; orderId: string; orderNumber: string };
  }> {
    const lockedPayments = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "payments" WHERE "razorpayOrderId" = ${params.razorpayOrderId} FOR UPDATE
    `;
    const paymentRow = lockedPayments[0];
    if (!paymentRow) {
      throw new NotFoundError(`Payment for Razorpay order ${params.razorpayOrderId} not found`);
    }

    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentRow.id },
      include: {
        refunds: true,
        order: { include: { user: { select: { id: true, name: true, email: true } } } },
      },
    });

    if (
      payment.status === PaymentStatus.SUCCESS ||
      payment.status === PaymentStatus.REFUNDED ||
      payment.status === PaymentStatus.PARTIALLY_REFUNDED
    ) {
      return { payment, alreadyProcessed: true, lowStockAlerts: [] };
    }

    const expectedMinor = toMinorUnits(payment.amount);
    if (params.amountMinor !== expectedMinor) {
      throw new PaymentError(
        `Payment amount mismatch: expected ${expectedMinor} minor units, got ${params.amountMinor}`,
      );
    }

    // Consume inventory reservations atomically
    const { fulfilled, lowStockAlerts } = await inventoryService.consumeOrderReservations(
      tx,
      payment.orderId,
    );

    if (!fulfilled) {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.SUCCESS,
          razorpayPaymentId: params.razorpayPaymentId,
          razorpaySignature: params.razorpaySignature ?? payment.razorpaySignature,
          method: params.method ?? payment.method,
          paidAt: new Date(),
          metadata: {
            ...((payment.metadata as Record<string, unknown> | null) ?? {}),
            reconciliationAlert: 'OUT_OF_STOCK_AFTER_RESERVATION_EXPIRY',
          },
        },
      });

      await tx.notification.create({
        data: {
          targetRole: ROLES.ADMIN,
          type: NotificationType.PAYMENT,
          title: `Manual Review Required: ${payment.order.orderNumber}`,
          message:
            'Payment was captured after reservation expiry and stock is now insufficient. Please review or refund.',
          metadata: {
            orderId: payment.orderId,
            paymentId: payment.id,
            razorpayPaymentId: params.razorpayPaymentId,
          },
        },
      });

      const refreshed = await tx.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: { refunds: true },
      });
      return { payment: refreshed, alreadyProcessed: false, lowStockAlerts };
    }

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.SUCCESS,
        razorpayPaymentId: params.razorpayPaymentId,
        razorpaySignature: params.razorpaySignature ?? payment.razorpaySignature,
        method: params.method ?? payment.method,
        paidAt: new Date(),
        transactions: {
          create: {
            eventType: 'PAYMENT_CAPTURED',
            providerEventId: params.providerEventId ?? null,
            status: 'captured',
            amount: payment.amount,
            currency: payment.currency,
            rawPayload: params.rawPayload ?? undefined,
          },
        },
      },
      include: { refunds: true },
    });

    const nextOrderStatus =
      payment.order.status === OrderStatus.PENDING ? OrderStatus.CONFIRMED : payment.order.status;

    await tx.order.update({
      where: { id: payment.orderId },
      data: {
        paymentStatus: PaymentStatus.SUCCESS,
        status: nextOrderStatus,
        ...(payment.order.status === OrderStatus.PENDING
          ? {
              statusHistory: {
                create: {
                  fromStatus: OrderStatus.PENDING,
                  toStatus: OrderStatus.CONFIRMED,
                  changedByUserId: payment.order.userId,
                  note: 'Payment captured and verified via Razorpay',
                },
              },
            }
          : {}),
      },
    });

    // Record auditable seller sale transactions and notifications for multi-vendor orders
    const sellerOrders = await tx.sellerOrder.findMany({
      where: { orderId: payment.orderId },
    });
    for (const so of sellerOrders) {
      const existingTx = await tx.sellerTransaction.findFirst({
        where: { sellerOrderId: so.id, type: SellerTransactionType.SALE },
      });
      if (!existingTx) {
        await tx.sellerTransaction.create({
          data: {
            sellerId: so.sellerId,
            orderId: payment.orderId,
            sellerOrderId: so.id,
            type: SellerTransactionType.SALE,
            status: SellerTransactionStatus.PENDING,
            grossAmount: so.subtotalAmount,
            commissionAmount: so.commissionAmount,
            refundDeduction: 0,
            netAmount: so.netAmount,
            currency: so.currency,
            description: `Order ${payment.order.orderNumber} payment captured`,
            referenceCode: so.sellerOrderNumber,
          },
        });
      }

      await tx.sellerNotification.create({
        data: {
          sellerId: so.sellerId,
          type: SellerNotificationType.NEW_ORDER,
          title: `New paid order ${so.sellerOrderNumber}`,
          message: `Customer payment captured for ${so.currency} ${decimalToNumber(so.subtotalAmount).toFixed(2)}.`,
          linkUrl: `/seller/orders/${so.id}`,
          metadata: {
            orderId: payment.orderId,
            sellerOrderId: so.id,
            orderNumber: payment.order.orderNumber,
          },
        },
      });
    }

    return {
      payment: updatedPayment,
      alreadyProcessed: false,
      lowStockAlerts,
      emailPayload: {
        type: 'payment-confirmation',
        orderId: payment.orderId,
        orderNumber: payment.order.orderNumber,
        to: payment.order.user.email,
        customerName: payment.order.user.name,
        totalAmount: decimalToNumber(payment.amount),
        currency: payment.currency,
      },
      notification: {
        userId: payment.order.userId,
        orderId: payment.orderId,
        orderNumber: payment.order.orderNumber,
      },
    };
  }

  async verifyPayment(
    userId: string,
    role: UserRole,
    input: VerifyPaymentInput,
  ): Promise<PaymentView> {
    const dbPayment = await prisma.payment.findFirst({
      where: { orderId: input.orderId, razorpayOrderId: input.razorpayOrderId },
      include: { order: { select: { userId: true, orderNumber: true } }, refunds: true },
    });

    if (!dbPayment) {
      throw new NotFoundError('Payment record not found for this order');
    }
    if (dbPayment.order.userId !== userId && role !== ROLES.ADMIN) {
      throw new ForbiddenError('You do not have permission to verify this payment');
    }

    if (dbPayment.status === PaymentStatus.SUCCESS) {
      return serializePayment(dbPayment);
    }

    const gateway = getRazorpayGateway();
    const signatureValid = gateway.verifyCheckoutSignature({
      razorpayOrderId: input.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
      razorpaySignature: input.razorpaySignature,
    });

    if (!signatureValid) {
      log.warn(
        { orderId: input.orderId, razorpayOrderId: input.razorpayOrderId },
        'Razorpay checkout signature verification failed',
      );
      throw new PaymentError('Invalid Razorpay payment signature');
    }

    // Never rely solely on client payload — confirm authoritative payment state from Razorpay API
    const remotePayment = await gateway.fetchPayment(input.razorpayPaymentId);
    if (remotePayment.order_id !== input.razorpayOrderId) {
      throw new PaymentError('Razorpay payment does not match the expected order');
    }
    if (remotePayment.status !== 'captured') {
      throw new ConflictError(
        `Payment is currently in "${remotePayment.status}" state and has not been captured yet`,
      );
    }

    const outcome = await prisma.$transaction((tx) =>
      this.markPaymentCapturedInTx(tx, {
        razorpayOrderId: input.razorpayOrderId,
        razorpayPaymentId: input.razorpayPaymentId,
        razorpaySignature: input.razorpaySignature,
        method: remotePayment.method,
        amountMinor: remotePayment.amount,
        providerEventId: `verify:${input.razorpayPaymentId}`,
        rawPayload: remotePayment,
      }),
    );

    if (!outcome.alreadyProcessed) {
      await invalidateProductCaches();
      for (const alert of outcome.lowStockAlerts) {
        await dispatchLowStockAlert(alert);
      }
      if (outcome.emailPayload) {
        await dispatchOrderEmail(outcome.emailPayload);
      }
      if (outcome.notification) {
        await dispatchOrderNotification({
          ...outcome.notification,
          title: `Payment confirmed for ${outcome.notification.orderNumber}`,
          message: 'Your payment has been received and your order is confirmed.',
          status: OrderStatus.CONFIRMED,
        });
      }
    }

    log.info(
      { paymentId: outcome.payment.id, orderId: input.orderId, status: outcome.payment.status },
      'Payment verified and captured',
    );

    return serializePayment(outcome.payment);
  }

  async handleWebhook(params: {
    rawBody: Buffer | undefined;
    signature: string | undefined;
    eventIdHeader: string | undefined;
  }): Promise<{ received: boolean; duplicate: boolean; eventType: string }> {
    if (!params.rawBody || params.rawBody.length === 0) {
      throw new BadRequestError('Webhook raw payload is missing');
    }
    if (!params.signature) {
      throw new PaymentError('Missing x-razorpay-signature header');
    }

    const rawString = params.rawBody.toString('utf8');
    const gateway = getRazorpayGateway();
    const isValid = gateway.verifyWebhookSignature(rawString, params.signature);

    if (!isValid) {
      log.warn('Invalid Razorpay webhook signature received');
      throw new PaymentError('Invalid webhook signature');
    }

    let parsed: RazorpayWebhookBody;
    try {
      parsed = JSON.parse(rawString) as RazorpayWebhookBody;
    } catch {
      throw new BadRequestError('Malformed JSON in webhook body');
    }

    const eventType = parsed.event ?? 'unknown';
    const paymentEntity = parsed.payload?.payment?.entity;
    const refundEntity = parsed.payload?.refund?.entity;
    const derivedEntityId =
      paymentEntity?.id ??
      refundEntity?.id ??
      crypto.createHash('sha256').update(rawString).digest('hex');
    const eventId =
      params.eventIdHeader ?? `${eventType}:${derivedEntityId}:${parsed.created_at ?? 0}`;

    const txOutcome = await prisma.$transaction(async (tx) => {
      const existingEvent = await tx.webhookEvent.findUnique({ where: { eventId } });
      if (existingEvent && existingEvent.status === WebhookEventStatus.PROCESSED) {
        return { duplicate: true, lowStockAlerts: [] as LowStockAlertPayload[] };
      }

      if (!existingEvent) {
        await tx.webhookEvent.create({
          data: {
            provider: PaymentProvider.RAZORPAY,
            eventId,
            eventType,
            payload: parsed as unknown as Prisma.InputJsonValue,
            status: WebhookEventStatus.RECEIVED,
          },
        });
      }

      let lowStockAlerts: LowStockAlertPayload[] = [];
      let emailPayload: OrderEmailPayload | undefined;
      let notification: { userId: string; orderId: string; orderNumber: string } | undefined;
      let touchedInventory = false;

      if (eventType === 'payment.captured' && paymentEntity?.order_id && paymentEntity.id) {
        const result = await this.markPaymentCapturedInTx(tx, {
          razorpayOrderId: paymentEntity.order_id,
          razorpayPaymentId: paymentEntity.id,
          method: paymentEntity.method,
          amountMinor: Number(paymentEntity.amount ?? 0),
          providerEventId: eventId,
          rawPayload: parsed,
        });
        lowStockAlerts = result.lowStockAlerts;
        emailPayload = result.emailPayload;
        notification = result.notification;
        touchedInventory = !result.alreadyProcessed;
      } else if (eventType === 'payment.failed' && paymentEntity?.order_id) {
        const lockedPayments = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "payments" WHERE "razorpayOrderId" = ${paymentEntity.order_id} FOR UPDATE
        `;
        const paymentRow = lockedPayments[0];
        if (paymentRow) {
          const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentRow.id } });
          if (payment.status === PaymentStatus.PENDING) {
            await tx.payment.update({
              where: { id: payment.id },
              data: {
                status: PaymentStatus.FAILED,
                razorpayPaymentId: paymentEntity.id ?? payment.razorpayPaymentId,
                failedAt: new Date(),
                failureReason: paymentEntity.error_description ?? 'Payment failed at gateway',
                transactions: {
                  create: {
                    eventType: 'PAYMENT_FAILED',
                    providerEventId: eventId,
                    status: 'failed',
                    amount: payment.amount,
                    currency: payment.currency,
                    rawPayload: parsed as unknown as Prisma.InputJsonValue,
                  },
                },
              },
            });

            const order = await tx.order.findUnique({ where: { id: payment.orderId } });
            if (order && order.paymentStatus !== PaymentStatus.SUCCESS) {
              await tx.order.update({
                where: { id: order.id },
                data: { paymentStatus: PaymentStatus.FAILED },
              });
              // Free reserved inventory immediately on payment failure so stock is never trapped
              const released = await inventoryService.releaseOrderReservations(
                tx,
                order.id,
                'Payment failed at Razorpay gateway',
                'RELEASED',
              );
              touchedInventory = released > 0;
            }
          }
        }
      } else if (
        (eventType === 'refund.processed' || eventType === 'refund.failed') &&
        refundEntity?.id
      ) {
        const refund = await tx.refund.findUnique({
          where: { razorpayRefundId: refundEntity.id },
        });
        if (refund) {
          const nextRefundStatus =
            eventType === 'refund.processed' ? RefundStatus.PROCESSED : RefundStatus.FAILED;
          await tx.refund.update({
            where: { id: refund.id },
            data: {
              status: nextRefundStatus,
              processedAt: eventType === 'refund.processed' ? new Date() : null,
              metadata: { ...refundEntity },
            },
          });

          const linkedRequests = await tx.refundRequest.findMany({
            where: { refundId: refund.id },
          });
          for (const reqRecord of linkedRequests) {
            const targetReqStatus =
              eventType === 'refund.processed'
                ? RefundRequestStatus.COMPLETED
                : RefundRequestStatus.FAILED;
            await tx.refundRequest.update({
              where: { id: reqRecord.id },
              data: {
                status: targetReqStatus,
                processedAt: eventType === 'refund.processed' ? new Date() : reqRecord.processedAt,
                failureReason:
                  eventType === 'refund.failed' ? 'Refund failed at Razorpay gateway' : null,
              },
            });
            await tx.refundRequestHistory.create({
              data: {
                refundRequestId: reqRecord.id,
                fromStatus: reqRecord.status,
                toStatus: targetReqStatus,
                actorRole: 'SYSTEM',
                note: `Synced from Razorpay webhook (${eventType})`,
              },
            });
          }
        }
      }

      await tx.webhookEvent.update({
        where: { eventId },
        data: {
          status: WebhookEventStatus.PROCESSED,
          processedAt: new Date(),
        },
      });

      return {
        duplicate: false,
        lowStockAlerts,
        emailPayload,
        notification,
        touchedInventory,
      };
    });

    if (!txOutcome.duplicate) {
      if (txOutcome.touchedInventory) {
        await invalidateProductCaches();
      }
      for (const alert of txOutcome.lowStockAlerts) {
        await dispatchLowStockAlert(alert);
      }
      if (txOutcome.emailPayload) {
        await dispatchOrderEmail(txOutcome.emailPayload);
      }
      if (txOutcome.notification) {
        await dispatchOrderNotification({
          ...txOutcome.notification,
          title: `Payment confirmed for ${txOutcome.notification.orderNumber}`,
          message: 'Your payment has been received and your order is confirmed.',
          status: OrderStatus.CONFIRMED,
        });
      }
    }

    log.info({ eventId, eventType, duplicate: txOutcome.duplicate }, 'Razorpay webhook processed');
    return { received: true, duplicate: txOutcome.duplicate, eventType };
  }

  async reconcilePayment(paymentId: string): Promise<PaymentView> {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: { refunds: true },
    });
    if (!payment) {
      throw new NotFoundError('Payment not found');
    }

    if (payment.status === PaymentStatus.SUCCESS) {
      return serializePayment(payment);
    }

    const gateway = getRazorpayGateway();
    const remotePayments = await gateway.fetchOrderPayments(payment.razorpayOrderId);
    const captured = remotePayments.find((p) => p.status === 'captured');

    if (!captured) {
      const latestFailed = remotePayments.find((p) => p.status === 'failed');
      if (latestFailed && payment.status === PaymentStatus.PENDING) {
        const updated = await prisma.payment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.FAILED,
            razorpayPaymentId: latestFailed.id,
            failedAt: new Date(),
            failureReason: latestFailed.error_description ?? 'Failed during reconciliation',
          },
          include: { refunds: true },
        });
        return serializePayment(updated);
      }
      return serializePayment(payment);
    }

    const outcome = await prisma.$transaction((tx) =>
      this.markPaymentCapturedInTx(tx, {
        razorpayOrderId: payment.razorpayOrderId,
        razorpayPaymentId: captured.id,
        method: captured.method,
        amountMinor: captured.amount,
        providerEventId: `reconcile:${captured.id}`,
        rawPayload: captured,
      }),
    );

    if (!outcome.alreadyProcessed) {
      await invalidateProductCaches();
    }

    return serializePayment(outcome.payment);
  }

  async createRefund(paymentId: string, input: RefundPaymentInput): Promise<PaymentView> {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        refunds: true,
        order: { include: { user: { select: { id: true, name: true, email: true } } } },
      },
    });
    if (!payment) {
      throw new NotFoundError('Payment not found');
    }
    if (
      payment.status !== PaymentStatus.SUCCESS &&
      payment.status !== PaymentStatus.PARTIALLY_REFUNDED
    ) {
      throw new ConflictError(`Cannot refund payment in "${payment.status}" status`);
    }
    if (!payment.razorpayPaymentId) {
      throw new ConflictError('Payment does not have a Razorpay payment ID');
    }

    const totalPaidMinor = toMinorUnits(payment.amount);
    const alreadyRefundedMinor = payment.refunds
      .filter((r) => r.status !== RefundStatus.FAILED)
      .reduce((sum, r) => sum + toMinorUnits(r.amount), 0);

    const remainingMinor = totalPaidMinor - alreadyRefundedMinor;
    if (remainingMinor <= 0) {
      throw new ConflictError('Payment has already been fully refunded');
    }

    const refundMinor = input.amount ? toMinorUnits(input.amount) : remainingMinor;
    if (refundMinor <= 0 || refundMinor > remainingMinor) {
      throw new BadRequestError(
        `Invalid refund amount. Maximum refundable amount is ${fromMinorUnits(remainingMinor)}`,
      );
    }

    const idempotencyKey = input.idempotencyKey ?? `ref_${payment.id.slice(0, 12)}_${Date.now()}`;

    const existingIdempotentRefund = await prisma.refund.findUnique({
      where: { idempotencyKey },
    });
    if (existingIdempotentRefund) {
      const refreshed = await prisma.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: { refunds: true },
      });
      return serializePayment(refreshed);
    }

    const gateway = getRazorpayGateway();
    const rpRefund = await gateway.createRefund({
      paymentId: payment.razorpayPaymentId,
      amountMinor: refundMinor,
      notes: {
        orderId: payment.orderId,
        reason: input.reason ?? 'Refund requested',
      },
      idempotencyKey,
    });

    const newTotalRefundedMinor = alreadyRefundedMinor + refundMinor;
    const isFullRefund = newTotalRefundedMinor >= totalPaidMinor;
    const nextPaymentStatus = isFullRefund
      ? PaymentStatus.REFUNDED
      : PaymentStatus.PARTIALLY_REFUNDED;

    const updatedPayment = await prisma.$transaction(async (tx) => {
      await tx.refund.create({
        data: {
          paymentId: payment.id,
          orderId: payment.orderId,
          razorpayRefundId: rpRefund.id,
          idempotencyKey,
          amount: fromMinorUnits(refundMinor),
          currency: payment.currency,
          reason: input.reason ?? null,
          status: rpRefund.status === 'processed' ? RefundStatus.PROCESSED : RefundStatus.PENDING,
          processedAt: rpRefund.status === 'processed' ? new Date() : null,
          metadata: { ...rpRefund },
        },
      });

      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: nextPaymentStatus,
          transactions: {
            create: {
              eventType: 'REFUND_INITIATED',
              providerEventId: `refund:${rpRefund.id}`,
              status: rpRefund.status,
              amount: fromMinorUnits(refundMinor),
              currency: payment.currency,
              rawPayload: rpRefund as unknown as Prisma.InputJsonValue,
            },
          },
        },
        include: { refunds: true },
      });

      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: nextPaymentStatus },
      });

      return updated;
    });

    await dispatchOrderEmail({
      type: 'refund-confirmation',
      orderId: payment.orderId,
      orderNumber: payment.order.orderNumber,
      to: payment.order.user.email,
      customerName: payment.order.user.name,
      refundAmount: fromMinorUnits(refundMinor),
      currency: payment.currency,
      reason: input.reason ?? null,
    });

    log.info(
      {
        paymentId: payment.id,
        razorpayRefundId: rpRefund.id,
        refundAmount: fromMinorUnits(refundMinor),
      },
      'Razorpay refund created',
    );

    return serializePayment(updatedPayment);
  }

  async getOrderPayments(
    orderId: string,
    actorUserId: string,
    role: UserRole,
  ): Promise<PaymentView[]> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, userId: true },
    });
    if (!order) {
      throw new NotFoundError('Order not found');
    }
    if (order.userId !== actorUserId && role !== ROLES.ADMIN) {
      throw new ForbiddenError('You do not have permission to view these payments');
    }

    const payments = await prisma.payment.findMany({
      where: { orderId },
      include: { refunds: true },
      orderBy: { createdAt: 'desc' },
    });

    return payments.map(serializePayment);
  }

  async listPayments(query: ListPaymentsQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
    };

    const [payments, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        include: { refunds: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.payment.count({ where }),
    ]);

    return {
      payments: payments.map(serializePayment),
      total,
    };
  }
}

export const paymentsService = new PaymentsService();
