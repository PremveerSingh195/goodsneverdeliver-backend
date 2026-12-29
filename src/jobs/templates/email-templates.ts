export interface RenderedEmailTemplate {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapLayout(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>${escapeHtml(title)}</title></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; margin: 0; padding: 24px; color: #0f172a;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 10px; border: 1px solid #e2e8f0; padding: 32px;">
    <h2 style="margin-top: 0; color: #0f172a;">${escapeHtml(title)}</h2>
    ${bodyHtml}
    <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 28px 0 16px;" />
    <p style="font-size: 12px; color: #64748b; margin: 0;">GoodsNeverDeliver — Automated Notification</p>
  </div>
</body>
</html>`;
}

export function renderWelcomeEmail(params: { name: string }): RenderedEmailTemplate {
  const safeName = escapeHtml(params.name);
  return {
    subject: 'Welcome to GoodsNeverDeliver!',
    html: wrapLayout(
      'Welcome to GoodsNeverDeliver',
      `<p>Hi ${safeName},</p>
       <p>Thanks for creating an account with us. Verify your email address to unlock checkout, order tracking, and saved addresses.</p>`,
    ),
    text: `Hi ${params.name}, welcome to GoodsNeverDeliver! Please verify your email address to complete setup.`,
  };
}

export function renderVerificationEmail(params: {
  name: string;
  url: string;
}): RenderedEmailTemplate {
  const safeName = escapeHtml(params.name);
  const safeUrl = escapeHtml(params.url);
  return {
    subject: 'Verify your email address',
    html: wrapLayout(
      'Verify Your Email',
      `<p>Hi ${safeName},</p>
       <p>Click the button below to verify your email address:</p>
       <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Verify Email</a></p>
       <p style="font-size:13px;color:#475569;">If the button doesn't work, copy this link: ${safeUrl}</p>`,
    ),
    text: `Hi ${params.name}, verify your email by visiting: ${params.url}`,
  };
}

export function renderPasswordResetEmail(params: {
  name: string;
  url: string;
}): RenderedEmailTemplate {
  const safeName = escapeHtml(params.name);
  const safeUrl = escapeHtml(params.url);
  return {
    subject: 'Reset your password',
    html: wrapLayout(
      'Password Reset Request',
      `<p>Hi ${safeName},</p>
       <p>We received a request to reset your password. This link expires in 1 hour.</p>
       <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Reset Password</a></p>
       <p style="font-size:13px;color:#475569;">If you did not request this, you can safely ignore this email.</p>`,
    ),
    text: `Hi ${params.name}, reset your password using this link (valid for 1 hour): ${params.url}`,
  };
}

export function renderOrderConfirmationEmail(params: {
  customerName: string;
  orderNumber: string;
  totalAmount: number;
  currency: string;
}): RenderedEmailTemplate {
  return {
    subject: `Order Confirmed: ${params.orderNumber}`,
    html: wrapLayout(
      `Order ${params.orderNumber} Received`,
      `<p>Hi ${escapeHtml(params.customerName)},</p>
       <p>Thank you for your order <strong>${escapeHtml(params.orderNumber)}</strong>.</p>
       <p>Order Total: <strong>${escapeHtml(params.currency)} ${params.totalAmount.toFixed(2)}</strong></p>
       <p>We have reserved your items and will confirm once payment is processed.</p>`,
    ),
    text: `Hi ${params.customerName}, your order ${params.orderNumber} for ${params.currency} ${params.totalAmount.toFixed(2)} has been received.`,
  };
}

export function renderPaymentConfirmationEmail(params: {
  customerName: string;
  orderNumber: string;
  totalAmount: number;
  currency: string;
}): RenderedEmailTemplate {
  return {
    subject: `Payment Received for Order ${params.orderNumber}`,
    html: wrapLayout(
      'Payment Confirmed',
      `<p>Hi ${escapeHtml(params.customerName)},</p>
       <p>Your payment of <strong>${escapeHtml(params.currency)} ${params.totalAmount.toFixed(2)}</strong> for order <strong>${escapeHtml(params.orderNumber)}</strong> is confirmed.</p>
       <p>Your order is now queued for fulfillment.</p>`,
    ),
    text: `Hi ${params.customerName}, we confirmed your payment of ${params.currency} ${params.totalAmount.toFixed(2)} for order ${params.orderNumber}.`,
  };
}

