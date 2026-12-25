// Cloudflare Worker for the Pokémon daily games. Bind a KV namespace as STATDLE_KV.
//  Percentiles:  POST /submit {game,date,score,id}      GET /dist?game=&date=
//  Accounts:     POST /auth/register {username,password,data?}   POST /auth/login {username,password,data?}
//                POST /auth/logout   POST /auth/password {old,new}   POST /auth/delete {password}
//                POST /sync {history,state}  (Authorization: Bearer <token>) -> merged {history,state}
// Passwords are stored only as salted PBKDF2-SHA256 hashes. Sessions are random tokens (only their hash is stored).
const GAMES = ['challenge', 'sort', 'guess', 'statdle'];
const PLAY = ['challenge', 'sort', 'guess'];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type, authorization' };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', ...CORS } });
const okDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

const PBKDF2_ITERATIONS = 100000;        // the most Workers allows
const SESSION_TTL = 60 * 60 * 24 * 180;  // sessions last 180 days
const enc = new TextEncoder();

// ---------- crypto helpers ----------
const b64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64url = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}
function sameBytes(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }
async function sha256hex(s) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function hashPassword(password) { const salt = crypto.getRandomValues(new Uint8Array(16)); return { salt: b64(salt), hash: b64(await pbkdf2(password, salt, PBKDF2_ITERATIONS)), iter: PBKDF2_ITERATIONS }; }
async function checkPassword(user, password) { return sameBytes(unb64(user.hash), await pbkdf2(password, unb64(user.salt), user.iter)); }

// ---------- validation ----------
const USERNAME = /^[A-Za-z0-9_-]{3,20}$/;
const validPassword = p => typeof p === 'string' && p.length >= 8 && p.length <= 128;
const isDate = d => typeof d === 'string' && okDate(d);
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const bools10 = a => Array.isArray(a) && a.length === 10 && a.every(x => typeof x === 'boolean');
// Each cleaner returns a sanitised copy of a saved game state, or null if it is not valid.
const CLEAN = {
  challenge(s) { return s && isDate(s.date) && Array.isArray(s.guesses) && s.guesses.length <= 6 && s.guesses.every(g => int(g, 0, 300)) ? { date: s.date, guesses: s.guesses.slice() } : null; },
  sort(s) {
    if (!s || s.v !== 2 || !isDate(s.date) || !Array.isArray(s.order) || s.order.length > 10 || !s.order.every(n => str(n, 40)) || !Array.isArray(s.tries) || s.tries.length > 5) return null;
    const tries = [];
    for (const t of s.tries) {
      if (bools10(t)) tries.push(t.slice());
      else if (t && bools10(t.ok) && (t.order === null || t.order === undefined || (Array.isArray(t.order) && t.order.length === 10 && t.order.every(n => str(n, 40))))) tries.push({ ok: t.ok.slice(), order: t.order || null });
      else return null;
    }
    return { v: 2, date: s.date, order: s.order.slice(), tries };
  },
  guess(s) {
    if (!s || !isDate(s.date) || !Array.isArray(s.steps) || s.steps.length > 30) return null;
    const steps = [];
    for (const x of s.steps) {
      if (x && x.skip === true) steps.push({ skip: true });
      else if (x && str(x.name, 40)) steps.push(x.ok === true ? { name: x.name, ok: true } : { name: x.name });
      else return null;
    }
    return { date: s.date, steps };
  }
};
const progress = (game, s) => (game === 'challenge' ? s.guesses.length : game === 'sort' ? s.tries.length : s.steps.length);
function cleanData(d) {
  const out = { history: {}, state: {}, archive: {} };
  for (const g of PLAY) {
    out.history[g] = {};
    out.archive[g] = {};
    const ar = d && d.archive && d.archive[g];
    if (ar && typeof ar === 'object') for (const [k, v] of Object.entries(ar).slice(0, 1500)) if (isDate(k) && int(v, 0, 100)) out.archive[g][k] = v;
    const h = d && d.history && d.history[g];
    if (h && typeof h === 'object') for (const [k, v] of Object.entries(h).slice(0, 1500)) if (isDate(k) && int(v, 0, 100)) out.history[g][k] = v;
    const st = d && d.state && d.state[g];
    if (st) { const c = CLEAN[g](st); if (c) out.state[g] = c; }
  }
  return out;
}
// Scores are final once recorded, so the stored value wins. For today's saved game, the later date wins, then whichever has more progress.
function mergeData(stored, incoming) {
  const a = cleanData(stored), b = cleanData(incoming), out = { history: {}, state: {}, archive: {} };
  for (const g of PLAY) {
    out.history[g] = Object.assign({}, b.history[g], a.history[g]);
    out.archive[g] = Object.assign({}, b.archive[g], a.archive[g]);
    const sa = a.state[g], sb = b.state[g];
    let pick = sa || sb;
    if (sa && sb) pick = sb.date > sa.date ? sb : sb.date < sa.date ? sa : (progress(g, sb) > progress(g, sa) ? sb : sa);
    if (pick) out.state[g] = pick;
  }
  return out;
}

