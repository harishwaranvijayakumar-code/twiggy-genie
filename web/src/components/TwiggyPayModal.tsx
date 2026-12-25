import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Copy,
  CreditCard,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
  Wallet,
  Banknote,
  X,
  AlertCircle,
  Loader2,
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
const UPI_APPS = [
  { id: 'gpay', label: 'GPay', handle: '@okicici', color: '#4285F4' },
  { id: 'phonepe', label: 'PhonePe', handle: '@ybl', color: '#5F259F' },
  { id: 'paytm', label: 'Paytm', handle: '@paytm', color: '#00BAF2' },
  { id: 'bhim', label: 'BHIM', handle: '@upi', color: '#FF6A00' },
];

function detectCardNetwork(num: string): 'VISA' | 'MASTERCARD' | 'RUPAY' | 'CARD' {
  const digits = num.replace(/\D/g, '');
  if (/^4/.test(digits)) return 'VISA';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'MASTERCARD';
  if (/^(60|65|81|82|508)/.test(digits)) return 'RUPAY';
  return 'CARD';
}

function formatCardNumber(val: string) {
  return val
    .replace(/\D/g, '')
    .slice(0, 16)
    .replace(/(\d{4})(?=\d)/g, '$1 ');
}

function formatExpiry(val: string) {
  const d = val.replace(/\D/g, '').slice(0, 4);
  if (d.length >= 3) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return d;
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
  const [upiMode, setUpiMode] = useState<'id' | 'qr'>('id');
  const [selectedApp, setSelectedApp] = useState('gpay');
  const [upiId, setUpiId] = useState('demo.user@okicici');
  const [upiVerified, setUpiVerified] = useState<string | null>('Aarav Sharma');

  const [cardNumber, setCardNumber] = useState('4532 8890 1234 4242');
  const [cardName, setCardName] = useState('AARAV SHARMA');
  const [cardExpiry, setCardExpiry] = useState('08/29');
  const [cardCvv, setCardCvv] = useState('789');
  const [otp, setOtp] = useState('123456');

  const [procStep, setProcStep] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [paidIntent, setPaidIntent] = useState<any | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(299);
  const [copiedRef, setCopiedRef] = useState(false);

  const network = useMemo(() => detectCardNetwork(cardNumber), [cardNumber]);
  const last4 = useMemo(() => cardNumber.replace(/\D/g, '').slice(-4) || '4242', [cardNumber]);

  // Create fresh payment intent on open
  useEffect(() => {
    if (!open || !token || !confirmationId) return;
    let active = true;
    setStage('select');
    setErrorMsg('');
    setPaidIntent(null);
    setProcStep(0);
    setSecondsLeft(299);
    setIntent(null);

    api
      .createPaymentIntent(token, confirmationId, amount)
      .then((res) => {
        if (active) setIntent(res);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Could not initialize Twiggy Pay');
          setStage('error');
        }
      });

    return () => {
      active = false;
    };
  }, [open, token, confirmationId, amount]);

  // Countdown timer for session realism
  useEffect(() => {
    if (!open || stage === 'success') return;
    const t = window.setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [open, stage]);

  if (!open) return null;

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const handleSelectUpiApp = (appId: string, handle: string) => {
    setSelectedApp(appId);
    const prefix = upiId.split('@')[0] || 'demo.user';
    setUpiId(`${prefix}${handle}`);
    setUpiVerified('Aarav Sharma');
  };

  const handleVerifyUpi = () => {
    const clean = upiId.trim();
    if (!clean.includes('@') || clean.length < 5) {
      setUpiVerified(null);
      setErrorMsg('Enter a valid UPI ID like name@okicici');
      return;
    }
    setErrorMsg('');
    if (clean.toLowerCase().includes('fail')) {
      setUpiVerified(null);
      setErrorMsg('UPI ID not found or blocked by bank.');
      return;
    }
    setUpiVerified('Aarav Sharma');
  };

  const runPaymentSequence = async (payload: {
    method: PayMethod;
    upi_id?: string;
    otp?: string;
    card_last4?: string;
  }) => {
    if (!intent?.id) {
      setErrorMsg('Payment session still initializing — retry in a moment.');
      return;
    }
    setErrorMsg('');
    setStage('processing');
    setProcStep(1);

    try {
      await new Promise((r) => setTimeout(r, 420));
      setProcStep(2);
      const res = await api.confirmPayment(token, intent.id, payload);
      await new Promise((r) => setTimeout(r, 450));
      setProcStep(3);
      await new Promise((r) => setTimeout(r, 320));

      setPaidIntent(res);
      setStage('success');
      window.setTimeout(() => {
        onPaid(confirmationId, res);
      }, 1350);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment declined by demo gateway.');
      setStage('error');
    }
  };

  const handlePrimaryPay = () => {
    if (method === 'card') {
      if (cardNumber.replace(/\D/g, '').length < 12) {
        setErrorMsg('Enter a valid demo card number.');
        return;
      }
      setErrorMsg('');
      setStage('otp');
      return;
    }
    if (method === 'upi' && upiMode === 'id' && !upiId.includes('@')) {
      setErrorMsg('Enter a valid UPI ID.');
      return;
    }
    if (method === 'wallet' && amount > DEMO_WALLET_BALANCE) {
      setErrorMsg('Insufficient Twiggy Pay Balance.');
      return;
    }
    runPaymentSequence({
      method,
      ...(method === 'upi' ? { upi_id: upiId.trim() } : {}),
    });
  };

  const copyRef = async () => {
    const ref = paidIntent?.reference ?? paidIntent?.id ?? '';
    if (!ref) return;
    await navigator.clipboard?.writeText(String(ref)).catch(() => {});
    setCopiedRef(true);
    window.setTimeout(() => setCopiedRef(false), 1800);
  };

  const procLabels = [
    'Initiating encrypted vault session…',
    method === 'upi' ? 'Awaiting NPCI / UPI collect approval…' : 'Authorizing with issuing bank…',
    'Generating HMAC-SHA256 payment receipt…',
  ];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(12, 10, 9, 0.72)',
        backdropFilter: 'blur(8px)',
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
        aria-label="Twiggy Pay Checkout"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 460,
          background: '#111214',
          color: '#F5F5F4',
          borderRadius: 20,
          border: '1px solid rgba(255,255,255,0.1)',
          boxShadow: '0 28px 80px rgba(0,0,0,0.65)',
          overflow: 'hidden',
          fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        }}
      >
        {/* Top Merchant Header (Amazon Pay / Razorpay feel) */}
        <div
          style={{
            background: 'linear-gradient(135deg, #1E1F24 0%, #141518 100%)',
            padding: '16px 20px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: 'linear-gradient(135deg, #FF5A36 0%, #D92D20 100%)',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 900,
                fontSize: '0.95rem',
                letterSpacing: '-0.03em',
                color: '#fff',
                boxShadow: '0 6px 18px rgba(255,90,54,0.35)',
              }}
            >
              TG
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.96rem' }}>
                Twiggy Pay
                <span
                  style={{
                    fontSize: '0.62rem',
                    padding: '2px 6px',
                    borderRadius: 99,
                    background: 'rgba(16,185,129,0.14)',
                    color: '#34D399',
                    border: '1px solid rgba(52,211,153,0.28)',
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                  }}
                >
                  DEMO VAULT
                </span>
              </div>
              <div style={{ fontSize: '0.76rem', color: '#9CA3AF', marginTop: 2 }}>
                Pay <strong style={{ color: '#fff' }}>₹{amount.toLocaleString('en-IN')}</strong> · Expires {mm}:{ss}
              </div>
            </div>
          </div>

          {stage !== 'processing' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close payment modal"
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.08)',
                color: '#D1D5DB',
                width: 32,
                height: 32,
                borderRadius: 10,
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* Body */}
        <div style={{ padding: 20 }}>
          {/* ---------- SELECT STAGE ---------- */}
          {stage === 'select' && (
            <>
              <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: '#9CA3AF', fontWeight: 700, marginBottom: 10 }}>
                Select payment method
              </div>

              {/* Payment Method Tabs */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 16 }}>
                {(
                  [
                    { id: 'upi', label: 'UPI', Icon: Smartphone },
                    { id: 'card', label: 'Card', Icon: CreditCard },
                    { id: 'wallet', label: 'Wallet', Icon: Wallet },
                    { id: 'cod', label: 'Cash', Icon: Banknote },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = method === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setMethod(id);
                        setErrorMsg('');
                      }}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 5,
                        padding: '10px 6px',
                        borderRadius: 12,
                        border: active ? '1.5px solid #FF5A36' : '1px solid rgba(255,255,255,0.09)',
                        background: active ? 'rgba(255,90,54,0.12)' : 'rgba(255,255,255,0.03)',
                        color: active ? '#fff' : '#9CA3AF',
                        cursor: 'pointer',
                        fontSize: '0.76rem',
                        fontWeight: active ? 700 : 500,
                        transition: 'all 140ms ease',
                      }}
                    >
                      <Icon size={17} color={active ? '#FF5A36' : '#9CA3AF'} />
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* UPI Panel */}
              {method === 'upi' && (
                <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 14, padding: 14 }}>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                    <button
                      type="button"
                      onClick={() => setUpiMode('id')}
                      style={{
                        flex: 1,
                        padding: '6px 10px',
                        borderRadius: 8,
                        border: 'none',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        background: upiMode === 'id' ? 'rgba(255,255,255,0.12)' : 'transparent',
                        color: upiMode === 'id' ? '#fff' : '#9CA3AF',
                      }}
                    >
                      UPI ID / App
                    </button>
                    <button
                      type="button"
                      onClick={() => setUpiMode('qr')}
                      style={{
                        flex: 1,
                        padding: '6px 10px',
                        borderRadius: 8,
                        border: 'none',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                        background: upiMode === 'qr' ? 'rgba(255,255,255,0.12)' : 'transparent',
                        color: upiMode === 'qr' ? '#fff' : '#9CA3AF',
                      }}
                    >
                      <QrCode size={13} /> Scan &amp; Pay QR
                    </button>
                  </div>

                  {upiMode === 'id' ? (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 12 }}>
                        {UPI_APPS.map((app) => {
                          const active = selectedApp === app.id;
                          return (
                            <button
                              key={app.id}
                              type="button"
                              onClick={() => handleSelectUpiApp(app.id, app.handle)}
                              style={{
                                padding: '8px 4px',
                                borderRadius: 10,
                                border: active ? `1.5px solid ${app.color}` : '1px solid rgba(255,255,255,0.08)',
                                background: active ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.02)',
                                color: '#fff',
                                fontSize: '0.74rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              {app.label}
                            </button>
                          );
                        })}
                      </div>

                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          value={upiId}
                          onChange={(e) => {
                            setUpiId(e.target.value);
                            setUpiVerified(null);
                          }}
                          placeholder="yourname@okicici"
                          style={{
                            flex: 1,
                            background: '#0A0B0D',
                            border: '1px solid rgba(255,255,255,0.14)',
                            borderRadius: 10,
                            padding: '9px 12px',
                            color: '#fff',
                            fontSize: '0.86rem',
                            outline: 'none',
                          }}
                        />
                        <button
                          type="button"
                          onClick={handleVerifyUpi}
                          style={{
                            padding: '0 12px',
                            borderRadius: 10,
                            border: '1px solid rgba(255,255,255,0.14)',
                            background: 'rgba(255,255,255,0.06)',
                            color: '#fff',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          Verify
                        </button>
                      </div>
                      {upiVerified && (
                        <div style={{ marginTop: 8, fontSize: '0.75rem', color: '#34D399', display: 'flex', alignItems: 'center', gap: 5 }}>
                          <CheckCircle2 size={13} /> Verified account: <strong>{upiVerified}</strong>
                        </div>
                      )}
                      <div style={{ marginTop: 6, fontSize: '0.68rem', color: '#6B7280' }}>
                        Tip: type <code>fail@upi</code> to simulate a bank decline.
                      </div>
                    </>
                  ) : (
                    <div style={{ textAlign: 'center', padding: '12px 6px' }}>
                      <div
                        style={{
                          width: 128,
                          height: 128,
                          margin: '0 auto 10px',
                          background: '#fff',
                          borderRadius: 12,
                          padding: 10,
                          display: 'grid',
                          placeItems: 'center',
                          boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                        }}
                      >
                        <QrCode size={102} color="#111" strokeWidth={1.6} />
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#D1D5DB', fontWeight: 600 }}>
                        Scan with any UPI app to pay ₹{amount}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#6B7280', marginTop: 2 }}>
                        Simulated QR · Click Pay below to approve instantly
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Card Panel */}
              {method === 'card' && (
                <div>
                  {/* Live Visual Card */}
                  <div
                    style={{
                      borderRadius: 16,
                      padding: '16px 18px',
                      marginBottom: 14,
                      background:
                        network === 'MASTERCARD'
                          ? 'linear-gradient(135deg, #2D1810 0%, #7C2D12 100%)'
                          : network === 'RUPAY'
                            ? 'linear-gradient(135deg, #0F2942 0%, #0E7490 100%)'
                            : 'linear-gradient(135deg, #1E1B4B 0%, #312E81 60%, #4338CA 100%)',
                      border: '1px solid rgba(255,255,255,0.16)',
                      boxShadow: '0 12px 30px rgba(0,0,0,0.35)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                      <span style={{ fontSize: '0.68rem', letterSpacing: '0.1em', color: 'rgba(255,255,255,0.75)', fontWeight: 700 }}>
                        TWIGGY SECURE CARD
                      </span>
                      <span style={{ fontSize: '0.84rem', fontWeight: 900, letterSpacing: '0.06em', color: '#fff' }}>
                        {network}
                      </span>
                    </div>
                    <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: '1.08rem', letterSpacing: '0.12em', color: '#fff', marginBottom: 14 }}>
                      {cardNumber || '•••• •••• •••• ••••'}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(255,255,255,0.8)' }}>
                      <span>{cardName || 'CARDHOLDER'}</span>
                      <span>EXP {cardExpiry || 'MM/YY'}</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <input
                      value={cardNumber}
                      onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                      placeholder="Card Number"
                      style={{
                        background: '#0A0B0D',
                        border: '1px solid rgba(255,255,255,0.14)',
                        borderRadius: 10,
                        padding: '9px 12px',
                        color: '#fff',
                        fontSize: '0.86rem',
                        fontFamily: 'ui-monospace, monospace',
                      }}
                    />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 80px', gap: 8 }}>
                      <input
                        value={cardName}
                        onChange={(e) => setCardName(e.target.value.toUpperCase())}
                        placeholder="Name"
                        style={{
                          background: '#0A0B0D',
                          border: '1px solid rgba(255,255,255,0.14)',
                          borderRadius: 10,
                          padding: '9px 10px',
                          color: '#fff',
                          fontSize: '0.82rem',
                        }}
                      />
                      <input
                        value={cardExpiry}
                        onChange={(e) => setCardExpiry(formatExpiry(e.target.value))}
                        placeholder="MM/YY"
                        style={{
                          background: '#0A0B0D',
                          border: '1px solid rgba(255,255,255,0.14)',
                          borderRadius: 10,
                          padding: '9px 10px',
                          color: '#fff',
                          fontSize: '0.82rem',
                          textAlign: 'center',
                        }}
                      />
                      <input
                        type="password"
                        maxLength={4}
                        value={cardCvv}
                        onChange={(e) => setCardCvv(e.target.value.replace(/\D/g, ''))}
                        placeholder="CVV"
                        style={{
                          background: '#0A0B0D',
                          border: '1px solid rgba(255,255,255,0.14)',
                          borderRadius: 10,
                          padding: '9px 10px',
                          color: '#fff',
                          fontSize: '0.82rem',
                          textAlign: 'center',
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Wallet Panel */}
              {method === 'wallet' && (
                <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 14, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <div>
                      <div style={{ fontSize: '0.88rem', fontWeight: 700 }}>Twiggy Pay Balance</div>
                      <div style={{ fontSize: '0.74rem', color: '#9CA3AF' }}>1-tap instant checkout · Zero OTP</div>
                    </div>
                    <div style={{ fontSize: '1.08rem', fontWeight: 800, color: '#34D399' }}>
                      ₹{DEMO_WALLET_BALANCE.toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div style={{ fontSize: '0.76rem', color: amount > DEMO_WALLET_BALANCE ? '#F87171' : '#D1D5DB', borderTop: '1px dashed rgba(255,255,255,0.1)', paddingTop: 10 }}>
                    {amount > DEMO_WALLET_BALANCE
                      ? `Short by ₹${(amount - DEMO_WALLET_BALANCE).toLocaleString('en-IN')} — choose UPI or Card.`
                      : `Remaining balance after order: ₹${(DEMO_WALLET_BALANCE - amount).toLocaleString('en-IN')}`}
                  </div>
                </div>
              )}

              {/* COD Panel */}
              {method === 'cod' && (
                <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 14, padding: 14, fontSize: '0.82rem', color: '#D1D5DB' }}>
                  <strong style={{ display: 'block', color: '#fff', marginBottom: 4 }}>Pay on Delivery</strong>
                  Pay via cash or UPI QR to the delivery partner when your order arrives. No online charge is created.
                </div>
              )}

              {errorMsg && (
                <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 10, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', color: '#FCA5A5', fontSize: '0.76rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertCircle size={14} /> {errorMsg}
                </div>
              )}

              <button
                type="button"
                disabled={!intent}
                onClick={handlePrimaryPay}
                style={{
                  marginTop: 16,
                  width: '100%',
                  padding: '13px 16px',
                  borderRadius: 12,
                  border: 'none',
                  background: !intent ? '#374151' : 'linear-gradient(135deg, #FF5A36 0%, #E11D48 100%)',
                  color: '#fff',
                  fontSize: '0.94rem',
                  fontWeight: 800,
                  cursor: !intent ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  boxShadow: intent ? '0 10px 24px rgba(255,90,54,0.35)' : 'none',
                }}
              >
                {!intent ? (
                  <>
                    <Loader2 size={16} className="spin" /> Preparing Vault…
                  </>
                ) : (
                  <>
                    {method === 'cod' ? 'Place COD Order' : `Pay ₹${amount.toLocaleString('en-IN')}`}
                    <ChevronRight size={17} />
                  </>
                )}
              </button>

              <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: '0.68rem', color: '#6B7280' }}>
                <Lock size={11} /> 256-bit simulated TLS · HMAC-SHA256 verified · Zero real money
              </div>
            </>
          )}

          {/* ---------- 3DS OTP STAGE ---------- */}
          {stage === 'otp' && (
            <div>
              <button
                type="button"
                onClick={() => setStage('select')}
                style={{ background: 'none', border: 'none', color: '#9CA3AF', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', marginBottom: 10, padding: 0 }}
              >
                <ArrowLeft size={14} /> Change method
              </button>
              <div style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 14, padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>Bank 3D Secure Verification</span>
                  <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#93C5FD' }}>{network} ••{last4}</span>
                </div>
                <div style={{ fontSize: '0.78rem', color: '#9CA3AF', marginBottom: 14 }}>
                  Enter the 6-digit OTP sent to <strong>+91 ••••• •4210</strong> to authorize <strong>₹{amount.toLocaleString('en-IN')}</strong>.
                </div>
                <input
                  value={otp}
                  maxLength={6}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  style={{
                    width: '100%',
                    textAlign: 'center',
                    letterSpacing: '0.4em',
                    fontSize: '1.25rem',
                    fontWeight: 800,
                    fontFamily: 'ui-monospace, monospace',
                    background: '#0A0B0D',
                    border: '1.5px solid #FF5A36',
                    borderRadius: 12,
                    padding: '10px',
                    color: '#fff',
                  }}
                />
                <div style={{ fontSize: '0.7rem', color: '#6B7280', marginTop: 8, textAlign: 'center' }}>
                  Use <strong>123456</strong> to approve · <strong>000000</strong> to simulate decline
                </div>
              </div>
              <button
                type="button"
                onClick={() => runPaymentSequence({ method: 'card', otp, card_last4: last4 })}
                style={{
                  marginTop: 14,
                  width: '100%',
                  padding: '13px',
                  borderRadius: 12,
                  border: 'none',
                  background: 'linear-gradient(135deg, #FF5A36 0%, #E11D48 100%)',
                  color: '#fff',
                  fontSize: '0.92rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                Verify &amp; Pay ₹{amount.toLocaleString('en-IN')}
              </button>
            </div>
          )}

          {/* ---------- PROCESSING STEPPER ---------- */}
          {stage === 'processing' && (
            <div style={{ padding: '24px 8px', textAlign: 'center' }}>
              <div style={{ width: 56, height: 56, margin: '0 auto 14px', borderRadius: 99, background: 'rgba(255,90,54,0.14)', display: 'grid', placeItems: 'center' }}>
                <Loader2 size={28} color="#FF5A36" className="spin" />
              </div>
              <div style={{ fontWeight: 800, fontSize: '1.02rem', marginBottom: 14 }}>Processing Payment…</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, textAlign: 'left', maxWidth: 320, margin: '0 auto' }}>
                {procLabels.map((lbl, idx) => {
                  const done = procStep > idx;
                  const active = procStep === idx;
                  return (
                    <div
                      key={lbl}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: '0.78rem',
                        color: done ? '#34D399' : active ? '#fff' : '#6B7280',
                      }}
                    >
                      {done ? <CheckCircle2 size={14} /> : <ShieldCheck size={14} />}
                      <span>{lbl}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ---------- SUCCESS RECEIPT ---------- */}
          {stage === 'success' && paidIntent && (
            <div style={{ padding: '18px 4px', textAlign: 'center' }}>
              <div
                style={{
                  width: 60,
                  height: 60,
                  borderRadius: 99,
                  background: 'rgba(16,185,129,0.16)',
                  border: '1.5px solid #34D399',
                  display: 'grid',
                  placeItems: 'center',
                  margin: '0 auto 12px',
                }}
              >
                <CheckCircle2 size={32} color="#34D399" />
              </div>
              <div style={{ fontSize: '1.12rem', fontWeight: 800, color: '#fff' }}>Payment Successful</div>
              <div style={{ fontSize: '0.82rem', color: '#9CA3AF', marginTop: 4 }}>
                ₹{amount.toLocaleString('en-IN')} paid via <strong style={{ color: '#fff' }}>{String(paidIntent.method).toUpperCase()}</strong>
              </div>
              <div
                style={{
                  marginTop: 14,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: 12,
                  padding: '10px 12px',
                  fontSize: '0.74rem',
                  fontFamily: 'ui-monospace, monospace',
                  color: '#D1D5DB',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>REF: {paidIntent.reference ?? paidIntent.id}</span>
                <button
                  type="button"
                  onClick={copyRef}
                  style={{ background: 'none', border: 'none', color: '#34D399', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.72rem' }}
                >
                  <Copy size={12} /> {copiedRef ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div style={{ marginTop: 10, fontSize: '0.72rem', color: '#6B7280' }}>
                Confirming your order with the kitchen…
              </div>
            </div>
          )}

          {/* ---------- ERROR ---------- */}
          {stage === 'error' && (
            <div style={{ padding: '16px 4px', textAlign: 'center' }}>
              <div style={{ width: 52, height: 52, borderRadius: 99, background: 'rgba(239,68,68,0.14)', display: 'grid', placeItems: 'center', margin: '0 auto 12px' }}>
                <AlertCircle size={26} color="#F87171" />
              </div>
              <div style={{ fontWeight: 800, fontSize: '1rem', color: '#fff' }}>Payment Declined</div>
              <div style={{ fontSize: '0.8rem', color: '#FCA5A5', marginTop: 6 }}>{errorMsg}</div>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setStage('select');
                }}
                style={{
                  marginTop: 16,
                  padding: '10px 20px',
                  borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.16)',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#fff',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Try Another Method
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}