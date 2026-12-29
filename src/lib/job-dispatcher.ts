import { createModuleLogger } from './logger.js';

const log = createModuleLogger('job-dispatcher');

export interface LowStockAlertPayload {
  productId: string;
  variantId?: string | null;
  sku: string;
  name: string;
  availableStock: number;
  threshold: number;
}

export interface OrderEmailPayload {
  type:
    | 'order-confirmation'
    | 'payment-confirmation'
    | 'shipping-notification'
    | 'delivery-confirmation'
    | 'cancellation-confirmation'
    | 'refund-confirmation';
  orderId: string;
  orderNumber: string;
  to: string;
  customerName: string;
  totalAmount?: number;
  currency?: string;
  trackingNumber?: string | null;
  carrier?: string | null;
  refundAmount?: number;
  reason?: string | null;
}

export interface OrderNotificationPayload {
  userId: string;
  orderId: string;
  orderNumber: string;
  title: string;
  message: string;
  status: string;
}

export interface DomainJobProducers {
  enqueueLowStockAlert?: (payload: LowStockAlertPayload) => Promise<void>;
  enqueueOrderEmail?: (payload: OrderEmailPayload) => Promise<void>;
  enqueueOrderNotification?: (payload: OrderNotificationPayload) => Promise<void>;
  scheduleAbandonedCartReminder?: (cartId: string, updatedAtIso: string) => Promise<void>;
}

const producers: DomainJobProducers = {};

export function registerDomainJobProducers(next: DomainJobProducers): void {
  Object.assign(producers, next);
}

export async function dispatchLowStockAlert(payload: LowStockAlertPayload): Promise<void> {
  if (producers.enqueueLowStockAlert) {
    await producers.enqueueLowStockAlert(payload);
    return;
  }
  log.warn(payload, 'Low stock threshold reached (queued fallback)');
}

export async function dispatchOrderEmail(payload: OrderEmailPayload): Promise<void> {
  if (producers.enqueueOrderEmail) {
    await producers.enqueueOrderEmail(payload);
    return;
  }
  log.info({ type: payload.type, orderNumber: payload.orderNumber }, 'Order email fallback log');
}

export async function dispatchOrderNotification(payload: OrderNotificationPayload): Promise<void> {
  if (producers.enqueueOrderNotification) {
    await producers.enqueueOrderNotification(payload);
    return;
  }
  log.info(
    { orderNumber: payload.orderNumber, status: payload.status },
    'Order notification fallback log',
  );
}

export async function dispatchAbandonedCartSchedule(
  cartId: string,
  updatedAtIso: string,
): Promise<void> {
  if (producers.scheduleAbandonedCartReminder) {
    await producers.scheduleAbandonedCartReminder(cartId, updatedAtIso);
    return;
  }
  log.debug({ cartId }, 'Abandoned cart schedule skipped (worker producer not registered)');
}
