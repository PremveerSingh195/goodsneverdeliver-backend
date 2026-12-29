import { env } from '../config/env.js';
import { createModuleLogger } from './logger.js';

const log = createModuleLogger('email-dispatcher');

export type AuthEmailJob =
  | { type: 'welcome'; to: string; name: string; userId: string }
  | { type: 'verification'; to: string; name: string; url: string; token: string }
  | { type: 'password-reset'; to: string; name: string; url: string; token: string };

type AuthEmailHandler = (job: AuthEmailJob) => Promise<void>;

let registeredHandler: AuthEmailHandler | null = null;

/**
 * Registers the BullMQ email queue producer (wired in Phase 7) without introducing
 * circular imports between Better Auth configuration and background job queues.
 */
export function registerAuthEmailHandler(handler: AuthEmailHandler): void {
  registeredHandler = handler;
}

export async function dispatchAuthEmail(job: AuthEmailJob): Promise<void> {
  if (registeredHandler) {
    await registeredHandler(job);
    return;
  }

  // Fallback before BullMQ workers are wired or in isolated tests.
  // Log action URLs only outside production so local flows remain testable without SMTP/Resend.
  if (!env.IS_PRODUCTION && (job.type === 'verification' || job.type === 'password-reset')) {
    log.info(
      {
        type: job.type,
        to: job.to,
        actionUrl: job.url,
      },
      `[DEV AUTH EMAIL] ${job.type} link generated for ${job.to}: ${job.url}`,
    );
    return;
  }

  log.info(
    {
      type: job.type,
      to: job.to,
    },
    'Auth email queued (in-memory log fallback)',
  );
}
