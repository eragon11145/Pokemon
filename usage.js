// Usage Showdown: higher-or-lower on VGC usage. Data: usage-data.js (built by tools/build-usage.mjs from vgchistory.com).
// A Pokemon's usage = teams that included it / logged teams in that format or event.
(function () {
  'use strict';
  var SETS = window.USAGE_SETS || [];
  var BEST_KEY = 'pokeUsageBest';
  var HARD_RANK_WINDOW = 5;   // hard mode: the two Pokemon are at most this many usage ranks apart
  var MIX_SWITCH = 5;         // in the mixed scopes, move to another format/event after this many correct answers in a row
  var RECENT = 8;             // don't bring back a Pokemon seen in the last few rounds

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  function pick(list, rand) { return list[Math.floor((rand || Math.random)() * list.length)]; }
  var pct = function (set, mon) { return 100 * mon[1] / set.teams; };

  // ---- Pair selection (pure, so it can be tested) -------------------------------------------------------------
  // set.mons is sorted by usage, highest first. Ties are never asked about.
  function pickLeft(set, recent, rand) {
    var pool = set.mons.filter(function (m) { return recent.indexOf(m[0]) === -1; });
    return pick(pool.length ? pool : set.mons, rand);
  }
  function pickRight(set, left, mode, recent, rand) {
    var li = set.mons.indexOf(left), all = [];
    set.mons.forEach(function (m, i) { if (m !== left && m[1] !== left[1]) all.push({ m: m, d: Math.abs(i - li) }); });
    if (!all.length) return null;
    var cands = all;
    if (mode === 'hard') {
      cands = all.filter(function (c) { return c.d <= HARD_RANK_WINDOW; });
      if (!cands.length) cands = all.slice().sort(function (a, b) { return a.d - b.d; }).slice(0, 4); // a long run of ties: take the nearest ranks that differ
    }
    var fresh = cands.filter(function (c) { return recent.indexOf(c.m[0]) === -1; });
    return pick((fresh.length ? fresh : cands), rand).m;
  }
  function chooseSet(scope, rand) {
    var pool = SETS.filter(function (s) {
      return scope === 'mix' || (scope === 'mix-format' && s.kind === 'format') || (scope === 'mix-event' && s.kind === 'event') || s.id === scope;
    });
    return pick(pool, rand);
  }

  // ---- Display ------------------------------------------------------------------------------------------------
  function setContext(set) {
    if (set.kind === 'format') return set.label + ' (' + set.game + ') · ' + set.teams.toLocaleString() + ' logged teams from ' + set.events + ' events';
    return set.label + ' · ' + set.format + ' · ' + set.teams.toLocaleString() + ' of ' + set.players.toLocaleString() + ' players’ teams logged';
  }
  function fillCard(side, set, mon, hidden) {
    $('name' + side).textContent = mon[0];
    var types = $('types' + side); types.textContent = '';
    (mon[2] ? mon[2].split('/') : []).forEach(function (t) { types.appendChild(el('span', 'chip', t)); });
    $('pct' + side).textContent = hidden ? '?' : pct(set, mon).toFixed(1) + '%';
    $('sub' + side).textContent = hidden ? 'usage hidden' : mon[1].toLocaleString() + ' of ' + set.teams.toLocaleString() + ' teams';
  }
  function buildScopeMenu() {
    var sel = $('scope'); sel.textContent = '';
    function opt(parent, value, text) { var o = el('option', '', text); o.value = value; parent.appendChild(o); }
    var mixes = el('optgroup'); mixes.label = 'Mixed';
    opt(mixes, 'mix', 'Everything (formats & events)'); opt(mixes, 'mix-format', 'All formats'); opt(mixes, 'mix-event', 'All single events');
    sel.appendChild(mixes);
    var fg = el('optgroup'); fg.label = 'Whole formats';
    SETS.filter(function (s) { return s.kind === 'format'; }).forEach(function (s) { opt(fg, s.id, s.label + ' (' + s.game + ')'); });
    sel.appendChild(fg);
    var eg = el('optgroup'); eg.label = 'Single events';
    SETS.filter(function (s) { return s.kind === 'event'; }).sort(function (a, b) { return b.year - a.year || a.label.localeCompare(b.label); })
      .forEach(function (s) { opt(eg, s.id, s.label + ' (' + s.format + ')'); });
    sel.appendChild(eg);
  }

  // ---- Game state -------------------------------------------------------------------------------------------------
  var state = null;
  function bests() { var b = load(BEST_KEY) || {}; return { regular: b.regular || 0, hard: b.hard || 0 }; }
  function showBest() {
    var b = bests();
    $('bestLine').textContent = 'Best streak — Regular: ' + b.regular + ' · Hard: ' + b.hard;
  }
  function newRound(carry) {
    var s = state, set = s.set, left = carry;
    if (!left) left = pickLeft(set, s.recent);
    var right = pickRight(set, left, s.mode, s.recent);
    if (!right) { left = pickLeft(set, []); right = pickRight(set, left, s.mode, []); }
    s.left = left; s.right = right; s.answered = false;
    s.recent.push(left[0], right[0]); while (s.recent.length > RECENT) s.recent.shift();
    fillCard('A', set, left, false); fillCard('B', set, right, true);
    $('cardA').className = 'usage-card'; $('cardB').className = 'usage-card';
    $('context').textContent = setContext(set);
    $('question').textContent = 'Did ' + right[0] + ' have higher or lower usage than ' + left[0] + '?';
    $('message').textContent = ' ';
    $('guessControls').hidden = false; $('btnNext').hidden = true;
    $('streakLine').textContent = 'Streak: ' + s.streak + (s.streak ? ' 🔥' : '');
    var scrollTarget = $('game'); if (scrollTarget && scrollTarget.scrollIntoView && s.streak === 0) scrollTarget.scrollIntoView({ block: 'nearest' });
  }
  function start() {
    var scope = $('scope').value, mode = $('mode').value;
    state = { scope: scope, mode: mode, set: chooseSet(scope), streak: 0, sinceSwitch: 0, recent: [], left: null, right: null, answered: false };
    $('over').hidden = true; $('game').hidden = false;
    showBest(); newRound(null);
  }
  function answer(guessHigher) {
    var s = state; if (!s || s.answered) return;
    s.answered = true;
    var l = s.left[1], r = s.right[1], correct = guessHigher ? r > l : r < l;
    fillCard('B', s.set, s.right, false);
    $('cardB').className = 'usage-card ' + (correct ? 'right' : 'wrong');
    $('guessControls').hidden = true;
    var rel = r > l ? 'more' : 'less';
    if (correct) {
      s.streak++; s.sinceSwitch++;
      $('message').textContent = '✅ Correct — ' + s.right[0] + ' had ' + rel + ' usage (' + pct(s.set, s.right).toFixed(1) + '% vs ' + pct(s.set, s.left).toFixed(1) + '%).';
      $('streakLine').textContent = 'Streak: ' + s.streak + ' 🔥';
      $('btnNext').hidden = false; $('btnNext').focus();
    } else {
      $('message').textContent = '❌ ' + s.right[0] + ' had ' + rel + ' usage (' + pct(s.set, s.right).toFixed(1) + '% vs ' + pct(s.set, s.left).toFixed(1) + '%).';
      setTimeout(gameOver, 1400);
    }
  }
  function next() {
    var s = state; if (!s || !s.answered || $('btnNext').hidden) return;
    var mixed = /^mix/.test(s.scope);
    if (mixed && s.sinceSwitch >= MIX_SWITCH) {
      s.sinceSwitch = 0; s.set = chooseSet(s.scope); s.recent = [];
      newRound(null);
      $('message').textContent = '➡️ New format: ' + s.set.label;
    } else newRound(s.right);
  }
  function gameOver() {
    var s = state; if (!s) return;
    var b = load(BEST_KEY) || {}; var prev = b[s.mode] || 0, record = s.streak > prev;
    if (record) { b[s.mode] = s.streak; save(BEST_KEY, b); }
    $('game').hidden = true; $('over').hidden = false;
    $('finalStreak').textContent = String(s.streak);
    $('overNote').textContent = record && s.streak > 0 ? 'New best streak for ' + s.mode + ' mode!' : 'Best streak in ' + s.mode + ' mode: ' + Math.max(prev, s.streak) + '.';
    var scopeLabel = /^mix/.test(s.scope) ? $('scope').options[$('scope').selectedIndex].text : s.set.label;
    s.share = 'Pokémon Usage Showdown (' + (s.mode === 'hard' ? 'Hard' : 'Regular') + ')\n' + scopeLabel + '\nStreak: ' + s.streak + (s.streak ? ' 🔥' : '');
    $('shareText').textContent = s.share;
    showBest();
  }

  function init() {
    if (!SETS.length) { var l = document.querySelector('.lede'); if (l) l.textContent = 'Usage data failed to load.'; return; }
    buildScopeMenu(); showBest();
    $('btnStart').addEventListener('click', start);
    $('btnAgain').addEventListener('click', start);
    $('btnHigher').addEventListener('click', function () { answer(true); });
    $('btnLower').addEventListener('click', function () { answer(false); });
    $('btnNext').addEventListener('click', next);
    $('shareBtn').addEventListener('click', function () {
      var btn = $('shareBtn'), text = (state && state.share) || '';
      function d(ok) { btn.textContent = ok ? 'Copied!' : 'Copy failed — select the text above'; setTimeout(function () { btn.textContent = 'Copy result'; }, 2000); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { d(true); }, function () { d(false); }); else d(false);
    });
    document.addEventListener('keydown', function (e) {
      if (!state || $('game').hidden) return;
      var t = e.target && e.target.tagName; if (t === 'SELECT' || t === 'INPUT' || t === 'TEXTAREA') return;
      if (e.key === 'ArrowUp' || e.key === 'h') answer(true); else if (e.key === 'ArrowDown' || e.key === 'l') answer(false);
      else if ((e.key === 'Enter' || e.key === ' ') && !$('btnNext').hidden && document.activeElement !== $('btnNext')) { e.preventDefault(); next(); }
    });
  }
  document.addEventListener('DOMContentLoaded', init);

  window.UsageGame = { SETS: SETS, pickLeft: pickLeft, pickRight: pickRight, chooseSet: chooseSet, HARD_RANK_WINDOW: HARD_RANK_WINDOW, _state: function () { return state; } };
})();
