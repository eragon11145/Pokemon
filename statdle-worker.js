// Cloudflare Worker that stores anonymous daily score counts so the site can show real percentiles.
// Bind a KV namespace as STATDLE_KV. Endpoints: POST /submit {game,date,score,id}   GET /dist?game=&date=
const GAMES = ['challenge', 'sort', 'guess', 'statdle'];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type' };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', ...CORS } });
const okDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    if (url.pathname === '/dist' && req.method === 'GET') {
      const game = url.searchParams.get('game'), date = url.searchParams.get('date');
      if (!GAMES.includes(game) || !okDate(date)) return json({ error: 'bad request' }, 400);
      const counts = (await env.STATDLE_KV.get(`d:${game}:${date}`, 'json')) || new Array(101).fill(0);
      return json({ counts });
    }
    if (url.pathname === '/submit' && req.method === 'POST') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
      const { game, date, id } = b, score = b.score;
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
