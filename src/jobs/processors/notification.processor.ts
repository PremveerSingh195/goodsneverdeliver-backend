import type { Job } from 'bullmq';
import { ROLES } from '../../constants/index.js';
import { NotificationType } from '../../generated/prisma/client.js';
import type { LowStockAlertPayload, OrderNotificationPayload } from '../../lib/job-dispatcher.js';
import { prisma } from '../../lib/prisma.js';
import { notificationsService } from '../../modules/notifications/notifications.service.js';

export type NotificationQueuePayload =
  | { kind: 'low-stock'; payload: LowStockAlertPayload }
  | { kind: 'order-status'; payload: OrderNotificationPayload };

export async function processNotificationJob(job: Job<NotificationQueuePayload>): Promise<void> {
  if (job.data.kind === 'low-stock') {
    const alert = job.data.payload;

    // Deduplicate unread low-stock notifications for the same SKU
    const existingUnread = await prisma.notification.findFirst({
      where: {
        targetRole: ROLES.ADMIN,
        type: NotificationType.LOW_STOCK,
        isRead: false,
        title: { contains: alert.sku },
      },
    });
    if (existingUnread) {
      return;
    }

    await notificationsService.createNotification({
      targetRole: ROLES.ADMIN,
      type: NotificationType.LOW_STOCK,
      title: `Low Stock Alert: ${alert.sku}`,
      message: `${alert.name} has only ${alert.availableStock} unit(s) available (threshold: ${alert.threshold}).`,
      metadata: { ...alert },
    });
    return;
  }

  if (job.data.kind === 'order-status') {
    const orderEvent = job.data.payload;
    await notificationsService.createNotification({
      userId: orderEvent.userId,
      type: NotificationType.ORDER_UPDATE,
      title: orderEvent.title,
      message: orderEvent.message,
      metadata: {
        orderId: orderEvent.orderId,
        orderNumber: orderEvent.orderNumber,
        status: orderEvent.status,
      },
    });
  }
}
