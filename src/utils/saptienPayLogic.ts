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
  failureReason?: string;
  signature: string;
  receiptSignature?: string;
  createdAtIso: string;
  updatedAtIso: string;
  expiresAtMs: number;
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
  const pa = params.merchantUpiId || SAPTIEN_MERCHANT_UPI_ID;
  const pn = params.merchantName || SAPTIEN_MERCHANT_NAME;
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
    return { valid: false, normalized, reason: 'Enter your UPI ID (e.g. name@okaxis).' };
  }
  if (!/^[a-z0-9._-]{2,64}@[a-z0-9]{2,32}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'UPI ID must look like username@bankhandle (e.g. ananya@okicici).',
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
