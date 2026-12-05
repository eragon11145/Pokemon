// Pokémon Trivia page. Requires data.js, types.js, pokecore.js, trivia-data.js and trivia-engine.js.
(function () {
  'use strict';
  var $ = PokeCore.$, POOL = PokeCore.POOL;
  var engine = TriviaEngine.create({ pool: POOL, data: TRIVIA_DATA });
  var q = null, over = true, guessed = [], hintsUsed = 0, recent = [];
  var stats = { played: 0, correct: 0, streak: 0, best: 0 };
  var KIND_LABEL = { name: 'Name a Pokémon', combo: 'Ability + move combo', super: 'Highest / lowest' };

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function say(text, kind) { var m = $('message'); m.textContent = text; m.className = kind || ''; }
  function renderStats() {
    $('statLine').textContent = stats.played ? 'Correct: ' + stats.correct + ' / ' + stats.played + ' · Streak: ' + stats.streak + ' (best ' + stats.best + ')' : ' ';
  }

  function newQuestion() {
    var opts = { difficulty: $('difficulty').value, kind: $('kind').value, scope: $('scope').value, megas: $('megas').checked, avoid: recent };
    q = engine.generate(opts);
    if (!q) { say('Could not build a question with those settings — try different options.', 'bad'); return; }
    recent.push(q.seed); if (recent.length > 15) recent.shift();
    over = false; guessed = []; hintsUsed = 0;
    $('card').hidden = false;
    $('kindLabel').textContent = (KIND_LABEL[q.kind] || 'Trivia') + ' · ' + q.difficulty + (q.scope === 'gen9' ? ' · Gen 9' : ' · National Dex');
    $('question').textContent = q.text;
    $('hintLine').textContent = ' ';
    $('checks').textContent = '';
    $('reveal').hidden = true;
    say(' ');
    $('answer').value = '';
    $('answer').focus();
  }

  function renderChecks(guessIdx) {
    var ex = engine.explain(q, guessIdx);
    var li = el('li', 'check-row');
    li.appendChild(el('strong', '', POOL[guessIdx].name + ':'));
    ex.rows.forEach(function (r) { li.appendChild(el('span', 'check-chip ' + (r.ok ? 'ok' : 'no'), (r.ok ? '✓ ' : '✗ ') + r.label)); });
    if (ex.extra) li.appendChild(el('span', 'check-extra', ex.extra));
    $('checks').insertBefore(li, $('checks').firstChild);
  }

  function reveal(won) {
    over = true;
    stats.played++;
    if (won) { stats.correct++; stats.streak++; stats.best = Math.max(stats.best, stats.streak); } else stats.streak = 0;
    renderStats();
    $('reveal').hidden = false;
    $('revealTitle').textContent = q.answers.length === 1 ? 'The answer' : 'All ' + q.answers.length + ' answers';
    var list = $('answerCards');
    list.textContent = '';
    q.answers.slice(0, 60).forEach(function (i) {
      var c = engine.card(i), li = el('li', 'answer-card');
      li.appendChild(el('strong', '', c.name));
      li.appendChild(el('span', 'mini', c.types.join(' / ') + ' · BST ' + c.bst + ' · Gen ' + c.gen));
      li.appendChild(el('span', 'mini', 'Abilities: ' + (c.abilities.concat(c.hidden.map(function (h) { return h + ' (HA)'; })).join(', ') || '—')));
      list.appendChild(li);
    });
    if (q.answers.length > 60) list.appendChild(el('li', 'answer-card', '…and ' + (q.answers.length - 60) + ' more'));
    $('btnNew').focus();
  }

  function guess(typed) {
    typed = (typed || '').trim();
    if (!typed) return;
    if (!q) { say('Hit New Question to start!', 'info'); return; }
    if (over) { say('Question finished — hit New Question for another.', 'info'); return; }
    var hits = PokeCore.findMatches(typed);
    $('answer').value = '';
    if (!hits.length) { say('Not a Pokémon I know — check your spelling.', 'bad'); return; }
    var i = hits[0];
    if (q.answers.indexOf(i) === -1 && hits.length > 1) { // ambiguous alias (e.g. Nidoran): accept whichever is right
      var good = hits.filter(function (h) { return q.answers.indexOf(h) !== -1; })[0];
      if (good !== undefined) i = good;
    }
    if (guessed.indexOf(i) !== -1) { say('You already tried ' + POOL[i].name + '.', 'info'); return; }
    if (!engine.mons[i]) { say(POOL[i].name + ' has no data here, try another.', 'bad'); return; }
    if (!q.megas && engine.mons[i].mega) { say('Megas & Primals are turned off for this question (see the checkbox above).', 'info'); return; }
    guessed.push(i);
    if (q.answers.indexOf(i) !== -1) {
      say('Correct! ' + POOL[i].name + ' works.' + (guessed.length === 1 ? ' First try!' : ''), 'good');
      renderChecks(i);
      reveal(true);
    } else {
      say('Not quite — here is what ' + POOL[i].name + ' gets right and wrong:', 'bad');
      renderChecks(i);
    }
  }

  function hint() {
    if (!q || over) return;
    hintsUsed = Math.min(q.hints.length, hintsUsed + 1);
    $('hintLine').textContent = 'Hint ' + hintsUsed + ': ' + q.hints[hintsUsed - 1];
  }
  function giveUp() { if (!q || over) return; say('Here you go:', 'info'); reveal(false); }

  $('btnNew').addEventListener('click', newQuestion);
  $('btnGo').addEventListener('click', function () { guess($('answer').value); });
  $('btnHint').addEventListener('click', hint);
  $('btnAnswer').addEventListener('click', giveUp);
  $('answer').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); guess($('answer').value); } });
  ['difficulty', 'kind', 'scope', 'megas'].forEach(function (id) { $(id).addEventListener('change', function () { if (q) newQuestion(); }); });

  window.PokeTrivia = { engine: engine, newQuestion: newQuestion, guess: guess, _q: function () { return q; } };
})();
