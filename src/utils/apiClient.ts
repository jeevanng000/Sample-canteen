import { auth } from '../firebase';

/**
 * Wrapper around fetch() that attaches the anti-CSRF client header and,
 * whenever a Firebase user is signed in, their current Firebase ID token
 * (`Authorization: Bearer <idToken>`) for server-side authentication & RBAC.
 */
export async function authorizedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'SaptienCanteenClient');
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const currentUser = auth.currentUser;
  if (currentUser && !headers.has('Authorization')) {
    try {
      const idToken = await currentUser.getIdToken();
      if (idToken) {
        headers.set('Authorization', `Bearer ${idToken}`);
      }
    } catch {
      // Proceed without token; server enforces route-level auth requirements.
    }
  }

  return fetch(input, {
    ...init,
    headers,
  });
}
