// Accounts: sign in on any device and your daily-game scores, streaks and today's progress follow you.
// Needs the worker from statdle-worker.js (set STATDLE_API_URL in statdle-config.js); with no URL, accounts are hidden and the site works as before.
// Scores still live in localStorage (so the games work signed out). Signed in, they are also merged with a copy on the worker:
//   - finished scores are never lost (a score already on the account wins if two devices both finished the same day);
//   - today's unfinished game resumes on whichever device has made the most progress.
// Call Account.mount(parent) to add the sign-in chip; Account.push() after saving a game (debounced).
(function () {
  'use strict';
  var API = String(window.STATDLE_API_URL || '').replace(/\/+$/, '');
  var AUTH = 'pokeAuth';
  var PLAY = ['challenge', 'sort', 'guess'];
  var KEYS = { challenge: { hist: 'pokeDailyHistory', state: 'pokeDaily' }, sort: { hist: 'pokeSortHistory', state: 'pokeSort' }, guess: { hist: 'pokeGuessHistory', state: 'pokeGuess' } };
  // the page's own game ('challenge'|'sort'|'guess'|'hub'); read lazily because this script loads before statdle.js
  function pageGame() { var s = document.querySelector('script[data-current]'); return s ? s.getAttribute('data-current') : ''; }

  if (!API) { window.Account = { enabled: false, mount: function () {}, push: function () {}, token: function () { return null; }, username: function () { return null; } }; return; }

  // ---- storage helpers --------------------------------------------------------
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  function getAuth() { var a = load(AUTH); return a && typeof a.token === 'string' && typeof a.username === 'string' ? a : null; }
  function setAuth(a) { try { if (a) save(AUTH, a); else localStorage.removeItem(AUTH); } catch (e) { /* ignore */ } }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function readLocal() {
    var data = { history: {}, state: {}, archive: {} }, arch = load('pokeArchive') || {};
    PLAY.forEach(function (g) {
      data.archive[g] = arch[g] || {};
      data.history[g] = load(KEYS[g].hist) || {};
      var st = load(KEYS[g].state);
      if (st && typeof st === 'object') data.state[g] = st;
    });
    return data;
  }
  // Same rule as the worker: later date wins, then more progress.
  function progress(g, s) { return g === 'challenge' ? (s.guesses || []).length : g === 'sort' ? (s.tries || []).length : (s.steps || []).length; }
  function serverIsAhead(g, server, local) {
    if (!server) return false;
    if (!local || typeof local.date !== 'string') return true;
    if (server.date !== local.date) return server.date > local.date;
    return progress(g, server) > progress(g, local);
  }
  // Writes merged data into localStorage; returns the list of games whose saved game for today changed.
  function apply(data) {
    var changedToday = [], now = readLocal(), arch = {};
    PLAY.forEach(function (g) {
      var merged = Object.assign({}, now.history[g], (data.history || {})[g] || {}); // a score finished while the request was in flight is kept
      save(KEYS[g].hist, merged);
      arch[g] = Object.assign({}, now.archive[g], (data.archive || {})[g] || {});
      var server = (data.state || {})[g];
      if (serverIsAhead(g, server, now.state[g])) {
        save(KEYS[g].state, server);
        if (server.date === today()) changedToday.push(g);
      }
    });
    save('pokeArchive', arch);
    return changedToday;
  }
  function afterApply(changedToday, allowReload) {
    if (window.Statdle) window.Statdle.refresh();
    if (window.Percentile) window.Percentile.refresh();
    if (window.ArchiveList) window.ArchiveList.refresh();
    refreshChips();
    var current = pageGame();
    if (allowReload && current && changedToday.indexOf(current) !== -1) {
      var sig = JSON.stringify(load(KEYS[current].state)), done = null;
      try { done = sessionStorage.getItem('pokeSyncReloaded'); } catch (e) { /* ignore */ }
      if (done !== sig) { try { sessionStorage.setItem('pokeSyncReloaded', sig); } catch (e) { /* ignore */ } location.reload(); }
    }
  }

  // ---- network ------------------------------------------------------------------
  function call(path, body, token) {
    var headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    return fetch(API + path, { method: 'POST', headers: headers, body: JSON.stringify(body || {}) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || 'Something went wrong (' + r.status + ').'); e.status = r.status; throw e; } return j; });
    });
  }
  var syncing = null;
  function sync(allowReload) {
    var a = getAuth();
    if (!a) return Promise.resolve(false);
    if (syncing) return syncing;
    syncing = call('/sync', readLocal(), a.token).then(function (res) {
      afterApply(apply(res.data), allowReload);
      return true;
    }).catch(function (e) {
      if (e.status === 401) { setAuth(null); refreshChips(); }
      throw e;
    }).then(function (v) { syncing = null; return v; }, function (e) { syncing = null; throw e; });
    return syncing;
  }
  var pushTimer = null;
  function push() {
    if (!getAuth()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { sync(false).catch(function () { /* offline: it syncs next time */ }); }, 1200);
  }
  window.addEventListener('pagehide', function () {
    var a = getAuth();
    if (!a || !pushTimer) return;
    try { fetch(API + '/sync', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token }, body: JSON.stringify(readLocal()) }); } catch (e) { /* ignore */ }
  });

  // ---- UI -------------------------------------------------------------------------
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  var chips = [];
  function chipText() { var a = getAuth(); return a ? '👤 ' + a.username : '👤 Sign in to save your scores'; }
  function refreshChips() { chips = chips.filter(function (c) { return document.body.contains(c); }); chips.forEach(function (c) { c.textContent = chipText(); }); }
  function mount(parent) {
    if (!parent) return;
    var b = el('button', 'acct-chip', chipText());
    b.type = 'button';
    b.addEventListener('click', openDialog);
    parent.appendChild(b);
    chips.push(b);
  }

  var dlg = null, body = null, mode = 'login';
  function openDialog() {
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.className = 'acct-dialog';
      dlg.setAttribute('aria-label', 'Account');
      body = el('div', 'acct-body');
      dlg.appendChild(body);
      dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
      document.body.appendChild(dlg);
    }
    mode = 'login';
    render();
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  }
  function field(label, type, name, autocomplete) {
    var wrap = el('label', 'acct-field'); wrap.appendChild(el('span', '', label));
    var i = document.createElement('input'); i.type = type; i.name = name; i.autocomplete = autocomplete; i.required = true;
    if (type === 'text') { i.autocapitalize = 'off'; i.spellcheck = false; }
    wrap.appendChild(i); return { wrap: wrap, input: i };
  }
  function busy(form, on) { Array.prototype.forEach.call(form.querySelectorAll('button, input'), function (x) { x.disabled = on; }); }
  function note(status, text, bad) { status.textContent = text; status.className = 'acct-status' + (bad ? ' bad' : ''); }
  function close() { if (dlg && dlg.open) dlg.close(); }

  function render() {
    body.textContent = '';
    var a = getAuth();
    var closeBtn = el('button', 'acct-x', '✕'); closeBtn.type = 'button'; closeBtn.setAttribute('aria-label', 'Close'); closeBtn.addEventListener('click', close);
    body.appendChild(closeBtn);
    if (a) renderSignedIn(a); else renderSignedOut();
  }

  function renderSignedOut() {
    body.appendChild(el('h2', '', 'Save your scores'));
    body.appendChild(el('p', 'acct-lede', 'Sign in on any device to keep your scores and streaks, and to pick up today’s game where you left off. The games still work without an account.'));
    var tabs = el('div', 'acct-tabs');
    [['login', 'Sign in'], ['register', 'Create account']].forEach(function (t) {
      var b = el('button', mode === t[0] ? 'on' : '', t[1]); b.type = 'button';
      b.addEventListener('click', function () { mode = t[0]; render(); });
      tabs.appendChild(b);
    });
    body.appendChild(tabs);
    var form = el('form', 'acct-form'), reg = mode === 'register';
    var u = field('Username', 'text', 'username', 'username'), p = field('Password', 'password', 'password', reg ? 'new-password' : 'current-password');
    form.appendChild(u.wrap); form.appendChild(p.wrap);
    var p2 = null;
    if (reg) { p2 = field('Repeat password', 'password', 'password2', 'new-password'); form.appendChild(p2.wrap); }
    if (reg) form.appendChild(el('p', 'acct-small', 'Usernames are 3–20 letters, numbers, _ or -. Passwords are 8+ characters. Passwords are stored only as a salted hash, so use one you don’t use anywhere else. There is no email reset: if you forget it you’ll need a new account.'));
    var status = el('p', 'acct-status'); status.setAttribute('aria-live', 'polite');
    var go = el('button', 'primary', reg ? 'Create account' : 'Sign in'); go.type = 'submit';
    form.appendChild(status); form.appendChild(go);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (reg && p.input.value !== p2.input.value) { note(status, 'The passwords don’t match.', true); return; }
      busy(form, true); note(status, reg ? 'Creating your account…' : 'Signing in…');
      call(reg ? '/auth/register' : '/auth/login', { username: u.input.value.trim(), password: p.input.value, data: readLocal() }).then(function (res) {
        setAuth({ token: res.token, username: res.username });
        var changed = apply(res.data);
        render();
        afterApply(changed, true);
      }).catch(function (err) { busy(form, false); note(status, err.message || 'Could not reach the server — check your connection.', true); });
    });
    body.appendChild(form);
    setTimeout(function () { u.input.focus(); }, 0);
  }

  function renderSignedIn(a) {
    body.appendChild(el('h2', '', 'Signed in as ' + a.username));
    body.appendChild(el('p', 'acct-lede', 'Your scores, streaks and today’s progress are saved to your account and shared with every device you sign in on.'));
    var status = el('p', 'acct-status'); status.setAttribute('aria-live', 'polite');
    var row = el('div', 'acct-row');
    var syncBtn = el('button', 'primary', 'Sync now'); syncBtn.type = 'button';
    syncBtn.addEventListener('click', function () {
      syncBtn.disabled = true; note(status, 'Syncing…');
      sync(true).then(function () { syncBtn.disabled = false; note(status, 'Up to date ✓'); }).catch(function (e) { syncBtn.disabled = false; if (e.status === 401) render(); else note(status, e.message || 'Could not reach the server.', true); });
    });
    var out = el('button', '', 'Sign out'); out.type = 'button';
    out.addEventListener('click', function () {
      call('/auth/logout', {}, a.token).catch(function () { /* the token expires on its own */ }).then(function () { setAuth(null); render(); refreshChips(); });
    });
    row.appendChild(syncBtn); row.appendChild(out);
    body.appendChild(row); body.appendChild(status);

    var det = el('details', 'acct-more'); det.appendChild(el('summary', '', 'Change password'));
    var pf = el('form', 'acct-form');
    var o = field('Current password', 'password', 'old', 'current-password'), n = field('New password (8+ characters)', 'password', 'new', 'new-password');
    var ps = el('p', 'acct-status'); ps.setAttribute('aria-live', 'polite');
    var pb = el('button', '', 'Change password'); pb.type = 'submit';
    [o.wrap, n.wrap, ps, pb].forEach(function (x) { pf.appendChild(x); });
    pf.addEventListener('submit', function (e) {
      e.preventDefault(); busy(pf, true); note(ps, 'Changing…');
      call('/auth/password', { old: o.input.value, new: n.input.value }, a.token).then(function (res) {
        setAuth({ token: res.token, username: a.username }); render(); note(status, 'Password changed. Other devices have been signed out.');
      }).catch(function (err) { busy(pf, false); note(ps, err.message, true); });
    });
    det.appendChild(pf); body.appendChild(det);

    var del = el('details', 'acct-more'); del.appendChild(el('summary', '', 'Delete account'));
    var df = el('form', 'acct-form');
    df.appendChild(el('p', 'acct-small', 'This removes your account and the copy of your scores on the server. Scores already on this device stay here.'));
    var dp = field('Password', 'password', 'password', 'current-password');
    var ds = el('p', 'acct-status'); ds.setAttribute('aria-live', 'polite');
    var db = el('button', 'danger', 'Delete my account'); db.type = 'submit';
    [dp.wrap, ds, db].forEach(function (x) { df.appendChild(x); });
    df.addEventListener('submit', function (e) {
      e.preventDefault(); busy(df, true); note(ds, 'Deleting…');
      call('/auth/delete', { password: dp.input.value }, a.token).then(function () { setAuth(null); render(); refreshChips(); })
        .catch(function (err) { busy(df, false); note(ds, err.message, true); });
    });
    del.appendChild(df); body.appendChild(del);
  }

  window.Account = { enabled: true, mount: mount, push: push, sync: sync, token: function () { var a = getAuth(); return a ? a.token : null; }, username: function () { var a = getAuth(); return a ? a.username : null; } };

  // Pull the account's data when a page opens (games reload once if another device is further along today).
  if (getAuth()) sync(true).catch(function () { /* offline or signed out: carry on locally */ });
})();
