import { auth } from '../firebase';

/**
 * Wrapper around fetch() that attaches the anti-CSRF client header and,
 * whenever a Firebase user is signed in, their current Firebase ID token
 * (`Authorization: Bearer <idToken>`) for server-side authentication & RBAC.
 */
export interface AuthorizedFetchInit extends RequestInit {
  timeoutMs?: number;
}

const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
const ID_TOKEN_TIMEOUT_MS = 8_000;

function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      }
    );
  });
}

export function isFetchAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  return name === 'AbortError' || name === 'TimeoutError';
}

export async function authorizedFetch(
  input: RequestInfo | URL,
  init: AuthorizedFetchInit = {}
): Promise<Response> {
  const { timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, signal: callerSignal, ...fetchInit } = init;
  const headers = new Headers(fetchInit.headers);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'SaptienCanteenClient');
  }
  if (typeof fetchInit.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const currentUser = auth.currentUser;
  if (currentUser && !headers.has('Authorization')) {
    const idToken = await raceWithTimeout(currentUser.getIdToken(), ID_TOKEN_TIMEOUT_MS);
    if (idToken) {
      headers.set('Authorization', `Bearer ${idToken}`);
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    return await fetch(input, {
      ...fetchInit,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error('Request timed out — please check your internet connection and retry.');
      timeoutErr.name = 'AbortError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
  }
}
