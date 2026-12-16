export type SaptienPayMethod = 'upi_qr' | 'upi_id' | 'card' | 'netbanking' | 'wallet';

export type SaptienPaySessionStatus =
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUNDED';

export interface SaptienPaySessionPublic {
  sessionId: string;
  gatewayOrderId: string;
  orderId: string;
  merchantName: string;
  merchantUpiId: string;
  amount: number;
  currency: 'INR';
  customerName: string;
  customerEmail: string;
  status: SaptienPaySessionStatus;
  paymentId?: string;
  method?: SaptienPayMethod;
  instrumentLabel?: string;
  upiUtr?: string;
  isTestMode?: boolean;
  failureReason?: string;
  signature: string;
  receiptSignature?: string;
  createdAtIso: string;
  updatedAtIso: string;
  expiresAtMs: number;
}

export interface MerchantPayoutAccount {
  accountHolderName: string;
  bankName: string;
  accountNumberLast4: string;
  accountNumberMasked: string;
  ifscCode: string;
  settlementUpiId: string;
  panLast4?: string;
  updatedAtMs: number;
}

export interface CardValidationResult {
  valid: boolean;
  brand: 'Visa' | 'Mastercard' | 'RuPay' | 'Card';
  last4: string;
  reason?: string;
}

export const SAPTIEN_MERCHANT_UPI_ID = 'saptien.canteen@okaxis';
export const SAPTIEN_MERCHANT_NAME = 'SAPTHAGIRI NPS UNIVERSITY Canteen';

export const BANK_OPTIONS = [
  { code: 'SBI', name: 'State Bank of India' },
  { code: 'HDFC', name: 'HDFC Bank' },
  { code: 'ICICI', name: 'ICICI Bank' },
  { code: 'AXIS', name: 'Axis Bank' },
  { code: 'CANARA', name: 'Canara Bank' },
  { code: 'KOTAK', name: 'Kotak Mahindra Bank' },
] as const;

export const WALLET_OPTIONS = [
  { code: 'SNPSU_PAY', name: 'SNPSU Campus Pay Wallet' },
  { code: 'PHONEPE', name: 'PhonePe Wallet' },
  { code: 'GPAY_LITE', name: 'UPI Lite / Campus Pass' },
] as const;

export function buildUpiDeepLink(params: {
  orderId: string;
  amount: number;
  merchantUpiId?: string;
  merchantName?: string;
  note?: string;
}): string {
  const pa = (params.merchantUpiId || '').trim() || SAPTIEN_MERCHANT_UPI_ID;
  const pn = (params.merchantName || '').trim() || SAPTIEN_MERCHANT_NAME;
  const am = Math.max(1, Number(params.amount || 0)).toFixed(2);
  const tn = params.note || `Saptien Order ${params.orderId}`;
  const query = new URLSearchParams({
    pa,
    pn,
    tr: params.orderId,
    tn,
    am,
    cu: 'INR',
  });
  return `upi://pay?${query.toString()}`;
}

export function validateUpiId(upiId: string): { valid: boolean; normalized: string; reason?: string } {
  const normalized = upiId.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized, reason: 'Enter a UPI ID (e.g. yourname@okicici).' };
  }
  if (!/^[a-z0-9._-]{2,64}@[a-z0-9]{2,32}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'UPI ID must look like username@bankhandle (e.g. yourname@okicici).',
    };
  }
  return { valid: true, normalized };
}

export function validateIfscCode(rawIfsc: string): { valid: boolean; normalized: string; reason?: string } {
  const normalized = rawIfsc.trim().toUpperCase().replace(/\s+/g, '');
  if (!normalized) {
    return { valid: false, normalized, reason: 'Enter your 11-character IFSC code (e.g. SBIN0001234).' };
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'IFSC must be 11 characters: 4 letters, 0, then 6 alphanumeric characters (e.g. SBIN0001234).',
    };
  }
  return { valid: true, normalized };
}

export function validateBankAccountNumber(rawAccount: string): {
  valid: boolean;
  last4: string;
  masked: string;
  digits: string;
  reason?: string;
} {
  const digits = rawAccount.replace(/[\s-]+/g, '');
  if (!/^\d{9,18}$/.test(digits)) {
    return {
      valid: false,
      last4: '',
      masked: '',
      digits,
      reason: 'Bank account number must be 9 to 18 digits.',
    };
  }
  const last4 = digits.slice(-4);
  const masked = `${'•'.repeat(Math.max(4, digits.length - 4))}${last4}`;
  return { valid: true, last4, masked, digits };
}

