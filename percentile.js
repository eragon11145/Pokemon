// Percentiles for the daily games (challenge, sort, guess) and the combined Statdle score.
//  - With STATDLE_API_URL set (statdle-config.js + worker/), scores are sent anonymously to your worker and the percentile is
//    "better than X% of the real players who played today".
//  - Otherwise (or while fewer than MIN_REAL real players have played) it shows an ESTIMATE against a simulated player pool
//    (percentile-baseline.js, built by tools/sim-percentiles.js). That pool is a model, not real people, and is labelled as such.
// Any element with data-pct-game="challenge|sort|guess|statdle" gets filled in. Call Percentile.refresh() after a score is saved.
(function () {
  'use strict';
  var API = String(window.STATDLE_API_URL || '').replace(/\/+$/, '');
  var MIN_REAL = 10;
  var HIST = { challenge: 'pokeDailyHistory', sort: 'pokeSortHistory', guess: 'pokeGuessHistory' };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  function playerId() {
    var id = null;
    try { id = localStorage.getItem('pokePlayerId'); } catch (e) { /* ignore */ }
    if (!id) {
      id = '';
      var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
      for (var i = 0; i < 20; i++) id += chars.charAt(Math.floor(Math.random() * chars.length));
      store('pokePlayerId', id);
    }
    return id;
  }

  function scoreFor(game, key) {
    if (game === 'statdle') return window.Statdle ? window.Statdle.combinedFor(key) : null;
    var h = load(HIST[game]) || {};
    return typeof h[key] === 'number' ? h[key] : null;
  }

  // ---- Math ------------------------------------------------------------------
  // Share of players you beat, counting ties as half.
  function percentileOf(counts, score) {
    var total = 0, below = 0, i;
    for (i = 0; i < counts.length; i++) { total += counts[i]; if (i < score) below += counts[i]; }
    if (!total) return null;
    return 100 * (below + (counts[score] || 0) / 2) / total;
  }
  var estimateCache = {};
  function estimateCounts(game) {
    if (estimateCache[game]) return estimateCache[game];
    var base = window.PCT_BASELINE;
    if (!base) return null;
    var out;
    if (game === 'statdle') {
      // average of three independent games (an approximation: real days are somewhat correlated)
      var conv = function (a, b) { var r = new Array(a.length + b.length - 1).fill(0); a.forEach(function (x, i) { if (x) b.forEach(function (y, j) { r[i + j] += x * y; }); }); return r; };
      var sum3 = conv(conv(base.challenge, base.sort), base.guess);
      out = new Array(101).fill(0);
      sum3.forEach(function (v, s) { out[Math.min(100, Math.round(s / 3))] += v; });
    } else out = base[game];
    estimateCache[game] = out;
    return out;
  }

  // ---- Network (optional) ----------------------------------------------------
  function submit(game, key, score) {
    if (!API) return Promise.resolve();
    var flag = 'pokePctSent-' + game + '-' + key;
    try { if (localStorage.getItem(flag)) return Promise.resolve(); } catch (e) { /* ignore */ }
    var headers = { 'content-type': 'application/json' };
    if (window.Account && window.Account.token()) headers.authorization = 'Bearer ' + window.Account.token(); // signed in: counted once across devices
    return fetch(API + '/submit', { method: 'POST', headers: headers, keepalive: true,
      body: JSON.stringify({ game: game, date: key, score: score, id: playerId() }) })
      .then(function (r) { if (r.ok) store(flag, '1'); }).catch(function () { /* offline: try again next time */ });
  }
  function fetchDist(game, key) {
    if (!API) return Promise.resolve(null);
    return fetch(API + '/dist?game=' + encodeURIComponent(game) + '&date=' + encodeURIComponent(key))
      .then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { return d && Array.isArray(d.counts) ? d : null; })
      .catch(function () { return null; });
  }

  // ---- Display -------------------------------------------------------------------
  function describe(pct, source, n, realSoFar) {
    var p = Math.max(0, Math.min(100, pct));
    var main = p >= 90 ? 'Top ' + Math.max(1, Math.round(100 - p)) + '%' : 'Better than ' + Math.round(p) + '%';
    if (source === 'players') return { text: main + ' of ' + n + ' players today', title: 'Compared with the scores real players submitted today.', est: false };
    return { text: 'Estimated: ' + main.charAt(0).toLowerCase() + main.slice(1) + ' of players',
      title: 'An estimate against a simulated pool of players, not real data' + (API && realSoFar < MIN_REAL ? ' (only ' + realSoFar + ' real players so far today)' : '') + '.', est: true };
  }
  function fill(el, game) {
    var key = dateKey(), score = scoreFor(game, key);
    if (score === null) { el.textContent = ''; return; }
    var seq = (el._pctSeq || 0) + 1; el._pctSeq = seq;
    function show(counts, source, n, realSoFar) {
      if (el._pctSeq !== seq) return;
      var pct = percentileOf(counts, score);
      if (pct === null) { el.textContent = ''; return; }
      var d = describe(pct, source, n, realSoFar);
      el.textContent = d.text; el.title = d.title; el.classList.toggle('est', d.est);
    }
    var est = estimateCounts(game);
    if (est) show(est, 'estimate', 0, 0); // instant estimate while (or instead of) asking the server
    if (!API) return;
    submit(game, key, score).then(function () { return fetchDist(game, key); }).then(function (d) {
      if (!d) return;
      var n = d.counts.reduce(function (a, b) { return a + b; }, 0);
      if (n >= MIN_REAL) show(d.counts, 'players', n, n); else if (est) show(est, 'estimate', 0, n);
    });
  }
  function refresh() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-pct-game]'), function (el) { fill(el, el.getAttribute('data-pct-game')); });
  }

  window.addEventListener('focus', refresh);
  window.Percentile = { refresh: refresh, percentileOf: percentileOf, estimateCounts: estimateCounts, scoreFor: scoreFor };
  refresh();
})();
