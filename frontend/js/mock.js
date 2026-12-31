/* Demo-mode server running in the browser. It mirrors the Java backend's REST endpoints, WebSocket events and business
   rules (sequence numbers, idempotent clientId, receipts, groups, blocks, notifications) and adds friendly bots, so the
   whole UI can be tried without any backend. Data persists in localStorage. */
(function () {
  const TEST = () => !!window.__CHATNEST_TEST__;
  const KEY = 'chat.mock';
  const now = () => new Date().toISOString();
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  class Fail { constructor(status, message) { this.status = status; this.message = message; } }
  const need = (c, status, msg) => { if (!c) throw new Fail(status, msg); };

  // ------------------------------------------------------------------ seed
  function seed() {
    const U = (id, name, email, status, extra = {}) => ({ id, name, email, password: 'Passw0rd!', role: 'USER', statusMessage: status, banned: false, lastSeen: null, bot: true, ...extra });
    const users = [
      U(1, 'Admin', 'admin@chat.com', 'Keeping the lights on', { password: 'Admin@123', role: 'ADMIN', bot: false }),
      U(2, 'Aarav Sharma', 'aarav@chat.com', 'Building things'), U(3, 'Diya Patel', 'diya@chat.com', 'Coffee first'),
      U(4, 'Kabir Singh', 'kabir@chat.com', 'At the gym', { lastSeen: ago(25) }), U(5, 'Meera Iyer', 'meera@chat.com', 'Busy, ping me')];
    const db = { seq: { user: 6, conv: 2, msg: 1, notif: 1 }, users, convs: [], members: [], messages: [], blocks: [], notifs: [] };
    const g = { id: 1, type: 'GROUP', name: 'Welcome Lounge', createdBy: 2, lastSeq: 0, createdAt: ago(300), updatedAt: ago(300) };
    db.convs.push(g);
    [2, 3, 4, 5, 1].forEach((uid, i) => db.members.push({ convId: 1, userId: uid, role: uid === 2 ? 'ADMIN' : 'MEMBER', lastReadSeq: 0, lastDeliveredSeq: 0, muted: false, joinedAt: ago(300 - i) }));
    const add = (sender, text, min, type = 'TEXT') => { g.lastSeq++; g.updatedAt = ago(min);
      db.messages.push({ id: db.seq.msg++, conversationId: 1, clientId: 'seed-' + g.lastSeq, senderId: sender, seq: g.lastSeq, content: text, type, edited: false, deleted: false, createdAt: ago(min) }); };
    add(0, 'Aarav Sharma created the group "Welcome Lounge"', 300, 'SYSTEM');
    add(2, 'Welcome to ChatNest! 🎉 This is the group chat.', 120);
    add(3, 'Hey everyone 👋 Try sending a message, editing it, or reacting to typing.', 118);
    add(5, 'Pro tip: open a direct chat with any of us, we reply in real time!', 90);
    return db;
  }

  let db = null;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
  if (!db || !db.users) db = seed();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignore */ } };

  // ------------------------------------------------------------------ runtime state (not persisted)
  const clients = new Map();          // userId -> Set(callbacks)
  const botOnline = { 2: true, 3: true, 4: false, 5: true };
  const hits = new Map();             // rate limiter
  let timers = [];

  const user = (id) => db.users.find((u) => u.id === id);
  const isOnline = (id) => { const u = user(id); return !!u && (u.bot ? !!botOnline[id] : (clients.get(id) || new Set()).size > 0); };
  const membersOf = (cid) => db.members.filter((m) => m.convId === cid);
  const memberOf = (cid, uid) => db.members.find((m) => m.convId === cid && m.userId === uid);
  const conv = (id) => db.convs.find((c) => c.id === id);
  const humans = () => db.users.filter((u) => !u.bot);

  function emit(uid, type, data) {
    const set = clients.get(uid); if (!set) return;
    const payload = clone(data);
    set.forEach((cb) => setTimeout(() => cb.onEvent && cb.onEvent({ type, data: payload }), 0));
  }
  const emitConv = (cid, type, data) => membersOf(cid).forEach((m) => emit(m.userId, type, data));
  const emitError = (uid, message, clientId) => (clients.get(uid) || new Set()).forEach((cb) => setTimeout(() => cb.onError && cb.onError({ message, clientId }), 0));

  // ------------------------------------------------------------------ DTOs
  const userDto = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, statusMessage: u.statusMessage, online: isOnline(u.id), lastSeen: u.lastSeen });
  const msgDto = (m) => { const s = m.senderId === 0 ? null : user(m.senderId);
    return { id: m.id, conversationId: m.conversationId, clientId: m.clientId, senderId: m.senderId, senderName: m.senderId === 0 ? 'System' : (s ? s.name : 'Unknown'),
      seq: m.seq, content: m.deleted ? '' : m.content, type: m.type, edited: m.edited, deleted: m.deleted, createdAt: m.createdAt }; };
  const notifDto = (n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, conversationId: n.conversationId, count: n.count, seen: n.seen, createdAt: n.createdAt });
  function convDto(c, viewer) {
    const ms = membersOf(c.id), mine = ms.find((m) => m.userId === viewer);
    const last = db.messages.filter((m) => m.conversationId === c.id).sort((a, b) => b.seq - a.seq)[0];
    const unread = mine ? db.messages.filter((m) => m.conversationId === c.id && m.seq > mine.lastReadSeq && m.senderId !== viewer && m.type === 'TEXT' && !m.deleted).length : 0;
    return { id: c.id, type: c.type, name: c.name || null, createdBy: c.createdBy, lastSeq: c.lastSeq, lastMessage: last ? msgDto(last) : null, unread,
      muted: !!(mine && mine.muted), myRole: mine ? mine.role : null, updatedAt: c.updatedAt,
      members: ms.map((m) => { const u = user(m.userId); return { userId: u.id, name: u.name, role: m.role, lastReadSeq: m.lastReadSeq, lastDeliveredSeq: m.lastDeliveredSeq, online: isOnline(u.id), lastSeen: u.lastSeen }; }) };
  }
  const pushConv = (c) => membersOf(c.id).forEach((m) => emit(m.userId, 'conversation', convDto(c, m.userId)));

  // ------------------------------------------------------------------ messaging core
  function append(c, senderId, content, type, clientId) {
    c.lastSeq += 1; c.updatedAt = now();
    const m = { id: db.seq.msg++, conversationId: c.id, clientId, senderId, seq: c.lastSeq, content, type, edited: false, deleted: false, createdAt: now() };
    db.messages.push(m); return m;
  }
  function bump(c, uid, field, seq) { const m = memberOf(c, uid); if (m && m[field] < seq) { m[field] = seq; return true; } return false; }
  function markDelivered(cid, uid, seq) { if (bump(cid, uid, 'lastDeliveredSeq', seq)) emitConv(cid, 'receipt', { conversationId: cid, userId: uid, kind: 'DELIVERED', upToSeq: seq }); }
  function markRead(cid, uid, upTo) {
    const c = conv(cid); const seq = Math.min(upTo == null ? c.lastSeq : upTo, c.lastSeq);
    bump(cid, uid, 'lastDeliveredSeq', seq);
    db.notifs.forEach((n) => { if (n.userId === uid && n.conversationId === cid) n.seen = true; });
    if (bump(cid, uid, 'lastReadSeq', seq)) emitConv(cid, 'receipt', { conversationId: cid, userId: uid, kind: 'READ', upToSeq: seq });
  }

  function sendMessage(uid, req) {
    need(req && req.conversationId, 400, 'conversationId is required');
    const clientId = String(req.clientId || '').trim(); need(clientId && clientId.length <= 64, 400, 'clientId is required (max 64 characters)');
    const content = String(req.content || '').trim(); need(content, 400, 'Message cannot be empty'); need(content.length <= 2000, 400, 'Message is too long (max 2000 characters)');
    const q = (hits.get(uid) || []).filter((t) => Date.now() - t < 10000);
    need(q.length < 20, 429, 'You are sending messages too fast, please slow down'); q.push(Date.now()); hits.set(uid, q);
    const sender = user(uid); need(sender && !sender.banned, 403, 'This account has been suspended');
    const c = conv(req.conversationId); need(c, 404, 'Conversation not found');
    need(memberOf(c.id, uid), 403, 'You are not a member of this conversation');
    const dup = db.messages.find((m) => m.conversationId === c.id && m.clientId === clientId);
    if (dup) { membersOf(c.id).forEach((m) => emit(m.userId, 'message', msgDto(dup))); return dup; }
    if (c.type === 'DIRECT') membersOf(c.id).forEach((o) => { if (o.userId === uid) return;
      need(!db.blocks.some((b) => b.blockerId === o.userId && b.blockedId === uid), 403, "You can't send messages to this user");
      need(!db.blocks.some((b) => b.blockerId === uid && b.blockedId === o.userId), 403, 'Unblock this user to send messages'); });
    const m = append(c, uid, content, 'TEXT', clientId);
    const me = memberOf(c.id, uid); me.lastReadSeq = m.seq; me.lastDeliveredSeq = m.seq;
    db.notifs.forEach((n) => { if (n.userId === uid && n.conversationId === c.id) n.seen = true; });   // replying = you saw the chat
    const dto = msgDto(m);
    membersOf(c.id).forEach((x) => emit(x.userId, 'message', dto));
    membersOf(c.id).forEach((x) => {
      if (x.userId === uid) return;
      if (isOnline(x.userId)) markDelivered(c.id, x.userId, m.seq);
      else if (!x.muted && !user(x.userId).bot) offlineNotification(x.userId, c, m, sender.name);
    });
    if (!sender.bot) botReact(c, m);
    return m;
  }

  function offlineNotification(uid, c, m, senderName) {
    const group = c.type === 'GROUP';
    const body = (group ? senderName + ': ' : '') + m.content.slice(0, 80);
    let n = db.notifs.find((x) => x.userId === uid && x.conversationId === c.id && x.type === 'MESSAGE' && !x.seen);
    if (n) { n.count += 1; n.body = body; n.createdAt = now(); }
    else { n = { id: db.seq.notif++, userId: uid, type: 'MESSAGE', title: group ? c.name : senderName, body, conversationId: c.id, count: 1, seen: false, createdAt: now() }; db.notifs.push(n); }
    emit(uid, 'notification', notifDto(n));
  }
  function notify(uid, type, title, body, cid) {
    const n = { id: db.seq.notif++, userId: uid, type, title, body, conversationId: cid || null, count: 1, seen: false, createdAt: now() };
    db.notifs.push(n); emit(uid, 'notification', notifDto(n)); return n;
  }
  const system = (c, text) => { const m = append(c, 0, text, 'SYSTEM', 'sys-' + Math.random().toString(36).slice(2)); emitConv(c.id, 'message', msgDto(m)); return m; };

  // ------------------------------------------------------------------ bots
  const REPLIES = {
    greet: ['Hey! 👋 Good to see you here.', "Hello! How's your day going?", 'Hi there! What are you up to?'],
    thanks: ['Anytime! 😊', "You're welcome!", 'Happy to help 🙌'],
    question: ["Good question! I'd say yes 🙂", 'Honestly not sure, but I am curious too!', 'Ooh, tell me more?', 'Let me think... probably! 🤔'],
    tech: ['Spring Boot makes that easy 🚀', 'Have you tried writing a test for it?', 'Classic bug. Check the logs first 😅', 'WebSockets are fun, right?'],
    generic: ['Interesting! 🤔', 'Haha nice 😄', 'That makes sense.', 'Got it 👍', 'Tell me more!', 'Love that ❤️']
  };
  const SPONTANEOUS = ['Did you see the new release? 🚀', 'Lunch at 1?', 'Just pushed a fix 🛠️', 'Coffee break? ☕', 'Check this out: https://spring.io', 'Quick question when you have a minute!'];
  function replyFor(text) {
    if (/\b(hi|hello|hey|namaste)\b/i.test(text)) return pick(REPLIES.greet);
    if (/thank/i.test(text)) return pick(REPLIES.thanks);
    if (/(java|spring|code|bug|api|socket|stomp)/i.test(text)) return pick(REPLIES.tech);
    if (/\?/.test(text)) return pick(REPLIES.question);
    return pick(REPLIES.generic);
  }
  const wait = (fn, min, max, testMs = 15) => { const id = setTimeout(fn, TEST() ? testMs : rnd(min, max)); timers.push(id); };

  function botReact(c, m) {
    const bots = membersOf(c.id).filter((x) => user(x.userId).bot && x.userId !== m.senderId && botOnline[x.userId]);
    bots.forEach((b) => wait(() => { markRead(c.id, b.userId, m.seq); }, 700, 1500));
    let responders = c.type === 'DIRECT' ? bots : (TEST() ? bots.slice(0, 1) : (Math.random() < 0.6 ? [pick(bots)].filter(Boolean) : []));
    responders.forEach((b) => {
      const text = replyFor(m.content);
      wait(() => { emitConvExcept(c.id, b.userId, 'typing', { conversationId: c.id, userId: b.userId, name: user(b.userId).name, typing: true }); }, 1000, 1800);
      wait(() => {
        emitConvExcept(c.id, b.userId, 'typing', { conversationId: c.id, userId: b.userId, name: user(b.userId).name, typing: false });
        try { sendMessage(b.userId, { conversationId: c.id, clientId: 'bot-' + Math.random().toString(36).slice(2), content: text }); save(); } catch { /* ignore */ }
      }, 2300, 3600, 400);
    });
  }
  const emitConvExcept = (cid, exceptId, type, data) => membersOf(cid).forEach((m) => { if (m.userId !== exceptId) emit(m.userId, type, data); });

  function setBotOnline(id, on) {
    botOnline[id] = on; const u = user(id); if (!on) u.lastSeen = now();
    humans().forEach((h) => emit(h.id, 'presence', { userId: id, online: on, lastSeen: on ? null : u.lastSeen }));
    if (on) db.members.filter((m) => m.userId === id).forEach((m) => {
      markDelivered(m.convId, id, conv(m.convId).lastSeq);
      const last = db.messages.filter((x) => x.conversationId === m.convId && x.seq > m.lastReadSeq && !user(x.senderId || 1).bot && x.senderId !== 0).pop();
      if (last) botReact(conv(m.convId), last);
    });
    save();
  }
  function spontaneous() {
    const online = [...clients.keys()].filter((id) => !user(id).bot); if (!online.length) return;
    const target = pick(online), bot = pick([2, 3, 5].filter((id) => botOnline[id]));
    if (!bot) return;
    const c = directWith(bot, target);
    sendMessage(bot, { conversationId: c.id, clientId: 'bot-' + Math.random().toString(36).slice(2), content: pick(SPONTANEOUS) }); save();
  }
  function startAutoplay() {
    if (TEST() || timers.auto) return;
    timers.auto = [
      setInterval(() => setBotOnline(4, !botOnline[4]), 32000),
      setInterval(spontaneous, 52000)];
  }
  function stopAutoplay() { if (timers.auto) { timers.auto.forEach(clearInterval); timers.auto = null; } }

  // ------------------------------------------------------------------ conversations
  function directWith(a, b) {
    const key = Math.min(a, b) + ':' + Math.max(a, b);
    let c = db.convs.find((x) => x.directKey === key);
    if (!c) {
      c = { id: db.seq.conv++, type: 'DIRECT', name: null, directKey: key, createdBy: a, lastSeq: 0, createdAt: now(), updatedAt: now() };
      db.convs.push(c);
      [a, b].forEach((uid) => db.members.push({ convId: c.id, userId: uid, role: 'MEMBER', lastReadSeq: 0, lastDeliveredSeq: 0, muted: false, joinedAt: now() }));
    }
    return c;
  }
  function requireAdmin(c, uid) {
    need(c.type === 'GROUP', 400, 'Direct chats cannot be changed');
    const me = memberOf(c.id, uid); need(me, 403, 'You are not a member of this conversation'); need(me.role === 'ADMIN', 403, 'Only group admins can do that'); }

  // ------------------------------------------------------------------ WebSocket handlers
  function handleWs(uid, dest, p, cb) {
    try {
      if (dest === '/app/chat.send') sendMessage(uid, p);
      else if (dest === '/app/chat.typing') { need(memberOf(p.conversationId, uid), 403, 'not a member');
        emitConvExcept(p.conversationId, uid, 'typing', { conversationId: p.conversationId, userId: uid, name: user(uid).name, typing: !!p.typing }); }
      else if (dest === '/app/chat.ack') { need(memberOf(p.conversationId, uid), 403, 'not a member'); markDelivered(p.conversationId, uid, Math.min(p.upToSeq, conv(p.conversationId).lastSeq)); }
      else if (dest === '/app/chat.read') { need(memberOf(p.conversationId, uid), 403, 'not a member'); markRead(p.conversationId, uid, p.upToSeq); }
    } catch (e) {
      if (e instanceof Fail) { if (dest === '/app/chat.send') emitError(uid, e.message, p && p.clientId); } else throw e;
    }
    save();
  }

  function userOnline(uid) {
    const first = (clients.get(uid) || new Set()).size === 1;
    if (!first) return;
    db.members.filter((m) => m.userId === uid).forEach((m) => markDelivered(m.convId, uid, conv(m.convId).lastSeq));
    const contacts = new Set(); db.members.filter((m) => m.userId === uid).forEach((m) => membersOf(m.convId).forEach((o) => { if (o.userId !== uid) contacts.add(o.userId); }));
    contacts.forEach((id) => emit(id, 'presence', { userId: uid, online: true, lastSeen: null }));
    startAutoplay();
  }
  function userOffline(uid) {
    if ((clients.get(uid) || new Set()).size > 0) return;
    const u = user(uid); if (u) u.lastSeen = now();
    const contacts = new Set(); db.members.filter((m) => m.userId === uid).forEach((m) => membersOf(m.convId).forEach((o) => { if (o.userId !== uid) contacts.add(o.userId); }));
    contacts.forEach((id) => emit(id, 'presence', { userId: uid, online: false, lastSeen: u && u.lastSeen }));
    if (![...clients.values()].some((s) => s.size)) stopAutoplay();
    save();
  }
  function attach(uid, cb) { if (!clients.has(uid)) clients.set(uid, new Set()); clients.get(uid).add(cb); }
  function detach(uid, cb) { const s = clients.get(uid); if (s) s.delete(cb); }

  function realtime(token, cb) {
    const claims = decode(token), uid = claims ? Number(claims.sub) : 0; let open = false;
    const down = (manual) => { if (!open) return; open = false; detach(uid, cb); userOffline(uid); cb.onClose && cb.onClose({ manual, authFailed: false, wasOpen: true }); };
    const client = {
      isOpen: () => open,
      connect() {
        setTimeout(() => {
          const u = user(uid);
          if (!claims || !u || u.banned || (claims.exp && claims.exp * 1000 < Date.now())) { cb.onFatal && cb.onFatal('Invalid or expired token'); cb.onClose && cb.onClose({ manual: false, authFailed: true }); return; }
          if (client.refused) { cb.onClose && cb.onClose({ manual: false, authFailed: false }); return; }
          open = true; attach(uid, cb); userOnline(uid); cb.onOpen && cb.onOpen();
        }, TEST() ? 5 : 250);
      },
      send(dest, payload) { if (!open) return false; setTimeout(() => handleWs(uid, dest, payload, cb), TEST() ? 1 : 30); return true; },
      close() { if (open) down(true); else cb.onClose && cb.onClose({ manual: true }); },
      drop() { down(false); }
    };
    liveClients.add(client);
    return client;
  }
  const liveClients = new Set();

  // ------------------------------------------------------------------ REST
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const makeToken = (u) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: String(u.id), role: u.role, email: u.email, exp: Math.floor(Date.now() / 1000) + 86400 })}.demo-signature`;
  function decode(t) { try { let p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); while (p.length % 4) p += '='; return JSON.parse(atob(p)); } catch { return null; } }

  const R = [];
  const route = (m, re, auth, fn) => R.push({ m, re, auth, fn });
  const mem = (cid, uid) => { need(conv(cid), 404, 'Conversation not found'); return need(memberOf(cid, uid), 403, 'You are not a member of this conversation') || memberOf(cid, uid); };

  route('POST', /^\/api\/auth\/register$/, 'none', ({ body }) => {
    need(body.name && body.email && body.password, 400, 'name, email and password are required');
    need(String(body.password).length >= 8, 400, 'password must be 8 to 100 characters');
    need(!db.users.some((u) => u.email.toLowerCase() === String(body.email).toLowerCase()), 409, 'Email already registered');
    const u = { id: db.seq.user++, name: String(body.name).trim(), email: String(body.email).trim().toLowerCase(), password: body.password, role: 'USER', statusMessage: 'Hey there! I am using ChatNest', banned: false, lastSeen: null, bot: false };
    db.users.push(u);
    // demo only: make the new account feel alive
    db.members.push({ convId: 1, userId: u.id, role: 'MEMBER', lastReadSeq: 0, lastDeliveredSeq: 0, muted: false, joinedAt: now() });
    const dm = directWith(2, u.id); const hello = append(dm, 2, `Welcome to ChatNest, ${u.name.split(' ')[0]}! 🎉 Say hi back and I'll reply.`, 'TEXT', 'seed-hello');
    memberOf(dm.id, 2).lastReadSeq = hello.seq; memberOf(dm.id, 2).lastDeliveredSeq = hello.seq;
    return { status: 201, data: userDto(u) };
  });
  route('POST', /^\/api\/auth\/login$/, 'none', ({ body }) => {
    const u = db.users.find((x) => x.email.toLowerCase() === String(body.email || '').trim().toLowerCase() && x.password === body.password);
    need(u, 401, 'Invalid email or password'); need(!u.banned, 403, 'This account has been suspended');
    return { token: makeToken(u), user: userDto(u), expiresInSeconds: 86400 };
  });
  route('GET', /^\/api\/users\/me$/, 'user', ({ me }) => userDto(me));
  route('PUT', /^\/api\/users\/me$/, 'user', ({ me, body }) => { if (body.name && body.name.trim()) me.name = body.name.trim(); if (body.statusMessage != null) me.statusMessage = body.statusMessage.trim(); return userDto(me); });
  route('GET', /^\/api\/users$/, 'user', ({ me, q }) => { const term = (q.get('q') || '').toLowerCase();
    return db.users.filter((u) => u.id !== me.id && !u.banned && (u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term))).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 20).map(userDto); });
  route('GET', /^\/api\/users\/blocked$/, 'user', ({ me }) => db.blocks.filter((b) => b.blockerId === me.id).map((b) => b.blockedId));
  route('POST', /^\/api\/users\/(\d+)\/block$/, 'user', ({ me, m }) => { const id = Number(m[1]); need(id !== me.id, 400, 'You cannot block yourself'); need(user(id), 404, 'User not found');
    if (!db.blocks.some((b) => b.blockerId === me.id && b.blockedId === id)) db.blocks.push({ blockerId: me.id, blockedId: id }); return { status: 204, data: null }; });
  route('DELETE', /^\/api\/users\/(\d+)\/block$/, 'user', ({ me, m }) => { db.blocks = db.blocks.filter((b) => !(b.blockerId === me.id && b.blockedId === Number(m[1]))); return { status: 204, data: null }; });

  route('GET', /^\/api\/conversations$/, 'user', ({ me }) => db.convs.filter((c) => memberOf(c.id, me.id)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).map((c) => convDto(c, me.id)));
  route('GET', /^\/api\/conversations\/(\d+)$/, 'user', ({ me, m }) => { mem(Number(m[1]), me.id); return convDto(conv(Number(m[1])), me.id); });
  route('POST', /^\/api\/conversations\/direct$/, 'user', ({ me, body }) => { need(body.userId, 400, 'userId is required'); need(body.userId !== me.id, 400, 'You cannot start a chat with yourself');
    const o = user(body.userId); need(o && !o.banned, 404, 'User not found'); return convDto(directWith(me.id, o.id), me.id); });
  route('POST', /^\/api\/conversations\/group$/, 'user', ({ me, body }) => {
    need(body.name && body.name.trim(), 400, 'name must not be blank'); const ids = [...new Set(body.memberIds || [])].filter((i) => i !== me.id);
    need(ids.length, 400, 'Add at least one other member'); need(ids.length + 1 <= 50, 400, 'A group can have at most 50 members'); need(ids.every((i) => user(i)), 404, 'One or more users do not exist');
    const c = { id: db.seq.conv++, type: 'GROUP', name: body.name.trim(), createdBy: me.id, lastSeq: 0, createdAt: now(), updatedAt: now() }; db.convs.push(c);
    db.members.push({ convId: c.id, userId: me.id, role: 'ADMIN', lastReadSeq: 0, lastDeliveredSeq: 0, muted: false, joinedAt: now() });
    ids.forEach((i) => db.members.push({ convId: c.id, userId: i, role: 'MEMBER', lastReadSeq: 0, lastDeliveredSeq: 0, muted: false, joinedAt: now() }));
    const sys = append(c, 0, `${me.name} created the group "${c.name}"`, 'SYSTEM', 'sys-' + Math.random());
    ids.forEach((i) => notify(i, 'GROUP', 'Added to ' + c.name, me.name + ' added you to the group', c.id));
    pushConv(c); emitConv(c.id, 'message', msgDto(sys)); return { status: 201, data: convDto(c, me.id) };
  });
  route('POST', /^\/api\/conversations\/(\d+)\/members$/, 'user', ({ me, m, body }) => {
    const c = conv(Number(m[1])); need(c, 404, 'Conversation not found'); requireAdmin(c, me.id);
    const ids = [...new Set(body.userIds || [])]; need(ids.length && ids.every((i) => user(i)), 404, 'One or more users do not exist');
    const fresh = ids.filter((i) => !memberOf(c.id, i)); need(fresh.length, 409, 'Those users are already in the group');
    need(membersOf(c.id).length + fresh.length <= 50, 400, 'A group can have at most 50 members');
    fresh.forEach((i) => db.members.push({ convId: c.id, userId: i, role: 'MEMBER', lastReadSeq: 0, lastDeliveredSeq: 0, muted: false, joinedAt: now() }));
    fresh.forEach((i) => notify(i, 'GROUP', 'Added to ' + c.name, me.name + ' added you to the group', c.id));
    system(c, `${me.name} added ${fresh.map((i) => user(i).name).join(', ')}`); pushConv(c); return convDto(c, me.id);
  });
  route('DELETE', /^\/api\/conversations\/(\d+)\/members\/(\d+)$/, 'user', ({ me, m }) => {
    const c = conv(Number(m[1])); need(c, 404, 'Conversation not found'); need(c.type === 'GROUP', 400, 'Direct chats cannot be changed');
    const mine = memberOf(c.id, me.id); need(mine, 403, 'You are not a member of this group'); const tid = Number(m[2]), self = tid === me.id;
    need(self || mine.role === 'ADMIN', 403, 'Only group admins can remove members'); const target = memberOf(c.id, tid); need(target, 404, 'That user is not in this group');
    db.members = db.members.filter((x) => x !== target); const rest = membersOf(c.id);
    if (rest.length && !rest.some((x) => x.role === 'ADMIN')) rest.sort((a, b) => (a.joinedAt < b.joinedAt ? -1 : 1))[0].role = 'ADMIN';
    emit(tid, 'conversation_removed', { conversationId: c.id });
    if (rest.length) { system(c, self ? `${user(tid).name} left` : `${me.name} removed ${user(tid).name}`); pushConv(c); }
    return { status: 204, data: null };
  });
  route('PUT', /^\/api\/conversations\/(\d+)\/mute$/, 'user', ({ me, m, body }) => { mem(Number(m[1]), me.id).muted = !!body.muted; return { status: 204, data: null }; });
  route('GET', /^\/api\/conversations\/(\d+)\/messages$/, 'user', ({ me, m, q }) => {
    const cid = Number(m[1]); mem(cid, me.id);
    const limit = Math.max(1, Math.min(Number(q.get('limit') || 30), 100)); const all = db.messages.filter((x) => x.conversationId === cid).sort((a, b) => a.seq - b.seq);
    let page;
    if (q.get('after')) page = all.filter((x) => x.seq > Number(q.get('after'))).slice(0, limit);
    else { const older = q.get('before') ? all.filter((x) => x.seq < Number(q.get('before'))) : all; page = older.slice(Math.max(0, older.length - limit)); }
    return page.map(msgDto);
  });
  route('PUT', /^\/api\/messages\/(\d+)$/, 'user', ({ me, m, body }) => {
    const msg = db.messages.find((x) => x.id === Number(m[1])); need(msg, 404, 'Message not found'); need(msg.senderId === me.id, 403, 'You can only edit your own messages');
    need(msg.type === 'TEXT' && !msg.deleted, 400, 'This message cannot be edited'); const t = String(body.content || '').trim(); need(t && t.length <= 2000, 400, 'content must be 1 to 2000 characters');
    msg.content = t; msg.edited = true; emitConv(msg.conversationId, 'message_updated', msgDto(msg)); return msgDto(msg);
  });
  route('DELETE', /^\/api\/messages\/(\d+)$/, 'user', ({ me, m }) => {
    const msg = db.messages.find((x) => x.id === Number(m[1])); need(msg, 404, 'Message not found'); const c = conv(msg.conversationId), mine = memberOf(c.id, me.id);
    need(msg.senderId === me.id || (c.type === 'GROUP' && mine && mine.role === 'ADMIN') || me.role === 'ADMIN', 403, 'You cannot delete this message'); need(msg.type === 'TEXT', 400, 'System messages cannot be deleted');
    msg.deleted = true; msg.content = ''; emitConv(c.id, 'message_deleted', msgDto(msg)); return { status: 204, data: null };
  });
  route('GET', /^\/api\/notifications$/, 'user', ({ me }) => db.notifs.filter((n) => n.userId === me.id).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 50).map(notifDto));
  route('POST', /^\/api\/notifications\/read$/, 'user', ({ me }) => { db.notifs.forEach((n) => { if (n.userId === me.id) n.seen = true; }); return { status: 204, data: null }; });

  route('GET', /^\/api\/admin\/stats$/, 'admin', () => ({ users: db.users.length, conversations: db.convs.length, messages: db.messages.length,
    onlineUsers: db.users.filter((u) => isOnline(u.id)).length, messagesLastMinute: db.messages.filter((x) => Date.now() - new Date(x.createdAt).getTime() < 60000).length }));
  route('GET', /^\/api\/admin\/users$/, 'admin', ({ q }) => { const t = (q.get('q') || '').toLowerCase();
    return db.users.filter((u) => !t || u.name.toLowerCase().includes(t) || u.email.toLowerCase().includes(t)).sort((a, b) => b.id - a.id).slice(0, 50)
      .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, banned: u.banned, online: isOnline(u.id), lastSeen: u.lastSeen })); });
  route('POST', /^\/api\/admin\/users\/(\d+)\/(ban|unban)$/, 'admin', ({ m }) => { const u = user(Number(m[1])); need(u, 404, 'User not found'); need(u.role !== 'ADMIN', 400, 'Administrators cannot be suspended');
    u.banned = m[2] === 'ban'; return { status: 204, data: null }; });

  async function handle(method, fullPath, body, token) {
    const url = new URL(fullPath, 'http://mock.local');
    try {
      const r = R.find((x) => x.m === method && x.re.test(url.pathname)); need(r, 404, 'Not found');
      let me = null;
      if (r.auth !== 'none') {
        const c = token && decode(token); need(c && (!c.exp || c.exp * 1000 > Date.now()), 401, 'Invalid or expired token');
        me = user(Number(c.sub)); need(me && !me.banned, 401, 'Account disabled'); need(r.auth !== 'admin' || me.role === 'ADMIN', 403, 'Admins only');
      }
      const out = r.fn({ m: url.pathname.match(r.re), q: url.searchParams, body: body || {}, me });
      return out && typeof out === 'object' && 'status' in out && 'data' in out ? out : { status: 200, data: out };
    } catch (e) {
      if (e instanceof Fail) return { status: e.status, data: { message: e.message } };
      throw e;
    } finally { save(); }
  }

  window.Mock = { handle, realtime, reset() { db = seed(); save(); },
    /** test/demo helper: simulate a network drop for every open connection */
    dropConnections() { liveClients.forEach((c) => c.drop && c.drop()); },
    /** test helper: inject a message as another user */
    _send: (uid, req) => { const m = sendMessage(uid, req); save(); return m; }, _resetLimits: () => hits.clear(), _db: () => db };
})();
