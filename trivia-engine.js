// Trivia question generator: crosses type, ability, base stats, generation and movepools.
// Works in the browser (global TriviaEngine) and in Node (module.exports) so it can be tested without a page.
//
//   var engine = TriviaEngine.create({ pool: [{name, gen, stats[6], types[], isForm}], data: TRIVIA_DATA });
//   var q = engine.generate({ scope: 'all'|'gen9', megas: false, difficulty: 'easy'|'medium'|'hard',
//                             kind: 'any'|'name'|'super'|'combo', avoid: [poolIndex...] }, rand);
//   q.text, q.answers (pool indexes), q.hints[], q.clauses[]   engine.isAnswer(q, i)   engine.explain(q, i)
//
// Questions are built answer-first: pick a Pokémon, describe it with a few of its properties, then keep the question only
// if the full list of matching Pokémon is the right size and every clause is actually needed (so nothing is redundant).
(function (root) {
  'use strict';

  var STAT_NAMES = ['HP', 'Attack', 'Defense', 'Special Attack', 'Special Defense', 'Speed'];
  var POWER_STEPS = [60, 80, 90, 100, 110, 120, 130, 150];

  var CONFIG = {
    //            clauses   answer-count range            population range for superlatives
    easy:   { pairChance: 0.5, clauses: [1, 2], answers: [6, 40], pop: [25, 400], superClauses: [1, 1] },
    medium: { pairChance: 0.7, clauses: [2, 3], answers: [2, 8], pop: [8, 24], superClauses: [1, 2] },
    hard:   { pairChance: 0.75, clauses: [2, 4], answers: [1, 2], pop: [4, 12], superClauses: [2, 2] }
  };

  function b64decode(s) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function isMega(name) { return /^(Mega|Primal) /.test(name); }

  function create(cfg) {
    var data = cfg.data, pool = cfg.pool;
    var moves = data.moves.map(function (m) { return { name: m[0], type: m[1], cat: m[2], bp: m[3] }; });
    // Signature abilities/moves give the answer away, so they are kept out of questions:
    // anything held by fewer than `min` Pokémon, plus the starter/weather/terrain-setter abilities.
    var GATE = { easy: { min: 3, moveLines: false }, medium: { min: 8, moveLines: true }, hard: { min: 8, moveLines: true } };
    var BLOCKED_ABILITIES = ['Blaze', 'Overgrow', 'Torrent', 'Drought', 'Drizzle', 'Sand Stream', 'Snow Warning', 'Desolate Land', 'Primordial Sea',
      'Delta Stream', 'Orichalcum Pulse', 'Hadron Engine', 'Electric Surge', 'Grassy Surge', 'Psychic Surge', 'Misty Surge'];
    var gate = GATE.medium;
    var moveIndex = {};
    moves.forEach(function (m, i) { moveIndex[m.name] = i; });
    var abilities = data.abilities;

    // ---- Per-Pokémon records -----------------------------------------------
    var mons = pool.map(function (p) {
      var d = data.mon[p.name];
      if (!d) return null;
      var stats = p.stats, bst = stats.reduce(function (a, b) { return a + b; }, 0);
      var reg = d[0], hid = d[1];
      var bitsAll = b64decode(d[2]), bitsG9 = b64decode(d[3]);
      var nG9 = 0; for (var k = 0; k < bitsG9.length; k++) if (bitsG9[k]) nG9++;
      return { name: p.name, gen: p.gen, stats: stats, bst: bst, types: p.types || [], isForm: !!p.isForm, mega: isMega(p.name),
        reg: reg, hid: hid, abil: reg.concat(hid), line: d[4], bits: { all: bitsAll, gen9: bitsG9 }, inGen9: nG9 > 0 };
    });
    function learns(i, scope, m) { var b = mons[i].bits[scope]; return !!(b[m >> 3] >> (m & 7) & 1); }

    // ---- Scopes (which Pokémon are in play) --------------------------------
    var scopes = {};
    function getScope(scope, megas) {
      var key = scope + (megas ? '+m' : '');
      if (scopes[key]) return scopes[key];
      var idx = [];
      mons.forEach(function (m, i) {
        if (!m) return;
        if (!megas && m.mega) return;
        if (scope === 'gen9' && !m.inGen9) return;
        idx.push(i);
      });
      var moveCount = new Array(moves.length).fill(0), abilCount = new Array(abilities.length).fill(0), typeCount = {};
      idx.forEach(function (i) {
        var m = mons[i], bits = m.bits[scope];
        for (var k = 0; k < moves.length; k++) if (bits[k >> 3] >> (k & 7) & 1) moveCount[k]++;
        m.abil.forEach(function (a) { abilCount[a]++; });
      });
      // Is this move/ability found in more than one evolution line? (Signature ones belong to a single line.)
      var moveLine = new Array(moves.length).fill(-1), moveMulti = new Array(moves.length).fill(false);
      var abilLine = new Array(abilities.length).fill(-1), abilMulti = new Array(abilities.length).fill(false);
      idx.forEach(function (i) {
        var m = mons[i], bits = m.bits[scope];
        for (var k = 0; k < moves.length; k++) if (bits[k >> 3] >> (k & 7) & 1) { if (moveLine[k] === -1) moveLine[k] = m.line; else if (moveLine[k] !== m.line) moveMulti[k] = true; }
        m.abil.forEach(function (a) { if (abilLine[a] === -1) abilLine[a] = m.line; else if (abilLine[a] !== m.line) abilMulti[a] = true; });
      });
      var s = { key: key, scope: scope, idx: idx, moveCount: moveCount, abilCount: abilCount, moveMulti: moveMulti, abilMulti: abilMulti, powerLists: {} };
      scopes[key] = s;
      return s;
    }

    // ---- Random helpers ----------------------------------------------------
    function ri(rand, lo, hi) { return lo + Math.floor(rand() * (hi - lo + 1)); }
    function pickW(items, weights, rand) {
      var t = 0, i;
      for (i = 0; i < weights.length; i++) t += weights[i];
      var r = rand() * t;
      for (i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return items[i]; }
      return items[items.length - 1];
    }

    // ---- Clauses -----------------------------------------------------------
    // Each clause: { kind, label (short, for feedback), group, phrase, test(i) }
    // Single types only (an exact dual type like Fire/Flying narrows things down too much); "pure" mono-types are still allowed.
    function typeClause(seed, rand) {
      var t = seed.types, ty;
      if (t.length === 1 && rand() < 0.2) {
        return { kind: 'type', group: 'type', label: 'pure ' + t[0] + ' type', noun: 'pure ' + t[0] + '-type', test: function (i) {
          var x = mons[i].types; return x.length === 1 && x[0] === t[0];
        } };
      }
      ty = t[Math.floor(rand() * t.length)];
      return { kind: 'type', group: 'type', label: ty + ' type', noun: ty + '-type', test: function (i) { return mons[i].types.indexOf(ty) !== -1; } };
    }
    function moveClause(seed, si, sc, rand) {
      var list = [], w = [], i, bits = seed.bits[sc.scope];
      for (i = 0; i < moves.length; i++) {
        if (!(bits[i >> 3] >> (i & 7) & 1)) continue;
        var n = sc.moveCount[i];
        if (n < gate.min || n > sc.idx.length * 0.5) continue; // skip rare moves and things almost everyone learns
        if (gate.moveLines && !sc.moveMulti[i]) continue;     // skip moves only one evolution line can learn
        list.push(i); w.push(1 / Math.pow(n, 0.9));
      }
      if (!list.length) return null;
      var m = pickW(list, w, rand), scope = sc.scope;
      return { kind: 'move', group: 'that', label: 'learns ' + moves[m].name, verb: 'learns', obj: moves[m].name, phrase: 'learns ' + moves[m].name, test: function (j) { return learns(j, scope, m); } };
    }
    function abilityClause(seed, rand) {
      var sc = arguments[2];
      var allowed = seed.abil.filter(function (a) { return sc.abilCount[a] >= gate.min && sc.abilMulti[a] && BLOCKED_ABILITIES.indexOf(abilities[a]) === -1; });
      if (!allowed.length) return null;
      var w = allowed.map(function (a) { return 1 / Math.pow(Math.max(1, sc.abilCount[a]), 0.7); });
      var a = pickW(allowed, w, rand);
      var isHidden = seed.hid.indexOf(a) !== -1 && seed.reg.indexOf(a) === -1;
      var name = abilities[a];
      if (isHidden && rand() < 0.5) {
        return { kind: 'ability', group: 'whose', label: 'Hidden Ability ' + name, phrase: 'whose Hidden Ability is ' + name, test: function (j) { return mons[j].hid.indexOf(a) !== -1; } };
      }
      return { kind: 'ability', group: 'that', label: 'can have ' + name, verb: 'can have', obj: 'the ability ' + name, phrase: 'can have the ability ' + name, test: function (j) { return mons[j].abil.indexOf(a) !== -1; } };
    }
    function bstClause(seed, rand) {
      var b = seed.bst, up = rand() < 0.5, n;
      if (up) { n = Math.ceil(b / 10) * 10 + 10 * ri(rand, 0, 2); return { kind: 'bst', group: 'with', label: 'BST ≤ ' + n, phrase: 'a base stat total of at most ' + n, test: function (j) { return mons[j].bst <= n; } }; }
      n = Math.floor(b / 10) * 10 - 10 * ri(rand, 0, 2);
      return { kind: 'bst', group: 'with', label: 'BST ≥ ' + n, phrase: 'a base stat total of at least ' + n, test: function (j) { return mons[j].bst >= n; } };
    }
    function statClause(seed, rand) {
      var s = ri(rand, 0, 5), v = seed.stats[s], up = rand() < 0.5, n;
      var nm = STAT_NAMES[s];
      if (up) { n = Math.ceil(v / 5) * 5 + 5 * ri(rand, 0, 2); return { kind: 'stat' + s, group: 'with', label: nm + ' ≤ ' + n, phrase: 'a base ' + nm + ' of at most ' + n, test: function (j) { return mons[j].stats[s] <= n; } }; }
      n = Math.floor(v / 5) * 5 - 5 * ri(rand, 0, 2);
      return { kind: 'stat' + s, group: 'with', label: nm + ' ≥ ' + n, phrase: 'a base ' + nm + ' of at least ' + n, test: function (j) { return mons[j].stats[s] >= n; } };
    }
    function genClause(seed) {
      var g = seed.gen;
      return { kind: 'gen', group: 'gen', label: 'Gen ' + g, phrase: 'introduced in Generation ' + g, test: function (j) { return mons[j].gen === g; } };
    }
    function powerList(sc, type, bp) {
      var key = type + '|' + bp;
      if (!sc.powerLists[key]) {
        sc.powerLists[key] = [];
        moves.forEach(function (m, i) { if (m.type === type && m.cat !== 'T' && m.bp >= bp) sc.powerLists[key].push(i); });
      }
      return sc.powerLists[key];
    }
    function powerClause(seed, sc, rand) {
      var bits = seed.bits[sc.scope], opts = [], i;
      for (i = 0; i < moves.length; i++) if ((bits[i >> 3] >> (i & 7) & 1) && moves[i].cat !== 'T' && moves[i].bp >= 80) opts.push(i);
      if (!opts.length) return null;
      var m = moves[opts[Math.floor(rand() * opts.length)]], bp = 60;
      POWER_STEPS.forEach(function (s) { if (s <= m.bp) bp = s; });
      var list = powerList(sc, m.type, bp), scope = sc.scope;
      return { kind: 'power', group: 'that', label: 'learns a ' + m.type + ' move with ' + bp + '+ power', verb: 'learns', obj: 'a ' + m.type + '-type move with ' + bp + '+ base power', phrase: 'learns a ' + m.type + '-type move with ' + bp + '+ base power',
        test: function (j) { for (var k = 0; k < list.length; k++) if (learns(j, scope, list[k])) return true; return false; } };
    }

    var BUILDERS = {
      type: function (seed, sc, rand) { return typeClause(seed, rand); },
      move: function (seed, sc, rand) { return moveClause(seed, 0, sc, rand); },
      ability: function (seed, sc, rand) { return abilityClause(seed, rand, sc); },
      bst: function (seed, sc, rand) { return bstClause(seed, rand); },
      stat: function (seed, sc, rand) { return statClause(seed, rand); },
      gen: function (seed) { return genClause(seed); },
      power: function (seed, sc, rand) { return powerClause(seed, sc, rand); }
    };
    var KIND_WEIGHT = { type: 3.5, move: 3.5, ability: 2, bst: 1, stat: 1, gen: 0.3, power: 0.45 };

    function matching(sc, clauses, skip) {
      var out = [];
      sc.idx.forEach(function (i) {
        for (var c = 0; c < clauses.length; c++) if (c !== skip && !clauses[c].test(i)) return;
        out.push(i);
      });
      return out;
    }

    // ---- Wording -----------------------------------------------------------
    function describe(clauses) {
      var type = clauses.filter(function (c) { return c.group === 'type'; })[0];
      var gen = clauses.filter(function (c) { return c.group === 'gen'; })[0];
      var withs = clauses.filter(function (c) { return c.group === 'with'; });
      var whose = clauses.filter(function (c) { return c.group === 'whose'; });
      var thats = clauses.filter(function (c) { return c.group === 'that'; });
      var s = (type ? type.noun + ' ' : '') + 'Pokémon';
      if (gen) s += ' ' + gen.phrase;
      if (withs.length) s += ' with ' + withs.map(function (c) { return c.phrase.replace(/^an? /, function (m) { return m; }); }).join(' and ');
      if (thats.length) {
        // "that learns A and B and can have the ability C": merge repeated verbs
        var parts = [], lastVerb = null;
        thats.slice().sort(function (a, b) { return a.verb < b.verb ? -1 : a.verb > b.verb ? 1 : 0; }).forEach(function (c) {
          if (c.verb === lastVerb) parts[parts.length - 1].objs.push(c.obj); else parts.push({ verb: c.verb, objs: [c.obj] });
          lastVerb = c.verb;
        });
        s += ' that ' + parts.map(function (p) { return p.verb + ' ' + p.objs.join(' and '); }).join(' and ');
      }
      if (whose.length) s += (thats.length ? ' and' : (withs.length || gen ? ',' : '')) + ' ' + whose.map(function (c) { return c.phrase; }).join(' and ');
      return s;
    }
    function article(word) { return /^[aeiouAEIOU]/.test(word) ? 'an' : 'a'; }

    function hintsFor(q, answers) {
      var a = mons[answers[Math.floor(q._rand() * answers.length)]];
      var typeText = a.types.length === 2 ? a.types.join('/') : 'pure ' + a.types[0];
      return [
        'One answer was introduced in Generation ' + a.gen + '.',
        'One answer is ' + typeText + '-type.',
        'One answer starts with “' + a.name.charAt(0) + '”.'
      ];
    }

    // Build a clause list one clause at a time, stopping as soon as the matching set is the right size, so a question that is
    // already narrow enough (say, type + move) never carries extra baggage. Each clause must strictly shrink the set.
    // lo/hi = acceptable size of the matching set. Returns { clauses, set } or null.
    function build(sc, seed, rand, o) {
      var clauses = [], used = {}, cur = sc.idx, pre = o.pre || [];
      for (var p = 0; p < pre.length; p++) { // forced clauses
        if (!pre[p]) return null;
        clauses.push(pre[p]); used[pre[p].kind] = true;
      }
      if (clauses.length) { cur = matching(sc, clauses); if (cur.length < o.lo) return null; }
      while (true) {
        if (clauses.length && cur.length >= o.lo && cur.length <= o.hi) return { clauses: clauses, set: cur };
        if (clauses.length >= o.max) return null;
        var added = false;
        for (var t = 0; t < 14 && !added; t++) {
          var kinds = o.kinds.filter(function (k) { return !used[k] && !(k === 'bst' && used.stat) && !(k === 'stat' && used.bst); });
          if (!kinds.length) return null;
          var k = pickW(kinds, kinds.map(function (x) { return KIND_WEIGHT[x]; }), rand);
          var c = BUILDERS[k](seed, sc, rand);
          if (!c) { used['_x' + k] = true; continue; }
          var next = matching(sc, clauses.concat([c]));
          if (next.length >= cur.length || next.length < o.lo) continue; // must shrink, and not overshoot
          clauses.push(c); used[k] = true; cur = next; added = true;
        }
        if (!added) return null;
      }
    }
    function allNeeded(sc, clauses, size) {
      for (var c = 0; c < clauses.length; c++) if (matching(sc, clauses, c).length === size) return false;
      return true;
    }

    // ---- "Name a Pokémon ..." ---------------------------------------------
    function genName(sc, diff, kind, rand, avoid) {
      var cf = CONFIG[diff];
      for (var attempt = 0; attempt < 800; attempt++) {
        var seedIdx = sc.idx[Math.floor(rand() * sc.idx.length)];
        if (avoid && avoid.indexOf(seedIdx) !== -1) continue;
        var seed = mons[seedIdx];
        // BST / single-stat limits are a last resort: only the later attempts may use them
        var kinds = ['type', 'move', 'ability', 'gen', 'power'].concat(attempt >= 400 ? ['bst', 'stat'] : []);
        var pre = [];
        if (kind === 'combo') pre = [BUILDERS.ability(seed, sc, rand), BUILDERS.move(seed, sc, rand)];
        else if (rand() < cf.pairChance) { // the classic "type that learns move" pairing: try several moves, keep one that already fits the answer range
          var ty = BUILDERS.type(seed, sc, rand);
          for (var pt = 0; pt < 14; pt++) {
            var mv = BUILDERS.move(seed, sc, rand);
            if (!mv) break;
            pre = [ty, mv];
            var sz = matching(sc, pre).length;
            if (sz >= cf.answers[0] && sz <= cf.answers[1]) break;
          }
        }
        var r = build(sc, seed, rand, { lo: cf.answers[0], hi: cf.answers[1], max: cf.clauses[1] + (kind === 'combo' ? 1 : 0), kinds: kinds, pre: pre });
        if (!r || !allNeeded(sc, r.clauses, r.set.length)) continue;
        var desc = describe(r.clauses);
        var lead = r.set.length === 1 ? 'Name the only ' + desc + '.' : 'Name ' + article(desc) + ' ' + desc + '.';
        return { type: 'name', text: lead, clauses: r.clauses, answers: r.set, seed: seedIdx };
      }
      return null;
    }

    // ---- Superlatives ------------------------------------------------------
    function genSuper(sc, diff, rand, avoid) {
      var cf = CONFIG[diff];
      for (var attempt = 0; attempt < 800; attempt++) {
        var seedIdx = sc.idx[Math.floor(rand() * sc.idx.length)], seed = mons[seedIdx];
        var r = build(sc, seed, rand, { lo: cf.pop[0], hi: cf.pop[1], max: cf.superClauses[1], kinds: ['type', 'move', 'ability', 'gen', 'power'] });
        if (!r || !allNeeded(sc, r.clauses, r.set.length)) continue;
        var pop = r.set, clauses = r.clauses;
        var stat = ri(rand, 0, 6), high = rand() < 0.65; // 6 = base stat total
        var val = function (i) { return stat === 6 ? mons[i].bst : mons[i].stats[stat]; };
        var best = val(pop[0]);
        pop.forEach(function (i) { best = high ? Math.max(best, val(i)) : Math.min(best, val(i)); });
        var answers = pop.filter(function (i) { return val(i) === best; });
        if (answers.length > 2) continue;
        if (avoid && answers.every(function (a) { return avoid.indexOf(a) !== -1; })) continue;
        var statName = stat === 6 ? 'base stat total' : 'base ' + STAT_NAMES[stat];
        var desc = describe(clauses);
        return { type: 'super', text: 'Which ' + desc + ' has the ' + (high ? 'highest ' : 'lowest ') + statName + '?' + (answers.length > 1 ? ' (Ties count.)' : ''),
          clauses: clauses, answers: answers, seed: answers[0], population: pop.length,
          superlative: { stat: stat, high: high, value: best, name: statName } };
      }
      return null;
    }

    // ---- Public API ---------------------------------------------------------
    function generate(opts, rand) {
      opts = opts || {}; rand = rand || Math.random;
      var diff = CONFIG[opts.difficulty] ? opts.difficulty : 'medium';
      var kind = opts.kind || 'any';
      var sc = getScope(opts.scope === 'gen9' ? 'gen9' : 'all', !!opts.megas);
      gate = GATE[diff];
      for (var round = 0; round < 6; round++) {
        var want = kind === 'any' ? (rand() < 0.7 ? 'name' : 'super') : kind;
        var q = want === 'super' ? genSuper(sc, diff, rand, opts.avoid) : genName(sc, diff, want === 'combo' ? 'combo' : 'name', rand, opts.avoid);
        if (q) {
          q.difficulty = diff; q.scope = sc.scope; q.megas = !!opts.megas; q.kind = want;
          q._rand = rand;
          q.hints = hintsFor(q, q.answers);
          delete q._rand;
          return q;
        }
      }
      return null;
    }
    function isAnswer(q, i) { return q.answers.indexOf(i) !== -1; }
    // Which clauses does this Pokémon satisfy? (used to explain a wrong guess)
    function explain(q, i) {
      var m = mons[i], rows = q.clauses.map(function (c) { return { label: c.label, ok: !!c.test(i) }; });
      var extra = null;
      if (q.superlative && rows.every(function (r) { return r.ok; })) {
        var s = q.superlative, v = s.stat === 6 ? m.bst : m.stats[s.stat];
        extra = m.name + ' has ' + (s.stat === 6 ? 'a BST of ' : 'a base ' + STAT_NAMES[s.stat] + ' of ') + v + ', but the ' + (s.high ? 'highest' : 'lowest') + ' is ' + s.value + '.';
      }
      return { rows: rows, extra: extra };
    }
    function card(i) {
      var m = mons[i];
      return { name: m.name, types: m.types, bst: m.bst, gen: m.gen, abilities: m.reg.map(function (a) { return abilities[a]; }), hidden: m.hid.map(function (a) { return abilities[a]; }) };
    }
    function moveCountFor(i, scope) { var b = mons[i].bits[scope], n = 0; for (var k = 0; k < moves.length; k++) if (b[k >> 3] >> (k & 7) & 1) n++; return n; }

    return { generate: generate, isAnswer: isAnswer, explain: explain, card: card, mons: mons, moves: moves, abilities: abilities, learns: learns,
      scope: getScope, CONFIG: CONFIG, moveCountFor: moveCountFor };
  }

  var api = { create: create, CONFIG: CONFIG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TriviaEngine = api;
})(typeof window !== 'undefined' ? window : this);
