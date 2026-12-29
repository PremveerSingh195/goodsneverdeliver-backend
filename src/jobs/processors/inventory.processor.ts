import type { Job } from 'bullmq';
import { inventoryService } from '../../modules/inventory/inventory.service.js';

export interface InventoryJobPayload {
  task: 'release-expired-reservations';
}

export async function processInventoryJob(job: Job<InventoryJobPayload>): Promise<{
  releasedReservations: number;
  cancelledOrders: number;
}> {
  if (job.data.task === 'release-expired-reservations') {
    return inventoryService.releaseExpiredReservations();
  }
  return { releasedReservations: 0, cancelledOrders: 0 };
}
