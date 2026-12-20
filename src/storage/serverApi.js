// The ONLY place that talks to the server over HTTP (fetch). Same-origin, cookie session, CSRF header on every write.
// A 401 on a normal call tells the app "login again" through onUnauthorized; the upload queue is NOT touched by that (it lives on this device).
export class ApiNetworkError extends Error {
  constructor(message = '서버에 연결할 수 없어요') { super(message); this.name = 'ApiNetworkError'; }
}

/**
 * @param {object} o
 * @param {Function} [o.fetchFn] (url, init) => Promise<Response>; default = the browser fetch (called through an arrow, never stored bare)
 * @param {string} [o.baseUrl]
 * @param {Function} [o.onUnauthorized] called on a 401 of a call that needed the session
 * @param {Function} [o.getMode] () => the acting mode of this page (X-Audhat-Mode) or null; the server judges every request by it
 * @param {Function} [o.onForbidden] called on a 403 of a call that needed the session (the account or its mode may have changed)
 */
export function createApiClient({ fetchFn = (url, init) => globalThis.fetch(url, init), baseUrl = '', onUnauthorized = () => {}, getMode = () => null, onForbidden = () => {} } = {}) {
  async function call(method, path, body, { anonymous = false } = {}) {
    const write = method !== 'GET';
    const mode = anonymous ? null : getMode();
    let res;
    try {
      res = await fetchFn(baseUrl + path, {
        method, credentials: 'same-origin', cache: 'no-store',
        headers: { ...(write ? { 'X-Audhat-Csrf': '1', 'Content-Type': 'application/json' } : { Accept: 'application/json' }), ...(mode ? { 'X-Audhat-Mode': mode } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch { throw new ApiNetworkError(); }
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    if (res.status === 401 && !anonymous) onUnauthorized();
    if (res.status === 403 && !anonymous) onForbidden();
    return { status: res.status, ok: res.status >= 200 && res.status < 300, body: json };
  }
  return {
    get: (path, opts) => call('GET', path, undefined, opts),
    post: (path, body, opts) => call('POST', path, body ?? {}, opts),
    put: (path, body, opts) => call('PUT', path, body ?? {}, opts),
    del: (path, body, opts) => call('DELETE', path, body ?? {}, opts),
  };
}

/** The server's own Korean message when it sent one, else a fallback. */
export const messageOf = (res, fallback = '요청을 처리하지 못했어요') => (res?.body && typeof res.body.message === 'string' && res.body.message ? res.body.message : fallback);
