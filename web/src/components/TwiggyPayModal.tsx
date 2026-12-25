import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  CreditCard,
  Loader2,
  QrCode,
  Smartphone,
  Wallet,
  Banknote,
  X,
  ArrowLeft,
} from 'lucide-react';
import { api } from '../lib/api';

type PayMethod = 'upi' | 'card' | 'wallet' | 'cod';
type Stage = 'select' | 'otp' | 'processing' | 'success' | 'error';

interface TwiggyPayModalProps {
  open: boolean;
  token: string;
  confirmationId: string;
  amount: number;
  onClose: () => void;
  onPaid: (confirmationId: string, paymentIntent: any) => void;
}

const DEMO_WALLET_BALANCE = 2500;

function formatCardNumber(val: string) {
  return val
    .replace(/\D/g, '')
    .slice(0, 16)
    .replace(/(\d{4})(?=\d)/g, '$1 ');
}

function formatExpiry(val: string) {
  const d = val.replace(/\D/g, '').slice(0, 4);
  return d.length >= 3 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}

export function TwiggyPayModal({
  open,
  token,
  confirmationId,
  amount,
  onClose,
  onPaid,
}: TwiggyPayModalProps) {
  const [intent, setIntent] = useState<any | null>(null);
  const [method, setMethod] = useState<PayMethod>('upi');
  const [stage, setStage] = useState<Stage>('select');
  const [showQr, setShowQr] = useState(false);

  const [upiId, setUpiId] = useState('aarav@okicici');
  const [cardNumber, setCardNumber] = useState('4532 8890 1234 4242');
  const [cardExpiry, setCardExpiry] = useState('08/29');
  const [cardCvv, setCardCvv] = useState('789');
  const [otp, setOtp] = useState('123456');

  const [errorMsg, setErrorMsg] = useState('');
  const [paidIntent, setPaidIntent] = useState<any | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !token || !confirmationId) return;
    let active = true;
    setStage('select');
    setErrorMsg('');
    setPaidIntent(null);
    setShowQr(false);
    setIntent(null);

    api
      .createPaymentIntent(token, confirmationId, amount)
      .then((res) => {
        if (active) setIntent(res);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to start checkout.');
          setStage('error');
        }
      });

    return () => {
      active = false;
    };
  }, [open, token, confirmationId, amount]);

  if (!open) return null;

  const formattedAmount = `₹${amount.toLocaleString('en-IN')}`;
  const last4 = cardNumber.replace(/\D/g, '').slice(-4) || '4242';

  const executePayment = async (payload: {
    method: PayMethod;
    upi_id?: string;
    otp?: string;
    card_last4?: string;
  }) => {
    if (!intent?.id) return;
    setErrorMsg('');
    setStage('processing');

    try {
      const [res] = await Promise.all([
        api.confirmPayment(token, intent.id, payload),
        new Promise((r) => setTimeout(r, 900)),
      ]);
      setPaidIntent(res);
      setStage('success');
      window.setTimeout(() => onPaid(confirmationId, res), 1200);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment was declined.');
      setStage('error');
    }
  };

  const handlePay = () => {
    setErrorMsg('');
    if (method === 'card') {
      if (cardNumber.replace(/\D/g, '').length < 12) {
        setErrorMsg('Enter a valid card number.');
        return;
      }
      setStage('otp');
      return;
    }
    if (method === 'upi' && !showQr && !upiId.includes('@')) {
      setErrorMsg('Enter a valid UPI ID (e.g. name@okicici).');
      return;
    }
    if (method === 'wallet' && amount > DEMO_WALLET_BALANCE) {
      setErrorMsg('Insufficient balance.');
      return;
    }
    executePayment({
      method,
      ...(method === 'upi' ? { upi_id: upiId.trim() } : {}),
    });
  };

  const handleCopyRef = async () => {
    const ref = paidIntent?.reference ?? paidIntent?.id ?? '';
    if (!ref) return;
    await navigator.clipboard?.writeText(String(ref)).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid var(--border, rgba(128,128,128,0.28))',
    background: 'transparent',
    color: 'var(--ink, #141210)',
    fontSize: '0.9rem',
    outline: 'none',
    boxSizing: 'border-box',
  };

  const rowHeader = (
    id: PayMethod,
    title: string,
    subtitle: string,
    Icon: typeof Smartphone,
  ) => {
    const active = method === id;
    return (
      <button
        type="button"
        onClick={() => {
          setMethod(id);
          setErrorMsg('');
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 4px',
          background: 'transparent',
          border: 'none',
          color: 'var(--ink, #141210)',
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 18,
              height: 18,
              borderRadius: '50%',
              border: active ? '5px solid var(--ink, #141210)' : '1.5px solid var(--ink-soft, #888)',
              boxSizing: 'border-box',
              transition: 'all 120ms ease',
            }}
          />
          <Icon size={17} style={{ opacity: active ? 1 : 0.6 }} />
          <div>
            <div style={{ fontSize: '0.92rem', fontWeight: active ? 600 : 500 }}>{title}</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--ink-soft, #777)' }}>{subtitle}</div>
          </div>
        </div>
        <ChevronDown
          size={15}
          style={{
            opacity: 0.45,
            transform: active ? 'rotate(180deg)' : 'none',
            transition: 'transform 160ms ease',
          }}
        />
      </button>
    );
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(0, 0, 0, 0.5)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={stage === 'processing' ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Checkout"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 420,
          background: 'var(--bg, #fcf0e8)',
          color: 'var(--ink, #141210)',
          borderRadius: 16,
          border: '1px solid var(--border, rgba(128,128,128,0.22))',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.28)',
          overflow: 'hidden',
        }}
      >
        {/* Minimal Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '20px 24px 16px',
            borderBottom: '1px solid var(--border, rgba(128,128,128,0.18))',
          }}
        >
          <div>
            <div style={{ fontSize: '0.74rem', color: 'var(--ink-soft, #777)', letterSpacing: '0.02em' }}>
              Twiggy Pay · Demo
            </div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, letterSpacing: '-0.02em', marginTop: 2 }}>
              {formattedAmount}
            </div>
          </div>
          {stage !== 'processing' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--ink-soft, #777)',
                cursor: 'pointer',
                padding: 6,
                borderRadius: 8,
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* Content */}
        <div style={{ padding: '8px 24px 24px' }}>
          {stage === 'select' && (
            <>
              {/* Clean Accordion List */}
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {/* UPI */}
                <div style={{ borderBottom: '1px solid var(--border, rgba(128,128,128,0.16))' }}>
                  {rowHeader('upi', 'UPI', 'GPay, PhonePe, Paytm or ID', Smartphone)}
                  {method === 'upi' && (
                    <div style={{ padding: '0 4px 16px 30px' }}>
                      {!showQr ? (
                        <input
                          value={upiId}
                          onChange={(e) => setUpiId(e.target.value)}
                          placeholder="yourname@okicici"
                          style={inputStyle}
                        />
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '6px 0' }}>
                          <div style={{ background: '#fff', padding: 8, borderRadius: 8, display: 'inline-flex', border: '1px solid rgba(0,0,0,0.08)' }}>
                            <QrCode size={68} color="#111" strokeWidth={1.6} />
                          </div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--ink-soft, #777)' }}>
                            Scan with any UPI app to pay {formattedAmount}.
                          </div>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowQr((s) => !s)}
                        style={{
                          marginTop: 8,
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          color: 'var(--ink-soft, #777)',
                          fontSize: '0.76rem',
                          textDecoration: 'underline',
                          cursor: 'pointer',
                        }}
                      >
                        {showQr ? 'Enter UPI ID instead' : 'Pay using QR code'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Card */}
                <div style={{ borderBottom: '1px solid var(--border, rgba(128,128,128,0.16))' }}>
                  {rowHeader('card', 'Card', 'Credit or debit card', CreditCard)}
                  {method === 'card' && (
                    <div style={{ padding: '0 4px 16px 30px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <input
                        value={cardNumber}
                        onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                        placeholder="Card number"
                        style={{ ...inputStyle, fontFamily: 'ui-monospace, monospace' }}
                      />
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <input
                          value={cardExpiry}
                          onChange={(e) => setCardExpiry(formatExpiry(e.target.value))}
                          placeholder="MM/YY"
                          style={inputStyle}
                        />
                        <input
                          type="password"
                          maxLength={4}
                          value={cardCvv}
                          onChange={(e) => setCardCvv(e.target.value.replace(/\D/g, ''))}
                          placeholder="CVV"
                          style={inputStyle}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Wallet */}
                <div style={{ borderBottom: '1px solid var(--border, rgba(128,128,128,0.16))' }}>
                  {rowHeader(
                    'wallet',
                    'Twiggy Balance',
                    `Available: ₹${DEMO_WALLET_BALANCE.toLocaleString('en-IN')}`,
                    Wallet,
                  )}
                </div>

                {/* Cash on Delivery */}
                <div>
                  {rowHeader('cod', 'Pay on delivery', 'Cash or UPI at your door', Banknote)}
                </div>
              </div>

              {errorMsg && (
                <div style={{ marginTop: 12, fontSize: '0.8rem', color: '#dc2626' }}>
                  {errorMsg}
                </div>
              )}

              <button
                type="button"
                disabled={!intent}
                onClick={handlePay}
                style={{
                  marginTop: 20,
                  width: '100%',
                  padding: '13px 16px',
                  borderRadius: 10,
                  border: 'none',
                  background: 'var(--ink, #141210)',
                  color: 'var(--bg, #fcf0e8)',
                  fontSize: '0.94rem',
                  fontWeight: 600,
                  cursor: !intent ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  opacity: !intent ? 0.65 : 1,
                }}
              >
                {!intent ? (
                  <>
                    <Loader2 size={16} className="spin" /> Loading…
                  </>
                ) : method === 'cod' ? (
                  'Confirm order'
                ) : (
                  `Pay ${formattedAmount}`
                )}
              </button>
            </>
          )}

          {stage === 'otp' && (
            <div style={{ paddingTop: 14 }}>
              <button
                type="button"
                onClick={() => setStage('select')}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  marginBottom: 14,
                  color: 'var(--ink-soft, #777)',
                  fontSize: '0.8rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  cursor: 'pointer',
                }}
              >
                <ArrowLeft size={14} /> Back
              </button>
              <div style={{ fontSize: '1rem', fontWeight: 600, marginBottom: 4 }}>
                Enter bank OTP
              </div>
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft, #777)', marginBottom: 16 }}>
                Sent to •••• 4210 for card ending in {last4}.
              </div>
              <input
                value={otp}
                maxLength={6}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                style={{
                  ...inputStyle,
                  textAlign: 'center',
                  letterSpacing: '0.35em',
                  fontSize: '1.2rem',
                  fontWeight: 600,
                  fontFamily: 'ui-monospace, monospace',
                  padding: '12px',
                }}
              />
              <button
                type="button"
                onClick={() => executePayment({ method: 'card', otp, card_last4: last4 })}
                style={{
                  marginTop: 18,
                  width: '100%',
                  padding: '13px',
                  borderRadius: 10,
                  border: 'none',
                  background: 'var(--ink, #141210)',
                  color: 'var(--bg, #fcf0e8)',
                  fontSize: '0.94rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Verify &amp; pay {formattedAmount}
              </button>
            </div>
          )}

          {stage === 'processing' && (
            <div style={{ padding: '44px 0', textAlign: 'center' }}>
              <Loader2 size={28} className="spin" style={{ margin: '0 auto 12px', opacity: 0.7 }} />
              <div style={{ fontSize: '0.92rem', fontWeight: 500 }}>Completing payment…</div>
            </div>
          )}

          {stage === 'success' && paidIntent && (
            <div style={{ padding: '32px 0 12px', textAlign: 'center' }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: '50%',
                  background: '#16a34a',
                  color: '#fff',
                  display: 'grid',
                  placeItems: 'center',
                  margin: '0 auto 14px',
                }}
              >
                <Check size={24} strokeWidth={2.5} />
              </div>
              <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>Paid {formattedAmount}</div>
              <button
                type="button"
                onClick={handleCopyRef}
                style={{
                  marginTop: 8,
                  background: 'none',
                  border: 'none',
                  color: 'var(--ink-soft, #777)',
                  fontSize: '0.78rem',
                  fontFamily: 'ui-monospace, monospace',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                Ref: {paidIntent.reference ?? paidIntent.id}
                <Copy size={12} /> {copied ? 'Copied' : ''}
              </button>
            </div>
          )}

          {stage === 'error' && (
            <div style={{ padding: '28px 0 8px', textAlign: 'center' }}>
              <div style={{ fontSize: '1rem', fontWeight: 600 }}>Payment failed</div>
              <div style={{ fontSize: '0.84rem', color: 'var(--ink-soft, #777)', marginTop: 6 }}>
                {errorMsg}
              </div>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setStage('select');
                }}
                style={{
                  marginTop: 18,
                  padding: '10px 20px',
                  borderRadius: 10,
                  border: '1px solid var(--border, rgba(128,128,128,0.3))',
                  background: 'transparent',
                  color: 'var(--ink, #141210)',
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Try again
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}