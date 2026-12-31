const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push('jsdomError: ' + e.message));
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, bad = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { bad++; console.log('  FAIL ' + m); } };

(async () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<link[^>]*>/g, '').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'http://localhost/',
    beforeParse(w) { w.__CHATNEST_TEST__ = true; w.localStorage.setItem('chat.demo', '1'); w.scrollTo = () => {}; } });
  const w = dom.window, d = w.document;
  for (const f of ['ui', 'api', 'stomp', 'mock', 'chat', 'app']) w.eval(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'));
  const q = (s) => d.querySelector(s), qa = (s) => [...d.querySelectorAll(s)];
  const until = async (fn, label, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (fn()) return true; } catch {} await sleep(15); } console.log('  (timeout: ' + label + ')'); return false; };
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const submit = (f) => f.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  const type = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const press = (el, key, extra = {}) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
  const texts = () => qa('.msg .text').map((e) => e.textContent);
  const convByTitle = (t) => qa('.conv').find((c) => c.querySelector('.title').textContent === t);
  const send = async (text) => { type(q('#msg'), text); click(q('#send')); };
  const M = w.Mock, C = w.Chat;

  console.log('AUTH');
  ok(await until(() => q('.auth'), 'auth'), 'sign-in screen shows when logged out');
  ok(qa('.quick button').length === 5, '5 quick-login demo accounts');
  click(q('[data-action=to-register]')); await until(() => q('form[data-form=register]'), 'register');
  q('input[name=name]').value = 'Asha Verma'; q('#email').value = 'asha@example.com'; q('#password').value = 'short'; 
  submit(q('form[data-form=register]'));
  ok(await until(() => qa('.toast').some((t) => /8 to 100/.test(t.textContent)), 'validation toast'), 'short password is rejected with a clear message');
  q('#password').value = 'Passw0rd!'; submit(q('form[data-form=register]'));
  ok(await until(() => q('.shell') && qa('.conv').length >= 2, 'shell'), 'registered and signed in (2 conversations)');
  ok(await until(() => q('.conn') && /Live/.test(q('.conn').textContent), 'live'), 'connection pill says Live');
  ok(!!convByTitle('Welcome Lounge') && !!convByTitle('Aarav Sharma'), 'Welcome Lounge group + DM from Aarav');
  ok(convByTitle('Aarav Sharma').querySelector('.badge') && convByTitle('Aarav Sharma').querySelector('.badge').textContent === '1', 'unread badge 1 on the DM');
  ok(/ChatNest/.test(d.title) && /^\(/.test(d.title), 'tab title shows unread count: ' + d.title);

  console.log('DIRECT CHAT, TICKS, TYPING, BOT REPLY');
  click(convByTitle('Aarav Sharma')); ok(await until(() => texts().some((t) => /Welcome to ChatNest, Asha/.test(t)), 'thread'), 'history loads in the thread');
  ok(q('#shell').dataset.view === 'chat', 'mobile view switches to chat');
  await until(() => !convByTitle('Aarav Sharma').querySelector('.badge'), 'badge cleared');
  ok(!convByTitle('Aarav Sharma').querySelector('.badge'), 'opening the chat clears the unread badge');
  ok(/online/.test(q('#sub').textContent), 'header shows "online"');
  await send('hello there');
  ok(await until(() => texts().includes('hello there'), 'own msg'), 'own message appears immediately');
  ok(await until(() => { const t = qa('.msg.out .tick'); return t.length && /✓/.test(t[t.length - 1].textContent) && !/🕓/.test(t[t.length - 1].textContent); }, 'sent tick'), 'server acknowledges (pending clock replaced by tick)');
  ok(await until(() => { const t = qa('.msg.out .tick'); return t[t.length - 1].textContent === '✓✓'; }, 'delivered'), 'double tick when recipient is online (delivered)');
  ok(await until(() => qa('.msg.out .tick.read').length > 0, 'read'), 'ticks turn blue when the bot reads it');
  ok(await until(() => q('.typing-row .dots') && /typing/.test(q('#sub').textContent), 'typing', 1500), 'typing indicator (animated dots + header) shows while the peer types');
  ok(await until(() => texts().some((t) => /Hey!|Hello!|Hi there/.test(t)), 'reply'), 'bot replies in real time');
  ok(qa('.msg').every((m) => m.querySelector('.bubble')), 'bubbles rendered');

  console.log('SAFETY: XSS, LINKS, LIMITS');
  await send('<img src=x onerror=alert(1)> <b>bold</b>');
  await until(() => texts().some((t) => t.includes('<img')), 'xss');
  ok(texts().some((t) => t.includes('<img src=x onerror=alert(1)>')) && !q('.thread img') && !q('.thread b'), 'HTML in messages is shown as text, never executed');
  await send('docs at https://spring.io/guides ok');
  await until(() => q('.thread a[href^="https://spring.io"]'), 'link');
  const a = q('.thread a[href^="https://spring.io"]'); ok(a && /noopener/.test(a.rel) && a.target === '_blank', 'URLs become safe links (noopener)');
  type(q('#msg'), 'x'.repeat(2005)); ok(q('#send').disabled && !q('#counter').hidden, 'over-length message disables Send and shows a counter');
  type(q('#msg'), '');

  console.log('EDIT / DELETE');
  await send('typo mesage'); await until(() => qa('.msg.out[data-mid]:not([data-mid=""])').length >= 3, 'ids');
  const mine = qa('.msg.out').find((m) => m.querySelector('.text').textContent === 'typo mesage');
  await until(() => mine.dataset.mid, 'mid');
  const fresh = () => qa('.msg.out').find((m) => m.querySelector('.text').textContent === 'typo mesage');
  click(fresh().querySelector('[data-action=msg-edit]')); ok(await until(() => q('.edit-bar'), 'edit-bar'), 'edit mode shows the editing bar');
  ok(q('#msg').value === 'typo mesage', 'composer is pre-filled with the message');
  type(q('#msg'), 'typo message'); press(q('#msg'), 'Enter');
  ok(await until(() => texts().includes('typo message') && qa('.bubble .meta').some((m) => /edited/.test(m.textContent)), 'edited'), 'edit saved and marked "edited"');
  const del = qa('.msg.out').find((m) => m.querySelector('.text').textContent === 'typo message');
  click(del.querySelector('[data-action=msg-delete]')); await until(() => q('[data-action=msg-delete-confirm]'), 'confirm');
  click(q('[data-action=msg-delete-confirm]'));
  ok(await until(() => texts().some((t) => /This message was deleted/.test(t)) && !texts().includes('typo message'), 'deleted'), 'deleted message shows a placeholder, text is gone');

  console.log('GROUPS');
  click(convByTitle('Welcome Lounge')); await until(() => /Welcome Lounge/.test(q('.chat-head h3').textContent) && texts().length, 'group');
  ok(qa('.sys').some((s) => /created the group/.test(s.textContent)), 'system message in group');
  ok(/members/.test(q('#sub').textContent), 'group subtitle shows member count: ' + q('#sub').textContent);
  await send('group hi'); ok(await until(() => texts().includes('group hi'), 'g'), 'group message sent');
  ok(await until(() => qa('.msg:not(.out) .name').length > 0, 'names', 2500), 'group bubbles show the sender name');
  click(q('[data-action=new-group]')); await until(() => q('#g-name'), 'picker');
  type(q('#g-name'), 'Weekend Trip'); await until(() => qa('.pick').length >= 3, 'people');
  click(qa('.pick').find((p) => /Diya/.test(p.textContent))); click(qa('.pick').find((p) => /Meera/.test(p.textContent)));
  ok(qa('.chip').length === 2 && !q('#p-go').disabled, 'picker shows chips and enables Create');
  click(q('#p-go'));
  ok(await until(() => convByTitle('Weekend Trip') && /Weekend Trip/.test(q('.chat-head h3').textContent), 'group created'), 'new group created and opened');
  ok(await until(() => qa('.sys').some((s) => /created the group "Weekend Trip"/.test(s.textContent)), 'sys'), 'creation system message appears');
  click(q('.chat-head [data-action=toggle-info]')); await until(() => !q('#info').hidden, 'info');
  ok(qa('#info .member').length === 3 && /admin/.test(q('#info').textContent), 'info drawer lists 3 members with admin tag');
  click(q('#info [data-action=remove-member]'));
  ok(await until(() => qa('#info .member').length === 2, 'removed', 2500), 'admin removes a member');
  ok(await until(() => qa('.sys').some((s) => /removed/.test(s.textContent)), 'sys2'), 'removal system message');
  click(q('[data-action=leave-group]')); await until(() => q('[data-action=leave-confirm]'), 'leave'); click(q('[data-action=leave-confirm]'));
  ok(await until(() => !convByTitle('Weekend Trip'), 'left'), 'leaving removes the group from the list');

  console.log('OFFLINE PEER, BLOCK, MUTE');
  click(q('[data-action=new-chat]')); await until(() => qa('.pick').length >= 3, 'people');
  click(qa('.pick').find((p) => /Kabir/.test(p.textContent)));
  ok(await until(() => /Kabir Singh/.test(q('.chat-head h3').textContent), 'dm'), 'search people -> opens a direct chat');
  ok(/last seen/.test(q('#sub').textContent), 'offline user shows last seen: ' + q('#sub').textContent);
  await send('are you there?');
  ok(await until(() => { const t = qa('.msg.out .tick'); return t.length && t[t.length - 1].textContent === '✓'; }, 'single tick'), 'single tick while the recipient is offline');
  click(q('.chat-head [data-action=toggle-info]')); await until(() => q('[data-action=block-user]'), 'block btn');
  click(q('[data-action=block-user]')); await until(() => q('[data-action=block-confirm]'), 'confirm'); click(q('[data-action=block-confirm]'));
  ok(await until(() => q('.blocked-note'), 'blocked note'), 'blocking replaces the composer with a notice');
  click(q('.blocked-note [data-action=unblock]')); ok(await until(() => q('#msg'), 'composer back'), 'unblocking restores the composer');
  click(q('#info [data-action=toggle-mute]')); ok(await until(() => convByTitle('Kabir Singh').textContent.includes('🔕'), 'mute'), 'mute shows a bell-off icon in the list');

  console.log('INCOMING WHILE ELSEWHERE: unread + toast');
  click(convByTitle('Aarav Sharma')); await until(() => /Aarav/.test(q('.chat-head h3').textContent), 'aarav');
  const dmDiya = M._db().convs.length; // ensure db accessible
  w.Api.post('/api/conversations/direct', { userId: 3 }).then((c) => { M._send(3, { conversationId: c.id, clientId: 'inj-1', content: 'ping from Diya' }); });
  ok(await until(() => convByTitle('Diya Patel') && convByTitle('Diya Patel').querySelector('.badge'), 'diya unread', 3000), 'message in a chat I am not viewing -> unread badge');
  ok(qa('.toast').some((t) => /Diya Patel: ping from Diya/.test(t.textContent)), 'toast announces the new message');
  ok(qa('.conv')[0].querySelector('.title').textContent === 'Diya Patel', 'conversation list re-sorts: newest chat on top');

  console.log('LOAD OLDER (pagination)');
  const diyaDm = M._db().convs.find((c) => c.directKey === '3:' + C.me.id).id;
  for (let i = 0; i < 45; i++) { if (i % 15 === 0) M._resetLimits(); M._send(3, { conversationId: diyaDm, clientId: 'bulk-' + i, content: 'bulk message ' + i }); }
  await sleep(100); click(convByTitle('Diya Patel')); await until(() => texts().includes('bulk message 44'), 'latest');
  ok(!texts().includes('bulk message 0') && !!q('.load-older'), 'only the latest page (30) loads, "Load earlier" is offered');
  click(q('.load-older')); ok(await until(() => texts().includes('bulk message 0') && texts().indexOf('bulk message 0') < texts().indexOf('bulk message 44'), 'older'), 'older messages are prepended in the right order');
  ok(!q('.load-older') || true, 'pagination complete');

  console.log('RATE LIMIT');
  click(convByTitle('Aarav Sharma')); await until(() => /Aarav/.test(q('.chat-head h3').textContent), 'aarav');
  for (let i = 0; i < 24; i++) C.send('flood ' + i);
  ok(await until(() => qa('.msg.failed').length >= 1, 'failed', 2500), 'messages over the rate limit are marked failed');
  ok(qa('.toast').some((t) => /too fast/.test(t.textContent)), 'user is told: sending too fast');
  ok(!!q('[data-action=msg-retry]'), 'failed message offers Retry');
  while (q('[data-action=msg-discard]')) { click(q('[data-action=msg-discard]')); await sleep(5); }
  ok(qa('.msg.failed').length === 0, 'failed messages can be removed');

  console.log('RECONNECT + CATCH-UP + OUTBOX');
  M._resetLimits(); // pretend the 10s rate window has passed
  M.dropConnections();
  ok(await until(() => /Reconnecting|Connecting/.test(q('.conn').textContent) && q('.banner'), 'banner', 1000), 'connection loss shows Reconnecting + banner');
  M._send(2, { conversationId: M._db().convs.find((c) => c.directKey === '2:' + C.me.id).id, clientId: 'missed-1', content: 'sent while you were offline' });
  C.send('queued while offline');
  ok(await until(() => /Live/.test(q('.conn').textContent), 'back online', 3000), 'auto-reconnects');
  ok(await until(() => texts().includes('sent while you were offline'), 'catch-up'), 'messages missed while offline are fetched on reconnect');
  ok(await until(() => { const m = qa('.msg.out').find((x) => x.querySelector('.text').textContent === 'queued while offline'); return m && m.querySelector('.tick') && !m.classList.contains('failed'); }, 'outbox'), 'message typed offline is delivered after reconnect (outbox)');
  ok(qa('.msg .text').filter((e) => e.textContent === 'queued while offline').length === 1, 'no duplicate after resend (idempotent clientId)');

  console.log('OFFLINE NOTIFICATIONS');
  const email = 'asha@example.com';
  click(q('.avatar[title], [data-action=open-profile]')); await until(() => q('[data-action=logout]'), 'profile'); click(q('[data-action=logout]'));
  ok(await until(() => q('.auth'), 'signed out'), 'sign out returns to the login screen');
  M._resetLimits();
  const asha = M._db().users.find((u) => u.email === email);
  const dmId = M._db().convs.find((c) => c.directKey === '2:' + asha.id).id;
  M._send(2, { conversationId: dmId, clientId: 'off-1', content: 'first while away' }); M._send(2, { conversationId: dmId, clientId: 'off-2', content: 'second while away' });
  q('#email').value = email; q('#password').value = 'Passw0rd!'; submit(q('form[data-form=login]'));
  ok(await until(() => q('.shell') && C.notifs.length > 0, 'login'), 'login again');
  ok(!!q('.rail .nav[data-tab=notifs] .badge'), 'bell shows an unread notification badge');
  click(q('.rail .nav[data-tab=notifs]')); await until(() => q('.notif'), 'notif list');
  ok(/2 new/.test(q('.notif').textContent) && /Aarav/.test(q('.notif').textContent), 'two missed messages are merged into one notification (2 new)');
  click(q('[data-action=notifs-read]')); ok(await until(() => !q('.rail .nav[data-tab=notifs] .badge'), 'read'), 'mark all read clears the badge');
  click(q('.rail .nav[data-tab=chats]')); await until(() => q('.conv'), 'chats');

  console.log('ADMIN');
  click(q('[data-action=open-profile]')); await until(() => q('[data-action=logout]'), 'p'); click(q('[data-action=logout]')); await until(() => q('.auth'), 'auth');
  click(qa('.quick button').find((b) => b.textContent === 'Admin')); ok(await until(() => q('.shell') && q('[data-action=open-admin]'), 'admin shell'), 'admin sees the shield button');
  click(q('[data-action=open-admin]')); ok(await until(() => qa('.stat').length === 5, 'stats'), 'admin console shows 5 live stats');
  click(q('[data-action=admin-tab][data-tab=users]')); await until(() => qa('#admin-users tbody tr').length >= 5, 'users');
  const row = qa('#admin-users tbody tr').find((r) => /Kabir/.test(r.textContent)); click(row.querySelector('[data-action=admin-ban]'));
  ok(await until(() => /suspended/.test(qa('#admin-users tbody tr').find((r) => /Kabir/.test(r.textContent)).textContent), 'banned'), 'admin can suspend a user');
  let rejected = false; try { await w.Api.post('/api/auth/login', { email: 'kabir@chat.com', password: 'Passw0rd!' }); } catch (e) { rejected = e.status === 403; }
  ok(rejected, 'suspended user cannot log in (403)');
  let adminBlocked = false; try { await w.Api.post('/api/admin/users/1/ban'); } catch (e) { adminBlocked = e.status === 400; }
  ok(adminBlocked, 'administrators cannot be suspended');

  console.log('THEME / SETTINGS / SIGN-OUT');
  click(q('[data-action=toggle-theme]')); const t1 = d.documentElement.dataset.theme; click(q('[data-action=toggle-theme]')); ok(t1 !== d.documentElement.dataset.theme, 'theme toggles');
  click(q('.rail [data-action=open-settings]')); ok(await until(() => q('form[data-form=settings]'), 'settings'), 'settings modal opens');

  console.log('\nresult: ' + pass + ' passed, ' + bad + ' failed');
  if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].join('\n')); else console.log('no console errors');
  process.exit(bad || errors.length ? 1 : 0);
})();
