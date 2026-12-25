import { createHmac, randomBytes } from 'node:crypto';
import { AppError } from './types.js';

export type PaymentMethod = 'upi' | 'card' | 'wallet' | 'cod';
export type PaymentStatus = 'PENDING' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';

export interface PaymentIntent {
  id: string;
  user_id: string;
  confirmation_id: string;
  amount: number;
  currency: 'INR';
  status: PaymentStatus;
  method: PaymentMethod | null;
  reference: string | null;
  signature: string | null;
  failure_reason: string | null;
  refund_id: string | null;
  order_id: string | null;
  created_at: string;
  updated_at: string;
}

const DEMO_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'twg_pay_demo_hmac_secret';

function signReceipt(intentId: string, confirmationId: string, amount: number, status: PaymentStatus): string {
  return createHmac('sha256', DEMO_SECRET)
    .update(`${intentId}|${confirmationId}|${amount}|${status}`)
    .digest('hex');
}

export class DemoPaymentEngine {
  private readonly intents = new Map<string, PaymentIntent>();

  createIntent(userId: string, confirmationId: string, amount: number): PaymentIntent {
    const id = `pay_${randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const intent: PaymentIntent = {
      id,
      user_id: userId,
      confirmation_id: confirmationId,
      amount: Math.round(amount),
      currency: 'INR',
      status: 'PENDING',
      method: null,
      reference: null,
      signature: null,
      failure_reason: null,
      refund_id: null,
      order_id: null,
      created_at: now,
      updated_at: now,
    };
    this.intents.set(id, intent);
    return intent;
  }

  getIntent(userId: string, intentId: string): PaymentIntent {
    const intent = this.intents.get(intentId);
    if (!intent || intent.user_id !== userId) {
      throw new AppError({ status: 404, code: 'PAYMENT_NOT_FOUND', message: `Payment intent ${intentId} not found.` });
    }
    return intent;
  }

  confirmIntent(
    userId: string,
    intentId: string,
    input: {
      method: PaymentMethod;
      upi_id?: string;
      otp?: string;
      card_last4?: string;
    },
  ): PaymentIntent {
    const intent = this.getIntent(userId, intentId);
    if (intent.status === 'CAPTURED') return intent;
    if (intent.status === 'REFUNDED') {
      throw new AppError({ status: 409, code: 'PAYMENT_REFUNDED', message: 'This payment was already refunded.' });
    }

    const now = new Date().toISOString();
    intent.method = input.method;
    intent.updated_at = now;

    // Deterministic demo rules so judges can test both success & failure paths
    if (input.method === 'upi') {
      const vpa = (input.upi_id ?? '').trim().toLowerCase();
      if (vpa.includes('fail') || vpa.includes('decline')) {
        intent.status = 'FAILED';
        intent.failure_reason = 'UPI collect request declined by demo bank (INSUFFICIENT_FUNDS).';
        intent.signature = signReceipt(intent.id, intent.confirmation_id, intent.amount, intent.status);
        return intent;
      }
      intent.reference = `UPI/${randomBytes(4).toString('hex').toUpperCase()}`;
    } else if (input.method === 'card') {
      const otp = (input.otp ?? '').trim();
      if (otp !== '123456') {
        intent.status = 'FAILED';
        intent.failure_reason = '3DS OTP verification failed. Use 123456 for demo success.';
        intent.signature = signReceipt(intent.id, intent.confirmation_id, intent.amount, intent.status);
        return intent;
      }
      intent.reference = `CARD-${input.card_last4 || '4242'}/${randomBytes(3).toString('hex').toUpperCase()}`;
    } else if (input.method === 'wallet') {
      intent.reference = `TWGWAL/${randomBytes(4).toString('hex').toUpperCase()}`;
    } else {
      intent.reference = `COD/${randomBytes(3).toString('hex').toUpperCase()}`;
    }

    intent.status = input.method === 'cod' ? 'AUTHORIZED' : 'CAPTURED';
    intent.failure_reason = null;
    intent.signature = signReceipt(intent.id, intent.confirmation_id, intent.amount, intent.status);
    return intent;
  }

  attachOrder(userId: string, intentId: string, orderId: string) {
    const intent = this.getIntent(userId, intentId);
    intent.order_id = orderId;
    intent.updated_at = new Date().toISOString();
    return intent;
  }

  refundByOrderId(userId: string, orderId: string): PaymentIntent | null {
    for (const intent of this.intents.values()) {
      if (intent.user_id === userId && intent.order_id === orderId && intent.status === 'CAPTURED') {
        intent.status = 'REFUNDED';
        intent.refund_id = `rfnd_${randomBytes(5).toString('hex').toUpperCase()}`;
        intent.updated_at = new Date().toISOString();
        intent.signature = signReceipt(intent.id, intent.confirmation_id, intent.amount, intent.status);
        return intent;
      }
    }
    return null;
  }
}

export const demoPayments = new DemoPaymentEngine();