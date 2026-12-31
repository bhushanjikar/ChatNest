const { JSDOM } = require('jsdom'); const fs = require('fs');
const dom = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'http://localhost/' });
const w = dom.window; let pass = 0, bad = 0; const ok = (c, m) => { c ? pass++ : bad++; console.log((c ? '  ok  ' : '  FAIL ') + m); };
class FakeWS { constructor(url) { this.url = url; this.sent = []; this.readyState = 0; FakeWS.last = this; setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 0); }
  send(d) { this.sent.push(d); } close() { this.readyState = 3; this.onclose && this.onclose({}); }
  serverSends(d) { this.onmessage && this.onmessage({ data: d }); } }
w.WebSocket = FakeWS;
w.eval(fs.readFileSync(require('path').join(__dirname, '..', 'js', 'stomp.js'), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const ev = [], errs = [], log = { open: 0, close: null, fatal: null };
  const c = new w.StompClient('ws://localhost:8090/ws', 'TKN', { onOpen: () => log.open++, onClose: (i) => { log.close = i; }, onEvent: (e) => ev.push(e), onError: (e) => errs.push(e), onFatal: (m) => { log.fatal = m; } });
  c.connect(); await sleep(10);
  const ws = FakeWS.last;
  ok(ws.url === 'ws://localhost:8090/ws', 'connects to the /ws endpoint');
  ok(/^CONNECT\n/.test(ws.sent[0]) && /Authorization:Bearer TKN/.test(ws.sent[0]) && /accept-version:1.2/.test(ws.sent[0]) && ws.sent[0].endsWith('\0'), 'CONNECT frame carries the JWT, NUL-terminated');
  ok(!c.isOpen(), 'not open before CONNECTED');
  ws.serverSends('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
  ok(c.isOpen() && log.open === 1, 'CONNECTED opens the session');
  const subs = ws.sent.filter((f) => f.startsWith('SUBSCRIBE'));
  ok(subs.length === 2 && /destination:\/user\/queue\/events/.test(subs[0]) && /destination:\/user\/queue\/errors/.test(subs[1]), 'subscribes to ONLY the private events + errors queues');
  ws.serverSends('MESSAGE\ndestination:/user/queue/events\nsubscription:sub-0\nmessage-id:1\ncontent-type:application/json\n\n{"type":"message","data":{"id":1,"content":"héllo: world"}}\0');
  ok(ev.length === 1 && ev[0].type === 'message' && ev[0].data.content === 'héllo: world', 'MESSAGE frame -> parsed event (unicode, colons in body)');
  ws.serverSends('\n\nMESSAGE\nsubscription:sub-0\n\n{"type":"typing","data":{"typing":true}}\0MESSAGE\nsubscription:sub-0\n\n{"type":"presence","data":{"online":true}}\0');
  ok(ev.length === 3 && ev[1].type === 'typing' && ev[2].type === 'presence', 'heart-beat newlines ignored and two frames in one packet both handled');
  const frame = 'MESSAGE\nsubscription:sub-0\n\n{"type":"receipt","data":{"kind":"READ"}}\0';
  ws.serverSends(frame.slice(0, 20)); ok(ev.length === 3, 'partial frame is buffered'); ws.serverSends(frame.slice(20));
  ok(ev.length === 4 && ev[3].data.kind === 'READ', 'frame split across packets is reassembled');
  ws.serverSends('MESSAGE\ndestination:/user/queue/errors\nsubscription:sub-1\n\n{"message":"You are sending messages too fast","clientId":"c1"}\0');
  ok(errs.length === 1 && errs[0].clientId === 'c1' && ev.length === 4, 'error queue is routed to onError (not onEvent)');
  ws.serverSends('MESSAGE\nsubscription:sub-0\n\nnot json\0'); ok(ev.length === 4, 'malformed JSON is ignored safely');
  ok(c.send('/app/chat.send', { conversationId: 5, clientId: 'abc', content: 'hi' }), 'send() returns true when open');
  const s = ws.sent[ws.sent.length - 1];
  ok(s.startsWith('SEND\ndestination:/app/chat.send\ncontent-type:application/json\n\n') && s.endsWith('}\0') && JSON.parse(s.split('\n\n')[1].replace('\0', '')).clientId === 'abc', 'SEND frame format matches Spring @MessageMapping');
  ws.readyState = 3; ok(c.send('/app/x', {}) === false, 'send() is refused (false) when the socket is closed -> message stays in the outbox');

  const c2 = new w.StompClient('ws://x/ws', 'BAD', { onClose: (i) => { log.close = i; }, onFatal: (m) => { log.fatal = m; } });
  c2.connect(); await sleep(10); FakeWS.last.serverSends('ERROR\nmessage:Invalid or expired token\n\n\0'); await sleep(5);
  ok(log.fatal === 'Invalid or expired token' && log.close && log.close.authFailed === true, 'ERROR frame (bad token) => authFailed so the app signs the user out');
  const c3 = new w.StompClient('ws://x/ws', 'T', { onClose: (i) => { log.close = i; } });
  c3.connect(); await sleep(10); FakeWS.last.serverSends('CONNECTED\nversion:1.2\n\n\0'); c3.close();
  ok(log.close && log.close.manual === true, 'close() is reported as a manual close (no auto-reconnect)');
  const c4 = new w.StompClient('ws://x/ws', 'T', { onClose: (i) => { log.close = i; } });
  c4.connect(); await sleep(10); FakeWS.last.serverSends('CONNECTED\nversion:1.2\n\n\0'); FakeWS.last.close();
  ok(log.close && !log.close.manual && !log.close.authFailed, 'unexpected drop is reported as non-manual (app reconnects)');
  console.log(`\n${pass} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})();
