import { env } from '../config/env.js';
import { type AuthEmailJob, registerAuthEmailHandler } from '../lib/email-dispatcher.js';
import { registerDomainJobProducers } from '../lib/job-dispatcher.js';
import { createModuleLogger } from '../lib/logger.js';
import { isRedisAvailable } from '../lib/redis.js';
import { sha256Hex } from '../utils/crypto.js';
import { getCartQueue, getEmailQueue, getNotificationQueue } from './queues/index.js';

const log = createModuleLogger('job-producers');

function buildEmailJobId(job: AuthEmailJob): string {
  switch (job.type) {
    case 'welcome':
      return `email-welcome-${job.userId}`;
    case 'verification':
      return `email-verify-${sha256Hex(job.token).slice(0, 24)}`;
    case 'password-reset':
      return `email-reset-${sha256Hex(job.token).slice(0, 24)}`;
  }
}

export function registerAllJobProducers(): void {
  registerAuthEmailHandler(async (job) => {
    if (!isRedisAvailable()) {
      if (!env.IS_PRODUCTION && (job.type === 'verification' || job.type === 'password-reset')) {
        log.info(
          { type: job.type, to: job.to, actionUrl: job.url },
          `[DEV AUTH EMAIL] Redis unavailable — ${job.type} link for ${job.to}: ${job.url}`,
        );
        return;
      }
      log.warn(
        { type: job.type, to: job.to },
        'Redis unavailable; skipping BullMQ auth email enqueue',
      );
      return;
    }
    const queue = getEmailQueue();
    await queue.add(job.type, job, { jobId: buildEmailJobId(job) });
  });

  registerDomainJobProducers({
    enqueueLowStockAlert: async (payload) => {
      if (!isRedisAvailable()) {
        log.warn({ sku: payload.sku }, 'Redis unavailable; skipping low-stock alert enqueue');
        return;
      }
      const dayBucket = new Date().toISOString().slice(0, 10);
      const queue = getNotificationQueue();
      await queue.add(
        'low-stock',
        { kind: 'low-stock', payload },
        { jobId: `low-stock-${payload.sku}-${dayBucket}` },
      );
    },

    enqueueOrderEmail: async (payload) => {
      if (!isRedisAvailable()) {
        log.warn(
          { type: payload.type, orderNumber: payload.orderNumber },
          'Redis unavailable; skipping order email enqueue',
        );
        return;
      }
      const queue = getEmailQueue();
      await queue.add(payload.type, payload, {
        jobId: `${payload.type}-${payload.orderId}`,
      });
    },

    enqueueOrderNotification: async (payload) => {
      if (!isRedisAvailable()) {
        return;
      }
      const queue = getNotificationQueue();
      await queue.add(
        'order-status',
        { kind: 'order-status', payload },
        { jobId: `order-notif-${payload.orderId}-${payload.status}` },
      );
    },

    scheduleAbandonedCartReminder: async (cartId, updatedAtIso) => {
      if (!isRedisAvailable()) {
        return;
      }
      const delayMs = env.ABANDONED_CART_REMINDER_DELAY_MINUTES * 60 * 1000;
      const queue = getCartQueue();
      await queue.add(
        'abandoned-cart-reminder',
        { cartId, expectedUpdatedAt: updatedAtIso },
        {
          delay: delayMs,
          jobId: `abandoned-cart-${cartId}-${sha256Hex(updatedAtIso).slice(0, 16)}`,
        },
      );
    },
  });

  log.info('BullMQ job producers registered');
}
