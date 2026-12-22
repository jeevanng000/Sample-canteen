import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import { authorizedFetch } from '../utils/apiClient';
import { validateUpiId, type SaptienPaySessionPublic } from '../utils/saptienPayLogic';
import { SaptienPayCheckoutPanel } from './SaptienPayCheckoutPanel';

interface LedgerResponse {
  gateway: {
    name: string;
    merchantName: string;
    merchantUpiId: string;
    signatureAlgorithm: string;
    status: string;
  };
  summary: {
    totalSessions: number;
    capturedVolume: number;
    capturedCount: number;
    refundedVolume: number;
    refundedCount: number;
    pendingCount: number;
    failedOrCancelledCount: number;
  };
  sessions: SaptienPaySessionPublic[];
}

export const SaptienPayGatewayView: React.FC = () => {
  const { currentUser, settings, orders, isPrototypeMode, isLiveFirebaseSyncActive, navigateToPortal } =
    useCanteen();

  const [urlSessionId, setUrlSessionId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('session');
  });

  const [activeSession, setActiveSession] = useState<SaptienPaySessionPublic | null>(null);
  const [completedSession, setCompletedSession] = useState<SaptienPaySessionPublic | null>(null);
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sandbox launcher state for payment testing
  const [demoAmount, setDemoAmount] = useState('55');
  const [demoOrderRef, setDemoOrderRef] = useState(() => `sandbox_${Date.now().toString().slice(-6)}`);
  const [creatingDemo, setCreatingDemo] = useState(false);

  const buildLocalPreviewLedger = useCallback((): LedgerResponse => {
    const gatewayOrders = orders.filter((o) => o.paymentMode === 'saptienpay' || Boolean(o.paymentId));
    const sessions: SaptienPaySessionPublic[] = gatewayOrders.map((o) => ({
      sessionId: `sp_sess_${o.id.slice(-10)}`,
      gatewayOrderId: `gw_${o.id.slice(-10)}`,
      orderId: o.id,
      amount: o.totalAmount,
      currency: 'INR',
      merchantName: settings.merchantName || 'Saptien - Sapthagiri NPS University',
      merchantUpiId: o.merchantUpiId || settings.merchantUpiId || 'saptien.canteen@okaxis',
      customerName: o.userName,
      customerEmail: o.userEmail,
      isTestMode: settings.testMode !== false,
      status: o.refundStatus === 'processed' ? 'REFUNDED' : 'PAID',
      paymentId: o.paymentId,
      upiUtr: o.upiUtr,
      instrumentLabel: o.paymentChannelLabel || 'SaptienPay · Preview',
      signature: `proto_sig_${o.id.slice(-8)}`,
      createdAtIso: new Date(o.createdAtMs).toISOString(),
      updatedAtIso: new Date(o.updatedAtMs || o.createdAtMs).toISOString(),
      expiresAtMs: o.createdAtMs + 15 * 60 * 1000,
    }));
    const captured = sessions.filter((s) => s.status === 'PAID');
    const refunded = sessions.filter((s) => s.status === 'REFUNDED');
    return {
      gateway: {
        name: 'SaptienPay Gateway',
        merchantName: settings.merchantName || 'Saptien - Sapthagiri NPS University',
        merchantUpiId: settings.merchantUpiId || 'saptien.canteen@okaxis',
        signatureAlgorithm: 'HMAC-SHA256',
        status: settings.testMode !== false ? 'TEST_MODE' : 'LIVE_ACTIVE',
      },
      summary: {
        totalSessions: sessions.length,
        capturedVolume: captured.reduce((sum, s) => sum + s.amount, 0),
        capturedCount: captured.length,
        refundedVolume: refunded.reduce((sum, s) => sum + s.amount, 0),
        refundedCount: refunded.length,
        pendingCount: 0,
        failedOrCancelledCount: 0,
      },
      sessions,
    };
  }, [orders, settings.merchantName, settings.merchantUpiId, settings.testMode]);

  const loadLedger = useCallback(async () => {
    const allowOfflineFallback = isPrototypeMode && !isLiveFirebaseSyncActive;
    try {
      const res = await authorizedFetch('/api/gateway/ledger');
      if (res.ok) {
        const data = (await res.json()) as LedgerResponse;
        setLedger(data);
        return;
      }
      if (allowOfflineFallback) {
        setLedger(buildLocalPreviewLedger());
      }
    } catch {
      if (allowOfflineFallback) {
        setLedger(buildLocalPreviewLedger());
      }
    }
  }, [isPrototypeMode, isLiveFirebaseSyncActive, buildLocalPreviewLedger]);

  const loadTargetSession = useCallback(async (sessId: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await authorizedFetch(`/api/gateway/sessions/${encodeURIComponent(sessId)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.session) {
        setErrorMsg(data.error || 'Payment session not found or expired.');
        setActiveSession(null);
      } else {
        const sess = data.session as SaptienPaySessionPublic;
        if (sess.status === 'PAID') {
          setCompletedSession(sess);
          setActiveSession(null);
        } else {
          setActiveSession(sess);
          setCompletedSession(null);
        }
      }
    } catch {
      setErrorMsg('Could not reach SaptienPay Gateway API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLedger();
    if (urlSessionId) {
      void loadTargetSession(urlSessionId);
    } else {
      setLoading(false);
    }
  }, [urlSessionId, loadLedger, loadTargetSession]);

  const handleLaunchDemoSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setCreatingDemo(true);
    try {
      const cleanOrderId =
        demoOrderRef.trim().replace(/[^A-Za-z0-9_-]/g, '_') || `sandbox_${Date.now()}`;
      const amountNum = Math.max(1, Math.round(Number(demoAmount) || 55));
      const res = await authorizedFetch('/api/gateway/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: cleanOrderId,
          amount: amountNum,
          customerName: currentUser?.fullName || 'Sandbox Tester',
          customerEmail: currentUser?.email || 'sandbox@snpsu.edu.in',
          merchantName: settings.merchantName,
          merchantUpiId: settings.merchantUpiId,
          isTestMode: settings.testMode !== false,
        }),
      }).catch(() => null);
      const data = res ? await res.json().catch(() => ({})) : {};
      if (res && res.ok && data.session) {
        setCompletedSession(null);
        setActiveSession(data.session as SaptienPaySessionPublic);
        setDemoOrderRef(`sandbox_${Date.now().toString().slice(-6)}`);
        await loadLedger();
        return;
      }
      if (isPrototypeMode && !isLiveFirebaseSyncActive) {
        const now = Date.now();
        const nowIso = new Date(now).toISOString();
        const localSess: SaptienPaySessionPublic = {
          sessionId: `sp_sandbox_local_${now.toString(36)}`,
          gatewayOrderId: `gw_sandbox_${now.toString(36)}`,
          orderId: cleanOrderId,
          amount: amountNum,
          currency: 'INR',
          merchantName: settings.merchantName || 'Saptien - Sapthagiri NPS University',
          merchantUpiId: settings.merchantUpiId || 'saptien.canteen@okaxis',
          customerName: currentUser?.fullName || 'Ananya Krishnan',
          customerEmail: currentUser?.email || 'ananya.r@snpsu.edu.in',
          isTestMode: settings.testMode !== false,
          status: 'PENDING',
          signature: `proto_sig_${now.toString(36)}`,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
          expiresAtMs: now + 15 * 60 * 1000,
        };
        setCompletedSession(null);
        setActiveSession(localSess);
        setDemoOrderRef(`sandbox_${Date.now().toString().slice(-6)}`);
        return;
      }
      setErrorMsg(data.error || 'Could not create SaptienPay session.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start gateway session.');
    } finally {
      setCreatingDemo(false);
    }
  };

  const validDisplayVpa = validateUpiId(
    (ledger?.gateway.merchantUpiId && ledger.gateway.merchantUpiId !== 'NOT_CONFIGURED'
      ? ledger.gateway.merchantUpiId
      : settings.merchantUpiId) || '',
    { allowPlaceholder: false }
  );

  return (
    <div className="space-y-6 pb-16">
      {/* Top Gateway Identity Hero */}
      <section className="mac-glass-card rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-amber-400 shadow-sm dark:border dark:border-amber-400/35 dark:bg-slate-950">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50 sm:text-2xl">
                  SaptienPay · Standalone Payment Gateway
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
                  <Lock className="h-3 w-3" />
                  {settings.testMode === false ? 'LIVE IRL UPI · HMAC-SHA256' : 'SANDBOX · HMAC-SHA256'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                Merchant:{' '}
                <strong>
                  {ledger?.gateway.merchantName || settings.merchantName || 'Saptien - Sapthagiri NPS University'}
                </strong>{' '}
                · Receiving VPA:{' '}
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  {validDisplayVpa.valid ? validDisplayVpa.normalized : 'Not configured yet'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadLedger()}
              className="mac-pill-inactive inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh Ledger</span>
            </button>
            <button
              type="button"
              onClick={() => navigateToPortal('order')}
              className="mac-pill-active inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Ordering Website</span>
            </button>
          </div>
        </div>

        {/* 4-Step Protocol Architecture Strip */}
        <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          {[
            { step: '1. Create Session', desc: 'POST /api/gateway/sessions signs INR order payload' },
            { step: '2. Authorize Pay', desc: 'UPI QR, UPI ID, Luhn Card, NetBanking or Wallet' },
            { step: '3. Verify Receipt', desc: 'POST /api/gateway/verify checks HMAC-SHA256 sig' },
            { step: '4. Sync & Refund', desc: 'Auto-reconciles in Admin & supports instant refunds' },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-2xl border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-700/80 dark:bg-slate-800/75"
            >
              <p className="font-bold text-slate-900 dark:text-slate-50">{item.step}</p>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800"
        >
          {errorMsg}
        </div>
      )}

      {/* Main Split Grid: Left = Hosted Checkout / Sandbox Launcher, Right = Live Gateway Ledger */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-5">
          {loading ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              Loading payment session...
            </div>
          ) : completedSession ? (
            <div className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Payment Captured by SaptienPay
                  </h2>
                  <p className="text-xs text-slate-600">
                    {completedSession.instrumentLabel || 'Verified Payment'}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Payment ID</span>
                  <span className="font-bold text-slate-900">{completedSession.paymentId}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Order Ref</span>
                  <span className="text-slate-900">{completedSession.orderId}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Captured Amount</span>
                  <span className="font-bold text-emerald-700">₹{completedSession.amount}</span>
                </div>
                <div className="border-t border-slate-200 pt-2">
                  <span className="text-[10px] text-slate-500">HMAC Receipt Signature</span>
                  <p className="truncate text-[10px] text-slate-700">
                    {completedSession.receiptSignature}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCompletedSession(null);
                    setUrlSessionId(null);
                  }}
                  className="mac-pill-active min-h-[42px] flex-1 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  New Sandbox Payment
                </button>
                <button
                  type="button"
                  onClick={() => navigateToPortal('order')}
                  className="mac-pill-inactive min-h-[42px] flex-1 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  Open Merchant Site
                </button>
              </div>
            </div>
          ) : activeSession ? (
            <SaptienPayCheckoutPanel
              session={activeSession}
              requireUtrOnLiveUpi={settings.requireUtrOnLiveUpi !== false}
              onSuccess={async (paid) => {
                setActiveSession(null);
                setCompletedSession(paid);
                await loadLedger();
              }}
              onCancel={async () => {
                setActiveSession(null);
                setUrlSessionId(null);
                await loadLedger();
              }}
            />
          ) : (
            <form
              onSubmit={handleLaunchDemoSession}
              className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4"
            >
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                  <CreditCard className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-50">
                    Launch Payment Sandbox Session
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Create a signed SaptienPay sandbox session to test checkout
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300" htmlFor="gw-amt">
                    Amount (₹)
                  </label>
                  <input
                    id="gw-amt"
                    type="number"
                    min={1}
                    max={125000}
                    value={demoAmount}
                    onChange={(e) => setDemoAmount(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300" htmlFor="gw-ord">
                    Merchant Order ID
                  </label>
                  <input
                    id="gw-ord"
                    type="text"
                    value={demoOrderRef}
                    onChange={(e) => setDemoOrderRef(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[35, 55, 110, 240].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDemoAmount(String(preset))}
                    className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold cursor-pointer ${
                      Number(demoAmount) === preset
                        ? 'mac-pill-active'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    ₹{preset}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={creatingDemo}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="h-4 w-4 text-amber-400 dark:text-slate-950" />
                <span>{creatingDemo ? 'Creating Session...' : 'Open SaptienPay Checkout'}</span>
              </button>
            </form>
          )}

          {/* Merchant Integration Endpoints Card */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-amber-600" />
              <h3 className="font-display text-sm font-bold text-slate-900">
                Gateway API Endpoints (Server-Side)
              </h3>
            </div>
            <div className="space-y-1.5 font-mono text-[11px] text-slate-600">
              <p>POST /api/gateway/sessions → Create signed checkout</p>
              <p>GET  /api/gateway/sessions/:id → Fetch public session</p>
              <p>POST /api/gateway/sessions/:id/authorize → Pay (UPI/Card/Bank)</p>
              <p>POST /api/gateway/verify → Server HMAC receipt verification</p>
              <p>GET  /api/gateway/ledger → Live settlement &amp; refund log</p>
            </div>
          </div>
        </div>

        {/* Right Column: Live Gateway Ledger */}
        <div className="space-y-5 lg:col-span-7">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Captured Volume</p>
              <p className="mt-1 font-mono text-lg font-extrabold text-emerald-700 tabular-nums">
                ₹{ledger?.summary.capturedVolume ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Paid Captures</p>
              <p className="mt-1 font-mono text-lg font-extrabold text-slate-900 tabular-nums">
                {ledger?.summary.capturedCount ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Refunds Issued</p>
              <p className="mt-1 font-mono text-lg font-extrabold text-amber-700 tabular-nums">
                ₹{ledger?.summary.refundedVolume ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Declined / Pending</p>
              <p className="mt-1 font-mono text-lg font-extrabold text-slate-700 tabular-nums">
                {(ledger?.summary.failedOrCancelledCount ?? 0) + (ledger?.summary.pendingCount ?? 0)}
              </p>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Live Gateway Settlement Ledger
                </h2>
                <p className="text-xs text-slate-500">
                  All payments authorized through SaptienPay across Ordering &amp; Sandbox
                </p>
              </div>
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-700">
                {ledger?.sessions.length ?? 0} txns
              </span>
            </div>

            {!ledger || ledger.sessions.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No SaptienPay transactions processed on this server yet. Launch a checkout session on the left or pay from the Student Ordering page!
              </div>
            ) : (
              <div className="mt-3 space-y-2.5">
                {ledger.sessions.map((sess) => (
                  <div
                    key={sess.sessionId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs dark:border-slate-700/80 dark:bg-slate-800/65"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-50">
                          {sess.paymentId || sess.sessionId}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            sess.status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                              : sess.status === 'REFUNDED'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                                : sess.status === 'PENDING'
                                  ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300'
                                  : 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-300'
                          }`}
                        >
                          {sess.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        Order: <span className="font-mono">{sess.orderId}</span> ·{' '}
                        {sess.instrumentLabel || 'Awaiting authorization'}
                        {sess.upiUtr ? (
                          <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200">
                            UTR {sess.upiUtr}
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {sess.customerName} ({sess.customerEmail})
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-base font-extrabold text-slate-900 dark:text-slate-50 tabular-nums">
                        ₹{sess.amount}
                      </p>
                      {sess.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => setActiveSession(sess)}
                          className="mt-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer"
                        >
                          Complete Pay
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
