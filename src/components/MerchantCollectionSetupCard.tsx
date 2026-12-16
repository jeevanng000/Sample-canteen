import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Landmark,
  QrCode,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import {
  buildUpiDeepLink,
  validateBankAccountNumber,
  validateFssaiNumber,
  validateGstin,
  validateIfscCode,
  validateUpiId,
  type MerchantPayoutAccount,
} from '../utils/saptienPayLogic';
import { generateQrCodeMatrix } from '../utils/qrCode';

export const MerchantCollectionSetupCard: React.FC = () => {
  const { settings, merchantPayout, saveMerchantCollectionSetup } = useCanteen();

  const [merchantName, setMerchantName] = useState(
    settings.merchantName || 'SAPTHAGIRI NPS UNIVERSITY Canteen'
  );
  const [merchantUpiId, setMerchantUpiId] = useState(settings.merchantUpiId || '');
  const [merchantBranch, setMerchantBranch] = useState(
    settings.merchantBranch || 'Chikkasandra, Hesaraghatta Main Rd, Bengaluru 560090'
  );
  const [merchantPhone, setMerchantPhone] = useState(settings.merchantPhone || '');
  const [merchantGstin, setMerchantGstin] = useState(settings.merchantGstin || '');
  const [merchantFssai, setMerchantFssai] = useState(settings.merchantFssai || '');

  const [accountHolderName, setAccountHolderName] = useState(
    merchantPayout?.accountHolderName || ''
  );
  const [bankName, setBankName] = useState(merchantPayout?.bankName || '');
  const [ifscCode, setIfscCode] = useState(merchantPayout?.ifscCode || '');
  const [accountNumber, setAccountNumber] = useState('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [panLast4, setPanLast4] = useState(merchantPayout?.panLast4 || '');

  const [liveMode, setLiveMode] = useState<boolean>(
    settings.testMode === false && Boolean(settings.liveUpiEnabled)
  );
  const [requireUtr, setRequireUtr] = useState<boolean>(settings.requireUtrOnLiveUpi !== false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [copiedVpa, setCopiedVpa] = useState(false);

  // Sync incoming Firestore settings/payout when loaded asynchronously
  useEffect(() => {
    setMerchantName(settings.merchantName || 'SAPTHAGIRI NPS UNIVERSITY Canteen');
    setMerchantUpiId(settings.merchantUpiId || '');
    setMerchantBranch(
      settings.merchantBranch || 'Chikkasandra, Hesaraghatta Main Rd, Bengaluru 560090'
    );
    setMerchantPhone(settings.merchantPhone || '');
    setMerchantGstin(settings.merchantGstin || '');
    setMerchantFssai(settings.merchantFssai || '');
    setLiveMode(settings.testMode === false && Boolean(settings.liveUpiEnabled));
    setRequireUtr(settings.requireUtrOnLiveUpi !== false);
  }, [
    settings.merchantName,
    settings.merchantUpiId,
    settings.merchantBranch,
    settings.merchantPhone,
    settings.merchantGstin,
    settings.merchantFssai,
    settings.testMode,
    settings.liveUpiEnabled,
    settings.requireUtrOnLiveUpi,
  ]);

  useEffect(() => {
    if (!merchantPayout) return;
    setAccountHolderName((prev) => prev || merchantPayout.accountHolderName);
    setBankName((prev) => prev || merchantPayout.bankName);
    setIfscCode((prev) => prev || merchantPayout.ifscCode);
    setPanLast4((prev) => prev || merchantPayout.panLast4 || '');
  }, [merchantPayout]);

  const trimmedPreviewVpa = merchantUpiId.trim().toLowerCase();
  const vpaPreviewValid = validateUpiId(trimmedPreviewVpa).valid;
  const previewUri = useMemo(
    () =>
      buildUpiDeepLink({
        orderId: 'VERIFY10',
        amount: 10,
        merchantUpiId: vpaPreviewValid ? trimmedPreviewVpa : settings.merchantUpiId,
        merchantName: merchantName.trim() || settings.merchantName,
        note: 'Saptien Canteen UPI Verification',
      }),
    [vpaPreviewValid, trimmedPreviewVpa, settings.merchantUpiId, merchantName, settings.merchantName]
  );

  const qrMatrix = useMemo(() => generateQrCodeMatrix(previewUri), [previewUri]);
  const quietZone = 3;
  const qrViewBox = qrMatrix.length + quietZone * 2;

  const handleCopyVpa = async () => {
    const value = trimmedPreviewVpa || settings.merchantUpiId || '';
    if (!value) return;
    try {
      await navigator.clipboard?.writeText(value);
    } catch {
      // ignore clipboard permission issues
    }
    setCopiedVpa(true);
    window.setTimeout(() => setCopiedVpa(false), 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedMsg(null);

    const cleanName = merchantName.trim();
    if (cleanName.length < 3) {
      setErrorMsg('Enter your legal canteen or business name (at least 3 characters).');
      return;
    }

    const vpaCheck = validateUpiId(merchantUpiId);
    if (!vpaCheck.valid) {
      setErrorMsg(vpaCheck.reason || 'Enter a valid receiving UPI ID.');
      return;
    }

    const gstCheck = validateGstin(merchantGstin);
    if (!gstCheck.valid) {
      setErrorMsg(gstCheck.reason || 'Check GSTIN format.');
      return;
    }

    const fssaiCheck = validateFssaiNumber(merchantFssai);
    if (!fssaiCheck.valid) {
      setErrorMsg(fssaiCheck.reason || 'Check FSSAI license number.');
      return;
    }

    const cleanPhone = merchantPhone.trim().replace(/\s+/g, '');
    if (cleanPhone && !/^[0-9+\-()]{8,20}$/.test(cleanPhone)) {
      setErrorMsg('Enter a valid 10-digit support phone number or leave blank.');
      return;
    }

    const cleanHolder = accountHolderName.trim();
    const cleanBank = bankName.trim();
    const hasExistingPayout = Boolean(merchantPayout?.accountNumberLast4);
    const hasEnteredAccount = Boolean(accountNumber.trim() || confirmAccountNumber.trim());

    let payoutToSave: MerchantPayoutAccount | null = null;

    // Validate bank payout fields when registering first time or updating bank fields
    if (!hasExistingPayout || hasEnteredAccount || cleanHolder || cleanBank || ifscCode.trim()) {
      if (cleanHolder.length < 2) {
        setErrorMsg('Enter the bank account holder name.');
        return;
      }
      if (cleanBank.length < 2) {
        setErrorMsg('Enter the bank name (e.g. State Bank of India, HDFC Bank).');
        return;
      }
      const ifscCheck = validateIfscCode(ifscCode);
      if (!ifscCheck.valid) {
        setErrorMsg(ifscCheck.reason || 'Check IFSC code.');
        return;
      }

      const cleanPanLast4 = panLast4.trim().toUpperCase();
      if (cleanPanLast4 && !/^[A-Z0-9]{4}$/.test(cleanPanLast4)) {
        setErrorMsg('PAN last 4 characters must be 4 letters/digits (or leave blank).');
        return;
      }

      if (!hasExistingPayout && !hasEnteredAccount) {
        setErrorMsg('Enter and confirm your settlement bank account number.');
        return;
      }

      if (hasEnteredAccount) {
        const acctCheck = validateBankAccountNumber(accountNumber);
        if (!acctCheck.valid) {
          setErrorMsg(acctCheck.reason || 'Check bank account number.');
          return;
        }
        const confirmDigits = confirmAccountNumber.replace(/[\s-]+/g, '');
        if (acctCheck.digits !== confirmDigits) {
          setErrorMsg('Bank account number and confirmation do not match.');
          return;
        }
        payoutToSave = {
          accountHolderName: cleanHolder.slice(0, 120),
          bankName: cleanBank.slice(0, 100),
          accountNumberLast4: acctCheck.last4,
          accountNumberMasked: acctCheck.masked,
          ifscCode: ifscCheck.normalized,
          settlementUpiId: vpaCheck.normalized,
          ...(cleanPanLast4 ? { panLast4: cleanPanLast4 } : {}),
          updatedAtMs: Date.now(),
        };
      } else if (merchantPayout) {
        payoutToSave = {
          accountHolderName: cleanHolder.slice(0, 120),
          bankName: cleanBank.slice(0, 100),
          accountNumberLast4: merchantPayout.accountNumberLast4,
          accountNumberMasked: merchantPayout.accountNumberMasked,
          ifscCode: ifscCheck.normalized,
          settlementUpiId: vpaCheck.normalized,
          ...(cleanPanLast4 ? { panLast4: cleanPanLast4 } : {}),
          updatedAtMs: Date.now(),
        };
      }
    }

    setSaving(true);
    try {
      await saveMerchantCollectionSetup({
        settingsPatch: {
          merchantName: cleanName.slice(0, 120),
          merchantUpiId: vpaCheck.normalized,
          merchantBranch: merchantBranch.trim().slice(0, 180),
          merchantPhone: cleanPhone.slice(0, 24),
          merchantGstin: gstCheck.normalized,
          merchantFssai: fssaiCheck.normalized,
          liveUpiEnabled: liveMode,
          requireUtrOnLiveUpi: requireUtr,
          testMode: !liveMode,
        },
        payoutAccount: payoutToSave,
      });
      setAccountNumber('');
      setConfirmAccountNumber('');
      setSavedMsg(
        liveMode
          ? `Live IRL payment collection active! Student UPI QR & app links now credit ${vpaCheck.normalized} directly.`
          : `Merchant profile saved in Test Sandbox mode (${vpaCheck.normalized}). Switch to Live IRL UPI Collection when ready to accept real money.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not save merchant collection setup. Make sure you are signed in as Admin.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      data-testid="merchant-collection-setup-card"
      className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-700/80 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-amber-400 dark:border dark:border-amber-400/35 dark:bg-slate-950">
            <Landmark className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                Merchant Registration &amp; Real Payment Collection Account
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                  liveMode
                    ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'
                }`}
              >
                <ShieldCheck className="h-3 w-3" />
                {liveMode ? 'LIVE IRL UPI COLLECTION' : 'TEST SANDBOX MODE'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              Enter your real UPI VPA, bank payout details (stored Admin-only &amp; masked), and GST/FSSAI info so students can pay directly into your account.
            </p>
          </div>
        </div>

        {merchantPayout?.accountNumberMasked && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-900/30 dark:text-emerald-200">
            Registered Bank: {merchantPayout.bankName} ({merchantPayout.accountNumberMasked})
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Merchant & Bank Registration Form */}
        <div className="space-y-5 lg:col-span-8">
          {/* Collection Mode Switch */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/60">
            <p className="text-xs font-bold text-slate-900 dark:text-slate-50">
              1. Payment Collection Mode
            </p>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                data-testid="mode-live-upi-btn"
                onClick={() => setLiveMode(true)}
                className={`flex min-h-[52px] items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition cursor-pointer ${
                  liveMode ? 'mac-pill-active' : 'mac-pill-inactive'
                }`}
              >
                <div>
                  <p className="font-bold">Live IRL UPI Collection</p>
                  <p className="text-[11px] opacity-80">Real QR + UPI App + UTR required</p>
                </div>
                {liveMode && <CheckCircle2 className="h-4 w-4 shrink-0" />}
              </button>

              <button
                type="button"
                data-testid="mode-sandbox-btn"
                onClick={() => setLiveMode(false)}
                className={`flex min-h-[52px] items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition cursor-pointer ${
                  !liveMode ? 'mac-pill-active' : 'mac-pill-inactive'
                }`}
              >
                <div>
                  <p className="font-bold">Test Sandbox Mode</p>
                  <p className="text-[11px] opacity-80">Simulated pays &amp; demo test cards</p>
                </div>
                {!liveMode && <CheckCircle2 className="h-4 w-4 shrink-0" />}
              </button>
            </div>

            <label className="mt-3 flex min-h-[40px] cursor-pointer items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={requireUtr}
                onChange={(e) => setRequireUtr(e.target.checked)}
                className="h-4 w-4 rounded accent-amber-500"
              />
              <span>
                Require students to enter their 12-digit UPI UTR / Transaction Reference after paying in Live mode
              </span>
            </label>
          </div>

          {/* UPI & Business Registration */}
          <div className="space-y-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-50">
              <QrCode className="h-4 w-4 text-amber-600" />
              <span>2. Receiving UPI ID &amp; Canteen Business Details (Shown on Receipts &amp; Checkout)</span>
            </p>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="merchant-vpa-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Receiving UPI ID / VPA *
                </label>
                <input
                  id="merchant-vpa-input"
                  data-testid="merchant-vpa-input"
                  type="text"
                  required
                  value={merchantUpiId}
                  onChange={(e) => setMerchantUpiId(e.target.value)}
                  placeholder="yourshop@okicici or 9876543210@ybl"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-name-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Legal Business / Canteen Name *
                </label>
                <input
                  id="merchant-name-input"
                  data-testid="merchant-name-input"
                  type="text"
                  required
                  maxLength={120}
                  value={merchantName}
                  onChange={(e) => setMerchantName(e.target.value)}
                  placeholder="SAPTHAGIRI NPS UNIVERSITY Canteen"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="merchant-branch-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Campus Branch / Address (Printed on 80mm GST Bill)
                </label>
                <input
                  id="merchant-branch-input"
                  type="text"
                  maxLength={180}
                  value={merchantBranch}
                  onChange={(e) => setMerchantBranch(e.target.value)}
                  placeholder="Chikkasandra, Hesaraghatta Main Rd, Bengaluru 560090"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-gstin-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  GSTIN (15-Char, Optional)
                </label>
                <input
                  id="merchant-gstin-input"
                  data-testid="merchant-gstin-input"
                  type="text"
                  maxLength={15}
                  value={merchantGstin}
                  onChange={(e) => setMerchantGstin(e.target.value.toUpperCase())}
                  placeholder="29AABCM2026C1Z8"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-fssai-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  FSSAI License No. (14 Digits, Optional)
                </label>
                <input
                  id="merchant-fssai-input"
                  data-testid="merchant-fssai-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={14}
                  value={merchantFssai}
                  onChange={(e) => setMerchantFssai(e.target.value.replace(/\D/g, '').slice(0, 14))}
                  placeholder="11226334000891"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-phone-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Canteen Counter Support Phone
                </label>
                <input
                  id="merchant-phone-input"
                  type="tel"
                  maxLength={24}
                  value={merchantPhone}
                  onChange={(e) => setMerchantPhone(e.target.value)}
                  placeholder="+91 9876543210"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Bank Payout Account Registration (Admin-only Firestore Doc, Masked) */}
          <div className="space-y-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-50">
                <Building2 className="h-4 w-4 text-amber-600" />
                <span>3. Settlement Bank Account (Stored Masked &amp; Admin-Only)</span>
              </p>
              {merchantPayout?.accountNumberMasked && (
                <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  Saved: {merchantPayout.accountNumberMasked} · {merchantPayout.ifscCode}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="payout-holder-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Account Holder Name *
                </label>
                <input
                  id="payout-holder-input"
                  data-testid="payout-holder-input"
                  type="text"
                  maxLength={120}
                  value={accountHolderName}
                  onChange={(e) => setAccountHolderName(e.target.value)}
                  placeholder="Saptien Campus Canteen"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="payout-bank-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Bank Name *
                </label>
                <input
                  id="payout-bank-input"
                  data-testid="payout-bank-input"
                  type="text"
                  maxLength={100}
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="State Bank of India"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="payout-acct-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {merchantPayout?.accountNumberMasked
                    ? 'New Bank Account Number (Optional to keep saved)'
                    : 'Bank Account Number *'}
                </label>
                <input
                  id="payout-acct-input"
                  data-testid="payout-acct-input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value.replace(/[^\d\s-]/g, '').slice(0, 22))}
                  placeholder={merchantPayout?.accountNumberMasked || 'Enter 9-18 digit account number'}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="payout-confirm-acct-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Confirm Bank Account Number
                </label>
                <input
                  id="payout-confirm-acct-input"
                  data-testid="payout-confirm-acct-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={confirmAccountNumber}
                  onChange={(e) =>
                    setConfirmAccountNumber(e.target.value.replace(/[^\d\s-]/g, '').slice(0, 22))
                  }
                  placeholder="Re-enter account number"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="payout-ifsc-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  IFSC Code (11-Char) *
                </label>
                <input
                  id="payout-ifsc-input"
                  data-testid="payout-ifsc-input"
                  type="text"
                  maxLength={11}
                  value={ifscCode}
                  onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
                  placeholder="SBIN0001234"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="payout-pan-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  PAN Last 4 Characters (Optional)
                </label>
                <input
                  id="payout-pan-input"
                  type="text"
                  maxLength={4}
                  value={panLast4}
                  onChange={(e) => setPanLast4(e.target.value.toUpperCase())}
                  placeholder="123A"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                />
              </div>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-800 dark:border-red-500/40 dark:bg-red-900/30 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {savedMsg && (
            <div
              role="status"
              data-testid="merchant-setup-saved-msg"
              className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-900/30 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{savedMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            data-testid="save-merchant-setup-btn"
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-5 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="h-4 w-4 text-amber-400 dark:text-slate-950" />
            <span>
              {saving
                ? 'Saving Collection Account...'
                : liveMode
                  ? 'Save & Activate Live UPI Collection'
                  : 'Save Collection Account Details'}
            </span>
          </button>
        </div>

        {/* Right: Instant Live UPI QR Test-Scan Preview */}
        <div className="lg:col-span-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-center dark:border-slate-700/80 dark:bg-slate-800/70">
            <p className="text-xs font-bold text-slate-900 dark:text-slate-50">
              Live UPI QR Test Preview (₹10)
            </p>
            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              Scan this with GPay, PhonePe, or Paytm to verify money lands in your account
            </p>

            <div className="qr-paper-card mx-auto mt-3 inline-block rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
              <svg
                role="img"
                aria-label="Live merchant UPI verification QR code"
                viewBox={`0 0 ${qrViewBox} ${qrViewBox}`}
                className="h-40 w-40"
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

            <div className="mt-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-[11px] dark:border-slate-700 dark:bg-slate-900">
              <p className="text-slate-500 dark:text-slate-400">Payee Name</p>
              <p className="truncate font-bold text-slate-900 dark:text-slate-100">
                {merchantName.trim() || settings.merchantName || 'SAPTHAGIRI NPS UNIVERSITY Canteen'}
              </p>
              <p className="mt-1.5 text-slate-500 dark:text-slate-400">Receiving UPI VPA</p>
              <p className="truncate font-mono font-bold text-emerald-700 dark:text-emerald-300">
                {trimmedPreviewVpa || settings.merchantUpiId || 'Not set yet'}
              </p>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={handleCopyVpa}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 cursor-pointer"
              >
                {copiedVpa ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>UPI ID Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-amber-600" />
                    <span>Copy Receiving UPI ID</span>
                  </>
                )}
              </button>

              <a
                href={previewUri}
                data-testid="merchant-preview-upi-link"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-emerald-500"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Test ₹10 in UPI App</span>
              </a>
            </div>
          </div>
        </div>
      </form>
    </section>
  );
};
