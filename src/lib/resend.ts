import { Resend } from 'resend';
import { env } from '../config/env.js';
import { EmailDeliveryStatus } from '../generated/prisma/client.js';
import { ExternalServiceError } from '../utils/errors.js';
import { createModuleLogger } from './logger.js';
import { prisma } from './prisma.js';

const log = createModuleLogger('resend');

export interface SendEmailInput {
  to: string;
  template: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

export interface EmailSenderAdapter {
  send(input: {
    from: string;
    to: string;
    subject: string;
    html: string;
    text: string;
    idempotencyKey: string;
  }): Promise<{ messageId: string }>;
}

let cachedResendClient: Resend | null = null;

function getResendClient(): Resend {
  if (!cachedResendClient) {
    cachedResendClient = new Resend(env.RESEND_API_KEY);
  }
  return cachedResendClient;
}

const defaultAdapter: EmailSenderAdapter = {
  async send(input) {
    if (!env.RESEND_ENABLED) {
      log.info(
        {
          to: input.to,
          subject: input.subject,
          idempotencyKey: input.idempotencyKey,
          ...(!env.IS_PRODUCTION ? { bodyPreview: input.text } : {}),
        },
        'Resend not configured; email recorded in dry-run log mode',
      );
      return { messageId: `dryrun_${input.idempotencyKey}` };
    }

    const resend = getResendClient();
    const { data, error } = await resend.emails.send(
      {
        from: input.from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      },
      {
        idempotencyKey: input.idempotencyKey.slice(0, 250),
      },
    );

    if (error) {
      throw new ExternalServiceError(`Resend API error: ${error.message}`, error);
    }

    return { messageId: data?.id ?? `resend_${Date.now()}` };
  },
};

let activeAdapter: EmailSenderAdapter = defaultAdapter;

export function setEmailSenderAdapter(adapter: EmailSenderAdapter): void {
  activeAdapter = adapter;
}

export function resetEmailSenderAdapter(): void {
  activeAdapter = defaultAdapter;
}

/**
 * Sends a transactional email safely with DB-backed idempotency (`EmailLog`) and Resend
 * idempotency keys so retries never duplicate customer notifications.
 */
export async function sendTransactionalEmail(input: SendEmailInput): Promise<{
  skippedDuplicate: boolean;
  messageId?: string;
}> {
  const existing = await prisma.emailLog.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });

  if (existing && existing.status === EmailDeliveryStatus.SENT) {
    log.debug({ idempotencyKey: input.idempotencyKey }, 'Skipping duplicate already-sent email');
    return {
      skippedDuplicate: true,
      messageId: existing.providerMessageId ?? undefined,
    };
  }

  const emailLog =
    existing ??
    (await prisma.emailLog.create({
      data: {
        recipient: input.to,
        template: input.template,
        subject: input.subject,
        idempotencyKey: input.idempotencyKey,
        status: EmailDeliveryStatus.QUEUED,
      },
    }));

  try {
    const result = await activeAdapter.send({
      from: env.EMAIL_FROM,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      idempotencyKey: input.idempotencyKey,
    });

    await prisma.emailLog.update({
      where: { id: emailLog.id },
      data: {
        status: EmailDeliveryStatus.SENT,
        providerMessageId: result.messageId,
        sentAt: new Date(),
        attempts: { increment: 1 },
        errorMessage: null,
      },
    });

    log.info(
      {
        emailLogId: emailLog.id,
        template: input.template,
        to: input.to,
        messageId: result.messageId,
      },
      'Transactional email delivered',
    );

    return { skippedDuplicate: false, messageId: result.messageId };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Unknown email delivery error';
    await prisma.emailLog.update({
      where: { id: emailLog.id },
      data: {
        status: EmailDeliveryStatus.FAILED,
        errorMessage,
        attempts: { increment: 1 },
      },
    });

    log.error(
      {
        emailLogId: emailLog.id,
        template: input.template,
        to: input.to,
        errorMessage,
      },
      'Transactional email delivery failed',
    );
    throw err;
  }
}