export function validateGstin(rawGstin: string): { valid: boolean; normalized: string; reason?: string } {
  const normalized = rawGstin.trim().toUpperCase().replace(/\s+/g, '');
  if (!normalized) {
    return { valid: true, normalized: '' };
  }
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'GSTIN must be 15 characters (e.g. 29AABCM2026C1Z8) or leave blank if exempt.',
    };
  }
  return { valid: true, normalized };
}

export function validateFssaiNumber(rawFssai: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = rawFssai.trim().replace(/\s+/g, '');
  if (!normalized) {
    return { valid: true, normalized: '' };
  }
  if (!/^\d{14}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'FSSAI license number must be 14 digits (or leave blank if not registered).',
    };
  }
  return { valid: true, normalized };
}

export function validateUpiUtr(rawUtr: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = rawUtr.trim().toUpperCase().replace(/\s+/g, '');
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      reason: 'Enter the 12-digit UPI Transaction ID / UTR shown in your UPI app receipt.',
    };
  }
  if (!/^[A-Z0-9]{12,35}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'UPI UTR must be 12 to 35 letters/digits (for example 435189024612).',
    };
  }
  return { valid: true, normalized };
}

export function passesLuhnCheck(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function detectCardBrand(digits: string): CardValidationResult['brand'] {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^(60|6521|6522|81|82|508)/.test(digits)) return 'RuPay';
  return 'Card';
}

export function validateCardDetails(params: {
  cardNumber: string;
  expiry: string;
  cvv: string;
  holderName: string;
  now?: Date;
}): CardValidationResult {
  const digits = params.cardNumber.replace(/[\s-]+/g, '');
  const brand = detectCardBrand(digits);
  const last4 = digits.slice(-4);

  if (!passesLuhnCheck(digits)) {
    return {
      valid: false,
      brand,
      last4,
      reason: 'Enter a valid 16-digit card number (Visa, Mastercard, or RuPay).',
    };
  }

  const expiryMatch = /^(\d{2})\/(\d{2})$/.exec(params.expiry.trim());
  if (!expiryMatch) {
    return { valid: false, brand, last4, reason: 'Expiry must be in MM/YY format.' };
  }
  const month = Number(expiryMatch[1]);
  const year = 2000 + Number(expiryMatch[2]);
  if (month < 1 || month > 12) {
    return { valid: false, brand, last4, reason: 'Expiry month must be between 01 and 12.' };
  }

  const now = params.now || new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  if (year < currentYear || (year === currentYear && month < currentMonth)) {
    return { valid: false, brand, last4, reason: 'This card has expired.' };
  }

  if (!/^\d{3,4}$/.test(params.cvv.trim())) {
    return { valid: false, brand, last4, reason: 'Enter a valid 3- or 4-digit CVV.' };
  }

  if (params.holderName.trim().length < 2) {
    return { valid: false, brand, last4, reason: 'Enter the cardholder name.' };
  }

  return { valid: true, brand, last4 };
}

export function formatCardNumberInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function formatExpiryInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function canTransitionSaptienPayStatus(
  from: SaptienPaySessionStatus,
  to: SaptienPaySessionStatus
): boolean {
  if (from === 'PENDING') {
    return to === 'PAID' || to === 'FAILED' || to === 'CANCELLED';
  }
  if (from === 'FAILED') {
    return to === 'PAID' || to === 'CANCELLED';
  }
  if (from === 'PAID') {
    return to === 'REFUNDED';
  }
  return false;
}

export function summarizeGatewayLedger(sessions: SaptienPaySessionPublic[]) {
  let capturedVolume = 0;
  let capturedCount = 0;
  let refundedVolume = 0;
  let refundedCount = 0;
  let pendingCount = 0;
  let failedOrCancelledCount = 0;

  for (const s of sessions) {
    if (s.status === 'PAID') {
      capturedVolume += s.amount;
      capturedCount += 1;
    } else if (s.status === 'REFUNDED') {
      refundedVolume += s.amount;
      refundedCount += 1;
    } else if (s.status === 'PENDING') {
      pendingCount += 1;
    } else {
      failedOrCancelledCount += 1;
    }
  }

  return {
    totalSessions: sessions.length,
    capturedVolume,
    capturedCount,
    refundedVolume,
    refundedCount,
    pendingCount,
    failedOrCancelledCount,
  };
}
