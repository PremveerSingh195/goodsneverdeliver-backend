import type { Request, Response } from 'express';
import {
  getValidatedBody,
  getValidatedParams,
  getValidatedQuery,
} from '../../middleware/validate.middleware.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../utils/response.js';
import type {
  CreatePaymentOrderInput,
  ListPaymentsQuery,
  RefundPaymentInput,
  VerifyPaymentInput,
} from './payments.schema.js';
import { paymentsService } from './payments.service.js';

export class PaymentsController {
  createOrder = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<CreatePaymentOrderInput>(req);
    const payload = await paymentsService.createRazorpayOrder(
      req.user!.id,
      req.user!.role,
      body.orderId,
    );
    sendCreated(res, 'Razorpay payment order created successfully', payload);
  };

  verify = async (req: Request, res: Response): Promise<void> => {
    const body = getValidatedBody<VerifyPaymentInput>(req);
    const payment = await paymentsService.verifyPayment(req.user!.id, req.user!.role, body);
    sendSuccess(res, {
      message: 'Payment verified successfully',
      data: payment,
    });
  };

  webhook = async (req: Request, res: Response): Promise<void> => {
    const result = await paymentsService.handleWebhook({
      rawBody: req.rawBody,
      signature: req.header('x-razorpay-signature'),
      eventIdHeader: req.header('x-razorpay-event-id'),
    });
    sendSuccess(res, {
      message: result.duplicate
        ? 'Duplicate webhook event ignored'
        : 'Webhook processed successfully',
      data: result,
    });
  };

  reconcile = async (req: Request, res: Response): Promise<void> => {
    const { paymentId } = getValidatedParams<{ paymentId: string }>(req);
    const payment = await paymentsService.reconcilePayment(paymentId);
    sendSuccess(res, {
      message: 'Payment reconciliation completed',
      data: payment,
    });
  };

  refund = async (req: Request, res: Response): Promise<void> => {
    const { paymentId } = getValidatedParams<{ paymentId: string }>(req);
    const body = getValidatedBody<RefundPaymentInput>(req);
    const payment = await paymentsService.createRefund(paymentId, body);
    sendSuccess(res, {
      message: 'Refund processed successfully',
      data: payment,
    });
  };

  getByOrder = async (req: Request, res: Response): Promise<void> => {
    const { orderId } = getValidatedParams<{ orderId: string }>(req);
    const payments = await paymentsService.getOrderPayments(orderId, req.user!.id, req.user!.role);
    sendSuccess(res, {
      message: 'Order payments fetched successfully',
      data: payments,
    });
  };

  adminList = async (req: Request, res: Response): Promise<void> => {
    const query = getValidatedQuery<ListPaymentsQuery>(req);
    const { payments, total } = await paymentsService.listPayments(query);
    sendPaginated(res, 'Payments fetched successfully', payments, {
      page: query.page,
      limit: query.limit,
      total,
    });
  };
}

export const paymentsController = new PaymentsController();
