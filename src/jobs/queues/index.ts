import { type JobsOptions, Queue } from 'bullmq';
import { QUEUE_NAMES } from '../../constants/index.js';
import { createModuleLogger } from '../../lib/logger.js';
import { createBullMQConnectionOptions } from '../../lib/redis.js';

const log = createModuleLogger('bullmq-queues');

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: {
    count: 500,
    age: 24 * 60 * 60,
  },
  removeOnFail: {
    count: 1000,
    age: 7 * 24 * 60 * 60,
  },
};

interface QueueRegistry {
  emailQueue?: Queue;
  notificationQueue?: Queue;
  inventoryQueue?: Queue;
  cartQueue?: Queue;
}

const registry: QueueRegistry = {};

function createQueue(name: string): Queue {
  const queue = new Queue(name, {
    connection: createBullMQConnectionOptions(),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  queue.on('error', (err) => {
    log.warn({ queue: name, err: err.message }, 'BullMQ queue error');
  });

  return queue;
}

export function getEmailQueue(): Queue {
  if (!registry.emailQueue) {
    registry.emailQueue = createQueue(QUEUE_NAMES.EMAIL);
  }
  return registry.emailQueue;
}

export function getNotificationQueue(): Queue {
  if (!registry.notificationQueue) {
    registry.notificationQueue = createQueue(QUEUE_NAMES.NOTIFICATION);
  }
  return registry.notificationQueue;
}

export function getInventoryQueue(): Queue {
  if (!registry.inventoryQueue) {
    registry.inventoryQueue = createQueue(QUEUE_NAMES.INVENTORY);
  }
  return registry.inventoryQueue;
}

export function getCartQueue(): Queue {
  if (!registry.cartQueue) {
    registry.cartQueue = createQueue(QUEUE_NAMES.CART);
  }
  return registry.cartQueue;
}

export async function closeQueues(): Promise<void> {
  const queues = [
    registry.emailQueue,
    registry.notificationQueue,
    registry.inventoryQueue,
    registry.cartQueue,
  ].filter((q): q is Queue => Boolean(q));

  await Promise.allSettled(queues.map((q) => q.close()));
  registry.emailQueue = undefined;
  registry.notificationQueue = undefined;
  registry.inventoryQueue = undefined;
  registry.cartQueue = undefined;
}