export function renderShippingNotificationEmail(params: {
  customerName: string;
  orderNumber: string;
  trackingNumber?: string | null;
  carrier?: string | null;
}): RenderedEmailTemplate {
  const trackingLine = params.trackingNumber
    ? `<p>Carrier: <strong>${escapeHtml(params.carrier ?? 'Courier')}</strong> | Tracking ID: <strong>${escapeHtml(params.trackingNumber)}</strong></p>`
    : '<p>Tracking information will be updated shortly.</p>';

  return {
    subject: `Your Order ${params.orderNumber} Has Shipped`,
    html: wrapLayout(
      'Order Shipped',
      `<p>Hi ${escapeHtml(params.customerName)},</p>
       <p>Great news! Order <strong>${escapeHtml(params.orderNumber)}</strong> is on its way.</p>
       ${trackingLine}`,
    ),
    text: `Hi ${params.customerName}, your order ${params.orderNumber} has shipped.${params.trackingNumber ? ` Tracking: ${params.trackingNumber}` : ''}`,
  };
}

export function renderDeliveryConfirmationEmail(params: {
  customerName: string;
  orderNumber: string;
}): RenderedEmailTemplate {
  return {
    subject: `Order ${params.orderNumber} Delivered`,
    html: wrapLayout(
      'Order Delivered',
      `<p>Hi ${escapeHtml(params.customerName)},</p>
       <p>Your order <strong>${escapeHtml(params.orderNumber)}</strong> has been delivered. Enjoy your purchase!</p>`,
    ),
    text: `Hi ${params.customerName}, your order ${params.orderNumber} has been delivered.`,
  };
}

export function renderCancellationConfirmationEmail(params: {
  customerName: string;
  orderNumber: string;
  reason?: string | null;
}): RenderedEmailTemplate {
  return {
    subject: `Order ${params.orderNumber} Cancelled`,
    html: wrapLayout(
      'Order Cancelled',
      `<p>Hi ${escapeHtml(params.customerName)},</p>
       <p>Order <strong>${escapeHtml(params.orderNumber)}</strong> has been cancelled.</p>
       ${params.reason ? `<p>Reason: ${escapeHtml(params.reason)}</p>` : ''}`,
    ),
    text: `Hi ${params.customerName}, your order ${params.orderNumber} has been cancelled.${params.reason ? ` Reason: ${params.reason}` : ''}`,
  };
}

export function renderRefundConfirmationEmail(params: {
  customerName: string;
  orderNumber: string;
  refundAmount: number;
  currency: string;
  reason?: string | null;
}): RenderedEmailTemplate {
  return {
    subject: `Refund Initiated for Order ${params.orderNumber}`,
    html: wrapLayout(
      'Refund Confirmation',
      `<p>Hi ${escapeHtml(params.customerName)},</p>
       <p>A refund of <strong>${escapeHtml(params.currency)} ${params.refundAmount.toFixed(2)}</strong> has been processed for order <strong>${escapeHtml(params.orderNumber)}</strong>.</p>
       ${params.reason ? `<p>Note: ${escapeHtml(params.reason)}</p>` : ''}`,
    ),
    text: `Hi ${params.customerName}, a refund of ${params.currency} ${params.refundAmount.toFixed(2)} has been initiated for order ${params.orderNumber}.`,
  };
}

export function renderAbandonedCartEmail(params: {
  customerName: string;
  itemCount: number;
  frontendUrl: string;
}): RenderedEmailTemplate {
  const safeUrl = escapeHtml(`${params.frontendUrl}/cart`);
  return {
    subject: 'You left items in your cart',
    html: wrapLayout(
      'Complete Your Checkout',
      `<p>Hi ${escapeHtml(params.customerName)},</p>
       <p>You still have <strong>${params.itemCount}</strong> item(s) waiting in your cart.</p>
       <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Return to Cart</a></p>`,
    ),
    text: `Hi ${params.customerName}, you still have ${params.itemCount} item(s) in your cart at ${params.frontendUrl}/cart.`,
  };
}
