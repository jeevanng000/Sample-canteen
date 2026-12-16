import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  BANK_OPTIONS,
  WALLET_OPTIONS,
  buildUpiDeepLink,
  formatCardNumberInput,
  formatExpiryInput,
  type SaptienPayMethod,
  type SaptienPaySessionPublic,
} from '../utils/saptienPayLogic';
import { generateQrCodeMatrix } from '../utils/qrCode';

interface SaptienPayCheckoutPanelProps {
  session: SaptienPaySessionPublic;
  onSuccess: (paidSession: SaptienPaySessionPublic) => void | Promise<void>;
  onCancel?: (cancelledSession?: SaptienPaySessionPublic) => void;
  showOpenStandaloneLink?: boolean;
}

export const SaptienPayCheckoutPanel: React.FC<SaptienPayCheckoutPanelProps> = ({
  session,
  onSuccess,
  onCancel,
  showOpenStandaloneLink = false,
}) => {
  const [method, setMethod] = useState<SaptienPayMethod>('upi_qr');
  const [upiId, setUpiId] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvv, setCvv] = useState('');
  const [holderName, setHolderName] = useState(session.customerName || '');
  const [bankCode, setBankCode] = useState<string>(BANK_OPTIONS[0].code);
  const [walletCode, setWalletCode] = useState<string>(WALLET_OPTIONS[0].code);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(session.failureReason || null);
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.floor((session.expiresAtMs - Date.now()) / 1000))
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSecondsLeft(Math.max(0, Math.floor((session.expiresAtMs - Date.now()) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session.expiresAtMs]);

  const upiUri = useMemo(
    () =>
      buildUpiDeepLink({
        orderId: session.orderId,
        amount: session.amount,
        merchantUpiId: session.merchantUpiId,
        merchantName: session.merchantName,
      }),
    [session.orderId, session.amount, session.merchantUpiId, session.merchantName]
  );

  const qrMatrix = useMemo(() => generateQrCodeMatrix(upiUri), [upiUri]);
  const quietZone = 3;
  const qrViewBox = qrMatrix.length + quietZone * 2;

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');

  const submitAuthorization = async (simulateOutcome: 'success' | 'decline') => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/gateway/sessions/${encodeURIComponent(session.sessionId)}/authorize`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method,
            upiId,
            cardNumber,
            expiry,
            cvv,
            holderName,
            bankCode,
            walletCode,
            simulateOutcome,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.session) {
        setErrorMsg(
          typeof data.error === 'string' && data.error
            ? data.error
            : 'Payment authorization failed. Please check your details and retry.'
        );
        return;
      }
      await onSuccess(data.session as SaptienPaySessionPublic);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not reach SaptienPay Gateway server. Please retry.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/gateway/sessions/${encodeURIComponent(session.sessionId)}/cancel`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }
      );
      const data = await res.json().catch(() => ({}));
      onCancel?.(data.session as SaptienPaySessionPublic | undefined);
    } catch {
      onCancel?.(undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemoCard = () => {
    setCardNumber('4111 1111 1111 1111');
    setExpiry('12/29');
    setCvv('734');
    setHolderName(session.customerName || 'Ananya Krishnan');
    setErrorMsg(null);
  };

  const methodTabs: { id: SaptienPayMethod; label: string; Icon: React.FC<{ className?: string }> }[] =
    [
      { id: 'upi_qr', label: 'UPI QR', Icon: QrCode },
      { id: 'upi_id', label: 'UPI ID', Icon: Smartphone },
      { id: 'card', label: 'Card', Icon: CreditCard },
      { id: 'netbanking', label: 'Bank', Icon: Building2 },
      { id: 'wallet', label: 'Wallet', Icon: Wallet },
    ];

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
      {/* Branded SaptienPay Gateway Header */}
      <div className="bg-slate-900 px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-sm font-bold tracking-tight">SaptienPay Gateway</p>
              <p className="text-[11px] text-slate-300">{session.merchantName}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1 font-mono text-[10px] font-semibold text-emerald-300">
              <Lock className="h-3 w-3" />
              HMAC-SHA256
            </span>
            <span className="rounded-lg bg-white/10 px-2 py-1 font-mono text-[11px] font-semibold tabular-nums text-amber-300">
              {mins}:{secs}
            </span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-2 border-t border-white/10 pt-3">
          <div>
            <p className="text-[11px] text-slate-400">Payable Amount</p>
            <p className="font-mono text-2xl font-extrabold tabular-nums text-white">
              ₹{session.amount}
            </p>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-300">
            <p>Order: {session.orderId}</p>
            <p className="text-slate-400">Session: {session.sessionId}</p>
          </div>
        </div>
      </div>

      <div className="space-y-4 p-5">
        {showOpenStandaloneLink && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-900">
            <span>Hosted gateway session active</span>
            <a
              href={`/?portal=gateway&session=${encodeURIComponent(session.sessionId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-sky-700 underline"
            >
              <span>Open in Gateway Tab</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        {/* Payment Method Selector */}
        <div role="tablist" aria-label="Payment methods" className="grid grid-cols-5 gap-1.5">
          {methodTabs.map(({ id, label, Icon }) => {
            const active = method === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setMethod(id);
                  setErrorMsg(null);
                }}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                  active
                    ? 'border-amber-400 bg-amber-50 text-amber-900 shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Payment Method Form Body */}
        {method === 'upi_qr' && (
          <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-center">
            <p className="text-xs font-bold text-slate-900">
              Scan with GPay, PhonePe, Paytm, or BHIM
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
              VPA: {session.merchantUpiId}
            </p>
            <div className="mt-3 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xs">
              <svg
                role="img"
                aria-label={`UPI payment QR code for ₹${session.amount}`}
                viewBox={`0 0 ${qrViewBox} ${qrViewBox}`}
                className="h-36 w-36"
                shapeRendering="crispEdges"
              >
                <rect width={qrViewBox} height={qrViewBox} fill="#ffffff" />
                {qrMatrix.map((row, r) =>
                  row.map((cell, c) =>
                    cell ? (
                      <rect
                        key={`${r}-${c}`}
                        x={c + quietZone}
                        y={r + quietZone}
                        width={1}
                        height={1}
                        fill="#0f172a"
                      />
                    ) : null
                  )
                )}
              </svg>
            </div>
            <p className="mt-2.5 text-[11px] text-slate-500">
              After scanning or tapping below, SaptienPay verifies capture via HMAC signature.
            </p>
          </div>
        )}

        {method === 'upi_id' && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <label className="block text-xs font-semibold text-slate-700" htmlFor="sp-upi-id">
              Enter your UPI ID
            </label>
            <input
              id="sp-upi-id"
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="student.name@okicici"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {['ananya@okicici', 'rohan@ybl', 'campus@oksbi'].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setUpiId(sample)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        )}

        {method === 'card' && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">Debit / Credit Card</span>
              <button
                type="button"
                onClick={fillDemoCard}
                className="rounded-lg bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-200 cursor-pointer"
              >
                Fill Demo Test Card
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600" htmlFor="sp-card-num">
                Card Number
              </label>
              <input
                id="sp-card-num"
                type="text"
                inputMode="numeric"
                value={cardNumber}
                onChange={(e) => setCardNumber(formatCardNumberInput(e.target.value))}
                placeholder="4111 1111 1111 1111"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600" htmlFor="sp-card-exp">
                  Expiry (MM/YY)
                </label>
                <input
                  id="sp-card-exp"
                  type="text"
                  inputMode="numeric"
                  value={expiry}
                  onChange={(e) => setExpiry(formatExpiryInput(e.target.value))}
                  placeholder="12/29"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600" htmlFor="sp-card-cvv">
                  CVV
                </label>
                <input
                  id="sp-card-cvv"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={cvv}
                  onChange={(e) => setCvv(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="734"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600" htmlFor="sp-card-name">
                Cardholder Name
              </label>
              <input
                id="sp-card-name"
                type="text"
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                placeholder="Ananya Krishnan"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-amber-500"
              />
            </div>
          </div>
        )}

        {method === 'netbanking' && (
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <label className="block text-xs font-semibold text-slate-700" htmlFor="sp-bank">
              Choose Bank
            </label>
            <select
              id="sp-bank"
              value={bankCode}
              onChange={(e) => setBankCode(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900"
            >
              {BANK_OPTIONS.map((bank) => (
                <option key={bank.code} value={bank.code}>
                  {bank.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {method === 'wallet' && (
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <p className="text-xs font-semibold text-slate-700">Select Campus or UPI Wallet</p>
            <div className="space-y-2">
              {WALLET_OPTIONS.map((wallet) => (
                <label
                  key={wallet.code}
                  className={`flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2 text-xs font-semibold ${
                    walletCode === wallet.code
                      ? 'border-amber-400 bg-amber-50 text-amber-950'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <span>{wallet.name}</span>
                  <input
                    type="radio"
                    name="sp-wallet"
                    checked={walletCode === wallet.code}
                    onChange={() => setWalletCode(wallet.code)}
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={submitting || secondsLeft === 0}
            onClick={() => void submitAuthorization('success')}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white shadow-md transition hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>
              {submitting
                ? 'Authorizing with SaptienPay...'
                : `Authorize & Pay ₹${session.amount}`}
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitAuthorization('decline')}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50 cursor-pointer"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span>Simulate Decline</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleCancel()}
              className="flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
            >
              Cancel &amp; Return
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
