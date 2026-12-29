import { Worker } from 'bullmq';
import { QUEUE_NAMES } from '../../constants/index.js';
import { createModuleLogger } from '../../lib/logger.js';
import { createBullMQConnectionOptions } from '../../lib/redis.js';
import {
  type AbandonedCartJobPayload,
  processAbandonedCartJob,
} from '../processors/cart.processor.js';
import { type EmailQueuePayload, processEmailJob } from '../processors/email.processor.js';
import {
  type InventoryJobPayload,
  processInventoryJob,
} from '../processors/inventory.processor.js';
import {
  type NotificationQueuePayload,
  processNotificationJob,
} from '../processors/notification.processor.js';
import { closeQueues, getInventoryQueue } from '../queues/index.js';

const log = createModuleLogger('bullmq-workers');

const activeWorkers: Worker[] = [];

function attachWorkerLogs(worker: Worker, queueName: string): void {
  worker.on('completed', (job) => {
    log.debug({ queue: queueName, jobId: job.id, name: job.name }, 'Background job completed');
  });

  worker.on('failed', (job, err) => {
    log.error(
      {
        queue: queueName,
        jobId: job?.id,
        name: job?.name,
        attemptsMade: job?.attemptsMade,
        err: err.message,
      },
      'Background job failed',
    );
  });

  worker.on('error', (err) => {
    log.error({ queue: queueName, err: err.message }, 'BullMQ worker error');
  });
}

export async function startWorkers(): Promise<void> {
  if (activeWorkers.length > 0) {
    return;
  }

  const connection = createBullMQConnectionOptions();

  const emailWorker = new Worker<EmailQueuePayload>(QUEUE_NAMES.EMAIL, processEmailJob, {
    connection,
    concurrency: 5,
  });
  attachWorkerLogs(emailWorker, QUEUE_NAMES.EMAIL);

  const notificationWorker = new Worker<NotificationQueuePayload>(
    QUEUE_NAMES.NOTIFICATION,
    processNotificationJob,
    {
      connection,
      concurrency: 5,
    },
  );
  attachWorkerLogs(notificationWorker, QUEUE_NAMES.NOTIFICATION);

  const inventoryWorker = new Worker<InventoryJobPayload>(
    QUEUE_NAMES.INVENTORY,
    processInventoryJob,
    {
      connection,
      concurrency: 2,
    },
  );
  attachWorkerLogs(inventoryWorker, QUEUE_NAMES.INVENTORY);

  const cartWorker = new Worker<AbandonedCartJobPayload>(
    QUEUE_NAMES.CART,
    processAbandonedCartJob,
    {
      connection,
      concurrency: 3,
    },
  );
  attachWorkerLogs(cartWorker, QUEUE_NAMES.CART);

  activeWorkers.push(emailWorker, notificationWorker, inventoryWorker, cartWorker);

  // Schedule recurring expired reservation sweep every 60 seconds
  const inventoryQueue = getInventoryQueue();
  await inventoryQueue.upsertJobScheduler(
    'expired-reservations-cleanup',
    { every: 60_000 },
    {
      name: 'release-expired-reservations',
      data: { task: 'release-expired-reservations' },
    },
  );

  log.info({ workerCount: activeWorkers.length }, 'BullMQ background workers started');
}

export async function stopWorkers(): Promise<void> {
  await Promise.allSettled(activeWorkers.map((w) => w.close()));
  activeWorkers.length = 0;
  await closeQueues();
  log.info('BullMQ workers and queues closed');
}
