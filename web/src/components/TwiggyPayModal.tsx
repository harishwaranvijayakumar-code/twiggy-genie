import { useState } from 'react';
import { CheckCircle2, CreditCard, Lock, ShieldCheck, Smartphone, Wallet, X } from 'lucide-react';
import { api } from '../lib/api';

type Method = 'upi' | 'card' | 'wallet' | 'cod';

export function TwiggyPayModal({
  open,
  token,
  confirmationId,
  amount,
  onClose,
  onPaid,
}: {
  open: boolean;
  token: string;
  confirmationId: string;
  amount: number;
  onClose: () => void;
  onPaid: (confirmationId: string, paymentIntent: any) => void;
}) {
  const [method, setMethod] = useState<Method>('upi');
  const [upiId, setUpiId] = useState('success@twiggypay');
  const [cardLast4, setCardLast4] = useState('4242');
  const [otp, setOtp] = useState('123456');
  const [step, setStep] = useState<'select' | 'otp' | 'processing' | 'done' | 'failed'>('select');
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<any | null>(null);

  if (!open) return null;

  const submitPayment = async () => {
    setError(null);
    setStep('processing');
    try {
      const intent = await api.createPaymentIntent(token, confirmationId, amount);
      // Small visual pause so it feels like a real bank handoff
      await new Promise((r) => setTimeout(r, 700));
      const confirmed = await api.confirmPayment(token, intent.id, {
        method,
        ...(method === 'upi' ? { upi_id: upiId } : {}),
        ...(method === 'card' ? { otp, card_last4: cardLast4 } : {}),
      });
      setReceipt(confirmed);
      setStep('done');
      window.setTimeout(() => {
        onPaid(confirmationId, confirmed);
        setStep('select');
        setReceipt(null);
      }, 900);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment failed.');
      setStep('failed');
    }
  };

  return (
    <div className="v29-drawer-backdrop" onClick={onClose}>
      <div
        className="v213-diff-modal"
        role="dialog"
        aria-label="Twiggy Pay Demo Checkout"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 440 }}
      >
        <div className="flex-between" style={{ marginBottom: 12 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '1.05rem' }}>
            <Lock size={17} style={{ color: 'var(--red)' }} />
            Twiggy Pay · ₹{amount}
          </strong>
          <button type="button" className="ed-icon-btn" aria-label="Close payment" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={14} /> Simulated demo gateway — zero real money moves.
        </div>

        {step === 'select' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
              {(
                [
                  ['upi', 'UPI / QR', Smartphone],
                  ['card', 'Card + OTP', CreditCard],
                  ['wallet', 'Twiggy Wallet', Wallet],
                  ['cod', 'Cash on Delivery', CheckCircle2],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  className={`pill-outline pill-sm ${method === id ? 'pill-ink' : ''}`}
                  style={{ justifyContent: 'center', padding: '10px 8px' }}
                  onClick={() => setMethod(id)}
                >
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>

            {method === 'upi' && (
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: '0.78rem', marginBottom: 4 }}>UPI ID (try <code>fail@twiggypay</code> to test decline)</label>
                <input
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)' }}
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                />
              </div>
            )}

            {method === 'card' && (
              <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
                <label style={{ fontSize: '0.78rem' }}>
                  Test Card Last 4
                  <input
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', marginTop: 4 }}
                    value={cardLast4}
                    maxLength={4}
                    onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, ''))}
                  />
                </label>
              </div>
            )}

            <button
              type="button"
              className="pill-red"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => (method === 'card' ? setStep('otp') : submitPayment())}
            >
              {method === 'card' ? 'Continue to Bank OTP →' : `Pay ₹${amount} (Demo)`}
            </button>
          </>
        )}

        {step === 'otp' && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ fontSize: '0.84rem' }}>
              Enter demo 3DS OTP for card •••• {cardLast4 || '4242'} (use <strong>123456</strong> to pass, anything else to fail):
            </div>
            <input
              style={{ width: '100%', padding: '10px', fontSize: '1.1rem', letterSpacing: '0.2em', textAlign: 'center', borderRadius: 8, border: '1px solid var(--border)' }}
              value={otp}
              maxLength={6}
              onChange={(e) => setOtp(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="pill-outline" onClick={() => setStep('select')}>Back</button>
              <button type="button" className="pill-red" style={{ flex: 1, justifyContent: 'center' }} onClick={submitPayment}>
                Verify &amp; Pay ₹{amount}
              </button>
            </div>
          </div>
        )}

        {step === 'processing' && (
          <div style={{ textAlign: 'center', padding: '24px 0', fontSize: '0.92rem' }}>
            Contacting Twiggy Pay sandbox bank…
          </div>
        )}

        {step === 'done' && (
          <div style={{ textAlign: 'center', padding: '16px 0', color: 'var(--ink)' }}>
            <CheckCircle2 size={32} style={{ color: '#2e8b57', marginBottom: 8 }} />
            <div><strong>{receipt?.status === 'AUTHORIZED' ? 'COD Authorized' : 'Payment Captured'}</strong></div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', opacity: 0.8, marginTop: 4 }}>
              Ref: {receipt?.reference}
            </div>
          </div>
        )}

        {step === 'failed' && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ color: 'var(--red)', fontSize: '0.88rem' }}>{error}</div>
            <button type="button" className="pill-red" onClick={() => setStep('select')}>
              Try Another Method
            </button>
          </div>
        )}
      </div>
    </div>
  );
}