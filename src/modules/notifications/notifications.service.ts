import { ROLES, type UserRole } from '../../constants/index.js';
import type { NotificationType, Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { NotFoundError } from '../../utils/errors.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import type { ListNotificationsQuery } from './notifications.schema.js';

export class NotificationsService {
  async createNotification(params: {
    userId?: string;
    targetRole?: UserRole;
    type: NotificationType;
    title: string;
    message: string;
    metadata?: Record<string, unknown>;
  }) {
    return prisma.notification.create({
      data: {
        userId: params.userId ?? null,
        targetRole: params.targetRole ?? null,
        type: params.type,
        title: params.title,
        message: params.message,
        metadata: (params.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async listForUser(userId: string, role: UserRole, query: ListNotificationsQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.limit);

    const where: Prisma.NotificationWhereInput = {
      ...(role === ROLES.ADMIN ? { OR: [{ userId }, { targetRole: ROLES.ADMIN }] } : { userId }),
      ...(query.unreadOnly ? { isRead: false } : {}),
    };

    const [notifications, total] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.notification.count({ where }),
    ]);

    return { notifications, total };
  }

  async markRead(notificationId: string, userId: string, role: UserRole) {
    const existing = await prisma.notification.findFirst({
      where: {
        id: notificationId,
        ...(role === ROLES.ADMIN ? { OR: [{ userId }, { targetRole: ROLES.ADMIN }] } : { userId }),
      },
    });
    if (!existing) {
      throw new NotFoundError('Notification not found');
    }

    return prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markAllRead(userId: string, role: UserRole) {
    const result = await prisma.notification.updateMany({
      where: {
        isRead: false,
        ...(role === ROLES.ADMIN ? { OR: [{ userId }, { targetRole: ROLES.ADMIN }] } : { userId }),
      },
      data: { isRead: true, readAt: new Date() },
    });
    return { updatedCount: result.count };
  }
}

export const notificationsService = new NotificationsService();
