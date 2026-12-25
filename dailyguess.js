// Daily Guess: one mystery Pokémon a day. Clues appear one at a time (6 base stats, then types, then abilities);
// every wrong guess or skip reveals the next one. Everyone gets the same Pokémon for a given local date.
// Requires data.js, types.js, ability-data.js and pokecore.js.
(function () {
  'use strict';
  var $ = PokeCore.$, POOL = PokeCore.POOL;
  var LAUNCH = Date.UTC(2026, 11, 1); // puzzle #1
  var SAVE_KEY = 'pokeGuess', HIST_KEY = 'pokeGuessHistory';
  var STAT_NAMES = ['HP', 'Attack', 'Defense', 'Sp. Atk', 'Sp. Def', 'Speed'];
  var BAR_IDS = ['HealthBar', 'AttackBar', 'DefenseBar', 'SpecialAttackBar', 'SDFBar', 'SPDBar'];
  var TYPE_COLOR = { Normal: '#a8a77a', Fire: '#ee8130', Water: '#6390f0', Electric: '#f7d02c', Grass: '#7ac74c', Ice: '#96d9d6', Fighting: '#c22e28',
    Poison: '#a33ea1', Ground: '#e2bf65', Flying: '#a98ff3', Psychic: '#f95587', Bug: '#a6b91a', Rock: '#b6a136', Ghost: '#735797',
    Dragon: '#6f35fc', Dark: '#705746', Steel: '#b7b7ce', Fairy: '#d685ad', Stellar: '#40b5a5' };

  // ---- Seeded randomness ---------------------------------------------------
  function hash(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dayNumber(key) { var p = key.split('-'); return Math.round((Date.UTC(+p[0], +p[1] - 1, +p[2]) - LAUNCH) / 86400000) + 1; }
  function previousKey(key) { var p = key.split('-'); return dateKey(new Date(+p[0], +p[1] - 1, +p[2] - 1)); }

  // ---- Puzzle --------------------------------------------------------------
  function abilitiesOf(p) { return POKEMON_ABILITIES[p.name] || [[], []]; }
  function sig(p) { return p.stats.join('/') + '|' + (p.types || []).join('/') + '|' + abilitiesOf(p).map(function (x) { return x.join(','); }).join('|'); }
  // Megas and Primals can't be the mystery Pokémon (they'd be unfair to guess from base stats); everything else can.
  var ANSWERS = POOL.filter(function (p) { return !/^(Mega|Primal) /.test(p.name); });
  function makePuzzle(key) {
    var rand = mulberry32(hash('pokeguess-daily-' + key));
    return ANSWERS[Math.floor(rand() * ANSWERS.length)];
  }
  // Clue list for a Pokémon: six stats, each type, each regular ability, then the hidden ability.
  function buildClues(p) {
    var clues = [], i, ab = abilitiesOf(p);
    for (i = 0; i < 6; i++) clues.push({ kind: 'stat', i: i });
    (p.types || []).forEach(function (t, k) { clues.push({ kind: 'type', i: k, value: t }); });
    ab[0].forEach(function (a, k) { clues.push({ kind: 'ability', i: k, value: a, hidden: false }); });
    ab[1].forEach(function (a) { clues.push({ kind: 'ability', i: ab[0].length, value: a, hidden: true }); });
    return clues;
  }
  // Solving on clue 1 is worth 100, on the very last clue 10, and not solving at all 0.
  function scoreFor(solvedAt, total) { return solvedAt ? Math.round(100 - 90 * (solvedAt - 1) / (total - 1)) : 0; }
  function sameAnswer(a, b) { return a === b || sig(a) === sig(b); } // identical stats, types and abilities count as the same

  // ---- Storage -------------------------------------------------------------
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  function average(l) { return l.reduce(function (a, b) { return a + b; }, 0) / l.length; }

  // ---- State ---------------------------------------------------------------
  var AR = window.ArchiveMode ? window.ArchiveMode.playDate('guess') : null; // set when playing a past day from the archive
  var today = AR || dateKey(), secret = makePuzzle(today), clues = buildClues(secret), N = clues.length;
  var steps = []; // one entry per guess/skip: { name } for a guess, { skip: true } for a skip; { name, ok: true } for the winning guess
  var STATE_KEY = AR ? window.ArchiveMode.stateKey('guess', AR) : SAVE_KEY;
  var saved = load(STATE_KEY);
  if (saved && saved.date === today && Array.isArray(saved.steps)) steps = saved.steps.slice(0, N);
  function solved() { return steps.length > 0 && steps[steps.length - 1].ok === true; }
  function over() { return solved() || steps.length >= N; }
  function persist() { save(STATE_KEY, { date: today, steps: steps });  if (window.Account && !AR) window.Account.push(); }
  function shown() { return over() ? N : steps.length + 1; } // how many clues are visible right now

  // ---- Rendering -----------------------------------------------------------
  function chip(text, color) {
    var s = document.createElement('span'); s.className = 'clue-chip'; s.textContent = text;
    if (color) { s.style.background = color; s.style.color = '#fff'; s.style.borderColor = 'transparent'; }
    return s;
  }
  function render() {
    var n = shown(), i;
    // stats
    for (i = 0; i < 6; i++) {
      var on = i < n, v = secret.stats[i], bar = $('bar-' + i);
      bar.style.visibility = on ? 'visible' : 'hidden';
      bar.style.width = on ? (v * 50 / 200) + '%' : '';
      bar.style.setProperty('--pct', on ? (v / 255 * 100) + '%' : '0%');
      bar.firstElementChild.textContent = on ? STAT_NAMES[i] + ': ' + v : ' ';
      $('row-' + i).setAttribute('data-value', on ? v : '?');
    }
    $('bst').textContent = 'Base stat total: ' + secret.total;
    var tc = $('typeChips'), ac = $('abilityChips');
    tc.textContent = ''; ac.textContent = '';
    var typeCount = (secret.types || []).length, abilityCount = clues.filter(function (c) { return c.kind === 'ability'; }).length;
    var shownTypes = 0, shownAbilities = 0;
    clues.forEach(function (c, k) {
      if (k >= n) return;
      if (c.kind === 'type') { tc.appendChild(chip(c.value, TYPE_COLOR[c.value])); shownTypes++; }
      if (c.kind === 'ability') { ac.appendChild(chip(c.value + (c.hidden ? ' (Hidden)' : ''))); shownAbilities++; }
    });
    for (i = shownTypes; i < typeCount; i++) tc.appendChild(chip('?'));
    for (i = shownAbilities; i < abilityCount; i++) ac.appendChild(chip('?'));
    if (!typeCount) tc.appendChild(chip('?'));
    $('clueCount').textContent = over() ? '' : 'Clue ' + n + ' of ' + N + ' — ' + describeClue(clues[n - 1]);
    // wrong guesses
    var gl = $('guessList'); gl.textContent = '';
    steps.forEach(function (s) {
      var c = document.createElement('span');
      c.className = 'chip ' + (s.ok ? 'good' : 'bad');
      c.textContent = s.skip ? 'skipped' : s.name;
      gl.appendChild(c); gl.appendChild(document.createTextNode(' '));
    });
  }
  function describeClue(c) {
    if (c.kind === 'stat') return 'base ' + STAT_NAMES[c.i];
    if (c.kind === 'type') return c.i === 0 ? 'first type' : 'second type';
    return c.hidden ? 'hidden ability' : 'ability';
  }
  function setMessage(t, kind) { var m = $('message'); m.textContent = t; m.className = 'feedback-line ' + (kind || ''); }

  // ---- Final ---------------------------------------------------------------
  function finalScore() { return scoreFor(solved() ? steps.length : 0, N); }
  function shareText() {
    var cells = [];
    for (var k = 0; k < N; k++) cells.push(k < steps.length ? (steps[k].ok ? '🟩' : '⬛') : '⬜');
    return 'Pokémon Daily Guess #' + dayNumber(today) + ' (' + today + (AR ? ', archive' : '') + ')\n' + finalScore() + '/100  ' + (solved() ? 'clue ' + steps.length + ' of ' + N : 'not solved') + '\n' + cells.join('') + '\n' +
      location.href.split('?')[0].replace(/[^/]*$/, 'dailyguess.html');
  }
  var timer = null;
  function tick() {
    if (dateKey() !== today) { location.reload(); return; }
    var now = new Date(), next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    var s = Math.max(0, Math.floor((next - now) / 1000));
    $('countdown').textContent = pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s % 3600 / 60)) + ':' + pad(s % 60);
    if (!timer) timer = setInterval(tick, 1000);
  }
  function showFinal() {
    render();
    $('controls').hidden = true;
    $('final').hidden = false;
    var s = finalScore();
    $('score').textContent = s;
    $('verdict').textContent = solved() ? 'It was ' + secret.name + '! Solved with clue ' + steps.length + ' of ' + N + '.' : 'Out of clues — it was ' + secret.name + '.';
    setMessage(' ');
    var h = load(HIST_KEY) || {};
    if (AR) window.ArchiveMode.recordScore('guess', today, s);
    else if (h[today] === undefined) { h[today] = s; save(HIST_KEY, h); }
    var keys = Object.keys(h).sort(), scores = keys.map(function (k) { return h[k]; });
    var streak = 0, k = h[today] !== undefined ? today : previousKey(today);
    while (h[k] !== undefined) { streak++; k = previousKey(k); }
    $('statPlayed').textContent = keys.length;
    $('statAvg').textContent = Math.round(average(scores));
    $('statBest').textContent = Math.max.apply(null, scores);
    $('statStreak').textContent = streak;
    $('shareText').textContent = shareText();
    if (AR) return;
    tick();
    if (window.Statdle) window.Statdle.refresh();
    if (window.Percentile) window.Percentile.refresh();
    if (window.Account) window.Account.push();
  }
  function copyShare() {
    var btn = $('shareBtn');
    function d(ok) { btn.textContent = ok ? 'Copied!' : 'Copy failed — select the text below'; setTimeout(function () { btn.textContent = 'Copy result'; }, 2000); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(shareText()).then(function () { d(true); }, function () { d(false); });
    else d(false);
  }

  // ---- Actions -------------------------------------------------------------
  function guess(typed) {
    if (over()) return;
    typed = (typed || '').trim();
    if (!typed) return;
    var hits = PokeCore.findMatches(typed);
    $('answer').value = '';
    if (!hits.length) { setMessage('Not a Pokémon I know — check your spelling.', 'bad'); return; }
    var g = hits[0];
    hits.forEach(function (h) { if (sameAnswer(POOL[h], secret)) g = h; });
    if (steps.some(function (s) { return s.name === POOL[g].name; })) { setMessage('You already tried ' + POOL[g].name + '.', 'info'); return; }
    if (sameAnswer(POOL[g], secret)) { steps.push({ name: POOL[g].name, ok: true }); persist(); showFinal(); return; }
    steps.push({ name: POOL[g].name });
    persist();
    if (over()) { showFinal(); return; }
    setMessage('Not ' + POOL[g].name + ' — here’s another clue.', 'bad');
    render();
  }
  function skip() {
    if (over()) return;
    steps.push({ skip: true });
    persist();
    if (over()) { showFinal(); return; }
    setMessage('New clue revealed.', 'info');
    render();
  }

  $('btnGo').addEventListener('click', function () { guess($('answer').value); });
  $('btnSkip').addEventListener('click', skip);
  $('answer').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); guess($('answer').value); } });
  $('shareBtn').addEventListener('click', copyShare);
  $('dayLabel').textContent = 'Daily Guess #' + dayNumber(today) + ' · ' + today;
  if (AR) window.ArchiveMode.setup('guess', AR);
  if (over()) showFinal(); else { render(); $('answer').focus(); }

  window.DailyGuess = { makePuzzle: makePuzzle, buildClues: buildClues, scoreFor: scoreFor, dateKey: dateKey, dayNumber: dayNumber,
    _secret: function () { return secret; }, _steps: function () { return steps.slice(); }, _clues: function () { return clues; } };
})();
