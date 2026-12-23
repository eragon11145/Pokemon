// Usage Showdown: which Pokemon had the higher usage? Two Pokemon, usually from different VGC formats/events, neither number shown.
// Data: usage-data.js (built by tools/build-usage.mjs from vgchistory.com). Usage = teams that included the Pokemon / logged teams in that format or event.
(function () {
  'use strict';
  var SETS = window.USAGE_SETS || [];
  var BEST_KEY = 'pokeUsageBest';
  var TOP_RANKS = 40;         // only a format's 40 most-used Pokemon are asked about (the tail is just a handful of teams)
  var MIN_TEAMS = 6;          // ...and only ones with at least this many teams, so a one-team swing can't decide a round
  var REGULAR_GAP = 2.0;      // regular: the two usages differ by at least this many percentage points
  var HARD_GAP = 0.3;         // hard: still differ by more than rounding, so there is always a right answer
  var HARD_RANK_WINDOW = 3;   // hard: the two are within this many usage ranks of each other in their own formats
  var RECENT = 12;            // don't repeat a Pokemon+format from the last few rounds

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  function pick(list, rand) { return list[Math.floor((rand || Math.random)() * list.length)]; }

  // ---- Entries and pair selection (pure, so it can be tested) --------------------------------------------------------
  function setsFor(scope) {
    return SETS.filter(function (s) {
      return scope === 'mix' || (scope === 'mix-format' && s.kind === 'format') || (scope === 'mix-event' && s.kind === 'event') || s.id === scope;
    });
  }
  // One entry per (Pokemon, format/event) in the top ranks; pct is the usage share.
  function buildEntries(sets) {
    var out = [];
    sets.forEach(function (s) {
      s.mons.slice(0, TOP_RANKS).forEach(function (m, i) {
        if (m[1] < MIN_TEAMS) return;
        out.push({ set: s, mon: m, rank: i + 1, pct: 100 * m[1] / s.teams, key: m[0] + '|' + s.id });
      });
    });
    return out;
  }
  function fresh(list, recent) { var f = list.filter(function (e) { return recent.indexOf(e.key) === -1; }); return f.length ? f : list; }
  function pickPair(entries, mode, recent, rand) {
    var multi = entries.some(function (e) { return e.set !== entries[0].set; });
    for (var attempt = 0; attempt < 60; attempt++) {
      var a = pick(fresh(entries, recent), rand), cands;
      if (mode === 'hard') {
        cands = entries.filter(function (b) {
          return b.key !== a.key && Math.abs(b.rank - a.rank) <= HARD_RANK_WINDOW && Math.abs(b.pct - a.pct) >= HARD_GAP && (!multi || b.set !== a.set);
        });
      } else {
        cands = entries.filter(function (b) { return b.key !== a.key && Math.abs(b.pct - a.pct) >= REGULAR_GAP; });
      }
      cands = fresh(cands, recent);
      if (cands.length) return [a, pick(cands, rand)];
    }
    return null;
  }

  // ---- Display ----------------------------------------------------------------------------------------------------
  function fillCard(side, e, reveal) {
    $('name' + side).textContent = e.mon[0];
    var types = $('types' + side); types.textContent = '';
    (e.mon[2] ? e.mon[2].split('/') : []).forEach(function (t) { types.appendChild(el('span', 'chip', t)); });
    $('fmt' + side).textContent = e.set.kind === 'format' ? e.set.label : e.set.label + ' (event)';
    $('pct' + side).textContent = reveal ? e.pct.toFixed(1) + '%' : '?';
    $('sub' + side).textContent = reveal ? e.mon[1].toLocaleString() + ' of ' + e.set.teams.toLocaleString() + ' teams' : 'usage hidden';
  }
  function buildScopeMenu() {
    var sel = $('scope'); sel.textContent = '';
    function opt(parent, value, text) { var o = el('option', '', text); o.value = value; parent.appendChild(o); }
    var mixes = el('optgroup'); mixes.label = 'Across formats';
    opt(mixes, 'mix-format', 'All formats against each other'); opt(mixes, 'mix', 'Formats and big events'); opt(mixes, 'mix-event', 'Big single events');
    sel.appendChild(mixes);
    var fg = el('optgroup'); fg.label = 'Within one format';
    SETS.filter(function (s) { return s.kind === 'format'; }).forEach(function (s) { opt(fg, s.id, s.label + ' (' + s.game + ')'); });
    sel.appendChild(fg);
    var eg = el('optgroup'); eg.label = 'Within one event';
    SETS.filter(function (s) { return s.kind === 'event'; }).sort(function (a, b) { return b.year - a.year || a.label.localeCompare(b.label); })
      .forEach(function (s) { opt(eg, s.id, s.label + ' (' + s.format + ')'); });
    sel.appendChild(eg);
  }

  // ---- Game state -------------------------------------------------------------------------------------------------
  var state = null;
  function bests() { var b = load(BEST_KEY) || {}; return { regular: b.regular || 0, hard: b.hard || 0 }; }
  function showBest() { var b = bests(); $('bestLine').textContent = 'Best streak — Regular: ' + b.regular + ' · Hard: ' + b.hard; }
  function newRound() {
    var s = state, pair = pickPair(s.entries, s.mode, s.recent);
    if (!pair) pair = pickPair(s.entries, 'regular', []);
    if (!pair) { $('message').textContent = 'Not enough Pokémon in that selection — pick another.'; return; }
    if (Math.random() < 0.5) pair.reverse();
    s.pair = pair; s.answered = false;
    s.recent.push(pair[0].key, pair[1].key); while (s.recent.length > RECENT) s.recent.shift();
    fillCard('A', pair[0], false); fillCard('B', pair[1], false);
    ['cardA', 'cardB'].forEach(function (id) { $(id).className = 'usage-card'; $(id).disabled = false; });
    $('question').textContent = 'Which had the higher usage?';
    $('message').textContent = ' ';
    $('btnNext').hidden = true;
    $('streakLine').textContent = 'Streak: ' + s.streak + (s.streak ? ' 🔥' : '');
  }
  function start() {
    var scope = $('scope').value, mode = $('mode').value, entries = buildEntries(setsFor(scope));
    state = { scope: scope, mode: mode, entries: entries, streak: 0, recent: [], pair: null, answered: false };
    $('over').hidden = true; $('game').hidden = false;
    showBest(); newRound();
    if ($('game').scrollIntoView) $('game').scrollIntoView({ block: 'nearest' });
  }
  function choose(idx) {
    var s = state; if (!s || s.answered || !s.pair) return;
    s.answered = true;
    var a = s.pair[0], b = s.pair[1], winner = a.pct > b.pct ? 0 : 1, correct = idx === winner;
    fillCard('A', a, true); fillCard('B', b, true);
    ['cardA', 'cardB'].forEach(function (id, i) {
      $(id).disabled = true;
      $(id).className = 'usage-card ' + (i === winner ? 'right' : (i === idx ? 'wrong' : 'dim'));
    });
    var w = s.pair[winner], l = s.pair[1 - winner];
    var line = w.mon[0] + ' (' + w.set.label + ') had ' + w.pct.toFixed(1) + '% vs ' + l.pct.toFixed(1) + '% for ' + l.mon[0] + ' (' + l.set.label + ').';
    if (correct) {
      s.streak++;
      $('message').textContent = '✅ Correct — ' + line;
      $('streakLine').textContent = 'Streak: ' + s.streak + ' 🔥';
      $('btnNext').textContent = 'Next →';
    } else {
      $('message').textContent = '❌ ' + line;
      $('btnNext').textContent = 'See results →';
    }
    s.lastCorrect = correct;
    $('btnNext').hidden = false; $('btnNext').focus();
  }
  function next() {
    var s = state; if (!s || !s.answered || $('btnNext').hidden) return;
    if (s.lastCorrect) newRound(); else gameOver();
  }
  function gameOver() {
    var s = state; if (!s) return;
    var b = load(BEST_KEY) || {}, prev = b[s.mode] || 0, record = s.streak > prev;
    if (record) { b[s.mode] = s.streak; save(BEST_KEY, b); }
    $('game').hidden = true; $('over').hidden = false;
    $('finalStreak').textContent = String(s.streak);
    $('overNote').textContent = record && s.streak > 0 ? 'New best streak for ' + s.mode + ' mode!' : 'Best streak in ' + s.mode + ' mode: ' + Math.max(prev, s.streak) + '.';
    var scopeLabel = $('scope').options[$('scope').selectedIndex].text;
    s.share = 'Pokémon Usage Showdown (' + (s.mode === 'hard' ? 'Hard' : 'Regular') + ')\n' + scopeLabel + '\nStreak: ' + s.streak + (s.streak ? ' 🔥' : '');
    $('shareText').textContent = s.share;
    showBest();
  }

  function init() {
    if (!SETS.length) { var l = document.querySelector('.lede'); if (l) l.textContent = 'Usage data failed to load.'; return; }
    buildScopeMenu(); showBest();
    $('btnStart').addEventListener('click', start);
    $('btnAgain').addEventListener('click', start);
    $('cardA').addEventListener('click', function () { choose(0); });
    $('cardB').addEventListener('click', function () { choose(1); });
    $('btnNext').addEventListener('click', next);
    $('shareBtn').addEventListener('click', function () {
      var btn = $('shareBtn'), text = (state && state.share) || '';
      function d(ok) { btn.textContent = ok ? 'Copied!' : 'Copy failed — select the text above'; setTimeout(function () { btn.textContent = 'Copy result'; }, 2000); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { d(true); }, function () { d(false); }); else d(false);
    });
    document.addEventListener('keydown', function (e) {
      if (!state || $('game').hidden) return;
      var t = e.target && e.target.tagName; if (t === 'SELECT' || t === 'INPUT' || t === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft' || e.key === '1') choose(0); else if (e.key === 'ArrowRight' || e.key === '2') choose(1);
      else if ((e.key === 'Enter' || e.key === ' ') && !$('btnNext').hidden && document.activeElement !== $('btnNext')) { e.preventDefault(); next(); }
    });
  }
  document.addEventListener('DOMContentLoaded', init);

  window.UsageGame = { SETS: SETS, setsFor: setsFor, buildEntries: buildEntries, pickPair: pickPair, HARD_RANK_WINDOW: HARD_RANK_WINDOW, REGULAR_GAP: REGULAR_GAP, HARD_GAP: HARD_GAP, _state: function () { return state; } };
})();
