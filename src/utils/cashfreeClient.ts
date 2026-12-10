/**
 * Minimal loader/wrapper for the Cashfree JS SDK (v3).
 *
 * The SDK is only fetched when an order actually needs a real payment, so the
 * student menu stays fast and the app still works fully in test mode.
 */

export interface CashfreeCheckoutResult {
  /** Present when the SDK reports a completed payment. */
  paymentId?: string;
  /** Present when the shopper closed the window without paying. */
  cancelled?: boolean;
  error?: string;
}

interface CashfreeSdk {
  checkout: (options: {
    paymentSessionId: string;
    redirectTarget?: '_self' | '_blank' | '_top' | '_modal';
    onSuccess?: () => void;
    onFailure?: () => void;
    onClose?: () => void;
  }) => Promise<unknown>;
}

declare global {
  interface Window {
    Cashfree?: (options: { mode: 'sandbox' | 'production' }) => CashfreeSdk;
  }
}

const SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';
let sdkPromise: Promise<void> | null = null;

function loadCashfreeSdk(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Cashfree checkout requires a browser.'));
  }
  if (window.Cashfree) return Promise.resolve();
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SDK_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Cashfree SDK failed to load.')));
      return;
    }
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(
        new Error(
          'Could not load the Cashfree payment window. Check your internet connection (or an ad/script blocker) and retry.'
        )
      );
    document.head.appendChild(script);
  });

  // Allow a retry after a failed load (e.g. flaky campus wifi).
  sdkPromise.catch(() => {
    sdkPromise = null;
  });
  return sdkPromise;
}

/**
 * Opens the Cashfree payment window as a modal (the page stays put) and
 * resolves once the shopper finishes or closes it.
 */
export async function openCashfreeCheckout(options: {
  paymentSessionId: string;
  mode: 'sandbox' | 'production';
}): Promise<CashfreeCheckoutResult> {
  await loadCashfreeSdk();
  if (!window.Cashfree) {
    return { error: 'Cashfree is not available in this browser.' };
  }

  const cashfree = window.Cashfree({ mode: options.mode });

  return new Promise<CashfreeCheckoutResult>((resolve) => {
    let settled = false;
    const finish = (result: CashfreeCheckoutResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    cashfree
      .checkout({
        paymentSessionId: options.paymentSessionId,
        redirectTarget: '_modal',
        onSuccess: () => finish({}),
        onFailure: () => finish({ cancelled: true }),
        onClose: () => finish({ cancelled: true }),
      })
      .catch((err: unknown) => {
        finish({
          error:
            err instanceof Error
              ? `Payment window failed: ${err.message}`
              : 'The payment window could not be opened.',
        });
      });
  });
}
