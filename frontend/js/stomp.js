/* Minimal STOMP 1.2 client over a native WebSocket: just what ChatNest needs (CONNECT, SUBSCRIBE, SEND, MESSAGE, ERROR). */
(function () {
  const NUL = '\0';

  function frame(command, headers, body) {
    const h = Object.entries(headers || {}).map(([k, v]) => `${k}:${v}`).join('\n');
    return `${command}\n${h}${h ? '\n' : ''}\n${body || ''}${NUL}`;
  }

  class StompClient {
    /**
     * @param {string} url   ws://host:port/ws
     * @param {string} token JWT, sent in the CONNECT frame (the server validates it)
     * @param {object} cb    onOpen(), onClose({manual,authFailed}), onEvent({type,data}), onError({message,clientId}), onFatal(message)
     */
    constructor(url, token, cb) {
      this.url = url; this.token = token; this.cb = cb || {};
      this.ws = null; this.open = false; this.buf = ''; this.manual = false; this.authFailed = false;
    }

    isOpen() { return this.open; }

    connect() {
      this.manual = false; this.authFailed = false; this.buf = '';
      try { this.ws = new window.WebSocket(this.url); }
      catch (e) { this.cb.onClose && this.cb.onClose({ manual: false, authFailed: false }); return; }
      this.ws.onopen = () => this.ws.send(frame('CONNECT', {
        'accept-version': '1.2', 'heart-beat': '0,0', Authorization: 'Bearer ' + this.token }));
      this.ws.onmessage = (ev) => this.onData(ev.data);
      this.ws.onclose = () => {
        const wasOpen = this.open; this.open = false;
        this.cb.onClose && this.cb.onClose({ manual: this.manual, authFailed: this.authFailed, wasOpen });
      };
      this.ws.onerror = () => { /* onclose follows */ };
    }

    send(destination, payload) {
      if (!this.open || !this.ws || this.ws.readyState !== 1) return false;
      this.ws.send(frame('SEND', { destination, 'content-type': 'application/json' }, JSON.stringify(payload)));
      return true;
    }

    close() {
      this.manual = true;
      try { if (this.open && this.ws.readyState === 1) this.ws.send(frame('DISCONNECT', {})); } catch { /* ignore */ }
      try { this.ws && this.ws.close(); } catch { /* ignore */ }
      this.open = false;
    }

    onData(data) {
      if (typeof data !== 'string') return;
      this.buf += data;
      let i;
      while ((i = this.buf.indexOf(NUL)) >= 0) {
        const raw = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
        const text = raw.replace(/^[\r\n]+/, '');   // heart-beat newlines
        if (text) this.handle(text);
      }
    }

    handle(text) {
      const split = text.indexOf('\n\n');
      const head = split < 0 ? text : text.slice(0, split), body = split < 0 ? '' : text.slice(split + 2);
      const lines = head.split('\n'), command = lines[0].trim(), headers = {};
      for (const l of lines.slice(1)) { const k = l.indexOf(':'); if (k > 0 && !(l.slice(0, k) in headers)) headers[l.slice(0, k)] = l.slice(k + 1); }

      if (command === 'CONNECTED') {
        this.open = true;
        this.ws.send(frame('SUBSCRIBE', { id: 'sub-0', destination: '/user/queue/events' }));
        this.ws.send(frame('SUBSCRIBE', { id: 'sub-1', destination: '/user/queue/errors' }));
        this.cb.onOpen && this.cb.onOpen();
      } else if (command === 'MESSAGE') {
        let obj; try { obj = JSON.parse(body); } catch { return; }
        const isError = headers.subscription === 'sub-1' || /\/queue\/errors$/.test(headers.destination || '');
        if (isError) this.cb.onError && this.cb.onError(obj); else this.cb.onEvent && this.cb.onEvent(obj);
      } else if (command === 'ERROR') {
        const msg = headers.message || body || 'Connection error';
        this.authFailed = /token|unauthori[sz]ed|disabled|suspended/i.test(msg);
        this.cb.onFatal && this.cb.onFatal(msg);
        try { this.ws.close(); } catch { /* ignore */ }
      }
    }
  }

  window.StompClient = StompClient;
  window.StompFrame = frame;
})();
