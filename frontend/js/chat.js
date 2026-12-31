/* Chat engine (client side): state, real-time events, optimistic sending, reconnect + catch-up. No DOM here. */
(function () {
  const { Api, UI } = window;
  const TEST = () => !!window.__CHATNEST_TEST__;
  const SEND_TIMEOUT = () => (TEST() ? 400 : 10000);
  const retryDelay = (n) => (TEST() ? 30 : Math.min(15000, 1000 * 2 ** n));
  const PAGE = 30;

  const Chat = {
    me: null, convs: new Map(), messages: new Map(), loaded: new Set(), hasMore: new Map(), active: null,
    typing: new Map(), notifs: [], blocked: new Set(), conn: 'offline', editing: null,
    listeners: [], cursors: new Map(), rt: null, backoff: 0, retryTimer: null, stopped: true, loadingOlder: false,
    _lastTypingSent: 0, _typingStop: null,

    on(fn) { this.listeners.push(fn); },
    emit(kind, data) { this.listeners.forEach((fn) => { try { fn(kind, data); } catch (e) { console.error(e); } }); },

    // ------------------------------------------------------------ lifecycle
    async start(user) {
      this.stop();
      this.me = user; this.stopped = false;
      await Promise.all([this.loadConversations(), this.loadNotifications(), this.loadBlocked()]);
      this.connect();
    },
    stop() {
      this.stopped = true; clearTimeout(this.retryTimer); clearTimeout(this._typingStop);
      const rt = this.rt; this.rt = null; if (rt) rt.close();
      this.convs = new Map(); this.messages = new Map(); this.loaded = new Set(); this.hasMore = new Map(); this.active = null;
      this.typing = new Map(); this.notifs = []; this.blocked = new Set(); this.editing = null; this.me = null; this.backoff = 0; this.cursors = new Map();
      this.setConn('offline'); this.updateTitle();
    },
    async loadConversations() {
      const list = await Api.get('/api/conversations');
      list.forEach((c) => { c._seq = c.lastSeq; });
      this.convs = new Map(list.map((c) => [c.id, c]));
      this.emit('convs'); this.updateTitle();
    },
    async loadNotifications() { this.notifs = await Api.get('/api/notifications'); this.emit('notifs'); },
    async loadBlocked() { this.blocked = new Set(await Api.get('/api/users/blocked')); },

    // ------------------------------------------------------------ connection
    setConn(state) { if (this.conn !== state) { this.conn = state; this.emit('conn'); } },
    connect() {
      if (this.stopped) return;
      this.setConn(this.backoff ? 'reconnecting' : 'connecting');
      const rt = Api.realtime({
        onOpen: () => { if (this.rt !== rt) return; this.backoff = 0; this.setConn('online'); this.resync(); this.flushOutbox(); },
        onClose: (info) => {
          if (this.rt !== rt) return;
          this.rt = null;
          if (this.stopped || (info && info.manual)) return;
          if (info && info.authFailed) { window.dispatchEvent(new Event('session-expired')); return; }
          this.snapshotCursors(); this.setConn('reconnecting'); this.scheduleReconnect();
        },
        onEvent: (env) => this.handleEvent(env),
        onError: (err) => this.handleError(err),
        onFatal: (msg) => console.warn('Realtime error:', msg)
      });
      this.rt = rt; rt.connect();
    },
    scheduleReconnect() {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.connect(), retryDelay(this.backoff++));
    },
    reconnectNow() { clearTimeout(this.retryTimer); this.backoff = 0; if (!this.rt) this.connect(); },

    /** After (re)connecting: refresh the list, fetch anything missed in the open chat, flush unsent messages. */
    async resync() {
      try {
        const list = await Api.get('/api/conversations');
        const old = this.convs;
        list.forEach((c) => {
          const prev = old.get(c.id); c._seq = c.lastSeq;
          if (prev && prev.lastSeq !== c.lastSeq && c.id !== this.active) { this.loaded.delete(c.id); this.messages.delete(c.id); }
        });
        this.convs = new Map(list.map((c) => [c.id, c])); this.emit('convs');
        if (this.active && !this.convs.has(this.active)) { this.active = null; this.emit('active'); }
        await this.loadNotifications();   // before catch-up, so "seen" flags set by markRead() are not overwritten
        if (this.active) await this.catchUp(this.active);
        this.updateTitle();
      } catch (e) { console.warn('resync failed', e); }
    },
    /** Remember, per open chat, the last message we had when the connection dropped. Catch-up must start from THERE:
     *  live events that arrive during the reconnect would otherwise move the cursor past the gap. */
    snapshotCursors() {
      this.messages.forEach((list, cid) => {
        if (this.cursors.has(cid)) return;   // keep the oldest gap start if we drop again before catching up
        this.cursors.set(cid, Math.max(0, ...list.filter((m) => !m.pending && m.seq != null).map((m) => m.seq)));
      });
    },
    async catchUp(cid) {
      if (!this.loaded.has(cid)) return;
      const list = this.messages.get(cid) || [];
      let after = this.cursors.has(cid) ? this.cursors.get(cid)
        : Math.max(0, ...list.filter((m) => !m.pending && m.seq != null).map((m) => m.seq));
      this.cursors.delete(cid);
      for (;;) {
        const page = await Api.get(`/api/conversations/${cid}/messages?after=${after}&limit=100`);
        page.forEach((m) => this.upsert(m));
        if (page.length < 100) break;
        after = page[page.length - 1].seq;
      }
      this.emit('thread', { toBottomIfNear: true }); this.markRead();
    },

    // ------------------------------------------------------------ incoming events
    handleEvent(env) {
      if (!env || !env.type) return;
      const d = env.data;
      switch (env.type) {
        case 'message': this.onMessage(d); break;
        case 'message_updated': case 'message_deleted': this.onMessageChanged(d); break;
        case 'receipt': this.onReceipt(d); break;
        case 'typing': this.onTyping(d); break;
        case 'presence': this.onPresence(d); break;
        case 'conversation': this.upsertConv(d); break;
        case 'conversation_removed': this.onRemoved(d); break;
        case 'notification': this.onNotification(d); break;
        default: break;
      }
    },
    cmp(a, b) {
      return (a.pending ? 1 : 0) - (b.pending ? 1 : 0) || (a.pending ? a._t - b._t : (a.seq - b.seq));
    },
    /** Insert or replace by clientId/id. Returns true when a NEW row was added. */
    upsert(dto) {
      const list = this.messages.get(dto.conversationId); if (!list) return false;
      const i = list.findIndex((m) => m.clientId === dto.clientId || (m.id != null && m.id === dto.id));
      if (i >= 0) { clearTimeout(list[i]._timer); list[i] = dto; list.sort((a, b) => this.cmp(a, b)); return false; }
      list.push(dto); list.sort((a, b) => this.cmp(a, b)); return true;
    },
    async onMessage(dto) {
      let c = this.convs.get(dto.conversationId);
      if (!c) {   // first message of a brand-new chat: fetch the conversation (it already contains this message)
        try { c = await Api.get('/api/conversations/' + dto.conversationId); } catch { return; }
        if (!this.convs.has(c.id)) { c._seq = c.lastSeq; this.convs.set(c.id, c); }
        this.emit('convs'); this.updateTitle();
        if (dto.senderId !== this.me.id) this.maybeToast(this.convs.get(c.id), dto);
        return;
      }
      this.upsert(dto);
      const mine = dto.senderId === this.me.id;
      const fresh = dto.seq > (c._seq || 0);
      c._seq = Math.max(c._seq || 0, dto.seq);
      if (dto.seq >= c.lastSeq) { c.lastSeq = dto.seq; c.lastMessage = dto; c.updatedAt = dto.createdAt; }
      const tm = this.typing.get(c.id); if (tm && tm.has(dto.senderId)) { clearTimeout(tm.get(dto.senderId).timer); tm.delete(dto.senderId); this.emit('typing', c.id); }
      if (fresh && !mine) {
        const viewing = this.active === c.id && !document.hidden;
        if (dto.type === 'TEXT' && !viewing) { c.unread = (c.unread || 0) + 1; this.maybeToast(c, dto); }
        if (viewing) this.markRead();
      }
      this.emit('convs'); this.updateTitle();
      if (this.active === c.id) this.emit('thread', { mine, appended: true });
    },
    maybeToast(c, dto) {
      if (dto.type !== 'TEXT' || c.muted || (this.active === c.id && !document.hidden)) return;
      const label = c.type === 'GROUP' ? `${c.name} · ${dto.senderName}` : dto.senderName;
      UI.toast(`${label}: ${dto.content.slice(0, 60)}`, 'info', 4200, () => { this.emit('goto-chats'); this.open(c.id); });
    },
    onMessageChanged(dto) {
      const list = this.messages.get(dto.conversationId);
      if (list) { const i = list.findIndex((m) => m.id === dto.id); if (i >= 0) list[i] = dto; }
      const c = this.convs.get(dto.conversationId);
      if (c && c.lastMessage && c.lastMessage.id === dto.id) { c.lastMessage = dto; this.emit('convs'); }
      if (this.active === dto.conversationId) this.emit('thread', { keep: true });
    },
    onReceipt(ev) {
      const c = this.convs.get(ev.conversationId); if (!c) return;
      const m = c.members.find((x) => x.userId === ev.userId); if (!m) return;
      m.lastDeliveredSeq = Math.max(m.lastDeliveredSeq, ev.upToSeq);
      if (ev.kind === 'READ') {
        m.lastReadSeq = Math.max(m.lastReadSeq, ev.upToSeq);
        if (ev.userId === this.me.id && m.lastReadSeq >= c.lastSeq) { c.unread = 0; this.emit('convs'); this.updateTitle(); }   // read on another device
      }
      if (this.active === c.id) this.emit('thread', { keep: true, receipts: true });
    },
    onTyping(ev) {
      if (ev.userId === this.me.id) return;
      if (!this.typing.has(ev.conversationId)) this.typing.set(ev.conversationId, new Map());
      const tm = this.typing.get(ev.conversationId), prev = tm.get(ev.userId);
      if (prev) clearTimeout(prev.timer);
      if (ev.typing) {
        tm.set(ev.userId, { name: ev.name, timer: setTimeout(() => { tm.delete(ev.userId); this.emit('typing', ev.conversationId); }, 4500) });
      } else tm.delete(ev.userId);
      this.emit('typing', ev.conversationId);
    },
    typingNames(cid) { const tm = this.typing.get(cid); return tm ? [...tm.values()].map((t) => t.name) : []; },
    onPresence(ev) {
      this.convs.forEach((c) => c.members.forEach((m) => { if (m.userId === ev.userId) { m.online = ev.online; if (ev.lastSeen) m.lastSeen = ev.lastSeen; } }));
      this.emit('presence', ev);
    },
    upsertConv(c) {
      const old = this.convs.get(c.id);
      c._seq = Math.max(old ? old._seq || 0 : 0, c.lastSeq);
      if (this.active === c.id && !document.hidden) c.unread = 0;
      this.convs.set(c.id, c); this.emit('convs'); this.updateTitle();
      if (this.active === c.id) this.emit('info');
    },
    onRemoved(ev) {
      const c = this.convs.get(ev.conversationId);
      this.convs.delete(ev.conversationId); this.messages.delete(ev.conversationId); this.loaded.delete(ev.conversationId);
      if (this.active === ev.conversationId) { this.active = null; this.emit('active'); }
      this.emit('convs'); this.updateTitle();
      if (c) UI.toast(`You are no longer in "${this.title(c)}"`, 'warn');
    },
    onNotification(n) {
      const i = this.notifs.findIndex((x) => x.id === n.id);
      if (i >= 0) this.notifs.splice(i, 1);
      this.notifs.unshift(n); this.emit('notifs');
      if (n.type !== 'MESSAGE') UI.toast(`${n.title}${n.body ? ': ' + n.body : ''}`, 'info', 5000);
    },
    unseenNotifs() { return this.notifs.filter((n) => !n.seen).length; },
    async markNotifsRead() { await Api.post('/api/notifications/read'); this.notifs.forEach((n) => { n.seen = true; }); this.emit('notifs'); },

    // ------------------------------------------------------------ opening chats
    async open(cid) {
      this.active = cid; this.editing = null; this.emit('active');
      const c = this.convs.get(cid); if (!c) return;
      if (!this.loaded.has(cid)) {
        this.emit('thread', { loading: true });
        try {
          const page = await Api.get(`/api/conversations/${cid}/messages?limit=${PAGE}`);
          this.messages.set(cid, page); this.loaded.add(cid); this.hasMore.set(cid, page.length >= PAGE);
        } catch (e) { UI.toast(e.message, 'error'); }
      }
      if (this.active !== cid) return;
      this.emit('thread', { toBottom: true }); this.markRead();
    },
    close() { this.active = null; this.editing = null; this.emit('active'); },
    async loadOlder() {
      const cid = this.active; if (!cid || this.loadingOlder || !this.hasMore.get(cid)) return;
      const list = this.messages.get(cid) || [], first = list.find((m) => !m.pending); if (!first) return;
      this.loadingOlder = true;
      try {
        const page = await Api.get(`/api/conversations/${cid}/messages?before=${first.seq}&limit=${PAGE}`);
        const have = new Set(list.map((m) => m.id));
        list.unshift(...page.filter((m) => !have.has(m.id)));
        this.hasMore.set(cid, page.length >= PAGE);
        this.emit('thread', { keepPosition: true });
      } finally { this.loadingOlder = false; }
    },
    markRead() {
      const c = this.convs.get(this.active); if (!c || document.hidden) return;
      const me = c.members.find((m) => m.userId === this.me.id);
      if (!(c.unread > 0 || (me && me.lastReadSeq < c.lastSeq))) return;
      if (me) { me.lastReadSeq = c.lastSeq; me.lastDeliveredSeq = Math.max(me.lastDeliveredSeq, c.lastSeq); }
      c.unread = 0;
      this.notifs.forEach((n) => { if (n.conversationId === c.id) n.seen = true; });
      if (this.rt && this.rt.isOpen()) this.rt.send('/app/chat.read', { conversationId: c.id, upToSeq: c.lastSeq });
      this.emit('convs'); this.emit('notifs'); this.updateTitle();
    },

    // ------------------------------------------------------------ sending
    send(text) {
      const c = this.convs.get(this.active); if (!c) return false;
      const content = (text || '').trim(); if (!content) return false;
      if (content.length > 2000) { UI.toast('Message is too long (max 2000 characters)', 'warn'); return false; }
      const msg = { id: null, conversationId: c.id, clientId: UI.uuid(), senderId: this.me.id, senderName: this.me.name, seq: null, content,
        type: 'TEXT', edited: false, deleted: false, createdAt: new Date().toISOString(), pending: true, failed: false, _t: Date.now() };
      if (!this.messages.has(c.id)) this.messages.set(c.id, []);
      this.messages.get(c.id).push(msg);
      this.sendTyping(false);
      this.transmit(msg);
      this.emit('thread', { toBottom: true });
      return true;
    },
    /** (Re)send a pending message. The same clientId makes retries idempotent on the server. */
    transmit(msg) {
      msg.failed = false; msg.pending = true; msg.error = null;
      if (this.rt && this.rt.isOpen()) this.rt.send('/app/chat.send', { conversationId: msg.conversationId, clientId: msg.clientId, content: msg.content });
      clearTimeout(msg._timer);
      msg._timer = setTimeout(() => {
        if (msg.pending && !msg.failed) { msg.failed = true; msg.error = msg.error || 'Not delivered'; this.emit('thread', { keep: true }); }
      }, SEND_TIMEOUT());
    },
    flushOutbox() {
      this.messages.forEach((list) => list.forEach((m) => { if (m.pending && !m.failed) this.transmit(m); }));
    },
    retry(clientId) {
      for (const list of this.messages.values()) { const m = list.find((x) => x.clientId === clientId); if (m) { this.transmit(m); this.emit('thread', { keep: true }); return; } }
    },
    discard(clientId) {
      for (const list of this.messages.values()) { const i = list.findIndex((x) => x.clientId === clientId); if (i >= 0) { clearTimeout(list[i]._timer); list.splice(i, 1); this.emit('thread', { keep: true }); return; } }
    },
    handleError(err) {
      if (err && err.clientId) {
        for (const list of this.messages.values()) {
          const m = list.find((x) => x.clientId === err.clientId);
          if (m) { clearTimeout(m._timer); m.failed = true; m.error = err.message; this.emit('thread', { keep: true }); break; }
        }
      }
      UI.toast((err && err.message) || 'Something went wrong', 'error');
    },
    typingInput() {
      if (Date.now() - this._lastTypingSent > 2500) this.sendTyping(true);
      clearTimeout(this._typingStop); this._typingStop = setTimeout(() => this.sendTyping(false), 3000);
    },
    sendTyping(on) {
      clearTimeout(this._typingStop);
      if (!this.active || !this.rt || !this.rt.isOpen()) return;
      if (!on && !this._lastTypingSent) return;
      this._lastTypingSent = on ? Date.now() : 0;
      this.rt.send('/app/chat.typing', { conversationId: this.active, typing: on });
    },

    // ------------------------------------------------------------ edit / delete / conversations
    async edit(id, content) { const m = await Api.put('/api/messages/' + id, { content }); this.onMessageChanged(m); },
    async remove(id) {
      await Api.del('/api/messages/' + id);
      for (const [cid, list] of this.messages) { const m = list.find((x) => x.id === id); if (m) { m.deleted = true; m.content = ''; this.onMessageChanged(m); break; } }
    },
    async startDirect(userId) { const c = await Api.post('/api/conversations/direct', { userId }); this.upsertConv(c); await this.open(c.id); },
    async createGroup(name, memberIds) { const c = await Api.post('/api/conversations/group', { name, memberIds }); this.upsertConv(c); await this.open(c.id); },
    async addMembers(cid, userIds) { this.upsertConv(await Api.post(`/api/conversations/${cid}/members`, { userIds })); },
    async removeMember(cid, userId) { await Api.del(`/api/conversations/${cid}/members/${userId}`); if (userId === this.me.id) this.onRemoved({ conversationId: cid }); },
    async mute(cid, muted) { await Api.put(`/api/conversations/${cid}/mute`, { muted }); const c = this.convs.get(cid); if (c) { c.muted = muted; this.emit('convs'); this.emit('info'); } },
    async block(userId) { await Api.post(`/api/users/${userId}/block`); this.blocked.add(userId); this.emit('info'); this.emit('thread', { keep: true }); },
    async unblock(userId) { await Api.del(`/api/users/${userId}/block`); this.blocked.delete(userId); this.emit('info'); this.emit('thread', { keep: true }); },

    // ------------------------------------------------------------ view helpers
    other(c) { return c.type === 'DIRECT' ? c.members.find((m) => m.userId !== this.me.id) || c.members[0] : null; },
    title(c) { if (c.type === 'GROUP') return c.name || 'Group'; const o = this.other(c); return o ? o.name : 'Chat'; },
    sortedConvs() {
      const t = (c) => (c.lastMessage ? c.lastMessage.createdAt : c.updatedAt) || '';
      return [...this.convs.values()].sort((a, b) => (t(a) < t(b) ? 1 : t(a) > t(b) ? -1 : 0));
    },
    subtitle(c) {
      const names = this.typingNames(c.id);
      if (names.length) return { text: c.type === 'GROUP' ? `${names.join(', ')} typing…` : 'typing…', cls: 'typing' };
      if (c.type === 'GROUP') { const on = c.members.filter((m) => m.online).length; return { text: `${c.members.length} members, ${on} online`, cls: on ? 'online' : '' }; }
      const o = this.other(c); if (!o) return { text: '', cls: '' };
      return o.online ? { text: 'online', cls: 'online' } : { text: UI.lastSeen(o.lastSeen), cls: '' };
    },
    /** Tick status of one of MY messages, derived from every other member's delivered/read pointers. */
    statusOf(m, c) {
      if (m.failed) return 'failed';
      if (m.pending || m.seq == null) return 'sending';
      const others = c.members.filter((x) => x.userId !== this.me.id);
      if (!others.length) return 'sent';
      if (others.every((x) => x.lastReadSeq >= m.seq)) return 'read';
      if (others.every((x) => Math.max(x.lastDeliveredSeq, x.lastReadSeq) >= m.seq)) return 'delivered';
      return 'sent';
    },
    totalUnread() { let n = 0; this.convs.forEach((c) => { n += c.unread || 0; }); return n; },
    updateTitle() { const n = this.totalUnread(); document.title = (n ? `(${n}) ` : '') + 'ChatNest - real-time chat'; }
  };

  window.Chat = Chat;
})();
