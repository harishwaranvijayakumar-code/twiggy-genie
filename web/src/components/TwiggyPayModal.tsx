import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Loader2, Lock, X } from 'lucide-react';
import { api, isInsufficientBalanceError } from '../lib/api';

type PayMethod = 'wallet' | 'cod' | 'upi' | 'card';
type Stage = 'select' | 'otp' | 'processing' | 'success' | 'error';

interface TwiggyPayModalProps {
  open: boolean;
  token: string;
  confirmationId: string;
  amount: number;
  merchantName?: string;
  walletBalance?: number;
  onWalletUpdated?: (nextBalance: number) => void;
  onClose: () => void;
  onPaid: (confirmationId: string, paymentIntent: any) => void;
}

const DEMO_WALLET_BALANCE = 2500;
const METHODS: Array<{ id: PayMethod; label: string }> = [
  { id: 'wallet', label: 'Balance' },
  { id: 'cod', label: 'Cash' },
  { id: 'upi', label: 'UPI' },
  { id: 'card', label: 'Card' },
];
const UPI_HANDLES = ['@okicici', '@ybl', '@paytm', '@axl'];

function formatInr(n: number) {
  const isInt = Math.abs(n - Math.round(n)) < 0.005;
  return `₹${n.toLocaleString('en-IN', {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: isInt ? 0 : 2,
  })}`;
}

function detectNetwork(num: string): 'VISA' | 'MASTERCARD' | 'RUPAY' | 'CARD' {
  const d = num.replace(/\D/g, '');
  if (/^4/.test(d)) return 'VISA';
  if (/^(5[1-5]|2[2-7])/.test(d)) return 'MASTERCARD';
  if (/^(60|65|81|82|508)/.test(d)) return 'RUPAY';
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
  return d.length >= 3 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}

function hashSeed(input: string) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic 21x21 QR-structured matrix for demo UPI visualization */
function buildQrModules(seedText: string): boolean[][] {
  const size = 21;
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const placeFinder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        reserved[rr][cc] = true;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[rr][cc] = inOuter && (onBorder || inCore);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    reserved[6][i] = true;
    reserved[i][6] = true;
    grid[6][i] = i % 2 === 0;
    grid[i][6] = i % 2 === 0;
  }

  let state = hashSeed(seedText);
  const nextBit = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return ((state >>> 24) & 1) === 1;
  };

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (reserved[r][c]) continue;
      if (r >= 8 && r <= 12 && c >= 8 && c <= 12) continue;
      grid[r][c] = nextBit();
    }
  }
  return grid;
}

function NetworkMark({ network }: { network: 'VISA' | 'MASTERCARD' | 'RUPAY' | 'CARD' }) {
  if (network === 'MASTERCARD') {
    return (
      <svg width="34" height="20" viewBox="0 0 34 20" aria-label="Mastercard">
        <circle cx="12" cy="10" r="8" fill="#eb001b" fillOpacity="0.9" />
        <circle cx="22" cy="10" r="8" fill="#f79e1b" fillOpacity="0.88" />
      </svg>
    );
  }
  if (network === 'VISA') {
    return (
      <span style={{ fontWeight: 800, fontStyle: 'italic', fontSize: '0.95rem', letterSpacing: '0.02em', color: '#f5f0ea' }}>
        VISA
      </span>
    );
  }
  if (network === 'RUPAY') {
    return (
      <span style={{ fontWeight: 800, fontSize: '0.8rem', letterSpacing: '0.06em', color: '#f5f0ea' }}>
        RuPay
      </span>
    );
  }
  return (
    <span style={{ fontWeight: 600, fontSize: '0.7rem', letterSpacing: '0.1em', opacity: 0.65, color: '#f5f0ea' }}>
      CARD
    </span>
  );
}

