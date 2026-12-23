import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
  Wallet,
  XCircle,
} from 'lucide-react';
import { authorizedFetch } from '../utils/apiClient';
import {
  BANK_OPTIONS,
  WALLET_OPTIONS,
  buildPersonalSafeUpiQrUri,
  buildUpiDeepLink,
  formatCardNumberInput,
  formatCleanOrderNote,
  formatExpiryInput,
  sanitizeUpiAscii,
  validateUpiId,
  validateUpiUtr,
  type SaptienPayMethod,
  type SaptienPaySessionPublic,
} from '../utils/saptienPayLogic';
import { generateQrCodeMatrix } from '../utils/qrCode';

const SessionCountdownBadge = React.memo<{
  expiresAtMs: number;
  onExpire: () => void;
}>(({ expiresAtMs, onExpire }) => {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000))
  );

  useEffect(() => {
    const computeLeft = () => Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
    const initial = computeLeft();
    setSecondsLeft(initial);
    if (initial === 0) {
      onExpire();
      return undefined;
    }
    const timer = window.setInterval(() => {
      const next = computeLeft();
      setSecondsLeft(next);
      if (next === 0) {
        onExpire();
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAtMs, onExpire]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');

  return (
    <span className="rounded-lg bg-white/10 px-2 py-1 font-mono text-[11px] font-semibold tabular-nums text-amber-300">
      {mins}:{secs}
    </span>
  );
});

SessionCountdownBadge.displayName = 'SessionCountdownBadge';

interface SaptienPayCheckoutPanelProps {
  session: SaptienPaySessionPublic;
  requireUtrOnLiveUpi?: boolean;
  onSuccess: (paidSession: SaptienPaySessionPublic) => void | Promise<void>;
  onCancel?: (cancelledSession?: SaptienPaySessionPublic) => void;
  showOpenStandaloneLink?: boolean;
}

export const SaptienPayCheckoutPanel: React.FC<SaptienPayCheckoutPanelProps> = ({
  session,
  requireUtrOnLiveUpi = true,
  onSuccess,
  onCancel,
  showOpenStandaloneLink = false,
}) => {
  const isLiveMode = session.isTestMode === false;

  const [method, setMethod] = useState<SaptienPayMethod>('upi_qr');
  const [upiId, setUpiId] = useState('');
  const [upiUtr, setUpiUtr] = useState('');
  const [copiedVpa, setCopiedVpa] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [savedQr, setSavedQr] = useState(false);
  const [useBusinessAutoFillQr, setUseBusinessAutoFillQr] = useState(false);
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvv, setCvv] = useState('');
  const [holderName, setHolderName] = useState(session.customerName || '');
  const [bankCode, setBankCode] = useState<string>(BANK_OPTIONS[0].code);
  const [walletCode, setWalletCode] = useState<string>(WALLET_OPTIONS[0].code);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(session.failureReason || null);
  const [isExpired, setIsExpired] = useState(() => session.expiresAtMs <= Date.now());

  useEffect(() => {
    setIsExpired(session.expiresAtMs <= Date.now());
  }, [session.expiresAtMs]);

  const handleSessionExpire = useCallback(() => {
    setIsExpired(true);
  }, []);

  useEffect(() => {
    setUseBusinessAutoFillQr(false);
  }, [session.sessionId]);

  useEffect(() => {
    if (isLiveMode && method !== 'upi_qr' && method !== 'upi_id') {
      setMethod('upi_qr');
    }
  }, [isLiveMode, method]);

  const merchantVpaCheck = useMemo(
    () => validateUpiId(session.merchantUpiId || '', { allowPlaceholder: false }),
    [session.merchantUpiId]
  );

  // Default to a static QR (pa + pn + cu=INR only, no tr/tn/am) so PhonePe, GPay, Paytm,
  // and BHIM never decline payments to personal/P2P UPI IDs for security reasons.
  // Business/Merchant UPI IDs can toggle Auto-Fill ₹ to include amount and a clean order note.
  const staticUpiUri = useMemo(
    () =>
      merchantVpaCheck.valid
        ? buildPersonalSafeUpiQrUri({
            merchantUpiId: merchantVpaCheck.normalized,
            merchantName: sanitizeUpiAscii(session.merchantName, 40),
          })
        : '',
    [merchantVpaCheck.valid, merchantVpaCheck.normalized, session.merchantName]
  );

  const businessUpiUri = useMemo(
    () =>
      merchantVpaCheck.valid
        ? buildUpiDeepLink({
            orderId: session.orderId,
            amount: session.amount,
            merchantUpiId: merchantVpaCheck.normalized,
            merchantName: sanitizeUpiAscii(session.merchantName, 40),
            note: formatCleanOrderNote(session.orderId),
            includeTr: false,
          })
        : '',
    [merchantVpaCheck.valid, merchantVpaCheck.normalized, session.orderId, session.amount, session.merchantName]
  );

  const upiUri = useBusinessAutoFillQr ? businessUpiUri : staticUpiUri;

  const qrMatrix = useMemo(() => (upiUri ? generateQrCodeMatrix(upiUri) : []), [upiUri]);
  const quietZone = 3;
  const qrViewBox = qrMatrix.length > 0 ? qrMatrix.length + quietZone * 2 : 0;
  // Merge contiguous horizontal dark modules into a single SVG <path> instead of
  // 1,200+ individual <rect> nodes for instant zero-lag rendering on low-RAM phones.
  const qrSvgPath = useMemo(() => {
    if (qrMatrix.length === 0) return '';
    const segments: string[] = [];
    for (let r = 0; r < qrMatrix.length; r++) {
      const row = qrMatrix[r];
      const y = r + quietZone;
      let c = 0;
      while (c < row.length) {
        if (!row[c]) {
          c++;
          continue;
        }
        const start = c;
        while (c < row.length && row[c]) c++;
        segments.push(`M${start + quietZone} ${y}h${c - start}v1h-${c - start}z`);
      }
    }
    return segments.join('');
  }, [qrMatrix]);

  // Respect Admin's requireUtrOnLiveUpi setting (server also enforces the same rule).
  const needsUtr =
    isLiveMode &&
    Boolean(requireUtrOnLiveUpi) &&
    (method === 'upi_qr' || method === 'upi_id');

  const handleCopyVpa = async () => {
    if (!merchantVpaCheck.valid) return;
    try {
      await navigator.clipboard?.writeText(merchantVpaCheck.normalized);
    } catch {
      // ignore clipboard errors
    }
    setCopiedVpa(true);
    window.setTimeout(() => setCopiedVpa(false), 2000);
  };

  const handleCopyAmount = async () => {
    try {
      await navigator.clipboard?.writeText(String(session.amount));
    } catch {
      // ignore clipboard errors
    }
    setCopiedAmount(true);
    window.setTimeout(() => setCopiedAmount(false), 2000);
  };

  const handleSaveQrPng = () => {
    if (qrMatrix.length === 0 || typeof document === 'undefined') return;
    try {
      const moduleCount = qrMatrix.length;
      const totalModules = moduleCount + quietZone * 2;
      const scale = Math.max(8, Math.floor(440 / totalModules));
      const size = totalModules * scale;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#0f172a';
      for (let r = 0; r < moduleCount; r++) {
        for (let c = 0; c < qrMatrix[r].length; c++) {
          if (qrMatrix[r][c]) {
            ctx.fillRect((c + quietZone) * scale, (r + quietZone) * scale, scale, scale);
          }
        }
      }
      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `saptien-upi-${session.orderId.slice(-6)}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setSavedQr(true);
      window.setTimeout(() => setSavedQr(false), 3000);
    } catch {
      // ignore canvas/download errors
    }
  };

  const submitAuthorization = async (simulateOutcome: 'success' | 'decline') => {
    setErrorMsg(null);

    if (isLiveMode && !merchantVpaCheck.valid) {
      setErrorMsg(
        merchantVpaCheck.reason ||
          'Merchant has not verified a real receiving UPI ID yet. Ask Canteen Admin to configure it.'
      );
      return;
    }

    if (simulateOutcome === 'success' && (needsUtr || upiUtr.trim())) {
      const utrCheck = validateUpiUtr(upiUtr);
      if (!utrCheck.valid) {
        setErrorMsg(utrCheck.reason || 'Enter a valid 12-digit UPI UTR reference.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (session.sessionId.startsWith('sp_sandbox_local_')) {
        if (simulateOutcome === 'decline') {
          setErrorMsg('Simulated bank decline triggered. Switch to Success or retry.');
          return;
        }
        const paidSession: SaptienPaySessionPublic = {
          ...session,
          status: 'PAID',
          method,
          paymentId: `sp_pay_proto_${Date.now().toString(36)}`,
          instrumentLabel:
            method === 'upi_id' && upiId.trim()
              ? `UPI (${upiId.trim()})`
              : method === 'card'
                ? 'Visa Test Card'
                : method === 'netbanking'
                  ? `NetBanking (${bankCode})`
                  : method === 'wallet'
                    ? `Wallet (${walletCode})`
                    : 'UPI QR (Sandbox)',
          ...(upiUtr.trim() ? { upiUtr: upiUtr.trim() } : {}),
          receiptSignature: `proto_hmac_${Date.now().toString(36)}`,
          updatedAtIso: new Date().toISOString(),
        };
        await onSuccess(paidSession);
        return;
      }

      const res = await authorizedFetch(
        `/api/gateway/sessions/${encodeURIComponent(session.sessionId)}/authorize`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method,
            upiId,
            upiUtr: upiUtr.trim(),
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
    if (session.sessionId.startsWith('sp_sandbox_local_')) {
      onCancel?.({ ...session, status: 'CANCELLED' });
      return;
    }
    setSubmitting(true);
    try {
      const res = await authorizedFetch(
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
    isLiveMode
      ? [
          { id: 'upi_qr', label: 'UPI QR', Icon: QrCode },
          { id: 'upi_id', label: 'UPI ID', Icon: Smartphone },
        ]
      : [
          { id: 'upi_qr', label: 'UPI QR', Icon: QrCode },
          { id: 'upi_id', label: 'UPI ID', Icon: Smartphone },
          { id: 'card', label: 'Card', Icon: CreditCard },
          { id: 'netbanking', label: 'Bank', Icon: Building2 },
          { id: 'wallet', label: 'Wallet', Icon: Wallet },
        ];

  return (
    <div className="ios-glass-drawer rounded-3xl border border-slate-200 bg-white shadow-xl dark:border-slate-700/80 dark:bg-slate-900">
      {/* Branded SaptienPay Gateway Header */}
      <div className="rounded-t-3xl border-b border-white/10 bg-slate-900 px-5 py-4 text-white dark:bg-slate-950">
        <div className="flex flex-wrap items-center justify-between gap-2 pr-8 sm:pr-0">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-sm font-bold tracking-tight text-white">
                SaptienPay Gateway
              </p>
              <p className="text-[11px] text-slate-300">
                {sanitizeUpiAscii(session.merchantName, 40) || 'Saptien Canteen'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[10px] font-semibold ${
                isLiveMode
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-400/20 text-amber-300'
              }`}
            >
              <Lock className="h-3 w-3" />
              {isLiveMode ? 'LIVE UPI' : 'SANDBOX · HMAC'}
            </span>
            <SessionCountdownBadge
              expiresAtMs={session.expiresAtMs}
              onExpire={handleSessionExpire}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-2 border-t border-white/10 pt-3">
          <div>
            <p className="text-[11px] text-slate-300">Payable Amount</p>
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
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-900 dark:border-sky-500/35 dark:bg-sky-900/30 dark:text-sky-200">
            <span>Hosted gateway session active</span>
            <a
              href={`/?portal=gateway&session=${encodeURIComponent(session.sessionId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-sky-700 underline dark:text-sky-300"
            >
              <span>Open in Gateway Tab</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        {/* Payment Method Selector */}
        <div
          role="tablist"
          aria-label="Payment methods"
          className={`grid gap-1.5 ${isLiveMode ? 'grid-cols-2' : 'grid-cols-5'}`}
        >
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
                  active ? 'mac-pill-active' : 'mac-pill-inactive'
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
          <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-center dark:border-slate-700/80 dark:bg-slate-800/70">
            {merchantVpaCheck.valid && upiUri && qrViewBox > 0 ? (
              <>
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Step 1 · Pay ₹{session.amount} via Paytm, GPay, PhonePe, or BHIM
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                  <span
                    data-testid="checkout-merchant-vpa"
                    className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200"
                  >
                    {merchantVpaCheck.normalized}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyVpa}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] font-bold text-slate-800 hover:bg-slate-100 dark:border-white/20 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                  >
                    {copiedVpa ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedVpa ? 'UPI Copied' : 'Copy UPI ID'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyAmount}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] font-bold text-slate-800 hover:bg-slate-100 dark:border-white/20 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                  >
                    {copiedAmount ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedAmount ? 'Copied' : `Copy ₹${session.amount}`}</span>
                  </button>
                </div>

                <div className="qr-paper-card mt-3 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xs">
                  <svg
                    role="img"
                    aria-label={
                      useBusinessAutoFillQr
                        ? `UPI payment QR code for ₹${session.amount}`
                        : 'Static UPI payment QR code'
                    }
                    viewBox={`0 0 ${qrViewBox} ${qrViewBox}`}
                    className="h-36 w-36"
                    shapeRendering="crispEdges"
                  >
                    <rect width={qrViewBox} height={qrViewBox} fill="#ffffff" />
                    <path d={qrSvgPath} fill="#0f172a" />
                  </svg>
                </div>

                <div className="mt-2.5 inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[10px] font-bold dark:border-white/15 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setUseBusinessAutoFillQr(false)}
                    className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${
                      !useBusinessAutoFillQr
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Safe QR (All Apps)
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseBusinessAutoFillQr(true)}
                    className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${
                      useBusinessAutoFillQr
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Auto-Fill ₹{session.amount} (Business UPI)
                  </button>
                </div>

                <p className="mt-2 text-[11px] font-bold text-slate-800 dark:text-slate-100">
                  {useBusinessAutoFillQr
                    ? `Business UPI mode · Auto-fills ₹${session.amount}`
                    : `Scan & pay ₹${session.amount} inside PhonePe, GPay, Paytm, or BHIM`}
                </p>

                <button
                  type="button"
                  data-testid="checkout-save-qr-btn"
                  onClick={handleSaveQrPng}
                  className="mt-2.5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-slate-900 bg-slate-900 px-3 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-slate-800 dark:border-white dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200 cursor-pointer"
                >
                  {savedQr ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>{savedQr ? 'Safe QR Saved to Photos' : 'Save Safe QR for Paytm / GPay / PhonePe'}</span>
                </button>

                <div className="mt-2.5 w-full rounded-xl border border-slate-200 bg-white/80 p-2.5 text-left dark:border-white/10 dark:bg-slate-900/60">
                  <label className="flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={useBusinessAutoFillQr}
                      onChange={(e) => setUseBusinessAutoFillQr(e.target.checked)}
                      data-testid="toggle-business-upi-autofill"
                      className="h-3.5 w-3.5 rounded accent-amber-500"
                    />
                    <span>Merchant / Business UPI ID? Enable 1-tap auto-fill ₹{session.amount}</span>
                  </label>
                  {useBusinessAutoFillQr ? (
                    <a
                      href={businessUpiUri}
                      data-testid="checkout-upi-app-link"
                      className="mt-2 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-600 bg-emerald-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-emerald-500"
                    >
                      <Smartphone className="h-4 w-4" />
                      <span>Open Business UPI App · ₹{session.amount}</span>
                    </a>
                  ) : (
                    <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                      PhonePe blocks direct browser links and pre-filled QRs on personal UPI IDs (&ldquo;declined for security reasons&rdquo;). Use <strong>Copy UPI ID</strong> or <strong>Save Safe QR</strong> above to pay smoothly in any UPI app.
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-200">
                <p className="font-bold">
                  {isLiveMode
                    ? 'Merchant UPI ID Not Configured'
                    : 'Sandbox Simulation Mode (No Real VPA Configured)'}
                </p>
                <p className="mt-1 text-[11px]">
                  {isLiveMode
                    ? 'Ask the Canteen Admin to save and verify a real receiving UPI ID in Merchant Setup before accepting Live payments.'
                    : 'No real merchant UPI ID is saved yet. Configure a real UPI ID in Admin to enable real QR scanning, or click Authorize & Pay below to test the checkout flow.'}
                </p>
              </div>
            )}

            <div className="mt-3 w-full border-t border-slate-200 pt-3 text-left dark:border-white/10">
              <label
                htmlFor="sp-upi-utr"
                className="block text-[11px] font-extrabold text-slate-900 dark:text-slate-100"
              >
                {needsUtr
                  ? 'Step 2 · Paste 12-Digit UPI UTR / Ref No. *'
                  : isLiveMode
                    ? 'Step 2 · 12-Digit UPI UTR / Ref No. (Optional — Kitchen verifies credit)'
                    : '12-Digit UPI UTR / Reference ID (Optional in Test Sandbox)'}
              </label>
              <input
                id="sp-upi-utr"
                data-testid="sp-upi-utr-input"
                type="text"
                inputMode="text"
                maxLength={45}
                value={upiUtr}
                onChange={(e) => {
                  setUpiUtr(e.target.value.toUpperCase());
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="e.g. 435189024612"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-canteen-accent dark:border-white/20 dark:bg-slate-900 dark:text-slate-100"
              />
              <p className="mt-1 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                {needsUtr
                  ? 'Find "UPI Transaction ID" (GPay), "UTR" (PhonePe), or "UPI Ref No." (Paytm) on your payment receipt and paste it above. Spaces and "UTR:" prefixes are stripped automatically.'
                  : isLiveMode
                    ? 'Paste your 12-digit UTR for instant matching, or leave blank and Kitchen will confirm your incoming credit manually.'
                    : 'Leave blank to test instantly in Sandbox mode, or enter a 12-digit UTR to test receipt tracking.'}
              </p>
            </div>
          </div>
        )}

        {method === 'upi_id' && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/70">
            <p className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Merchant Receiving VPA:{' '}
              <span className="text-slate-900 dark:text-slate-100">
                {merchantVpaCheck.valid ? merchantVpaCheck.normalized : 'Not configured'}
              </span>
            </p>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200" htmlFor="sp-upi-id">
              Enter your UPI ID
            </label>
            <input
              id="sp-upi-id"
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="student.name@okicici"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
            {!isLiveMode && (
              <div className="flex flex-wrap gap-1.5">
                {['ananya@okicici', 'rohan@ybl', 'campus@oksbi'].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setUpiId(sample)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            )}

            <div>
              <label
                htmlFor="sp-upi-id-utr"
                className="block text-[11px] font-bold text-slate-800 dark:text-slate-200"
              >
                {needsUtr
                  ? '12-Digit UPI UTR / Transaction ID *'
                  : isLiveMode
                    ? '12-Digit UPI UTR / Ref No. (Optional — Kitchen verifies credit)'
                    : '12-Digit UPI UTR / Reference (Optional)'}
              </label>
              <input
                id="sp-upi-id-utr"
                type="text"
                maxLength={35}
                value={upiUtr}
                onChange={(e) => {
                  setUpiUtr(e.target.value.toUpperCase());
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="e.g. 435189024612"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        )}

        {method === 'card' && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/70">
            {isLiveMode && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-900/30 dark:text-amber-200">
                Real-money settlement runs via UPI QR / UPI App above unless external card processor keys are enabled on the server.
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Debit / Credit Card
              </span>
              {!isLiveMode && (
                <button
                  type="button"
                  onClick={fillDemoCard}
                  className="rounded-lg bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-200 cursor-pointer"
                >
                  Fill Sandbox Test Card
                </button>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300" htmlFor="sp-card-num">
                Card Number
              </label>
              <input
                id="sp-card-num"
                type="text"
                inputMode="numeric"
                value={cardNumber}
                onChange={(e) => setCardNumber(formatCardNumberInput(e.target.value))}
                placeholder="4111 1111 1111 1111"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300" htmlFor="sp-card-exp">
                  Expiry (MM/YY)
                </label>
                <input
                  id="sp-card-exp"
                  type="text"
                  inputMode="numeric"
                  value={expiry}
                  onChange={(e) => setExpiry(formatExpiryInput(e.target.value))}
                  placeholder="12/29"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300" htmlFor="sp-card-cvv">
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
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300" htmlFor="sp-card-name">
                Cardholder Name
              </label>
              <input
                id="sp-card-name"
                type="text"
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                placeholder="Ananya Krishnan"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        )}

        {method === 'netbanking' && (
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/70">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200" htmlFor="sp-bank">
              Choose Bank
            </label>
            <select
              id="sp-bank"
              value={bankCode}
              onChange={(e) => setBankCode(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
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
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/70">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Select Campus or UPI Wallet
            </p>
            <div className="space-y-2">
              {WALLET_OPTIONS.map((wallet) => (
                <label
                  key={wallet.code}
                  className={`flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2 text-xs font-semibold ${
                    walletCode === wallet.code
                      ? 'border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-400/60 dark:bg-amber-500/20 dark:text-amber-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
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
            className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-800 dark:border-red-500/40 dark:bg-red-900/30 dark:text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={submitting || isExpired}
            data-testid="sp-confirm-pay-btn"
            onClick={() => void submitAuthorization('success')}
            className="mac-pill-active flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-extrabold shadow-md transition disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>
              {submitting
                ? 'Verifying with SaptienPay...'
                : needsUtr
                  ? `I Have Paid · Verify UTR & Order (₹${session.amount})`
                  : isLiveMode
                    ? `I Have Paid · Place Order (₹${session.amount})`
                    : `Authorize & Pay ₹${session.amount}`}
            </span>
          </button>

          {!isLiveMode ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitAuthorization('decline')}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100 dark:border-red-500/40 dark:bg-red-900/30 dark:text-red-200 disabled:opacity-50 cursor-pointer"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>Simulate Decline</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCancel()}
                className="flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                Cancel &amp; Return
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleCancel()}
              className="flex min-h-[40px] w-full items-center justify-center rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
            >
              Cancel &amp; Return
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
