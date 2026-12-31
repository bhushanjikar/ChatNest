/* REST client + factory for the real-time connection (STOMP over WebSocket, or the in-browser demo server). */
(function () {
  const LS = {
    get: (k, d = null) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } }
  };

  const Settings = {
    get base() { return LS.get('chat.api', 'http://localhost:8090').replace(/\/+$/, ''); },
    set base(v) { LS.set('chat.api', v); },
    get demo() { return LS.get('chat.demo') === '1'; },
    set demo(v) { LS.set('chat.demo', v ? '1' : '0'); },
    get wsUrl() { return this.base.replace(/^http/, 'ws') + '/ws'; }
  };

  class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

  const Auth = {
    get token() { return LS.get('chat.token'); },
    get user() { try { return JSON.parse(LS.get('chat.user')); } catch { return null; } },
    save(token, user) { LS.set('chat.token', token); LS.set('chat.user', JSON.stringify(user)); },
    saveUser(user) { LS.set('chat.user', JSON.stringify(user)); },
    clear() { LS.del('chat.token'); LS.del('chat.user'); },
    /** Returns the stored user if the token is present and not expired (client-side check only, UI convenience). */
    current() {
      const t = this.token; if (!t) return null;
      try {
        let p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); while (p.length % 4) p += '=';
        const c = JSON.parse(decodeURIComponent(atob(p).split('').map((x) => '%' + ('00' + x.charCodeAt(0).toString(16)).slice(-2)).join('')));
        if (c.exp && c.exp * 1000 < Date.now()) { this.clear(); return null; }
        return this.user;
      } catch { this.clear(); return null; }
    }
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DEFAULT_MSG = { 400: 'The request was not valid.', 401: 'Please sign in again.', 403: "You don't have permission to do that.",
    404: 'Not found.', 409: 'That conflicts with the current state.', 429: 'Too many requests, please slow down.', 503: 'The service is unavailable.' };

  async function request(method, path, body) {
    if (Settings.demo) {
      await sleep(window.__CHATNEST_TEST__ ? 5 : 90 + Math.random() * 140);
      const r = await window.Mock.handle(method, path, body, Auth.token);
      if (r.status >= 400) throw new ApiError(r.status, (r.data && r.data.message) || DEFAULT_MSG[r.status] || 'Error');
      return r.data;
    }
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (Auth.token) headers.Authorization = 'Bearer ' + Auth.token;
    let res;
    try {
      res = await fetch(Settings.base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch {
      throw new ApiError(0, `Cannot reach the server at ${Settings.base}. Is the ChatNest backend running?`);
    }
    if (res.status === 204) return null;
    let data = null;
    try { const t = await res.text(); data = t ? JSON.parse(t) : null; } catch { /* non-JSON */ }
    if (!res.ok) {
      if (res.status === 401 && Auth.token && !path.startsWith('/api/auth/')) window.dispatchEvent(new Event('session-expired'));
      throw new ApiError(res.status, (data && data.message) || DEFAULT_MSG[res.status] || `Request failed (${res.status})`);
    }
    return data;
  }

  /** Real-time connection with a common interface: connect(), send(dest, obj), close(), isOpen(). */
  const realtime = (cb) => Settings.demo ? window.Mock.realtime(Auth.token, cb) : new window.StompClient(Settings.wsUrl, Auth.token, cb);

  window.Api = {
    get: (p) => request('GET', p), post: (p, b) => request('POST', p, b === undefined ? {} : b),
    put: (p, b) => request('PUT', p, b === undefined ? {} : b), del: (p) => request('DELETE', p),
    realtime, ApiError, Settings, Auth, LS
  };
})();