export function TwiggyPayModal({
  open,
  token,
  confirmationId,
  amount,
  merchantName = 'Twiggy Genie',
  walletBalance,
  onWalletUpdated,
  onClose,
  onPaid,
}: TwiggyPayModalProps) {
  const activeBalance =
    typeof walletBalance === 'number' && Number.isFinite(walletBalance)
      ? walletBalance
      : DEMO_WALLET_BALANCE;
  const balanceRef = useRef(activeBalance);
  balanceRef.current = activeBalance;

  const [intent, setIntent] = useState<any | null>(null);
  const [intentErr, setIntentErr] = useState(false);
  const [method, setMethod] = useState<PayMethod>('wallet');
  const [fallbackNote, setFallbackNote] = useState<string | null>(null);
  const [settledBalance, setSettledBalance] = useState<number | null>(null);
  const [stage, setStage] = useState<Stage>('select');
  const [upiMode, setUpiMode] = useState<'id' | 'qr'>('id');

  const [upiId, setUpiId] = useState('aarav@okicici');
  const [vpaState, setVpaState] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('valid');
  const [qrScanning, setQrScanning] = useState(false);

  const [cardNumber, setCardNumber] = useState('4532 8890 1234 4242');
  const [cardName, setCardName] = useState('AARAV SHARMA');
  const [cardExpiry, setCardExpiry] = useState('08/29');
  const [cardCvv, setCardCvv] = useState('789');
  const [cardFlipped, setCardFlipped] = useState(false);

  const [otpDigits, setOtpDigits] = useState<string[]>(['1', '2', '3', '4', '5', '6']);
  const [resendSec, setResendSec] = useState(29);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  const [procStep, setProcStep] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [paidIntent, setPaidIntent] = useState<any | null>(null);
  const [copied, setCopied] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(299);

  const timersRef = useRef<number[]>([]);
  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };
  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  };

  const network = useMemo(() => detectNetwork(cardNumber), [cardNumber]);
  const last4 = useMemo(() => cardNumber.replace(/\D/g, '').slice(-4) || '4242', [cardNumber]);
  const qrModules = useMemo(
    () => buildQrModules(`${confirmationId}:${amount}:twiggy.demo@okaxis`),
    [confirmationId, amount],
  );
  const activeTabIndex = METHODS.findIndex((m) => m.id === method);
  const formattedAmount = formatInr(amount);
  const shortRef = confirmationId ? confirmationId.replace(/^CONF[-_]?/i, '').slice(-8).toUpperCase() : 'ORDER';
  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const initIntent = () => {
    if (!token || !confirmationId) return;
    setIntent(null);
    setIntentErr(false);
    setErrorMsg('');
    setStage('select');
    api
      .createPaymentIntent(token, confirmationId, amount)
      .then((res) => setIntent(res))
      .catch((err) => {
        setIntentErr(true);
        setErrorMsg(err instanceof Error ? err.message : 'Could not initialize payment session.');
        setStage('error');
      });
  };

  useEffect(() => {
    if (!open || !token || !confirmationId) {
      clearTimers();
      return;
    }

    // Default to Twiggy Wallet; automatically fall back to Cash on Delivery when short
    const currentBal = balanceRef.current;
    if (currentBal >= amount) {
      setMethod('wallet');
      setFallbackNote(null);
    } else {
      setMethod('cod');
      setFallbackNote(
        `Balance (${formatInr(currentBal)}) is short by ${formatInr(amount - currentBal)} — Cash on delivery selected.`,
      );
    }

    setStage('select');
    setErrorMsg('');
    setPaidIntent(null);
    setSettledBalance(null);
    setQrScanning(false);
    setCardFlipped(false);
    setProcStep(0);
    setSecondsLeft(299);
    setCopied(false);
    setOtpDigits(['1', '2', '3', '4', '5', '6']);
    setIntent(null);
    setIntentErr(false);

    let active = true;
    api
      .createPaymentIntent(token, confirmationId, amount)
      .then((res) => {
        if (active) setIntent(res);
      })
      .catch((err) => {
        if (active) {
          setIntentErr(true);
          setErrorMsg(err instanceof Error ? err.message : 'Could not initialize payment session.');
          setStage('error');
        }
      });

    return () => {
      active = false;
      clearTimers();
    };
  }, [open, token, confirmationId, amount]);

  // Session expiry clock
  useEffect(() => {
    if (!open || stage === 'success') return;
    const iv = window.setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(iv);
  }, [open, stage]);

  // OTP resend timer
  useEffect(() => {
    if (!open || stage !== 'otp') return;
    setResendSec(29);
    const iv = window.setInterval(() => setResendSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(iv);
  }, [open, stage]);

  // Live debounced UPI VPA validation feel
  useEffect(() => {
    if (method !== 'upi' || upiMode !== 'id') return;
    const clean = upiId.trim();
    const atParts = clean.split('@');
    if (!clean || atParts.length < 2 || atParts[1].length < 2) {
      setVpaState('idle');
      return;
    }
    setVpaState('checking');
    const id = window.setTimeout(() => {
      if (clean.toLowerCase().startsWith('fail@') || clean.toLowerCase().includes('decline')) {
        setVpaState('invalid');
      } else {
        setVpaState('valid');
      }
    }, 280);
    return () => window.clearTimeout(id);
  }, [upiId, method, upiMode]);

  // Escape key closes modal
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'processing') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stage, onClose]);

  if (!open) return null;

  const completeAndRedirect = (res: any) => {
    clearTimers();
    onPaid(confirmationId, res);
  };

  const executePayment = async (
    payload: {
      method: PayMethod;
      upi_id?: string;
      otp?: string;
      card_last4?: string;
    },
    reasonNote?: string,
  ) => {
    if (!intent?.id) {
      setErrorMsg('Session is still preparing. Try again in a moment.');
      return;
    }
    clearTimers();
    setErrorMsg('');
    if (reasonNote) setFallbackNote(reasonNote);
    setStage('processing');
    setProcStep(1);

    try {
      const apiResultPromise = api.confirmPayment(token, intent.id, payload).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );

      await new Promise((r) => schedule(() => r(null), 380));
      setProcStep(2);

      const firstAttempt = await apiResultPromise;
      let res: any;
      let usedMethod: PayMethod = payload.method;

      if (firstAttempt.ok) {
        res = firstAttempt.value;
      } else if (payload.method === 'wallet' && isInsufficientBalanceError(firstAttempt.error)) {
        // Race-condition safety: auto-fallback to Cash on delivery if server rejects low balance
        usedMethod = 'cod';
        setMethod('cod');
        setFallbackNote('Insufficient Twiggy Balance — completed via Cash on delivery.');
        const codRes = await api.confirmPayment(token, intent.id, { method: 'cod' });
        res = { ...codRes, fallback_from: 'wallet' };
      } else {
        throw firstAttempt.error;
      }

      if (usedMethod === 'wallet') {
        const serverBal = res?.wallet_balance_after ?? res?.wallet_balance;
        const nextBal =
          typeof serverBal === 'number' && Number.isFinite(serverBal)
            ? serverBal
            : Math.max(0, balanceRef.current - amount);
        setSettledBalance(nextBal);
        onWalletUpdated?.(nextBal);
      }

      await new Promise((r) => schedule(() => r(null), 380));
      setProcStep(3);
      await new Promise((r) => schedule(() => r(null), 300));

      setPaidIntent(res);
      setStage('success');
      schedule(() => onPaid(confirmationId, res), 2400);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment was declined by issuer.');
      setStage('error');
    }
  };

  const handlePrimaryAction = () => {
    setErrorMsg('');
    if (method === 'card') {
      if (cardNumber.replace(/\D/g, '').length < 12) {
        setErrorMsg('Enter a valid card number.');
        return;
      }
      if (cardExpiry.length < 5) {
        setErrorMsg('Enter expiry as MM/YY.');
        return;
      }
      setCardFlipped(false);
      setStage('otp');
      schedule(() => otpRefs.current[0]?.focus(), 80);
      return;
    }
    if (method === 'upi') {
      if (upiMode === 'qr') {
        setQrScanning(true);
        schedule(() => {
          setQrScanning(false);
          executePayment({ method: 'upi', upi_id: 'qr.scan@okaxis' });
        }, 650);
        return;
      }
      if (!upiId.includes('@')) {
        setErrorMsg('Enter a valid UPI ID.');
        return;
      }
      executePayment({ method: 'upi', upi_id: upiId.trim() });
      return;
    }
    if (method === 'wallet') {
      if (amount > activeBalance) {
        const reason = `Balance (${formatInr(activeBalance)}) is short by ${formatInr(amount - activeBalance)} — switched to Cash on delivery.`;
        setMethod('cod');
        executePayment({ method: 'cod' }, reason);
        return;
      }
      executePayment({ method: 'wallet' });
      return;
    }
    executePayment({ method: 'cod' });
  };

  const handleOtpChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (clean.length > 1) {
      const next = [...otpDigits];
      for (let i = 0; i < 6 && idx + i < 6; i++) {
        next[idx + i] = clean[i] ?? next[idx + i];
      }
      setOtpDigits(next);
      const focusAt = Math.min(5, idx + clean.length);
      otpRefs.current[focusAt]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[idx] = clean;
    setOtpDigits(next);
    if (clean && idx < 5) otpRefs.current[idx + 1]?.focus();
  };

  const handleOtpKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    }
    if (e.key === 'Enter' && otpDigits.join('').length === 6) {
      executePayment({ method: 'card', otp: otpDigits.join(''), card_last4: last4 });
    }
  };

  const handleCopyRef = async () => {
    const ref = paidIntent?.reference ?? paidIntent?.id ?? '';
    if (!ref) return;
    await navigator.clipboard?.writeText(String(ref)).catch(() => {});
    setCopied(true);
    schedule(() => setCopied(false), 1800);
  };

  const handleSelectHandle = (handle: string) => {
    const prefix = upiId.split('@')[0] || 'aarav';
    setUpiId(`${prefix}${handle}`);
  };

  const balanceAfter = Math.max(0, activeBalance - amount);
  const insufficient = amount > activeBalance;
  const usedPct = Math.min(100, activeBalance > 0 ? Math.round((amount / activeBalance) * 100) : 100);
  const sig = paidIntent?.hmac_signature ?? paidIntent?.signature ?? paidIntent?.receipt_signature ?? null;

  const methodSummaryLabel = () => {
    if (!paidIntent) return '';
    const m = String(paidIntent.method ?? method).toUpperCase();
    if (m === 'UPI') return `UPI · ${paidIntent.upi_id ?? upiId}`;
    if (m === 'CARD') return `${network} · ••${paidIntent.card_last4 ?? last4}`;
    if (m === 'WALLET') return 'Twiggy Balance';
    return 'Cash on delivery';
  };

  const procLabels = [
    'Securing session',
    method === 'upi' ? 'Authorizing via UPI' : method === 'card' ? 'Authorizing with bank' : 'Recording payment',
    'Issuing receipt',
  ];

  const primaryCtaLabel = !intent
    ? 'Preparing…'
    : method === 'cod'
      ? 'Confirm order (Cash on delivery)'
      : method === 'wallet' && insufficient
        ? 'Pay via Cash on delivery'
        : method === 'card'
          ? `Continue · ${formattedAmount}`
          : method === 'upi' && upiMode === 'qr'
            ? qrScanning
              ? 'Approval received…'
              : 'Simulate QR scan'
            : `Pay ${formattedAmount}`;

  return (
    <div
      className="tgp-backdrop"
      onClick={stage === 'processing' ? undefined : onClose}
    >
      <style>{`
        .tgp-backdrop {
          position: fixed;
          inset: 0;
          z-index: 9999;
          box-sizing: border-box;
          background: rgba(14, 11, 9, 0.56);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 18px;
          animation: tgpFadeIn 180ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .tgp-sheet,
        .tgp-sheet *,
        .tgp-sheet *::before,
        .tgp-sheet *::after {
          box-sizing: border-box;
        }
        .tgp-sheet {
          width: 100%;
          max-width: 720px;
          max-height: calc(100vh - 36px);
          background: var(--bg, #fcf0e8);
          color: var(--ink, #141210);
          border-radius: 18px;
          border: 1px solid color-mix(in srgb, var(--ink, #141210) 12%, transparent);
          box-shadow: 0 32px 90px rgba(0, 0, 0, 0.32), 0 2px 12px rgba(0, 0, 0, 0.08);
          display: grid;
          grid-template-columns: 248px minmax(0, 1fr);
          overflow-x: hidden;
          overflow-y: auto;
          animation: tgpRise 260ms cubic-bezier(0.22, 1, 0.36, 1);
          font-family: inherit;
        }
        .tgp-summary {
          min-width: 0;
          background: color-mix(in srgb, var(--ink, #141210) 3.8%, var(--bg, #fcf0e8));
          border-right: 1px solid color-mix(in srgb, var(--ink, #141210) 9%, transparent);
          padding: 26px 24px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }
        .tgp-brand {
          display: flex;
          align-items: center;
          gap: 9px;
          font-size: 0.88rem;
          font-weight: 700;
          letter-spacing: -0.01em;
          min-width: 0;
        }
        .tgp-mark {
          flex-shrink: 0;
          width: 24px;
          height: 24px;
          border-radius: 7px;
          background: var(--ink, #141210);
          color: var(--bg, #fcf0e8);
          display: grid;
          place-items: center;
          font-size: 0.66rem;
          font-weight: 800;
          letter-spacing: -0.03em;
        }
        .tgp-hero-amt {
          margin-top: 26px;
        }
        .tgp-hero-label {
          font-size: 0.72rem;
          color: color-mix(in srgb, var(--ink, #141210) 56%, transparent);
          text-transform: uppercase;
          letter-spacing: 0.08em;
          font-weight: 600;
        }
        .tgp-hero-num {
          font-size: 2.35rem;
          font-weight: 700;
          letter-spacing: -0.035em;
          line-height: 1.08;
          margin-top: 6px;
          font-variant-numeric: tabular-nums;
        }
        .tgp-meta-list {
          margin-top: 24px;
          padding-top: 16px;
          border-top: 1px solid color-mix(in srgb, var(--ink, #141210) 10%, transparent);
          display: flex;
          flex-direction: column;
          gap: 9px;
          font-size: 0.78rem;
        }
        .tgp-meta-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          min-width: 0;
        }
        .tgp-meta-key {
          flex-shrink: 0;
          color: color-mix(in srgb, var(--ink, #141210) 54%, transparent);
        }
        .tgp-meta-val {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          text-align: right;
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 0.75rem;
          font-variant-numeric: tabular-nums;
          font-weight: 500;
        }
        .tgp-trust {
          margin-top: 24px;
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 0.72rem;
          color: color-mix(in srgb, var(--ink, #141210) 48%, transparent);
        }
        .tgp-main {
          min-width: 0;
          width: 100%;
          padding: 22px 26px 26px;
          display: flex;
          flex-direction: column;
          min-height: 390px;
          position: relative;
        }
        .tgp-main-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 18px;
          min-width: 0;
        }
        .tgp-main-title {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 0.94rem;
          font-weight: 600;
          letter-spacing: -0.01em;
        }
        .tgp-close {
          flex-shrink: 0;
          background: transparent;
          border: none;
          color: color-mix(in srgb, var(--ink, #141210) 55%, transparent);
          cursor: pointer;
          width: 30px;
          height: 30px;
          border-radius: 8px;
          display: grid;
          place-items: center;
          transition: background 140ms ease, color 140ms ease;
        }
        .tgp-close:hover {
          background: color-mix(in srgb, var(--ink, #141210) 7%, transparent);
          color: var(--ink, #141210);
        }
        .tgp-tabs {
          position: relative;
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          border-bottom: 1px solid color-mix(in srgb, var(--ink, #141210) 11%, transparent);
          margin-bottom: 20px;
          min-width: 0;
        }
        .tgp-tab {
          min-width: 0;
          background: none;
          border: none;
          padding: 10px 4px 11px;
          font-size: 0.84rem;
          font-weight: 500;
          white-space: nowrap;
          color: color-mix(in srgb, var(--ink, #141210) 52%, transparent);
          cursor: pointer;
          transition: color 160ms ease;
        }
        .tgp-tab[data-active='true'] {
          color: var(--ink, #141210);
          font-weight: 600;
        }
        .tgp-tab-line {
          position: absolute;
          bottom: -1px;
          left: 0;
          width: 25%;
          height: 2px;
          background: var(--ink, #141210);
          transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .tgp-panel {
          flex: 1;
          min-width: 0;
          width: 100%;
          animation: tgpSlide 200ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .tgp-note {
          margin-top: 12px;
          padding: 9px 11px;
          border-radius: 8px;
          background: color-mix(in srgb, var(--ink, #141210) 5%, transparent);
          font-size: 0.78rem;
          line-height: 1.45;
          color: color-mix(in srgb, var(--ink, #141210) 78%, transparent);
        }
        .tgp-label-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          margin-bottom: 8px;
          font-size: 0.78rem;
        }
        .tgp-label {
          color: color-mix(in srgb, var(--ink, #141210) 62%, transparent);
          font-weight: 500;
        }
        .tgp-link {
          background: none;
          border: none;
          padding: 0;
          color: var(--ink, #141210);
          font-size: 0.76rem;
          font-weight: 500;
          text-decoration: underline;
          text-underline-offset: 3px;
          cursor: pointer;
          opacity: 0.75;
          white-space: nowrap;
        }
        .tgp-link:hover { opacity: 1; }
        .tgp-input-wrap {
          position: relative;
          display: flex;
          align-items: center;
          width: 100%;
          min-width: 0;
        }
        .tgp-input {
          width: 100%;
          min-width: 0;
          max-width: 100%;
          padding: 11px 12px;
          margin: 0;
          border-radius: 9px;
          border: 1px solid color-mix(in srgb, var(--ink, #141210) 18%, transparent);
          background: color-mix(in srgb, var(--bg, #fcf0e8) 70%, transparent);
          color: var(--ink, #141210);
          font-size: 0.9rem;
          outline: none;
          transition: border-color 140ms ease, box-shadow 140ms ease;
        }
        .tgp-input:focus {
          border-color: var(--ink, #141210);
          box-shadow: 0 0 0 3px color-mix(in srgb, var(--ink, #141210) 9%, transparent);
        }
        .tgp-vpa-status {
          position: absolute;
          right: 11px;
          font-size: 0.73rem;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          pointer-events: none;
          font-weight: 500;
        }
        .tgp-handles {
          margin-top: 9px;
          display: flex;
          gap: 12px;
          flex-wrap: wrap;
        }
        .tgp-handle {
          background: none;
          border: none;
          padding: 0;
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 0.73rem;
          color: color-mix(in srgb, var(--ink, #141210) 52%, transparent);
          cursor: pointer;
          transition: color 120ms ease;
        }
        .tgp-handle:hover, .tgp-handle[data-active='true'] {
          color: var(--ink, #141210);
        }
        .tgp-qr-stage {
          display: flex;
          align-items: center;
          gap: 18px;
          padding: 6px 0;
          min-width: 0;
        }
        .tgp-qr-btn {
          position: relative;
          background: #ffffff;
          border: 1px solid color-mix(in srgb, var(--ink, #141210) 14%, transparent);
          border-radius: 12px;
          padding: 10px;
          cursor: pointer;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.06);
          transition: transform 160ms ease, box-shadow 160ms ease;
          flex-shrink: 0;
        }
        .tgp-qr-btn:hover {
          transform: translateY(-1px);
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.1);
        }
        .tgp-qr-overlay {
          position: absolute;
          inset: 0;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.9);
          display: grid;
          place-items: center;
        }
        /* 3D Physical Matte Card */
        .tgp-card-scene {
          perspective: 1000px;
          margin-bottom: 14px;
          width: 100%;
          min-width: 0;
        }
        .tgp-card-3d {
          position: relative;
          width: 100%;
          height: 136px;
          transform-style: preserve-3d;
          transition: transform 520ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .tgp-card-3d[data-flipped='true'] {
          transform: rotateY(180deg);
        }
        .tgp-card-face {
          position: absolute;
          inset: 0;
          backface-visibility: hidden;
          -webkit-backface-visibility: hidden;
          border-radius: 13px;
          background:
            radial-gradient(120% 90% at 18% 0%, rgba(255, 244, 232, 0.14) 0%, transparent 55%),
            linear-gradient(145deg, #211d1a 0%, #141210 100%);
          color: #f5f0ea;
          border: 1px solid rgba(255, 255, 255, 0.1);
          box-shadow: 0 14px 30px rgba(0, 0, 0, 0.22);
          padding: 15px 17px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          min-width: 0;
        }
        .tgp-card-back {
          transform: rotateY(180deg);
          padding: 0;
          justify-content: flex-start;
        }
        .tgp-magstripe {
          margin-top: 18px;
          height: 28px;
          background: #0a0908;
        }
        .tgp-sig-row {
          margin: 16px 17px 0;
          height: 28px;
          border-radius: 4px;
          background: #e9e4de;
          color: #141210;
          display: flex;
          align-items: center;
          justify-content: flex-end;
          padding: 0 10px;
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 0.85rem;
          font-weight: 700;
          letter-spacing: 0.12em;
        }
        .tgp-card-meta-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 82px 72px;
          gap: 8px;
          width: 100%;
          min-width: 0;
        }
        .tgp-balance-row {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          padding: 10px 0;
          font-size: 0.88rem;
          border-bottom: 1px solid color-mix(in srgb, var(--ink, #141210) 9%, transparent);
          font-variant-numeric: tabular-nums;
        }
        .tgp-meter {
          margin-top: 14px;
          height: 4px;
          border-radius: 99px;
          background: color-mix(in srgb, var(--ink, #141210) 10%, transparent);
          overflow: hidden;
        }
        .tgp-meter-fill {
          height: 100%;
          background: var(--ink, #141210);
          transition: width 400ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .tgp-cta {
          margin-top: 18px;
          width: 100%;
          min-width: 0;
          padding: 13px 16px;
          border-radius: 10px;
          border: none;
          background: var(--ink, #141210);
          color: var(--bg, #fcf0e8);
          font-size: 0.92rem;
          font-weight: 600;
          letter-spacing: -0.01em;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          transition: transform 120ms ease, opacity 140ms ease;
          font-variant-numeric: tabular-nums;
        }
        .tgp-cta:hover:not(:disabled) { opacity: 0.92; }
        .tgp-cta:active:not(:disabled) { transform: scale(0.99); }
        .tgp-cta:disabled { opacity: 0.45; cursor: not-allowed; }
        .tgp-footnote {
          margin-top: 10px;
          font-size: 0.71rem;
          text-align: center;
          color: color-mix(in srgb, var(--ink, #141210) 44%, transparent);
        }
        .tgp-otp-grid {
          display: grid;
          grid-template-columns: repeat(6, minmax(0, 1fr));
          gap: 8px;
          width: 100%;
          min-width: 0;
          margin: 16px 0 12px;
        }
        .tgp-otp-cell {
          width: 100%;
          min-width: 0;
          max-width: 100%;
          height: 48px;
          padding: 0;
          margin: 0;
          line-height: 1;
          border-radius: 9px;
          border: 1px solid color-mix(in srgb, var(--ink, #141210) 20%, transparent);
          background: transparent;
          color: var(--ink, #141210);
          font-size: 1.25rem;
          font-weight: 600;
          font-family: var(--font-mono, ui-monospace, monospace);
          text-align: center;
          outline: none;
          transition: border-color 140ms ease, box-shadow 140ms ease;
        }
        .tgp-otp-cell:focus {
          border-color: var(--ink, #141210);
          box-shadow: 0 0 0 3px color-mix(in srgb, var(--ink, #141210) 9%, transparent);
        }
        .tgp-copy-btn {
          background: none;
          border: none;
          padding: 0;
          color: inherit;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          min-width: 0;
          max-width: 100%;
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 0.75rem;
        }
        .tgp-copy-text {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .tgp-check-svg {
          width: 52px;
          height: 52px;
          margin: 0 auto 12px;
          display: block;
        }
        .tgp-check-ring {
          stroke: #15803d;
          stroke-width: 2;
          fill: none;
          stroke-dasharray: 151;
          stroke-dashoffset: 151;
          animation: tgpDraw 460ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .tgp-check-path {
          stroke: #15803d;
          stroke-width: 2.6;
          stroke-linecap: round;
          stroke-linejoin: round;
          fill: none;
          stroke-dasharray: 32;
          stroke-dashoffset: 32;
          animation: tgpDraw 320ms 220ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .tgp-autobar {
          margin-top: 18px;
          height: 2px;
          background: color-mix(in srgb, var(--ink, #141210) 10%, transparent);
          border-radius: 99px;
          overflow: hidden;
        }
        .tgp-autobar-fill {
          height: 100%;
          background: var(--ink, #141210);
          transform-origin: left;
          animation: tgpProgress 2400ms linear forwards;
        }
        .tgp-spin {
          animation: tgpSpin 800ms linear infinite;
        }
        @keyframes tgpFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes tgpRise { from { opacity: 0; transform: translateY(10px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes tgpSlide { from { opacity: 0; transform: translateX(6px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes tgpDraw { to { stroke-dashoffset: 0; } }
        @keyframes tgpProgress { from { transform: scaleX(0); } to { transform: scaleX(1); } }
        @keyframes tgpSpin { to { transform: rotate(360deg); } }
        @media (max-width: 680px) {
          .tgp-backdrop { align-items: flex-end; padding: 0; }
          .tgp-sheet {
            grid-template-columns: minmax(0, 1fr);
            border-radius: 20px 20px 0 0;
            max-width: 100%;
            max-height: 92vh;
          }
          .tgp-summary {
            border-right: none;
            border-bottom: 1px solid color-mix(in srgb, var(--ink, #141210) 9%, transparent);
            padding: 18px 20px;
            flex-direction: row;
            align-items: center;
          }
          .tgp-hero-amt { margin-top: 0; text-align: right; }
          .tgp-hero-num { font-size: 1.55rem; margin-top: 2px; }
          .tgp-meta-list, .tgp-trust { display: none; }
          .tgp-main { padding: 18px 20px 26px; min-height: 360px; }
          .tgp-otp-grid { gap: 6px; }
          .tgp-otp-cell { height: 44px; font-size: 1.15rem; }
        }
        @media (prefers-reduced-motion: reduce) {
          .tgp-backdrop, .tgp-sheet, .tgp-panel, .tgp-card-3d, .tgp-tab-line, .tgp-autobar-fill {
            animation: none !important;
            transition: none !important;
          }
          .tgp-check-ring, .tgp-check-path { stroke-dashoffset: 0 !important; animation: none !important; }
        }
      `}</style>

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${merchantName} checkout`}
        className="tgp-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Pane: Editorial Summary Ledger */}
        <aside className="tgp-summary">
          <div style={{ width: '100%', minWidth: 0 }}>
            <div className="tgp-brand">
              <span className="tgp-mark">TG</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{merchantName}</span>
            </div>

            <div className="tgp-hero-amt">
              <div className="tgp-hero-label">Amount due</div>
              <div className="tgp-hero-num">{formattedAmount}</div>
            </div>

            <div className="tgp-meta-list">
              <div className="tgp-meta-row">
                <span className="tgp-meta-key">Order ref</span>
                <span className="tgp-meta-val">{shortRef}</span>
              </div>
              <div className="tgp-meta-row">
                <span className="tgp-meta-key">Default</span>
                <span className="tgp-meta-val">{insufficient ? 'COD fallback' : 'Twiggy Balance'}</span>
              </div>
              <div className="tgp-meta-row">
                <span className="tgp-meta-key">Session</span>
                <span className="tgp-meta-val">
                  {stage === 'success' ? 'Settled' : `${mm}:${ss}`}
                </span>
              </div>
            </div>
          </div>

          <div className="tgp-trust">
            <Lock size={12} style={{ flexShrink: 0 }} />
            <span>No real money is charged</span>
          </div>
        </aside>

        {/* Right Pane: Payment Instrument Canvas */}
        <section className="tgp-main">
          <div className="tgp-main-head">
            <span className="tgp-main-title">
              {stage === 'otp'
                ? 'Verify card'
                : stage === 'processing'
                  ? 'Authorizing'
                  : stage === 'success'
                    ? 'Receipt'
                    : stage === 'error'
                      ? 'Could not complete'
                      : 'Payment method'}
            </span>
            {stage !== 'processing' && (
              <button
                type="button"
                className="tgp-close"
                aria-label="Close checkout"
                onClick={onClose}
              >
                <X size={17} />
              </button>
            )}
          </div>

          {/* ---------- SELECT STAGE ---------- */}
          {stage === 'select' && (
            <>
              <div className="tgp-tabs" role="tablist" aria-label="Payment method">
                {METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={method === m.id}
                    data-active={method === m.id}
                    className="tgp-tab"
                    onClick={() => {
                      setMethod(m.id);
                      setErrorMsg('');
                      setCardFlipped(false);
                    }}
                  >
                    {m.label}
                  </button>
                ))}
                <span
                  className="tgp-tab-line"
                  style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
                />
              </div>

              <div className="tgp-panel" key={method}>
                {/* Wallet Balance (default) */}
                {method === 'wallet' && (
                  <div style={{ paddingTop: 4 }}>
                    <div className="tgp-balance-row">
                      <span style={{ opacity: 0.62 }}>Available balance</span>
                      <span style={{ fontWeight: 600 }}>{formatInr(activeBalance)}</span>
                    </div>
                    <div className="tgp-balance-row">
                      <span style={{ opacity: 0.62 }}>This order</span>
                      <span>−{formattedAmount}</span>
                    </div>
                    <div className="tgp-balance-row" style={{ borderBottom: 'none', paddingTop: 12 }}>
                      <span style={{ fontWeight: 600 }}>Remaining</span>
                      <span
                        style={{
                          fontWeight: 700,
                          color: insufficient ? '#b91c1c' : undefined,
                        }}
                      >
                        {insufficient
                          ? `Short by ${formatInr(amount - activeBalance)}`
                          : formatInr(balanceAfter)}
                      </span>
                    </div>
                    <div className="tgp-meter" aria-hidden="true">
                      <div
                        className="tgp-meter-fill"
                        style={{
                          width: `${usedPct}%`,
                          background: insufficient ? '#b91c1c' : undefined,
                        }}
                      />
                    </div>
                    {insufficient && (
                      <div className="tgp-note">
                        Insufficient Twiggy Balance — clicking below will place this order with Cash on delivery.
                      </div>
                    )}
                  </div>
                )}

                {/* Cash on Delivery (automatic fallback) */}
                {method === 'cod' && (
                  <div style={{ paddingTop: 8, fontSize: '0.88rem', lineHeight: 1.55 }}>
                    <div style={{ opacity: 0.8 }}>
                      Pay <strong>{formattedAmount}</strong> directly at delivery via cash or doorstep UPI QR. No advance charge is created.
                    </div>
                    {fallbackNote && <div className="tgp-note">{fallbackNote}</div>}
                  </div>
                )}

                {/* UPI */}
                {method === 'upi' && (
                  <>
                    <div className="tgp-label-row">
                      <span className="tgp-label">
                        {upiMode === 'id' ? 'UPI ID' : 'Scan with any UPI app'}
                      </span>
                      <button
                        type="button"
                        className="tgp-link"
                        onClick={() => {
                          setUpiMode((m) => (m === 'id' ? 'qr' : 'id'));
                          setErrorMsg('');
                        }}
                      >
                        {upiMode === 'id' ? 'Use QR code' : 'Enter UPI ID'}
                      </button>
                    </div>

                    {upiMode === 'id' ? (
                      <>
                        <div className="tgp-input-wrap">
                          <input
                            className="tgp-input"
                            style={{ paddingRight: 118 }}
                            value={upiId}
                            onChange={(e) => setUpiId(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handlePrimaryAction()}
                            placeholder="name@okicici"
                            autoComplete="off"
                            aria-label="UPI ID"
                          />
                          {vpaState === 'checking' && (
                            <span className="tgp-vpa-status" style={{ opacity: 0.55 }}>
                              <Loader2 size={13} className="tgp-spin" />
                            </span>
                          )}
                          {vpaState === 'valid' && (
                            <span className="tgp-vpa-status" style={{ color: '#15803d' }}>
                              <Check size={13} strokeWidth={2.5} /> Aarav S.
                            </span>
                          )}
                          {vpaState === 'invalid' && (
                            <span className="tgp-vpa-status" style={{ color: '#b91c1c' }}>
                              Declines
                            </span>
                          )}
                        </div>
                        <div className="tgp-handles">
                          {UPI_HANDLES.map((h) => (
                            <button
                              key={h}
                              type="button"
                              className="tgp-handle"
                              data-active={upiId.endsWith(h)}
                              onClick={() => handleSelectHandle(h)}
                            >
                              {h}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="tgp-qr-stage">
                        <button
                          type="button"
                          className="tgp-qr-btn"
                          onClick={handlePrimaryAction}
                          disabled={!intent || qrScanning}
                          aria-label="Simulate scanning UPI QR code"
                        >
                          <svg width="116" height="116" viewBox="0 0 21 21" shapeRendering="crispEdges">
                            <rect width="21" height="21" fill="#ffffff" />
                            {qrModules.map((row, r) =>
                              row.map((on, c) =>
                                on ? <rect key={`${r}-${c}`} x={c} y={r} width="1" height="1" fill="#141210" /> : null,
                              ),
                            )}
                            <rect x="8.3" y="8.3" width="4.4" height="4.4" rx="0.9" fill="#ffffff" />
                            <text
                              x="10.5"
                              y="11.6"
                              textAnchor="middle"
                              fontSize="3.1"
                              fontWeight="700"
                              fill="#141210"
                              fontFamily="system-ui, sans-serif"
                            >
                              ₹
                            </text>
                          </svg>
                          {qrScanning && (
                            <span className="tgp-qr-overlay">
                              <Loader2 size={24} className="tgp-spin" color="#141210" />
                            </span>
                          )}
                        </button>
                        <div style={{ fontSize: '0.82rem', lineHeight: 1.5, minWidth: 0, overflowWrap: 'break-word' }}>
                          <div style={{ fontWeight: 600 }}>{formattedAmount}</div>
                          <div style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: '0.73rem', opacity: 0.62, marginTop: 2 }}>
                            twiggy.demo@okaxis
                          </div>
                          <div style={{ fontSize: '0.76rem', opacity: 0.6, marginTop: 8 }}>
                            Click the QR to simulate approval.
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* Card with 3D flip on CVV */}
                {method === 'card' && (
                  <>
                    <div className="tgp-card-scene">
                      <div className="tgp-card-3d" data-flipped={cardFlipped}>
                        {/* Front */}
                        <div className="tgp-card-face">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                              <rect x="0.5" y="0.5" width="27" height="19" rx="3.5" fill="#d4b47c" fillOpacity="0.88" stroke="rgba(0,0,0,0.28)" />
                              <path d="M9 0.5v19M19 0.5v19M0.5 7h8.5M0.5 13h8.5M19 7h8.5M19 13h8.5" stroke="rgba(0,0,0,0.26)" strokeWidth="0.8" />
                            </svg>
                            <NetworkMark network={network} />
                          </div>
                          <div
                            style={{
                              fontFamily: 'var(--font-mono, ui-monospace, monospace)',
                              fontSize: 'clamp(0.82rem, 3.6vw, 0.98rem)',
                              letterSpacing: '0.13em',
                              fontVariantNumeric: 'tabular-nums',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                            }}
                          >
                            {cardNumber || '•••• •••• •••• ••••'}
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: '0.69rem', letterSpacing: '0.07em', opacity: 0.78, minWidth: 0 }}>
                            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {cardName || 'CARDHOLDER'}
                            </span>
                            <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                              {cardExpiry || 'MM/YY'}
                            </span>
                          </div>
                        </div>

                        {/* Back */}
                        <div className="tgp-card-face tgp-card-back">
                          <div className="tgp-magstripe" />
                          <div className="tgp-sig-row">
                            {cardCvv ? '•'.repeat(Math.max(0, cardCvv.length - 1)) + cardCvv.slice(-1) : '•••'}
                          </div>
                          <div style={{ padding: '12px 17px 0', fontSize: '0.65rem', opacity: 0.45, letterSpacing: '0.06em' }}>
                            CVV · DEMO AUTHORIZATION
                          </div>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
                      <input
                        className="tgp-input"
                        style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)', letterSpacing: '0.05em' }}
                        value={cardNumber}
                        onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                        onFocus={() => setCardFlipped(false)}
                        placeholder="Card number"
                        inputMode="numeric"
                        aria-label="Card number"
                      />
                      <div className="tgp-card-meta-row">
                        <input
                          className="tgp-input"
                          value={cardName}
                          onChange={(e) => setCardName(e.target.value.toUpperCase())}
                          onFocus={() => setCardFlipped(false)}
                          placeholder="Name"
                          aria-label="Cardholder name"
                        />
                        <input
                          className="tgp-input"
                          value={cardExpiry}
                          onChange={(e) => setCardExpiry(formatExpiry(e.target.value))}
                          onFocus={() => setCardFlipped(false)}
                          placeholder="MM/YY"
                          inputMode="numeric"
                          aria-label="Expiry"
                        />
                        <input
                          className="tgp-input"
                          type="password"
                          maxLength={4}
                          value={cardCvv}
                          onChange={(e) => setCardCvv(e.target.value.replace(/\D/g, ''))}
                          onFocus={() => setCardFlipped(true)}
                          onBlur={() => setCardFlipped(false)}
                          placeholder="CVV"
                          inputMode="numeric"
                          aria-label="CVV"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {errorMsg && (
                <div style={{ marginTop: 10, fontSize: '0.78rem', color: '#b91c1c' }}>
                  {errorMsg}
                </div>
              )}

              <button
                type="button"
                className="tgp-cta"
                disabled={!intent || qrScanning}
                onClick={handlePrimaryAction}
              >
                {!intent && <Loader2 size={15} className="tgp-spin" />}
                {primaryCtaLabel}
              </button>

              {method === 'upi' && upiMode === 'id' && (
                <div className="tgp-footnote">Demo: fail@upi simulates a decline</div>
              )}
            </>
          )}

          {/* ---------- CARD 3DS OTP ---------- */}
          {stage === 'otp' && (
            <div className="tgp-panel" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ minWidth: 0 }}>
                <button
                  type="button"
                  onClick={() => setStage('select')}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    marginBottom: 14,
                    color: 'inherit',
                    opacity: 0.62,
                    fontSize: '0.8rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    cursor: 'pointer',
                  }}
                >
                  <ArrowLeft size={14} /> Change method
                </button>

                <div style={{ fontSize: '0.85rem', opacity: 0.72, lineHeight: 1.5 }}>
                  Enter the 6-digit code sent to <strong>•••• 4210</strong> for your {network} card ending in <strong>{last4}</strong>.
                </div>

                <div className="tgp-otp-grid">
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpRefs.current[idx] = el;
                      }}
                      className="tgp-otp-cell"
                      value={digit}
                      maxLength={6}
                      inputMode="numeric"
                      aria-label={`OTP digit ${idx + 1}`}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => handleOtpChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    />
                  ))}
                </div>

                <div style={{ fontSize: '0.76rem', opacity: 0.56 }}>
                  {resendSec > 0 ? (
                    <>Resend code in 00:{String(resendSec).padStart(2, '0')}</>
                  ) : (
                    <button
                      type="button"
                      className="tgp-link"
                      onClick={() => {
                        setOtpDigits(['1', '2', '3', '4', '5', '6']);
                        setResendSec(29);
                      }}
                    >
                      Resend OTP
                    </button>
                  )}
                </div>
              </div>

              <div style={{ minWidth: 0 }}>
                <button
                  type="button"
                  className="tgp-cta"
                  disabled={otpDigits.join('').length < 6}
                  onClick={() =>
                    executePayment({ method: 'card', otp: otpDigits.join(''), card_last4: last4 })
                  }
                >
                  Verify &amp; pay {formattedAmount}
                </button>
                <div className="tgp-footnote">Demo: 123456 approves · 000000 declines</div>
              </div>
            </div>
          )}

          {/* ---------- PROCESSING ---------- */}
          {stage === 'processing' && (
            <div
              className="tgp-panel"
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 16,
                padding: '18px 4px',
              }}
            >
              {procLabels.map((lbl, idx) => {
                const done = procStep > idx;
                const active = procStep === idx;
                return (
                  <div
                    key={lbl}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      fontSize: '0.9rem',
                      fontWeight: active ? 600 : 400,
                      opacity: done || active ? 1 : 0.35,
                      transition: 'opacity 220ms ease',
                    }}
                  >
                    <span style={{ width: 18, height: 18, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                      {done ? (
                        <Check size={15} strokeWidth={2.5} color="#15803d" />
                      ) : active ? (
                        <Loader2 size={15} className="tgp-spin" />
                      ) : (
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            background: 'currentColor',
                          }}
                        />
                      )}
                    </span>
                    <span>{lbl}</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* ---------- SUCCESS RECEIPT ---------- */}
          {stage === 'success' && paidIntent && (
            <div className="tgp-panel" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ minWidth: 0 }}>
                <svg className="tgp-check-svg" viewBox="0 0 52 52" aria-hidden="true">
                  <circle className="tgp-check-ring" cx="26" cy="26" r="24" />
                  <path className="tgp-check-path" d="M16 26.5l6.8 6.8L36.5 19" />
                </svg>
                <div style={{ textAlign: 'center', fontSize: '1.15rem', fontWeight: 700, letterSpacing: '-0.02em' }}>
                  Payment confirmed
                </div>

                <div className="tgp-meta-list" style={{ marginTop: 20 }}>
                  <div className="tgp-meta-row">
                    <span className="tgp-meta-key">Method</span>
                    <span className="tgp-meta-val">{methodSummaryLabel()}</span>
                  </div>
                  {settledBalance !== null && String(paidIntent.method ?? method).toLowerCase() === 'wallet' && (
                    <div className="tgp-meta-row">
                      <span className="tgp-meta-key">Remaining</span>
                      <span className="tgp-meta-val">{formatInr(settledBalance)}</span>
                    </div>
                  )}
                  {fallbackNote && String(paidIntent.method ?? method).toLowerCase() === 'cod' && (
                    <div className="tgp-meta-row">
                      <span className="tgp-meta-key">Note</span>
                      <span className="tgp-meta-val">Wallet short → COD</span>
                    </div>
                  )}
                  <div className="tgp-meta-row">
                    <span className="tgp-meta-key">Reference</span>
                    <button
                      type="button"
                      className="tgp-copy-btn"
                      onClick={handleCopyRef}
                    >
                      <span className="tgp-copy-text">{paidIntent.reference ?? paidIntent.id}</span>
                      <Copy size={12} style={{ flexShrink: 0 }} />
                      {copied && <span style={{ color: '#15803d', flexShrink: 0 }}>Copied</span>}
                    </button>
                  </div>
                  {sig && (
                    <div className="tgp-meta-row">
                      <span className="tgp-meta-key">Signature</span>
                      <span className="tgp-meta-val">{String(sig).slice(0, 14)}…</span>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ minWidth: 0 }}>
                <button
                  type="button"
                  className="tgp-cta"
                  onClick={() => completeAndRedirect(paidIntent)}
                >
                  Continue to order
                </button>
                <div className="tgp-autobar" aria-hidden="true">
                  <div className="tgp-autobar-fill" />
                </div>
              </div>
            </div>
          )}

          {/* ---------- ERROR ---------- */}
          {stage === 'error' && (
            <div className="tgp-panel" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <div style={{ fontSize: '1.02rem', fontWeight: 600 }}>Payment declined</div>
              <div style={{ fontSize: '0.86rem', opacity: 0.68, marginTop: 6, lineHeight: 1.5, overflowWrap: 'break-word' }}>
                {errorMsg || 'The issuer declined this transaction.'}
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 22 }}>
                <button
                  type="button"
                  className="tgp-cta"
                  style={{ marginTop: 0 }}
                  onClick={() => {
                    if (intentErr) initIntent();
                    else {
                      setErrorMsg('');
                      setStage('select');
                    }
                  }}
                >
                  {intentErr ? 'Retry checkout' : 'Choose another method'}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}