// ---------- accounts ----------
async function bump(env, key, ttl) { const n = (parseInt(await env.STATDLE_KV.get(key), 10) || 0) + 1; await env.STATDLE_KV.put(key, String(n), { expirationTtl: ttl }); return n; }
async function count(env, key) { return parseInt(await env.STATDLE_KV.get(key), 10) || 0; }
const clientIp = req => req.headers.get('cf-connecting-ip') || 'unknown';
async function newSession(env, lower, v) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.STATDLE_KV.put('t:' + await sha256hex(token), JSON.stringify({ u: lower, v }), { expirationTtl: SESSION_TTL });
  return token;
}
// Returns { lower, user } for a valid Bearer token, else null.
async function authenticate(req, env) {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const sess = await env.STATDLE_KV.get('t:' + await sha256hex(m[1]), 'json');
  if (!sess) return null;
  const user = await env.STATDLE_KV.get('u:' + sess.u, 'json');
  if (!user || user.v !== sess.v) return null;
  return { lower: sess.u, user, tokenHash: await sha256hex(m[1]) };
}
async function readBody(req) { try { return await req.json(); } catch (e) { return null; } }

async function accountRoutes(path, req, env) {
  const kv = env.STATDLE_KV;
  if (path === '/auth/register') {
    const b = await readBody(req);
    if (!b || typeof b.username !== 'string' || !USERNAME.test(b.username)) return json({ error: 'Usernames are 3-20 letters, numbers, _ or -.' }, 400);
    if (!validPassword(b.password)) return json({ error: 'Passwords must be 8-128 characters.' }, 400);
    const ip = clientIp(req);
    if (await count(env, 'rl:reg:' + ip) >= 5) return json({ error: 'Too many new accounts from this network — try again later.' }, 429);
    const lower = b.username.toLowerCase();
    if (await kv.get('u:' + lower)) return json({ error: 'That username is taken.' }, 409);
    const user = Object.assign({ name: b.username, v: 1, created: Date.now() }, await hashPassword(b.password));
    await kv.put('u:' + lower, JSON.stringify(user));
    await bump(env, 'rl:reg:' + ip, 3600);
    const data = mergeData({}, b.data);
    await kv.put('h:' + lower, JSON.stringify(data));
    return json({ token: await newSession(env, lower, 1), username: user.name, data });
  }
  if (path === '/auth/login') {
    const b = await readBody(req);
    const lower = b && typeof b.username === 'string' ? b.username.toLowerCase() : '';
    if (!b || !USERNAME.test(lower) || typeof b.password !== 'string' || b.password.length > 128) return json({ error: 'Wrong username or password.' }, 401);
    const ip = clientIp(req);
    if (await count(env, 'rl:ip:' + ip) >= 40 || await count(env, 'rl:user:' + lower) >= 10) return json({ error: 'Too many attempts — wait 15 minutes and try again.' }, 429);
    const user = await kv.get('u:' + lower, 'json');
    // Always do the same amount of work, so timing doesn't reveal whether the username exists.
    const ok = user ? await checkPassword(user, b.password) : (await pbkdf2(b.password, new Uint8Array(16), PBKDF2_ITERATIONS), false);
    if (!ok) { await bump(env, 'rl:ip:' + ip, 900); await bump(env, 'rl:user:' + lower, 900); return json({ error: 'Wrong username or password.' }, 401); }
    await kv.delete('rl:user:' + lower);
    const data = mergeData(await kv.get('h:' + lower, 'json') || {}, b.data);
    await kv.put('h:' + lower, JSON.stringify(data));
    return json({ token: await newSession(env, lower, user.v), username: user.name, data });
  }
  const auth = await authenticate(req, env);
  if (!auth) return json({ error: 'Not signed in.' }, 401);
  if (path === '/auth/logout') { await kv.delete('t:' + auth.tokenHash); return json({ ok: true }); }
  if (path === '/sync') {
    const b = await readBody(req);
    if (!b) return json({ error: 'bad json' }, 400);
    const data = mergeData(await kv.get('h:' + auth.lower, 'json') || {}, b);
    await kv.put('h:' + auth.lower, JSON.stringify(data));
    return json({ username: auth.user.name, data });
  }
  if (path === '/auth/password') {
    const b = await readBody(req);
    if (!b || typeof b.old !== 'string' || !validPassword(b.new)) return json({ error: 'Passwords must be 8-128 characters.' }, 400);
    if (await count(env, 'rl:user:' + auth.lower) >= 10) return json({ error: 'Too many attempts — wait 15 minutes and try again.' }, 429);
    if (!(await checkPassword(auth.user, b.old))) { await bump(env, 'rl:user:' + auth.lower, 900); return json({ error: 'Your current password is wrong.' }, 401); }
    const user = Object.assign({}, auth.user, await hashPassword(b.new), { v: auth.user.v + 1 }); // bumping v signs out every other device
    await kv.put('u:' + auth.lower, JSON.stringify(user));
    return json({ token: await newSession(env, auth.lower, user.v) });
  }
  if (path === '/auth/delete') {
    const b = await readBody(req);
    if (!b || typeof b.password !== 'string') return json({ error: 'Enter your password to delete the account.' }, 400);
    if (await count(env, 'rl:user:' + auth.lower) >= 10) return json({ error: 'Too many attempts — wait 15 minutes and try again.' }, 429);
    if (!(await checkPassword(auth.user, b.password))) { await bump(env, 'rl:user:' + auth.lower, 900); return json({ error: 'Wrong password.' }, 401); }
    await kv.delete('u:' + auth.lower); await kv.delete('h:' + auth.lower); await kv.delete('t:' + auth.tokenHash);
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    if (req.method === 'POST' && (url.pathname.startsWith('/auth/') || url.pathname === '/sync')) return accountRoutes(url.pathname, req, env);
    if (url.pathname === '/dist' && req.method === 'GET') {
      const game = url.searchParams.get('game'), date = url.searchParams.get('date');
      if (!GAMES.includes(game) || !okDate(date)) return json({ error: 'bad request' }, 400);
      const counts = (await env.STATDLE_KV.get(`d:${game}:${date}`, 'json')) || new Array(101).fill(0);
      return json({ counts });
    }
    if (url.pathname === '/submit' && req.method === 'POST') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
      const { game, date } = b, score = b.score;
      let id = b.id;
      const who = await authenticate(req, env); // signed-in players count once across all their devices
      if (who) id = 'acct-' + who.lower;
      if (!GAMES.includes(game) || !okDate(date) || !Number.isInteger(score) || score < 0 || score > 100 || typeof id !== 'string' || id.length < 8 || id.length > 64)
        return json({ error: 'bad request' }, 400);
      // keep only recent days (stops far-future/past stuffing)
      const diff = Math.abs(Date.parse(date) - Date.now()) / 864e5;
      if (!(diff <= 2)) return json({ error: 'date out of range' }, 400);
      const seenKey = `s:${game}:${date}:${id}`;
      if (await env.STATDLE_KV.get(seenKey)) return json({ ok: true, duplicate: true });
      const key = `d:${game}:${date}`;
      const counts = (await env.STATDLE_KV.get(key, 'json')) || new Array(101).fill(0);
      counts[score]++;
      const ttl = { expirationTtl: 60 * 60 * 24 * 14 };
      await env.STATDLE_KV.put(key, JSON.stringify(counts), ttl);
      await env.STATDLE_KV.put(seenKey, '1', ttl);
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  }
};
