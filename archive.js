// Archive page: one row per past day, one cell per daily game.
(function () {
  'use strict';
  var AM = window.ArchiveMode, GAMES = ['challenge', 'sort', 'guess'];
  var HIST = AM.HIST, LABEL = { challenge: 'Daily Challenge', sort: 'Daily Sort', guess: 'Daily Guess' };
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function tierClass(p) { return p >= 100 ? 't-perfect' : p >= 90 ? 't-great' : p >= 70 ? 't-good' : p >= 40 ? 't-meh' : 't-bad'; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function started(g, date) { return localStorage.getItem(AM.stateKey(g, date)) !== null; }

  function cell(g, date, hist, arch) {
    var td = el('td');
    if (Date.UTC.apply(null, date.split('-').map(function (v, i) { return i === 1 ? v - 1 : +v; })) < AM.LAUNCH[g]) { td.className = 'none'; td.textContent = '–'; return td; }
    var link = AM.PAGE[g] + '?date=' + date;
    if (typeof hist[date] === 'number') {
      var a = el('a', 'score day ' + tierClass(hist[date]), String(hist[date])); a.href = link; a.title = LABEL[g] + ' ' + date + ': played on the day'; td.appendChild(a);
    } else if (typeof arch[date] === 'number') {
      var b = el('a', 'score arch ' + tierClass(arch[date]), String(arch[date])); b.href = link; b.title = LABEL[g] + ' ' + date + ': archive play'; td.appendChild(b);
    } else {
      var c = el('a', 'play', started(g, date) ? 'Resume' : 'Play'); c.href = link; td.appendChild(c);
    }
    return td;
  }

  function render() {
    var body = document.getElementById('archiveBody'); if (!body) return;
    body.textContent = '';
    var hist = {}, arch = AM.scores(), earliest = Math.min(AM.LAUNCH.challenge, AM.LAUNCH.sort, AM.LAUNCH.guess);
    GAMES.forEach(function (g) { hist[g] = load(HIST[g]) || {}; });
    var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - 1); // yesterday, local
    var rows = 0, open = 0, total = 0;
    for (; Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) >= earliest; d.setDate(d.getDate() - 1)) {
      var key = AM.keyOf(d), tr = el('tr'), th = el('th', '', key); th.scope = 'row'; tr.appendChild(th);
      GAMES.forEach(function (g) {
        var td = cell(g, key, hist[g], arch[g]); tr.appendChild(td);
        if (td.className !== 'none') { total++; if (!td.querySelector('.score')) open++; }
      });
      body.appendChild(tr); rows++;
    }
    var s = document.getElementById('archiveSummary');
    if (s) s.textContent = rows ? (total - open) + ' of ' + total + ' past puzzles played.' : 'No past puzzles yet. Check back tomorrow!';
  }
  window.ArchiveList = { refresh: render };
  render();
})();
