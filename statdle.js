// Statdle: the combined score for the three daily games (Daily Challenge, Daily Sort, Daily Guess).
// Reads the finished-game scores each daily page already saves in localStorage, so it needs no server and no new saves.
// Include it at the end of a daily page with data-current="challenge|sort|guess" for the "Statdle strip", or on statdle.html with data-current="hub".
(function () {
  'use strict';
  var GAMES = [
    { id: 'challenge', name: 'Daily Challenge', short: 'Challenge', href: 'daily.html', key: 'pokeDailyHistory', blurb: 'Guess the base stat of six Pokémon.' },
    { id: 'sort', name: 'Daily Sort', short: 'Sort', href: 'sort.html', key: 'pokeSortHistory', blurb: 'Put ten Pokémon in order by one stat.' },
    { id: 'guess', name: 'Daily Guess', short: 'Guess', href: 'dailyguess.html', key: 'pokeGuessHistory', blurb: 'Name the mystery Pokémon from a few clues.' }
  ];
  var LAUNCH = Date.UTC(2026, 11, 1); // Statdle #1

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function previousKey(key) { var p = key.split('-'); return dateKey(new Date(+p[0], +p[1] - 1, +p[2] - 1)); }
  function dayNumber(key) { var p = key.split('-'); return Math.round((Date.UTC(+p[0], +p[1] - 1, +p[2]) - LAUNCH) / 86400000) + 1; }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }

  function histories() { return GAMES.map(function (g) { return load(g.key); }); }
  function scoresFor(key, h) { h = h || histories(); return h.map(function (x) { return typeof x[key] === 'number' ? x[key] : null; }); }
  // Combined Statdle score = the average of the three daily scores (out of 100), only once all three are finished.
  function combinedFor(key, h) {
    var s = scoresFor(key, h);
    if (s.some(function (x) { return x === null; })) return null;
    return Math.round((s[0] + s[1] + s[2]) / 3);
  }
  function stats() {
    var h = histories(), today = dateKey(), days = {};
    h.forEach(function (x) { Object.keys(x).forEach(function (k) { days[k] = 1; }); });
    var done = Object.keys(days).filter(function (k) { return combinedFor(k, h) !== null; }).sort();
    var scores = done.map(function (k) { return combinedFor(k, h); });
    var streak = 0, k = combinedFor(today, h) !== null ? today : previousKey(today);
    while (combinedFor(k, h) !== null) { streak++; k = previousKey(k); }
    return { played: done.length, avg: done.length ? Math.round(scores.reduce(function (a, b) { return a + b; }, 0) / done.length) : 0,
      best: done.length ? Math.max.apply(null, scores) : 0, streak: streak };
  }
  function shareText() {
    var today = dateKey(), s = scoresFor(today), c = combinedFor(today);
    return 'Statdle #' + dayNumber(today) + ' (' + today + ')\n' + (c === null ? '—' : c) + '/100\n' +
      GAMES.map(function (g, i) { return g.short + ' ' + (s[i] === null ? '–' : s[i]); }).join(' · ') + '\n' +
      location.href.split('?')[0].replace(/[^/]*$/, 'statdle.html');
  }

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function link(text, href, cls) { var a = el('a', cls, text); a.href = href; return a; }

  // ---- The strip shown above each daily game --------------------------------
  var current = (document.currentScript && document.currentScript.getAttribute('data-current')) || '';
  var strip = null;
  function renderStrip() {
    if (!strip) {
      var h1 = document.querySelector('main h1');
      if (!h1) return;
      strip = el('div', 'statdle-strip');
      strip.setAttribute('aria-label', 'Statdle: today’s three daily games');
      h1.parentNode.insertBefore(strip, h1.nextSibling);
    }
    var today = dateKey(), s = scoresFor(today), c = combinedFor(today);
    strip.textContent = '';
    strip.appendChild(link('Statdle', 'statdle.html', 'sd-title'));
    GAMES.forEach(function (g, i) {
      var chip = link(g.short + ' ' + (s[i] === null ? '·' : s[i]), g.href, 'sd-chip' + (s[i] !== null ? ' done' : '') + (g.id === current ? ' here' : ''));
      if (g.id === current) chip.setAttribute('aria-current', 'page');
      strip.appendChild(chip);
    });
    if (window.Account) window.Account.mount(strip);
    if (c !== null) strip.appendChild(link('Combined ' + c + '/100 — see Statdle', 'statdle.html', 'sd-total'));
    else {
      // After finishing this game, point at the next unfinished one
      var idx = GAMES.map(function (g) { return g.id; }).indexOf(current), mine = idx >= 0 ? s[idx] : null, next = null;
      if (mine !== null) for (var k = 1; k <= GAMES.length; k++) { var j = (idx + k) % GAMES.length; if (s[j] === null) { next = GAMES[j]; break; } }
      if (next) strip.appendChild(link('Next: ' + next.name + ' →', next.href, 'sd-next'));
    }
  }

  // ---- The hub page ----------------------------------------------------------
  function renderHub() {
    var root = document.getElementById('hub');
    if (!root) return;
    var today = dateKey(), s = scoresFor(today), c = combinedFor(today), st = stats();
    root.textContent = '';
    document.getElementById('dayLabel').textContent = 'Statdle #' + dayNumber(today) + ' · ' + today;

    var total = el('div', 'sd-hero');
    total.appendChild(el('p', 'score-label', c === null ? 'Finish all three to get today’s Statdle score' : 'Today’s Statdle score'));
    var big = el('p', 'score'); big.appendChild(el('span', '', c === null ? '–' : String(c))); big.appendChild(el('small', '', '/100'));
    total.appendChild(big);
    var tp = el('p', 'percentile'); tp.setAttribute('data-pct-game', 'statdle'); total.appendChild(tp);
    root.appendChild(total);

    var cards = el('div', 'sd-cards');
    var first = null;
    GAMES.forEach(function (g, i) {
      var card = el('div', 'sd-card' + (s[i] !== null ? ' done' : ''));
      card.appendChild(el('strong', '', g.name));
      card.appendChild(el('span', 'mini', g.blurb));
      card.appendChild(el('span', 'sd-score', s[i] === null ? 'Not played yet' : s[i] + '/100'));
      var cp = el('span', 'percentile small'); cp.setAttribute('data-pct-game', g.id); card.appendChild(cp);
      var play = link(s[i] === null ? 'Play' : 'View result', g.href, s[i] === null && !first ? 'btn primary' : 'btn');
      if (s[i] === null && !first) first = g;
      card.appendChild(play);
      cards.appendChild(card);
    });
    root.appendChild(cards);

    if (first) {
      var go = link(s.every(function (x) { return x === null; }) ? 'Start today’s Statdle →' : 'Continue: ' + first.name + ' →', first.href, 'btn primary sd-go');
      root.appendChild(go);
    } else {
      var share = el('div', 'share');
      var pre = el('pre', ''); pre.textContent = shareText();
      var btn = el('button', 'primary', 'Copy result'); btn.type = 'button';
      btn.addEventListener('click', function () {
        function d(ok) { btn.textContent = ok ? 'Copied!' : 'Copy failed — select the text above'; setTimeout(function () { btn.textContent = 'Copy result'; }, 2000); }
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(shareText()).then(function () { d(true); }, function () { d(false); });
        else d(false);
      });
      share.appendChild(pre); share.appendChild(btn);
      root.appendChild(share);
    }

    var hist = el('dl', 'history');
    [['Days completed', st.played], ['Average', st.avg], ['Best', st.best], ['Streak', st.streak]].forEach(function (p) {
      var d = el('div'); d.appendChild(el('dt', '', p[0])); d.appendChild(el('dd', '', String(p[1]))); hist.appendChild(d);
    });
    root.appendChild(hist);
    root.appendChild(el('p', 'bar-help', 'Your Statdle score is the average of your three daily scores. A day counts toward your streak once all three are finished.'));
    if (window.Account && window.Account.enabled) { var ap = el('p', 'acct-line'); window.Account.mount(ap); root.appendChild(ap); }
    if (window.Percentile) window.Percentile.refresh();
  }

  function refresh() { if (current === 'hub') renderHub(); else renderStrip(); }
  window.addEventListener('storage', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  window.Statdle = { refresh: refresh, scoresFor: scoresFor, combinedFor: combinedFor, stats: stats, shareText: shareText, GAMES: GAMES, dayNumber: dayNumber };
  refresh();
})();
