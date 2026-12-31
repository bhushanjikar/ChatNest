// Real-API client behaviour with a stubbed fetch: headers, error mapping, expired session, unreachable server.
const { JSDOM } = require('jsdom'); const fs = require('fs'), path = require('path');
const dom = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'http://localhost/' });
const w = dom.window; let calls = [], mode = 'ok', expired = 0;
w.addEventListener('session-expired', () => expired++);
w.fetch = async (url, opt) => { calls.push({ url, opt });
  if (mode === 'net') throw new TypeError('Failed to fetch');
  if (mode === '401') return { ok: false, status: 401, text: async () => '{"status":401,"message":"Invalid or expired token"}' };
  if (mode === '429') return { ok: false, status: 429, text: async () => '{"message":"You are sending messages too fast"}' };
  if (mode === '204') return { ok: true, status: 204, text: async () => '' };
  return { ok: true, status: 200, text: async () => '[]' }; };
for (const f of ['ui', 'api']) w.eval(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'));
(async () => {
  const A = w.Api; let pass = 0, bad = 0; const ok = (c, m) => { c ? pass++ : bad++; console.log((c ? '  ok  ' : '  FAIL ') + m); };
  await A.post('/api/auth/login', { email: 'a', password: 'b' });
  ok(calls[0].url === 'http://localhost:8090/api/auth/login' && !calls[0].opt.headers.Authorization, 'default backend is :8090, login sends no token');
  ok(A.Settings.wsUrl === 'ws://localhost:8090/ws', 'WebSocket URL is derived from the API URL');
  A.Settings.base = 'https://chat.example.com/'; ok(A.Settings.wsUrl === 'wss://chat.example.com/ws', 'https -> wss');
  A.Settings.base = 'http://localhost:8090';
  const payload = Buffer.from(JSON.stringify({ sub: '7', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  A.Auth.save('h.' + payload + '.s', { id: 7, name: 'Asha' });
  await A.get('/api/conversations'); ok(calls.at(-1).opt.headers.Authorization.startsWith('Bearer h.'), 'JWT sent as a Bearer header');
  ok(A.Auth.current() && A.Auth.current().id === 7, 'stored session restored while the token is valid');
  mode = '429'; try { await A.get('/x'); } catch (e) { ok(e.status === 429 && /too fast/.test(e.message), '429 surfaces the server message'); }
  mode = '401'; try { await A.get('/api/conversations'); } catch (e) { ok(e.status === 401 && expired === 1, '401 on an API call raises session-expired'); }
  try { await A.post('/api/auth/login', {}); } catch (e) { ok(expired === 1, 'a failed LOGIN does not raise session-expired'); }
  mode = 'net'; try { await A.get('/api/conversations'); } catch (e) { ok(e.status === 0 && /Cannot reach the server/.test(e.message), 'unreachable server -> friendly error (status 0)'); }
  mode = '204'; ok((await A.del('/api/users/2/block')) === null, '204 returns null');
  A.Auth.save('h.' + Buffer.from(JSON.stringify({ sub: '7', exp: 1 })).toString('base64url') + '.s', { id: 7 }); ok(A.Auth.current() === null, 'expired token is discarded');
  console.log(`\n${pass} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})();
