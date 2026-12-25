// Archive mode for the daily games: open a game page with ?date=YYYY-MM-DD to play that day's puzzle.
// Archive plays are kept apart from the real daily record: their progress lives in its own localStorage key per puzzle,
// and finished scores go in 'pokeArchive' ({game: {date: score}}), so they never change your streak, Statdle score or percentiles.
(function () {
  'use strict';
  var LAUNCH = { challenge: Date.UTC(2026, 10, 17), sort: Date.UTC(2026, 10, 19), guess: Date.UTC(2026, 11, 1) }; // first puzzle of each game (month is 0-based)
  var KEY = 'pokeArchive';
  var HIST = { challenge: 'pokeDailyHistory', sort: 'pokeSortHistory', guess: 'pokeGuessHistory' };
  var PAGE = { challenge: 'daily.html', sort: 'sort.html', guess: 'dailyguess.html' };
  var NAME = { challenge: 'Daily Challenge', sort: 'Daily Sort', guess: 'Daily Guess' };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function keyOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return keyOf(new Date()); }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  function utcOf(key) { var p = key.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  // A past day on or after the game's first puzzle.
  function validDate(game, key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !LAUNCH[game]) return false;
    var p = key.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2]);
    return keyOf(d) === key && key < today() && utcOf(key) >= LAUNCH[game];
  }
  function playDate(game) {
    var m = /[?&]date=([0-9-]+)/.exec(location.search);
    return m && validDate(game, m[1]) ? m[1] : null;
  }
  function stateKey(game, date) { return 'pokeArchiveState-' + game + '-' + date; }
  function scores() { var s = load(KEY) || {}; return { challenge: s.challenge || {}, sort: s.sort || {}, guess: s.guess || {} }; }
  function recordScore(game, date, score) {
    var s = scores();
    if (s[game][date] === undefined) { s[game][date] = score; save(KEY, s); }
    if (window.Account) window.Account.push();
  }
  // Prepares the page: banner, no streak stats / countdown / Statdle strip, links back.
  function setup(game, date) {
    document.body.classList.add('archive-mode');
    var h = load(HIST[game]) || {}, label = document.getElementById('dayLabel');
    var b = document.createElement('p'); b.className = 'archive-banner';
    b.appendChild(document.createTextNode('📅 Archive puzzle from ' + date + '. It doesn’t count toward your streak, Statdle score or percentiles.' +
      (typeof h[date] === 'number' ? ' (You scored ' + h[date] + ' on the day.) ' : ' ')));
    var a = document.createElement('a'); a.href = 'archive.html'; a.textContent = '← Back to the archive'; b.appendChild(a);
    if (label && label.parentNode) label.parentNode.insertBefore(b, label);
    var stats = document.querySelector('dl.history'); if (stats) stats.hidden = true;
    var next = document.querySelector('.next-puzzle');
    if (next) {
      next.textContent = '';
      var back = document.createElement('a'); back.href = 'archive.html'; back.textContent = 'Back to the archive';
      var td = document.createElement('a'); td.href = PAGE[game]; td.textContent = 'Play today’s puzzle';
      next.appendChild(back); next.appendChild(document.createTextNode(' · ')); next.appendChild(td);
    }
  }
  window.ArchiveMode = { playDate: playDate, validDate: validDate, stateKey: stateKey, scores: scores, recordScore: recordScore, setup: setup,
    LAUNCH: LAUNCH, PAGE: PAGE, NAME: NAME, KEY: KEY, HIST: HIST, keyOf: keyOf, today: today };
})();
