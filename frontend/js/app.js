/* ChatNest UI: auth, layout, chat thread, composer, drawers, modals. */
(function () {
  const { esc, richText, avatar, fmtTime, dayLabel, listTime, toast, modal, closeModal, debounce, formData, sameDay } = UI;
  const { Api, Reg, Chat } = window;
  const { Settings, Auth } = Api;
  const $ = (s) => document.querySelector(s);
  const app = () => document.getElementById('app');

  const S = { tab: 'chats', info: false, search: '', drafts: new Map(), emoji: false, newBelow: 0, picker: null, adminTimer: null };
  const EMOJIS = '😀 😂 🥹 😍 😎 🤔 😢 😡 👍 👎 🙏 👏 🎉 🔥 ❤️ 💯 🚀 ✅ ❌ ⭐ ☕ 🍕 🎵 👋 🙌 💪 😴 🤯 🥳 😅 🤝 👀'.split(' ');
  const fail = (e) => { (e && e.status !== undefined ? console.warn : console.error)(e); toast((e && e.message) || 'Something went wrong', e && e.status === 0 ? 'warn' : 'error'); };

  async function busy(btn, fn) {
    if (!btn) return fn();
    btn.disabled = true; btn.classList.add('loading');
    try { return await fn(); } finally { btn.disabled = false; btn.classList.remove('loading'); }
  }

  // ================================================================== theme / session
  function applyTheme() {
    const saved = Api.LS.get('chat.theme');
    const dark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = saved || (dark ? 'dark' : 'light');
  }
  function logout(msg) {
    Chat.stop(); Auth.clear(); closeModal(); S.tab = 'chats'; S.info = false; S.search = '';
    renderAuth('login'); if (msg) toast(msg, 'warn');
  }
  window.addEventListener('session-expired', () => { if (Chat.me) logout('Your session expired. Please sign in again.'); });

  async function enter(user) {
    renderShell(user);
    try { await Chat.start(user); }
    catch (e) {
      if (e.status === 401) return logout('Please sign in again.');
      renderFatal(e);
    }
  }
  function renderFatal(e) {
    app().innerHTML = `<div class="auth-wrap"><div class="auth" style="grid-template-columns:1fr;min-height:0;max-width:520px;padding:40px;text-align:center">
      <div style="font-size:3.5rem">🔌</div><h2>Can't reach ChatNest</h2><p class="muted mb">${esc(e.message)}</p>
      <div class="row wrap" style="justify-content:center"><button class="btn btn-primary" data-action="retry-boot">Try again</button>
      <button class="btn" data-action="open-settings">API settings</button><button class="btn" data-action="enable-demo">Use demo mode</button></div></div></div>`;
  }

  // ================================================================== auth screen
  function renderAuth(mode) {
    const login = mode === 'login';
    app().innerHTML = `<div class="auth-wrap"><div class="auth">
      <div class="auth-art"><div class="logo">💬</div><h1>ChatNest</h1><p>Real-time messaging with groups, read receipts, live presence and notifications.</p>
        <div class="fake-chat"><span class="in">Hey! Did you see the new release? 🚀</span><span class="out">On it, shipping today ✅</span><span class="in">You're the best 😄</span></div></div>
      <div class="auth-form"><h2>${login ? 'Welcome back' : 'Create your account'}</h2><p class="muted mb">${login ? 'Sign in to pick up your conversations.' : 'Join in a few seconds.'}</p>
        <form data-form="${mode}">
          ${login ? '' : '<div class="field"><label>Full name</label><input class="input" name="name" required maxlength="80" autocomplete="name"></div>'}
          <div class="field"><label>Email</label><input class="input" id="email" name="email" type="email" required autocomplete="email"></div>
          <div class="field"><label>Password${login ? '' : ' (min 8 characters)'}</label><input class="input" id="password" name="password" type="password" required minlength="${login ? 1 : 8}" autocomplete="${login ? 'current-password' : 'new-password'}"></div>
          <button class="btn btn-primary btn-lg" style="width:100%" type="submit">${login ? 'Sign in' : 'Create account'}</button></form>
        <p class="muted small mt">${login ? 'New here? <a href="#" data-action="to-register"><b>Create an account</b></a>' : 'Already registered? <a href="#" data-action="to-login"><b>Sign in</b></a>'}
          &nbsp;·&nbsp; <a href="#" data-action="open-settings">⚙️ Settings</a></p>
        ${login ? `<div class="mt"><span class="muted small">Quick sign-in with demo accounts:</span><div class="quick">
          ${[['Aarav', 'aarav@chat.com', 'Passw0rd!'], ['Diya', 'diya@chat.com', 'Passw0rd!'], ['Kabir', 'kabir@chat.com', 'Passw0rd!'], ['Meera', 'meera@chat.com', 'Passw0rd!'], ['Admin', 'admin@chat.com', 'Admin@123']]
            .map(([n, e, p]) => `<button type="button" data-action="quick-login" data-email="${e}" data-pass="${p}">${n}</button>`).join('')}</div></div>` : ''}
      </div></div></div>`;
  }
  async function doAuth(email, password) {
    const r = await Api.post('/api/auth/login', { email, password });
    Auth.save(r.token, r.user); await enter(r.user);
  }
  Reg.forms.login = (f) => { const d = formData(f); return doAuth(d.email, d.password); };
  Reg.forms.register = async (f) => {
    const d = formData(f);
    await Api.post('/api/auth/register', { name: d.name, email: d.email, password: d.password });
    await doAuth(d.email, d.password);
  };
  Reg.actions['to-register'] = (el, ev) => { ev.preventDefault(); renderAuth('register'); };
  Reg.actions['to-login'] = (el, ev) => { ev.preventDefault(); renderAuth('login'); };
  Reg.actions['quick-login'] = (el) => busy(el, () => doAuth(el.dataset.email, el.dataset.pass));
  Reg.actions['retry-boot'] = () => boot();
  Reg.actions['enable-demo'] = () => switchMode(true, Settings.base);

  // ================================================================== shell
  function renderShell(user) {
    app().innerHTML = `<div class="shell" id="shell" data-view="list">
      <aside class="rail" id="rail"></aside>
      <section class="list-pane">
        <div class="pane-head"><h2 id="pane-title">Chats</h2><span id="conn"></span>
          <button class="icon-btn" data-action="new-chat" title="New chat" aria-label="New chat">✏️</button>
          <button class="icon-btn" data-action="new-group" title="New group" aria-label="New group">👥</button></div>
        <div id="banner"></div>
        <div class="pane-search" id="search-wrap"><span>🔍</span><input id="search" class="input" placeholder="Search chats" data-input="search" autocomplete="off"></div>
        <div id="list" class="conv-list"></div>
      </section>
      <section class="chat-pane" id="chat-pane"></section>
      <aside class="info-pane" id="info" hidden></aside></div>`;
    renderRail(); renderConn(); renderList(); renderChat();
  }

  function renderRail() {
    const el = $('#rail'); if (!el || !Chat.me && !Auth.user) return;
    const me = Chat.me || Auth.user;
    const unread = Chat.totalUnread(), notifs = Chat.unseenNotifs();
    el.innerHTML = `<div class="brand">💬</div>
      <button class="nav ${S.tab === 'chats' ? 'active' : ''}" data-action="tab" data-tab="chats" title="Chats">💬${unread ? `<span class="badge">${unread > 99 ? '99+' : unread}</span>` : ''}</button>
      <button class="nav ${S.tab === 'notifs' ? 'active' : ''}" data-action="tab" data-tab="notifs" title="Notifications">🔔${notifs ? `<span class="badge">${notifs}</span>` : ''}</button>
      ${me.role === 'ADMIN' ? '<button class="nav" data-action="open-admin" title="Admin console">🛡️</button>' : ''}
      <div class="spacer"></div>
      <button class="nav" data-action="toggle-theme" title="Toggle theme">🌓</button>
      <button class="nav" data-action="open-settings" title="Settings">⚙️</button>
      <div data-action="open-profile" title="${esc(me.name)}">${avatar(me.name, me.id, 42)}</div>`;
  }

  function renderConn() {
    const el = $('#conn'), banner = $('#banner'); if (!el) return;
    const map = { online: ['', 'Live'], connecting: ['reconnecting', 'Connecting…'], reconnecting: ['reconnecting', 'Reconnecting…'], offline: ['offline', 'Offline'] };
    const [cls, label] = map[Chat.conn] || map.offline;
    el.innerHTML = `<span class="conn ${cls}"><i></i>${label}</span>`;
    banner.innerHTML = (Chat.conn === 'reconnecting' || Chat.conn === 'offline')
      ? `<div class="banner">Connection lost. Messages you send now are kept and delivered when you're back. <button class="btn btn-sm" data-action="reconnect" style="margin-left:6px">Retry now</button></div>` : '';
  }
  Reg.actions.reconnect = () => Chat.reconnectNow();

  // ================================================================== left pane
  function renderList() {
    const box = $('#list'); if (!box) return;
    $('#pane-title').textContent = S.tab === 'chats' ? 'Chats' : 'Notifications';
    $('#search-wrap').hidden = S.tab !== 'chats';
    renderRail();
    if (S.tab === 'notifs') return renderNotifs(box);
    const q = S.search.toLowerCase();
    const items = Chat.sortedConvs().filter((c) => !q || Chat.title(c).toLowerCase().includes(q));
    if (!items.length) {
      box.innerHTML = `<div class="empty-list"><div class="big">${q ? '🔎' : '💬'}</div><b>${q ? 'No chats match' : 'No conversations yet'}</b>
        <p class="small mt">${q ? 'Use ✏️ to find people by name.' : 'Tap ✏️ to start a chat or 👥 to create a group.'}</p></div>`;
      return;
    }
    box.innerHTML = items.map((c, i) => convItem(c, i)).join('');
  }
  function convItem(c, i) {
    const title = Chat.title(c), o = Chat.other(c), typing = Chat.typingNames(c.id).length, last = c.lastMessage;
    let preview;
    if (typing) preview = 'typing…';
    else if (!last) preview = 'No messages yet';
    else if (last.deleted) preview = '🚫 Message deleted';
    else if (last.type === 'SYSTEM') preview = last.content;
    else preview = (last.senderId === Chat.me.id ? 'You: ' : c.type === 'GROUP' ? last.senderName.split(' ')[0] + ': ' : '') + last.content;
    const av = c.type === 'GROUP' ? avatar(title, c.id, 48, { group: true }) : avatar(title, o ? o.userId : c.id, 48, { online: o && o.online });
    return `<div class="conv ${Chat.active === c.id ? 'active' : ''}" data-action="open-conv" data-id="${c.id}" style="animation-delay:${Math.min(i, 8) * 30}ms">
      ${av}<div class="grow"><div class="top"><span class="title ellipsis">${esc(title)}</span>${c.muted ? '<span class="tiny">🔕</span>' : ''}
      <span class="time ${c.unread ? 'unread' : ''}">${last ? listTime(last.createdAt) : ''}</span></div>
      <div class="bottom"><span class="preview ellipsis ${typing ? 'typing' : ''} ${c.unread ? 'unread' : ''}">${esc(preview)}</span>
      ${c.unread ? `<span class="badge ${c.muted ? 'muted' : ''}">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</div></div></div>`;
  }
  Reg.inputs.search = debounce((el) => { S.search = el.value.trim(); renderList(); }, 120);
  Reg.actions['open-conv'] = (el) => Chat.open(Number(el.dataset.id));
  Reg.actions.tab = (el) => { S.tab = el.dataset.tab; renderList(); };

  // ---- notifications feed
  const N_ICON = { MESSAGE: '💬', GROUP: '👥', ORDER: '🛍️', SYSTEM: '🔔' };
  function renderNotifs(box) {
    const list = Chat.notifs;
    const head = `<div class="row spread" style="padding:0 12px 8px"><span class="muted small">${Chat.unseenNotifs()} unread</span>
      <button class="btn btn-sm" data-action="notifs-read" ${Chat.unseenNotifs() ? '' : 'disabled'}>Mark all read</button></div>`;
    box.innerHTML = head + (list.length ? list.map((n, i) => `<div class="notif ${n.seen ? '' : 'new'}" data-action="open-notif" data-id="${n.id}" style="animation-delay:${Math.min(i, 8) * 30}ms">
        <div class="ico">${N_ICON[n.type] || '🔔'}</div><div class="grow"><div class="row spread"><b class="ellipsis">${esc(n.title || 'Notification')}</b><span class="tiny muted">${listTime(n.createdAt)}</span></div>
        <div class="small muted" style="word-break:break-word">${esc(n.body || '')}${n.count > 1 ? ` <span class="tag">${n.count} new</span>` : ''}</div></div>${n.seen ? '' : '<span class="nd"></span>'}</div>`).join('')
      : '<div class="empty-list"><div class="big">🔔</div><b>All caught up</b><p class="small mt">Missed messages and alerts from other apps appear here.</p></div>');
  }
  Reg.actions['notifs-read'] = () => Chat.markNotifsRead();
  Reg.actions['open-notif'] = async (el) => {
    const n = Chat.notifs.find((x) => x.id === Number(el.dataset.id)); if (!n) return;
    if (n.conversationId && Chat.convs.has(n.conversationId)) { S.tab = 'chats'; renderList(); await Chat.open(n.conversationId); }
    else if (!n.seen) { n.seen = true; Chat.emit('notifs'); }
  };

  // ================================================================== chat pane
  const EMPTY = `<div class="chat-empty"><div class="big">💬</div><h2>Welcome to ChatNest</h2>
    <p class="muted mt mb">Pick a conversation on the left, or start a new one. Messages arrive instantly and show when they're delivered and read.</p>
    <div class="row wrap" style="justify-content:center"><button class="btn btn-primary" data-action="new-chat">✏️ New chat</button><button class="btn" data-action="new-group">👥 New group</button></div></div>`;

  function renderChat() {
    const pane = $('#chat-pane'), shell = $('#shell'); if (!pane) return;
    const c = Chat.convs.get(Chat.active);
    shell.classList.toggle('info-open', !!(c && S.info));
    if (!c) { pane.innerHTML = EMPTY; shell.dataset.view = 'list'; $('#info').hidden = true; return; }
    shell.dataset.view = 'chat';
    pane.innerHTML = `<header class="chat-head" id="chat-head"></header><div class="thread" id="thread"></div>
      <button class="jump" id="jump" hidden data-action="jump-bottom">↓ <span id="jump-n"></span></button>
      <div class="typing-row" id="typing"></div><div class="composer" id="composer"></div>`;
    renderHeader(); updateTyping(); renderComposer();
    renderThread(Chat.loaded.has(c.id) ? { toBottom: true } : { loading: true });
    const box = $('#thread');
    box.addEventListener('scroll', () => {
      if (box.scrollTop < 60) Chat.loadOlder();
      if (box.scrollHeight - box.scrollTop - box.clientHeight < 120) { S.newBelow = 0; $('#jump').hidden = true; }
    });
    renderInfo();
  }

  function renderHeader() {
    const el = $('#chat-head'), c = Chat.convs.get(Chat.active); if (!el || !c) return;
    const title = Chat.title(c), o = Chat.other(c), sub = Chat.subtitle(c);
    el.innerHTML = `<button class="icon-btn back-btn" data-action="back" aria-label="Back">←</button>
      ${c.type === 'GROUP' ? avatar(title, c.id, 44, { group: true }) : avatar(title, o ? o.userId : c.id, 44, { online: o && o.online })}
      <div class="who" data-action="toggle-info"><h3 class="ellipsis">${esc(title)}</h3><div class="sub ${sub.cls}" id="sub">${esc(sub.text)}</div></div>
      <button class="icon-btn ${S.info ? 'active' : ''}" data-action="toggle-info" title="Details" aria-label="Details">ⓘ</button>`;
  }
  function updateTyping() {
    const row = $('#typing'), c = Chat.convs.get(Chat.active); if (!row || !c) return;
    const names = Chat.typingNames(c.id);
    row.innerHTML = names.length ? `<span class="dots"><i></i><i></i><i></i></span><span>${esc(names.join(', '))} ${names.length > 1 ? 'are' : 'is'} typing…</span>` : '';
    const sub = $('#sub'); if (sub) { const s = Chat.subtitle(c); sub.className = 'sub ' + s.cls; sub.textContent = s.text; }
  }
  Reg.actions.back = () => Chat.close();
  Reg.actions['toggle-info'] = () => { S.info = !S.info; $('#shell').classList.toggle('info-open', S.info && !!Chat.active); renderHeader(); renderInfo(); };

  // ---- thread
  const TICK = { sending: '🕓', sent: '✓', delivered: '✓✓', read: '✓✓' };
  const canModerate = (c) => c.type === 'GROUP' && c.myRole === 'ADMIN';

  function msgHtml(m, c, mine, cont) {
    const status = mine ? Chat.statusOf(m, c) : '';
    let meta = `<span>${fmtTime(m.createdAt)}</span>${m.edited && !m.deleted ? '<span>edited</span>' : ''}`;
    if (mine) {
      meta += m.failed
        ? `<button class="retry" data-action="msg-retry" data-cid="${esc(m.clientId)}" title="${esc(m.error || '')}">Failed · Retry</button><button class="retry" data-action="msg-discard" data-cid="${esc(m.clientId)}">Remove</button>`
        : `<span class="tick ${status === 'read' ? 'read' : ''}" title="${status}">${TICK[status] || ''}</span>`;
    }
    const slot = !mine && c.type === 'GROUP' ? `<div class="avatar-slot">${cont ? '' : avatar(m.senderName, m.senderId, 30)}</div>` : '';
    const name = !mine && c.type === 'GROUP' && !cont ? `<div class="name" style="color:hsl(${(m.senderId * 67) % 360} 70% 52%)">${esc(m.senderName)}</div>` : '';
    const body = m.deleted ? '🚫 This message was deleted' : richText(m.content);
    const actions = m.deleted || m.pending || m.id == null ? ''
      : mine ? `<div class="msg-actions"><button data-action="msg-edit" data-id="${m.id}" title="Edit">✏️</button><button data-action="msg-delete" data-id="${m.id}" title="Delete">🗑️</button></div>`
      : canModerate(c) ? `<div class="msg-actions"><button data-action="msg-delete" data-id="${m.id}" title="Delete (admin)">🗑️</button></div>` : '';
    return `<div class="msg ${mine ? 'out' : ''} ${cont ? 'cont' : ''} ${m.failed ? 'failed' : ''}" data-mid="${m.id ?? ''}">${slot}${actions}
      <div class="bubble ${m.deleted ? 'deleted' : ''} ${m.pending && !m.failed ? 'sending' : ''}">${name}<div class="text">${body}</div><div class="meta">${meta}</div></div></div>`;
  }
  function threadHtml(c, list) {
    let html = Chat.hasMore.get(c.id) ? '<button class="btn btn-sm load-older" data-action="load-older">Load earlier messages</button>' : '';
    let prev = null, lastDate = null;
    for (const m of list) {
      if (!lastDate || !sameDay(new Date(lastDate), new Date(m.createdAt))) { html += `<div class="day">${dayLabel(m.createdAt)}</div>`; lastDate = m.createdAt; prev = null; }
      if (m.type === 'SYSTEM') { html += `<div class="sys">${esc(m.content)}</div>`; prev = null; continue; }
      const cont = !!prev && prev.senderId === m.senderId && new Date(m.createdAt) - new Date(prev.createdAt) < 300000;
      html += msgHtml(m, c, m.senderId === Chat.me.id, cont); prev = m;
    }
    return html;
  }
  function renderThread(opts = {}) {
    const box = $('#thread'), c = Chat.convs.get(Chat.active); if (!box || !c) return;
    if (opts.loading) { box.innerHTML = '<div class="empty-list">Loading messages…</div>'; return; }
    const list = Chat.messages.get(c.id) || [];
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140, prevH = box.scrollHeight, prevTop = box.scrollTop;
    box.innerHTML = list.length ? threadHtml(c, list) : '<div class="empty-list"><div class="big">👋</div><b>No messages yet</b><p class="small mt">Say hello to start the conversation.</p></div>';
    if (opts.toBottom || opts.mine || ((opts.appended || opts.toBottomIfNear || opts.keep) && near)) box.scrollTop = box.scrollHeight;
    else if (opts.keepPosition) box.scrollTop = prevTop + (box.scrollHeight - prevH);
    else box.scrollTop = prevTop;
    const jump = $('#jump');
    if (opts.appended && !near && !opts.mine) { S.newBelow++; if (jump) { jump.hidden = false; $('#jump-n').textContent = `${S.newBelow} new`; } }
    else if (near && jump) { S.newBelow = 0; jump.hidden = true; }
    updateTyping();
  }
  Reg.actions['jump-bottom'] = () => { const b = $('#thread'); b.scrollTop = b.scrollHeight; S.newBelow = 0; $('#jump').hidden = true; };
  Reg.actions['load-older'] = () => Chat.loadOlder();
  Reg.actions['msg-retry'] = (el) => Chat.retry(el.dataset.cid);
  Reg.actions['msg-discard'] = (el) => Chat.discard(el.dataset.cid);
  Reg.actions['msg-edit'] = (el) => {
    const list = Chat.messages.get(Chat.active) || [], m = list.find((x) => x.id === Number(el.dataset.id)); if (!m) return;
    Chat.editing = m.id; renderComposer(m.content);
    const ta = $('#msg'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  };
  Reg.actions['cancel-edit'] = () => { Chat.editing = null; renderComposer(''); };
  Reg.actions['msg-delete'] = (el) => modal(`<h3>Delete this message?</h3><p class="muted mb">The text is removed for everyone in the conversation. This cannot be undone.</p>
    <div class="row"><button class="btn grow" data-action="close-modal">Cancel</button><button class="btn btn-danger grow" data-action="msg-delete-confirm" data-id="${el.dataset.id}">Delete</button></div>`);
  Reg.actions['msg-delete-confirm'] = async (el) => { await busy(el, () => Chat.remove(Number(el.dataset.id))); closeModal(); };

  // ---- composer
  function renderComposer(text) {
    const box = $('#composer'), c = Chat.convs.get(Chat.active); if (!box || !c) return;
    const old = $('#msg'), keep = text !== undefined ? text : (old ? old.value : (S.drafts.get(c.id) || ''));
    const o = Chat.other(c), blocked = o && Chat.blocked.has(o.userId);
    if (blocked) { box.innerHTML = `<div class="blocked-note" style="margin:0">🚫 You blocked ${esc(o.name)}. <button class="btn btn-sm" data-action="unblock" data-uid="${o.userId}" style="margin-left:8px">Unblock</button></div>`; return; }
    box.innerHTML = `${Chat.editing ? '<div class="edit-bar"><span class="grow">✏️ Editing message</span><button class="btn btn-sm" data-action="cancel-edit">Cancel</button></div>' : ''}
      <div class="compose-box"><button class="icon-btn" data-action="toggle-emoji" title="Emoji" aria-label="Emoji">😊</button>
        <textarea id="msg" rows="1" placeholder="${Chat.editing ? 'Edit your message' : 'Type a message'}" data-input="compose" aria-label="Message"></textarea>
        <button class="send" id="send" data-action="send" aria-label="Send" disabled>➤</button></div>
      <div class="counter" id="counter" hidden></div>
      ${S.emoji ? `<div class="emoji-pop">${EMOJIS.map((e) => `<button data-action="emoji" data-e="${e}">${e}</button>`).join('')}</div>` : ''}`;
    const ta = $('#msg'); ta.value = keep; onCompose(ta, true);
  }
  function onCompose(ta, silent) {
    ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 130) + 'px';
    const len = ta.value.length, ok = ta.value.trim().length > 0 && len <= 2000;
    $('#send').disabled = !ok;
    const cnt = $('#counter'); cnt.hidden = len < 1800; cnt.textContent = `${len}/2000`; cnt.className = 'counter' + (len > 2000 ? ' over' : '');
    if (Chat.active) S.drafts.set(Chat.active, ta.value);
    if (!silent && !Chat.editing && ta.value.trim()) Chat.typingInput();
  }
  Reg.inputs.compose = (ta) => onCompose(ta, false);
  function submit() {
    const ta = $('#msg'); if (!ta || !ta.value.trim()) return;
    if (Chat.editing) {
      const id = Chat.editing, text = ta.value.trim(); Chat.editing = null;
      Chat.edit(id, text).catch(fail); S.drafts.delete(Chat.active); renderComposer(''); return;
    }
    if (Chat.send(ta.value)) { ta.value = ''; S.drafts.delete(Chat.active); S.emoji = false; renderComposer(''); $('#msg').focus(); }
  }
  Reg.actions.send = () => submit();
  Reg.actions['toggle-emoji'] = () => { S.emoji = !S.emoji; renderComposer(); };
  Reg.actions.emoji = (el) => { const ta = $('#msg'); ta.value += el.dataset.e; onCompose(ta, false); ta.focus(); };
  Reg.actions.unblock = (el) => Chat.unblock(Number(el.dataset.uid)).then(() => { renderComposer(); });

  // ================================================================== info drawer
  function renderInfo() {
    const el = $('#info'), c = Chat.convs.get(Chat.active); if (!el) return;
    el.hidden = !(c && S.info); if (el.hidden) return;
    const title = Chat.title(c);
    if (c.type === 'DIRECT') {
      const o = Chat.other(c), sub = Chat.subtitle(c), blocked = o && Chat.blocked.has(o.userId);
      el.innerHTML = `<div class="info-top">${avatar(title, o.userId, 96, { online: o.online })}<h3>${esc(title)}</h3><p class="muted small mt">${esc(sub.text)}</p></div>
        <div class="row spread mb"><b>Notifications</b><button class="btn btn-sm" data-action="toggle-mute">${c.muted ? '🔕 Unmute' : '🔔 Mute'}</button></div>
        <button class="btn ${blocked ? '' : 'btn-danger'}" style="width:100%" data-action="${blocked ? 'unblock-info' : 'block-user'}" data-uid="${o.userId}">${blocked ? 'Unblock user' : '🚫 Block user'}</button>`;
      return;
    }
    const admin = c.myRole === 'ADMIN';
    el.innerHTML = `<div class="info-top">${avatar(title, c.id, 96, { group: true })}<h3>${esc(title)}</h3><p class="muted small mt">${c.members.length} members</p></div>
      <div class="row spread mb"><b>Notifications</b><button class="btn btn-sm" data-action="toggle-mute">${c.muted ? '🔕 Unmute' : '🔔 Mute'}</button></div>
      <div class="row spread mb"><b>Members</b>${admin ? '<button class="btn btn-sm btn-primary" data-action="add-members">＋ Add</button>' : ''}</div>
      ${c.members.map((m) => `<div class="member">${avatar(m.name, m.userId, 38, { online: m.online })}
        <div class="grow"><div class="ellipsis"><b>${esc(m.name)}</b>${m.userId === Chat.me.id ? ' <span class="muted small">(you)</span>' : ''}</div>
        <div class="tiny muted">${m.online ? 'online' : esc(UI.lastSeen(m.lastSeen))}</div></div>
        ${m.role === 'ADMIN' ? '<span class="tag">admin</span>' : ''}
        ${admin && m.userId !== Chat.me.id ? `<button class="x" data-action="remove-member" data-uid="${m.userId}" title="Remove">✕</button>` : ''}</div>`).join('')}
      <button class="btn btn-danger mt" style="width:100%" data-action="leave-group">🚪 Leave group</button>`;
  }
  Reg.actions['toggle-mute'] = () => { const c = Chat.convs.get(Chat.active); return Chat.mute(c.id, !c.muted).then(() => toast(c.muted ? 'Muted' : 'Unmuted', 'success')); };
  Reg.actions['block-user'] = (el) => modal(`<h3>Block this user?</h3><p class="muted mb">They won't be able to send you direct messages, and you can't message them until you unblock.</p>
    <div class="row"><button class="btn grow" data-action="close-modal">Cancel</button><button class="btn btn-danger grow" data-action="block-confirm" data-uid="${el.dataset.uid}">Block</button></div>`);
  Reg.actions['block-confirm'] = async (el) => { await busy(el, () => Chat.block(Number(el.dataset.uid))); closeModal(); renderComposer(); toast('User blocked', 'success'); };
  Reg.actions['unblock-info'] = (el) => Chat.unblock(Number(el.dataset.uid)).then(() => { renderComposer(); toast('User unblocked', 'success'); });
  Reg.actions['remove-member'] = async (el) => { await Chat.removeMember(Chat.active, Number(el.dataset.uid)); toast('Member removed', 'success'); };
  Reg.actions['leave-group'] = () => modal(`<h3>Leave this group?</h3><p class="muted mb">You will stop receiving its messages.</p>
    <div class="row"><button class="btn grow" data-action="close-modal">Stay</button><button class="btn btn-danger grow" data-action="leave-confirm">Leave</button></div>`);
  Reg.actions['leave-confirm'] = async (el) => { await busy(el, () => Chat.removeMember(Chat.active, Chat.me.id)); closeModal(); };

  // ================================================================== pickers (new chat / group / add members)
  function openPicker(mode) {
    const c = Chat.convs.get(Chat.active);
    S.picker = { mode, ids: new Set(), names: new Map(), exclude: mode === 'add' && c ? new Set(c.members.map((m) => m.userId)) : new Set() };
    const title = { chat: 'New chat', group: 'New group', add: 'Add members' }[mode];
    modal(`<h3>${title}</h3>
      ${mode === 'group' ? '<div class="field"><label>Group name</label><input class="input" id="g-name" maxlength="60" placeholder="e.g. Weekend plans" data-input="picker-name"></div>' : ''}
      <div class="chips" id="p-chips"></div>
      <div class="field"><input class="input" id="u-search" placeholder="Search people by name or email" data-input="user-search" autocomplete="off"></div>
      <div id="p-results" style="max-height:300px;overflow:auto"></div>
      ${mode === 'chat' ? '' : `<button class="btn btn-primary btn-lg mt" style="width:100%" id="p-go" data-action="picker-go" disabled>${mode === 'group' ? 'Create group' : 'Add to group'}</button>`}`);
    loadPeople('');
  }
  async function loadPeople(q) {
    const box = $('#p-results'); if (!box || !S.picker) return;
    try {
      const users = (await Api.get('/api/users?q=' + encodeURIComponent(q))).filter((u) => !S.picker.exclude.has(u.id));
      if (!$('#p-results')) return;
      $('#p-results').innerHTML = users.length ? users.map((u) => `<div class="pick ${S.picker.ids.has(u.id) ? 'sel' : ''}" data-action="pick-user" data-id="${u.id}" data-name="${esc(u.name)}">
          ${avatar(u.name, u.id, 40, { online: u.online })}<div class="grow"><b class="ellipsis">${esc(u.name)}</b><div class="tiny muted ellipsis">${esc(u.statusMessage || u.email)}</div></div>
          ${S.picker.mode === 'chat' ? '' : `<span class="tick-box">${S.picker.ids.has(u.id) ? '✓' : ''}</span>`}</div>`).join('')
        : '<div class="empty-list">No people found</div>';
    } catch (e) { fail(e); }
  }
  function updatePickerUi() {
    const p = S.picker; if (!p) return;
    $('#p-chips').innerHTML = [...p.ids].map((id) => `<span class="chip">${esc(p.names.get(id))}</span>`).join('');
    const go = $('#p-go'); if (go) go.disabled = !p.ids.size || (p.mode === 'group' && !$('#g-name').value.trim());
  }
  Reg.inputs['user-search'] = debounce((el) => loadPeople(el.value.trim()), 250);
  Reg.inputs['picker-name'] = () => updatePickerUi();
  Reg.actions['new-chat'] = () => openPicker('chat');
  Reg.actions['new-group'] = () => openPicker('group');
  Reg.actions['add-members'] = () => openPicker('add');
  Reg.actions['pick-user'] = async (el) => {
    const id = Number(el.dataset.id), p = S.picker;
    if (p.mode === 'chat') { closeModal(); S.tab = 'chats'; renderList(); await Chat.startDirect(id); return; }
    if (p.ids.has(id)) p.ids.delete(id); else { p.ids.add(id); p.names.set(id, el.dataset.name); }
    el.classList.toggle('sel'); el.querySelector('.tick-box').textContent = p.ids.has(id) ? '✓' : ''; updatePickerUi();
  };
  Reg.actions['picker-go'] = async (el) => {
    const p = S.picker, ids = [...p.ids];
    await busy(el, async () => {
      if (p.mode === 'group') await Chat.createGroup($('#g-name').value.trim(), ids);
      else await Chat.addMembers(Chat.active, ids);
    });
    closeModal(); toast(p.mode === 'group' ? 'Group created' : 'Members added', 'success');
  };

  // ================================================================== profile / settings / admin
  Reg.actions['open-profile'] = () => {
    const me = Chat.me || Auth.user;
    modal(`<h3>Your profile</h3><div class="info-top">${avatar(me.name, me.id, 84)}</div>
      <form data-form="profile"><div class="field"><label>Email</label><input class="input" value="${esc(me.email)}" disabled></div>
        <div class="field"><label>Display name</label><input class="input" name="name" required maxlength="80" value="${esc(me.name)}"></div>
        <div class="field"><label>Status</label><input class="input" name="statusMessage" maxlength="120" value="${esc(me.statusMessage || '')}" placeholder="What's on your mind?"></div>
        <button class="btn btn-primary" style="width:100%" type="submit">Save</button></form>
      <button class="btn btn-danger mt" style="width:100%" data-action="logout">Sign out</button>`);
  };
  Reg.forms.profile = async (f) => {
    const d = formData(f), u = await Api.put('/api/users/me', { name: d.name, statusMessage: d.statusMessage });
    Auth.saveUser(u); Chat.me = u; closeModal(); renderRail(); toast('Profile saved', 'success');
  };
  Reg.actions.logout = () => logout();

  Reg.actions['toggle-theme'] = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next; Api.LS.set('chat.theme', next);
  };
  Reg.actions['open-settings'] = () => modal(`<h3>Settings</h3><form data-form="settings">
    <div class="field"><label>Backend URL</label><input class="input" name="base" value="${esc(Settings.base)}" placeholder="http://localhost:8090"></div>
    <label class="check mb"><input type="checkbox" name="demo" ${Settings.demo ? 'checked' : ''}><span><b>Demo mode</b><br><span class="muted small">Run against a fake in-browser server with friendly bots. No backend needed.</span></span></label>
    <button class="btn btn-primary" style="width:100%" type="submit">Save</button></form>
    ${Settings.demo ? '<button class="btn btn-sm mt" data-action="reset-demo">Reset demo data</button>' : ''}`);
  Reg.actions['reset-demo'] = () => { window.Mock.reset(); logout(); toast('Demo data reset', 'success'); };
  Reg.forms.settings = (f) => { const d = formData(f); switchMode(!!d.demo, (d.base || '').trim() || 'http://localhost:8090'); };
  function switchMode(demo, base) {
    const changed = demo !== Settings.demo || base !== Settings.base;
    Settings.demo = demo; Settings.base = base;
    closeModal();
    if (changed) { Chat.stop(); Auth.clear(); }
    toast(demo ? 'Demo mode on' : 'Using ' + base, 'success'); boot();
  }

  Reg.actions['open-admin'] = () => { adminView('stats'); };
  async function adminView(tab) {
    clearInterval(S.adminTimer);
    const tabs = `<div class="tabs"><button class="tab ${tab === 'stats' ? 'active' : ''}" data-action="admin-tab" data-tab="stats">Overview</button>
      <button class="tab ${tab === 'users' ? 'active' : ''}" data-action="admin-tab" data-tab="users">Users</button></div>`;
    const m = modal(`<h3>🛡️ Admin console</h3>${tabs}<div id="admin-body"><div class="empty-list">Loading…</div></div>`, { wide: true });
    const body = () => $('#admin-body');
    try {
      if (tab === 'stats') {
        const draw = async () => {
          const s = await Api.get('/api/admin/stats'); if (!body()) return;
          body().innerHTML = `<div class="stats">${[['Users', s.users], ['Online now', s.onlineUsers], ['Conversations', s.conversations], ['Messages', s.messages], ['Msgs / min', s.messagesLastMinute]]
            .map(([l, v]) => `<div class="stat"><b>${v}</b><span class="muted small">${l}</span></div>`).join('')}</div><p class="muted small">Refreshes every 5 seconds while this window is open.</p>`;
        };
        await draw(); S.adminTimer = setInterval(() => draw().catch(() => {}), 5000);
      } else {
        const draw = async (q) => {
          const list = await Api.get('/api/admin/users?q=' + encodeURIComponent(q || '')); if (!body()) return;
          $('#admin-users').innerHTML = `<table><thead><tr><th>User</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${list.map((u) => `<tr>
            <td><div class="row">${avatar(u.name, u.id, 34, { online: u.online })}<div><b>${esc(u.name)}</b><div class="tiny muted">${esc(u.email)}</div></div></div></td>
            <td><span class="tag">${u.role}</span></td><td>${u.banned ? '<span class="tag" style="color:var(--bad)">suspended</span>' : u.online ? 'online' : 'offline'}</td>
            <td>${u.role === 'ADMIN' ? '' : `<button class="btn btn-sm ${u.banned ? '' : 'btn-danger'}" data-action="admin-ban" data-id="${u.id}" data-ban="${u.banned ? 0 : 1}">${u.banned ? 'Unsuspend' : 'Suspend'}</button>`}</td></tr>`).join('')}</tbody></table>`;
        };
        body().innerHTML = '<div class="field"><input class="input" id="admin-q" placeholder="Search users" data-input="admin-search"></div><div id="admin-users" style="max-height:380px;overflow:auto"></div>';
        await draw('');
        S.adminDraw = draw;
      }
    } catch (e) { fail(e); }
  }
  Reg.inputs['admin-search'] = debounce((el) => S.adminDraw && S.adminDraw(el.value.trim()), 250);
  Reg.actions['admin-tab'] = (el) => adminView(el.dataset.tab);
  Reg.actions['admin-ban'] = async (el) => {
    await busy(el, () => Api.post(`/api/admin/users/${el.dataset.id}/${el.dataset.ban === '1' ? 'ban' : 'unban'}`));
    toast(el.dataset.ban === '1' ? 'User suspended' : 'User reinstated', 'success'); S.adminDraw && S.adminDraw($('#admin-q').value.trim());
  };

  Reg.actions['close-modal'] = () => closeModal();
  Reg.actions['modal-backdrop'] = () => closeModal();
  Reg.onModalClose = () => { clearInterval(S.adminTimer); S.picker = null; };

  // ================================================================== engine -> UI
  Chat.on((kind, data) => {
    if (!$('#shell')) return;
    switch (kind) {
      case 'convs': renderList(); renderHeader(); renderInfo(); break;
      case 'thread': renderThread(data || {}); break;
      case 'typing': renderList(); if (data === Chat.active) updateTyping(); break;
      case 'active': S.emoji = false; S.newBelow = 0; renderChat(); renderList(); break;
      case 'conn': renderConn(); break;
      case 'notifs': renderRail(); if (S.tab === 'notifs') renderList(); break;
      case 'presence': renderList(); renderHeader(); renderInfo(); updateTyping(); break;
      case 'info': renderInfo(); renderHeader(); break;
      case 'goto-chats': S.tab = 'chats'; renderList(); break;
      default: break;
    }
  });

  // ================================================================== global events
  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-action]'); if (!el) return;
    const name = el.dataset.action;
    if (name === 'modal-backdrop' && ev.target !== el) return;
    const fn = Reg.actions[name]; if (!fn) return;
    try { await fn(el, ev); } catch (e) { fail(e); }
  });
  document.addEventListener('submit', async (ev) => {
    const f = ev.target.closest('form[data-form]'); if (!f) return;
    ev.preventDefault();
    const fn = Reg.forms[f.dataset.form]; if (!fn) return;
    const btn = f.querySelector('[type=submit]');
    if (btn) { btn.disabled = true; btn.classList.add('loading'); }
    try { await fn(f); } catch (e) { fail(e); } finally { if (btn) { btn.disabled = false; btn.classList.remove('loading'); } }
  });
  document.addEventListener('input', (ev) => { const el = ev.target.closest('[data-input]'); if (el && Reg.inputs[el.dataset.input]) Reg.inputs[el.dataset.input](el); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { if ($('#modal-root').innerHTML) closeModal(); else if (Chat.editing) { Chat.editing = null; renderComposer(''); } else if (S.emoji) { S.emoji = false; renderComposer(); } }
    if (ev.target && ev.target.id === 'msg' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); submit(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) Chat.markRead(); });
  window.addEventListener('focus', () => Chat.markRead());
  window.addEventListener('online', () => Chat.reconnectNow());

  // ================================================================== boot
  function boot() {
    closeModal(); applyTheme();
    const user = Auth.current();
    if (user) enter(user); else renderAuth('login');
  }
  window.ChatApp = { boot, S };
  boot();
})();
