// RELIC app shell: unlock screen, case list, case detail, settings. Plain DOM, no framework.
(function (root) {
  'use strict';
  var R = root.RELIC, D = R.dom, h = D.h, C = R.C, F = R.freshness, X = R.exporter;

  var A = R.app = {
    SQL: null, vault: null, pack: null,
    view: 'cases', caseId: null, tab: 'observations',
    revealed: {},          // record_id -> revealed Classified fields (memory only, cleared on lock)
    lastActivity: Date.now()
  };

  var STATUS_LABEL = { open: 'Open', pending: 'Pending', referral_sent: 'Referral sent', closed: 'Closed' };
  var CONF_LABEL = { confirmed: 'Confirmed', probable: 'Probable', possible: 'Possible' };
  var KIND_LABEL = { hashed_phone: 'Hashed phone', hashed_email: 'Hashed email', hashed_username: 'Hashed username', ad_fingerprint: 'Ad-text fingerprint', grid_ref: 'Map grid (~1 km)' };
  var EVENT_LABEL = {
    vault_created: 'Vault created', vault_unlocked: 'Vault unlocked', classified_unlocked: 'Classified unlocked',
    classified_unlock_failed: 'Classified unlock failed (wrong passphrase)', classified_viewed: 'Classified item viewed',
    tip_exported: 'Tip exported', backup_downloaded: 'Encrypted backup downloaded', settings_changed: 'Settings changed'
  };
  A.labels = { STATUS_LABEL: STATUS_LABEL, CONF_LABEL: CONF_LABEL, KIND_LABEL: KIND_LABEL };

  function typeLabel(id) { var t = A.pack.entity_types.filter(function (x) { return x.id === id; })[0]; return t ? t.label : id; }
  function sourceLabel(id) { var t = A.pack.source_types.filter(function (x) { return x.id === id; })[0]; return t ? t.label : id; }
  function relLabel(id) { var t = A.pack.relation_types.filter(function (x) { return x.id === id; })[0]; return t ? t.label : id; }
  A.typeLabel = typeLabel; A.sourceLabel = sourceLabel; A.relLabel = relLabel;

  // Display name for an entity, respecting Classified.
  function entityText(e) {
    if (!e) return '(unknown)';
    if (e.sealed) { var r = A.revealed[e.record_id]; return r ? r.display_value : 'Classified ' + typeLabel(e.entity_type).toLowerCase(); }
    return e.display_value;
  }
  A.entityText = entityText;

  function classifiedBadge() { return h('span', { class: 'classified' }, D.lockIcon(), 'Classified'); }
  A.classifiedBadge = classifiedBadge;

  // ---------------------------------------------------------------- boot
  function boot() {
    var status = document.getElementById('boot-status');
    R.crypto.init(root.sodium).then(function () {
      return root.initSqlJs({ wasmBinary: R.crypto.fromB64(root.RELIC_SQL_WASM_B64) });
    }).then(function (SQL) {
      A.SQL = SQL;
      var ids = R.packs.loaded();
      A.pack = R.packs.resolve(ids.length ? ids[0] : null);
      if (!R.storage.available()) throw new Error('This browser has no local storage available.');
      return renderUnlock();
    }).catch(function (e) {
      if (status) status.textContent = 'RELIC could not start: ' + (e && e.message ? e.message : e);
    });
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, function () { A.lastActivity = Date.now(); }, { passive: true, capture: true });
    });
    setInterval(function () {
      if (A.vault && Date.now() - A.lastActivity > C.AUTO_LOCK_MS) lock('Locked automatically after 15 minutes without activity.');
    }, 15000);
    document.addEventListener('keydown', function (e) {
      // "q" opens Quick Capture from anywhere (when not typing in a field and no dialog is open).
      if (!A.vault || e.ctrlKey || e.metaKey || e.altKey || e.key !== 'q') return;
      var t = e.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable) || document.querySelector('dialog[open]')) return;
      e.preventDefault(); R.forms.quickCapture({ caseId: A.view === 'case' ? A.caseId : null });
    });
  }

  // ---------------------------------------------------------------- unlock / create
  function appRoot() { return D.clear(document.getElementById('app')); }
  function wait() { return new Promise(function (r) { setTimeout(r, 40); }); } // let "working…" paint before Argon2id blocks

  function renderUnlock(message) {
    return R.storage.load().then(function (stored) {
      var app = appRoot();
      var box = h('div', { class: 'unlock' },
        h('img', { class: 'mark', src: 'assets/relic-mark.svg', alt: '' }),
        h('h1', { class: 'wordmark' }, 'RELIC'),
        h('p', { class: 'expansion' }, 'Records, Encrypted & Localized Intelligence Casefiles'));
      if (message) box.appendChild(h('p', { class: 'notice', role: 'status' }, message));
      box.appendChild(stored ? unlockForm(stored) : createForm());
      box.appendChild(h('p', { class: 'small muted', style: null }, 'Everything stays on this computer. RELIC makes no network connections.'));
      app.appendChild(h('main', { id: 'main' }, box));
      var first = app.querySelector('input'); if (first) first.focus();
    });
  }

  function unlockForm(stored) {
    var pass = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    var err = h('p', { class: 'error', role: 'alert' });
    var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Unlock');
    var form = h('form', { class: 'panel', onsubmit: function (e) {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Unlocking…';
      wait().then(function () {
        return R.vault.open({ SQL: A.SQL, adapter: R.storage, pack: A.pack, passphrase: pass.value, fileBytes: stored });
      }).then(function (v) { pass.value = ''; enter(v); })
        .catch(function (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Unlock'; pass.select(); });
    } },
      h('span', { class: 'bar-rule' }),
      h('h2', null, 'Unlock your vault'),
      D.field('Passphrase', pass),
      err,
      h('div', { class: 'form-actions' },
        h('button', { class: 'linkbtn', type: 'button', onclick: function () { restoreFlow(true); } }, 'Open a backup file instead'),
        h('span', { class: 'spacer' }), btn));
    return form;
  }

  function createForm() {
    var name = h('input', { type: 'text', autocomplete: 'name', required: true });
    var org = h('input', { type: 'text', autocomplete: 'organization', value: A.pack.org_name || '' });
    var p1 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: C.MIN_PASSPHRASE_LENGTH });
    var p2 = h('input', { type: 'password', autocomplete: 'new-password', required: true });
    var ack = D.checkbox('I understand there is no passphrase reset. If I forget it, this vault cannot be opened by anyone, including me.', false, { required: true });
    var err = h('p', { class: 'error', role: 'alert' });
    var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Create vault');
    return h('form', { class: 'panel', onsubmit: function (e) {
      e.preventDefault(); err.textContent = '';
      if (p1.value !== p2.value) { err.textContent = 'The two passphrases don\'t match.'; p2.focus(); return; }
      btn.disabled = true; btn.textContent = 'Creating… (a few seconds)';
      wait().then(function () {
        return R.vault.create({ SQL: A.SQL, adapter: R.storage, pack: A.pack, passphrase: p1.value, display_name: name.value, org_name: org.value });
      }).then(function (v) { p1.value = p2.value = ''; R.storage.requestPersistence(); enter(v); D.toast('Vault created. Download an encrypted backup from Settings once you have added some cases.'); })
        .catch(function (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Create vault'; });
    } },
      h('span', { class: 'bar-rule' }),
      h('h2', null, 'Create your vault'),
      h('p', { class: 'small muted' }, 'Your vault is an encrypted file kept in this browser. Only your passphrase opens it.'),
      D.field('Your name or initials', name, 'Shown as "noted by" on everything you log.'),
      D.field('Organization (optional)', org, 'Appears in the footer of exported tips.'),
      D.field('Passphrase', p1, 'At least ' + C.MIN_PASSPHRASE_LENGTH + ' characters. Four or five unrelated words work well, e.g. "lantern otter maple ninety".'),
      D.field('Type it again', p2),
      ack.el, err,
      h('div', { class: 'form-actions' },
        h('button', { class: 'linkbtn', type: 'button', onclick: function () { restoreFlow(false); } }, 'Restore from a backup file'),
        h('span', { class: 'spacer' }), btn));
  }

  // Open a .relic backup file. Replaces the vault stored in this browser, after confirmation.
  function restoreFlow(hasExisting) {
    var input = h('input', { type: 'file', accept: '.relic,application/octet-stream', class: 'visually-hidden' });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0]; if (!file) return;
      file.arrayBuffer().then(function (buf) {
        var bytes = new Uint8Array(buf);
        D.modal(function (close) {
          var pass = h('input', { type: 'password', autocomplete: 'current-password', required: true, autofocus: true });
          var err = h('p', { class: 'error', role: 'alert' });
          var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Open backup');
          return h('form', { onsubmit: function (e) {
            e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Opening…';
            wait().then(function () {
              return R.vault.open({ SQL: A.SQL, adapter: R.storage, pack: A.pack, passphrase: pass.value, fileBytes: bytes });
            }).then(function (v) { pass.value = ''; close(); enter(v); D.toast('Backup opened and stored in this browser.'); })
              .catch(function (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Open backup'; });
          } },
            h('h2', { id: 'dlg-title' }, 'Open backup file'),
            h('p', { class: 'small' }, file.name),
            hasExisting ? h('p', { class: 'notice amber' }, 'This replaces the vault currently stored in this browser. If that vault has anything you haven\'t backed up, cancel and back it up first.') : null,
            D.field('Passphrase for this backup', pass), err,
            h('div', { class: 'form-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'), btn));
        });
      });
    });
    document.body.appendChild(input); input.click();
    setTimeout(function () { if (input.parentNode) input.parentNode.removeChild(input); }, 60000);
  }

  function enter(v) {
    A.vault = v; A.view = 'cases'; A.caseId = null; A.revealed = {}; A.lastActivity = Date.now();
    renderShell();
  }

  function lock(message) {
    D.closeAllModals();
    var v = A.vault; A.vault = null; A.revealed = {};
    appRoot(); // remove all case content from the page immediately
    (v ? v.lock() : Promise.resolve()).then(function () { return renderUnlock(message || 'Vault locked.'); });
  }
  A.lock = lock;

  // ---------------------------------------------------------------- shell
  function navBtn(label, view) {
    return h('button', { type: 'button', 'aria-current': A.view === view || (view === 'cases' && A.view === 'case') ? 'page' : null,
      onclick: function () { go(view); } }, label);
  }

  function renderShell() {
    var app = appRoot();
    app.appendChild(h('header', { class: 'topbar' }, h('div', { class: 'wrap' },
      h('button', { class: 'brand', type: 'button', onclick: function () { go('cases'); }, 'aria-label': 'RELIC: all cases' },
        h('img', { class: 'mark', src: 'assets/relic-mark.svg', alt: '' }), 'RELIC'),
      h('nav', { class: 'topnav', 'aria-label': 'Main' }, navBtn('Cases', 'cases'), navBtn('Settings & activity', 'settings')),
      h('div', { class: 'top-actions' },
        h('button', { class: 'btn accent', type: 'button', title: 'Quick Capture (press Q)',
          onclick: function () { R.forms.quickCapture({ caseId: A.view === 'case' ? A.caseId : null }); } }, '+ Quick Capture ', h('span', { class: 'kbd', 'aria-hidden': 'true' }, 'Q')),
        h('button', { class: 'btn ghost', type: 'button', onclick: function () { lock(); } }, 'Lock')))));
    app.appendChild(h('main', { id: 'main', tabindex: '-1' }, h('div', { class: 'wrap', id: 'view' })));
    app.appendChild(h('footer', { class: 'foot' }, h('div', { class: 'wrap' },
      'Pack: ' + A.pack.name + ' · Encrypted in this browser · No network · Locks after 15 min idle · Logged in as ' + A.vault.settings().display_name)));
    renderView();
  }

  function go(view, caseId) {
    A.view = view; if (caseId !== undefined) A.caseId = caseId;
    if (view === 'case' && caseId) A.tab = 'observations';
    renderShell();
    var m = document.getElementById('main'); if (m) m.focus({ preventScroll: false });
    root.scrollTo(0, 0);
  }
  A.go = go;
  A.refresh = function () { if (A.vault) renderShell(); };

  function renderView() {
    var view = document.getElementById('view');
    if (A.view === 'case' && A.caseId) caseDetail(view);
    else if (A.view === 'settings') settingsView(view);
    else caseList(view);
  }

  // ---------------------------------------------------------------- case list
  function caseList(view) {
    var cases = A.vault.listCases();
    view.appendChild(h('div', { class: 'page-head' },
      h('div', null, h('span', { class: 'bar-rule' }), h('h1', null, 'Cases'),
        h('p', { class: 'muted small' }, cases.length + (cases.length === 1 ? ' case' : ' cases') + ' · freshest first')),
      h('button', { class: 'btn primary', type: 'button', onclick: function () { R.forms.newCase(); } }, '+ New case')));
    if (!cases.length) {
      view.appendChild(h('div', { class: 'empty' }, h('p', null, 'No cases yet.'),
        h('p', null, h('button', { class: 'btn primary', type: 'button', onclick: function () { R.forms.newCase(); } }, 'Start a case'),
          ' or press ', h('span', { class: 'kbd' }, 'Q'), ' to Quick Capture a fact.')));
      return;
    }
    view.appendChild(h('p', { class: 'legend small muted', 'aria-label': 'Freshness legend' },
      h('span', { class: 'fresh green' }, 'Fresh, not yet referred'),
      h('span', { class: 'fresh amber' }, 'Stale: newest fact older than ' + A.pack.stale_threshold_hours + ' h'),
      h('span', { class: 'fresh grey' }, 'Referred or closed')));
    view.appendChild(h('ul', { class: 'cards list', 'aria-label': 'Cases' }, cases.map(function (c) {
      return h('li', null, h('button', { class: 'case-card', type: 'button', onclick: function () { go('case', c.case_id); } },
        h('div', { class: 'badges' },
          h('span', { class: 'badge status-' + c.status }, STATUS_LABEL[c.status]),
          c.classification_tag ? h('span', { class: 'tag' }, c.classification_tag) : null),
        h('h2', null, c.title),
        h('span', { class: 'fresh ' + c.freshness.tone }, c.freshness.label),
        h('span', { class: 'counts' }, c.entity_count + ' entities · ' + c.observation_count + ' observations · ' + c.relationship_count + ' links')));
    })));
  }

  // ---------------------------------------------------------------- case detail
  function caseDetail(view) {
    var v = A.vault, data;
    try { data = v.getCase(A.caseId); } catch (e) { A.view = 'cases'; return caseList(view); }
    var s = data.summary, now = v.now();
    var ents = {}; data.entities.forEach(function (e) { ents[e.record_id] = e; });
    var obsById = {}; data.observations.forEach(function (o) { obsById[o.record_id] = o; });
    var curEnt = data.entities.filter(function (e) { return !e.superseded_by; });
    var curObs = data.observations.filter(function (o) { return !o.superseded_by; });

    view.appendChild(h('p', { class: 'back' }, h('button', { class: 'linkbtn', type: 'button', onclick: function () { go('cases'); } }, '← All cases')));
    view.appendChild(h('span', { class: 'bar-rule' }));
    view.appendChild(h('h1', null, s.title));

    var statusSel = D.select(Object.keys(STATUS_LABEL).map(function (k) { return { value: k, label: STATUS_LABEL[k] }; }), s.status, { 'aria-label': 'Case status' });
    statusSel.addEventListener('change', function () {
      v.updateCase(A.caseId, { status: statusSel.value }).then(function () { D.toast('Status changed to ' + STATUS_LABEL[statusSel.value] + '.'); A.refresh(); })
        .catch(function (e) { D.toast(e.message, 'error'); });
    });
    view.appendChild(h('div', { class: 'case-meta' },
      s.classification_tag ? h('span', { class: 'tag' }, s.classification_tag) : null,
      h('label', { class: 'small' }, h('span', { class: 'visually-hidden' }, 'Status'), statusSel),
      h('span', { class: 'fresh ' + s.freshness.tone }, s.freshness.label)));

    view.appendChild(h('div', { class: 'actions' },
      h('button', { class: 'btn accent', type: 'button', onclick: function () { R.forms.quickCapture({ caseId: A.caseId }); } }, '+ Observation'),
      h('button', { class: 'btn', type: 'button', onclick: function () { R.forms.newEntity(A.caseId); } }, '+ Entity'),
      h('button', { class: 'btn', type: 'button', disabled: curEnt.length < 2 || !curObs.length, title: curEnt.length < 2 ? 'Needs at least two entities' : null, onclick: function () { R.forms.newRelationship(A.caseId); } }, 'Link entities'),
      h('button', { class: 'btn', type: 'button', onclick: function () { R.forms.newIndicator(A.caseId); } }, 'Create indicator'),
      h('button', { class: 'btn primary', type: 'button', onclick: function () { R.forms.exportTip(A.caseId); } }, 'Cover Page: export tip')));

    var chk = v.verifyCase(A.caseId);
    view.appendChild(h('p', { class: 'integrity ' + (chk.ok ? 'ok' : 'bad'), role: chk.ok ? null : 'alert' },
      chk.ok ? '✓ History intact' : '✗ History check found problems: ' + chk.problems.join(' '),
      h('span', { class: 'muted' }, '· ' + chk.count + ' records · fingerprint ' + chk.head_hash.slice(0, 12))));

    var tabs = [
      { id: 'observations', label: 'Observations (' + curObs.length + ')' },
      { id: 'entities', label: 'Entities (' + curEnt.length + ')' },
      { id: 'relationships', label: 'Links (' + data.relationships.length + ')' },
      { id: 'indicators', label: 'Indicators (' + data.indicators.length + ')' },
      { id: 'history', label: 'Case history' }
    ];
    var panel = h('div', { role: 'tabpanel', id: 'tabpanel', 'aria-labelledby': 'tab-' + A.tab, tabindex: '0' });
    var tablist = h('div', { role: 'tablist', 'aria-label': 'Case sections' }, tabs.map(function (t, i) {
      return h('button', { role: 'tab', type: 'button', id: 'tab-' + t.id, 'aria-selected': A.tab === t.id ? 'true' : 'false', 'aria-controls': 'tabpanel',
        tabindex: A.tab === t.id ? '0' : '-1',
        onclick: function () { A.tab = t.id; A.refresh(); var b = document.getElementById('tab-' + t.id); if (b) b.focus(); },
        onkeydown: function (e) {
          var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!d) return; e.preventDefault();
          A.tab = tabs[(i + d + tabs.length) % tabs.length].id; A.refresh();
          var b = document.getElementById('tab-' + A.tab); if (b) b.focus();
        } }, t.label);
    }));
    view.appendChild(tablist); view.appendChild(panel);

    if (A.tab === 'observations') observationsTab(panel, data, ents, now);
    else if (A.tab === 'entities') entitiesTab(panel, data, now);
    else if (A.tab === 'relationships') relationshipsTab(panel, data, ents, obsById);
    else if (A.tab === 'indicators') indicatorsTab(panel, data);
    else historyTab(panel, data);
  }

  function revealButton(rec) {
    return h('button', { class: 'btn small ghost', type: 'button', onclick: function () { R.forms.revealClassified(A.caseId, rec.record_id); } }, 'Reveal');
  }

  function observationsTab(panel, data, ents, now) {
    if (!data.observations.length) { panel.appendChild(h('div', { class: 'empty' }, 'No observations yet. Use + Observation (or press Q) to log the first fact.')); return; }
    var stale = A.pack.stale_threshold_hours;
    panel.appendChild(h('ul', { class: 'list' }, data.observations.map(function (o) {
      var hidden = o.sealed && !A.revealed[o.record_id], rv = A.revealed[o.record_id] || {};
      var text = o.sealed ? rv.content_text : o.content_text, src = o.sealed ? rv.source_url_or_location : o.source_url_or_location;
      var ageL = F.ageLabel(o.captured_at, now), isStale = F.ageHours(o.captured_at, now) > stale;
      return h('li', { class: 'item' + (o.superseded_by ? ' superseded' : '') },
        h('div', { class: 'item-head' },
          h('span', { class: 'age' + (isStale ? ' stale' : ''), title: 'Age of this fact' }, ageL),
          h('span', { class: 'mono' }, X.fmtDateTime(o.captured_at)),
          h('span', null, '· ' + sourceLabel(o.source_type)),
          h('span', null, '· about ', h('strong', null, A.entityText(ents[o.entity_id]))),
          h('span', null, '· noted by ' + o.captured_by),
          o.sealed ? classifiedBadge() : null,
          o.supersedes ? h('span', { class: 'tag' }, 'correction') : null,
          o.superseded_by ? h('span', { class: 'tag' }, 'replaced by a correction') : null),
        hidden ? h('p', { class: 'content muted' }, 'Hidden. Reveal to view (the reveal is logged).') : h('p', { class: 'content' + (o.sealed ? ' revealed' : '') }, text),
        hidden ? null : h('p', { class: 'src' }, 'Source: ' + src),
        h('div', { class: 'item-actions' },
          hidden ? revealButton(o) : null,
          o.superseded_by ? null : h('button', { class: 'btn small ghost', type: 'button', onclick: function () { R.forms.quickCapture({ caseId: A.caseId, correct: o }); } }, 'Correct')));
    })));
  }

  function entitiesTab(panel, data, now) {
    if (!data.entities.length) { panel.appendChild(h('div', { class: 'empty' }, 'No entities yet. Entities are the people, places, numbers and accounts your facts are about.')); return; }
    panel.appendChild(h('ul', { class: 'list' }, data.entities.map(function (e) {
      var obs = data.observations.filter(function (o) { return o.entity_id === e.record_id && !o.superseded_by; });
      var links = data.relationships.filter(function (r) { return r.from_entity_id === e.record_id || r.to_entity_id === e.record_id; }).length;
      var hidden = e.sealed && !A.revealed[e.record_id], rv = A.revealed[e.record_id] || {};
      var newest = obs.reduce(function (m, o) { return Math.max(m, o.captured_at); }, 0);
      return h('li', { class: 'item' },
        h('div', { class: 'item-head' }, h('span', { class: 'tag' }, typeLabel(e.entity_type)), e.sealed ? classifiedBadge() : null,
          h('span', null, obs.length + ' observation' + (obs.length === 1 ? '' : 's') + ' · ' + links + ' link' + (links === 1 ? '' : 's') + (newest ? ' · latest ' + F.ageLabel(newest, now).toLowerCase() : ''))),
        h('p', { class: 'content' + (e.sealed && !hidden ? ' revealed' : '') }, hidden ? 'Hidden. Reveal to view (the reveal is logged).' : (e.sealed ? rv.display_value : e.display_value)),
        (!hidden && (e.sealed ? rv.notes : e.notes)) ? h('p', { class: 'small muted' }, e.sealed ? rv.notes : e.notes) : null,
        h('div', { class: 'item-actions' }, hidden ? revealButton(e) : null,
          h('button', { class: 'btn small ghost', type: 'button', onclick: function () { R.forms.quickCapture({ caseId: A.caseId, entityId: e.record_id }); } }, '+ Observation about this')));
    })));
  }

  function relationshipsTab(panel, data, ents, obsById) {
    if (!data.relationships.length) { panel.appendChild(h('div', { class: 'empty' }, 'No links yet. Link two entities once an observation supports the connection.')); return; }
    panel.appendChild(h('ul', { class: 'list' }, data.relationships.map(function (r) {
      var o = obsById[r.supporting_observation_id];
      return h('li', { class: 'item' },
        h('p', { class: 'content' }, h('strong', null, A.entityText(ents[r.from_entity_id])), ' — ' + relLabel(r.relation_type) + ' → ', h('strong', null, A.entityText(ents[r.to_entity_id]))),
        h('div', { class: 'item-head' }, h('span', { class: 'badge' }, CONF_LABEL[r.confidence]),
          h('span', null, 'Based on: ' + (o ? (o.sealed && !A.revealed[o.record_id] ? 'a Classified observation' : '"' + String(o.sealed ? A.revealed[o.record_id].content_text : o.content_text).slice(0, 90) + '"') : 'unknown'))));
    })));
  }

  function indicatorsTab(panel, data) {
    panel.appendChild(h('p', { class: 'notice small' }, 'Indicators are one-way fingerprints for future cross-organization matching ("are we looking at the same network?"). They never contain the raw number or text, and are never included in exports automatically.'));
    if (!data.indicators.length) { panel.appendChild(h('div', { class: 'empty' }, 'No indicators yet.')); return; }
    panel.appendChild(h('ul', { class: 'list' }, data.indicators.map(function (i) {
      return h('li', { class: 'item' }, h('div', { class: 'item-head' }, h('span', { class: 'tag' }, KIND_LABEL[i.kind]), h('span', { class: 'mono' }, X.fmtDateTime(i.created_at))),
        h('p', { class: 'hash' }, i.value));
    })));
  }

  function historyTab(panel, data) {
    panel.appendChild(h('p', { class: 'small muted' }, 'Every change to the case itself (title, category, status) is kept. Nothing is overwritten.'));
    panel.appendChild(h('table', { class: 'log' }, h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Status'), h('th', null, 'Title / category'))),
      h('tbody', null, data.history.slice().reverse().map(function (c) {
        return h('tr', null, h('td', { class: 'mono' }, X.fmtDateTime(c.created_at)), h('td', null, STATUS_LABEL[c.status] + (c.last_referred_at && c.status === 'referral_sent' ? ' (' + X.fmtDate(c.last_referred_at) + ')' : '')),
          h('td', null, c.title + (c.classification_tag ? ' · ' + c.classification_tag : '')));
      }))));
  }

  // ---------------------------------------------------------------- settings & activity
  function settingsView(view) {
    var v = A.vault, st = v.settings();
    view.appendChild(h('div', { class: 'page-head' }, h('div', null, h('span', { class: 'bar-rule' }), h('h1', null, 'Settings & activity'))));
    var name = h('input', { type: 'text', value: st.display_name, required: true });
    var org = h('input', { type: 'text', value: st.org_name || '' });
    var err = h('p', { class: 'error', role: 'alert' });
    var grid = h('div', { class: 'settings-grid' });
    grid.appendChild(h('form', { class: 'panel', onsubmit: function (e) {
      e.preventDefault(); err.textContent = '';
      v.updateSettings({ display_name: name.value, org_name: org.value }).then(function () { D.toast('Saved.'); A.refresh(); }).catch(function (e2) { err.textContent = e2.message; });
    } }, h('h2', null, 'You'), D.field('Your name or initials', name, 'Appears as "noted by" on new observations.'),
      D.field('Organization', org, 'Used in the footer of exported tips.'), err,
      h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save'))));

    grid.appendChild(h('section', { class: 'panel' }, h('h2', null, 'Backup'),
      h('p', { class: 'small' }, 'Your vault lives in this browser. Clearing browser data, or a different browser, means it is gone, so keep encrypted backups. The backup file is unreadable without your passphrase.'),
      h('button', { class: 'btn primary', type: 'button', onclick: function () {
        v.backupFile().then(function (bytes) { D.download('relic-vault-' + X.fmtDate(Date.now()) + '.relic', bytes); D.toast('Encrypted backup downloaded.'); });
      } }, 'Download encrypted backup'),
      h('p', { class: 'small muted' }, 'For an air-gapped (Off Record) machine, carry this file by USB and use "Open a backup file" on the unlock screen.')));

    grid.appendChild(h('section', { class: 'panel' }, h('h2', null, 'Classified'),
      h('p', { class: 'small' }, v.isClassifiedUnlocked() ? 'Classified fields are unlocked for this session. Each item you reveal is still logged.' : 'Classified fields are locked. Revealing one asks for your passphrase again, and is logged.'),
      v.isClassifiedUnlocked() ? h('button', { class: 'btn', type: 'button', onclick: function () { v.lockClassified(); A.revealed = {}; D.toast('Classified fields locked.'); A.refresh(); } }, 'Lock Classified now') : null));

    var results = h('div', { 'aria-live': 'polite' });
    grid.appendChild(h('section', { class: 'panel' }, h('h2', null, 'Integrity'),
      h('p', { class: 'small' }, 'Re-reads every record, decrypts it and re-checks the history chain. This confirms your own files haven\'t been damaged or altered.'),
      h('button', { class: 'btn', type: 'button', onclick: function () {
        D.clear(results);
        var all = v.listCases().map(function (c) { var r = v.verifyCase(c.case_id); return { t: c.title, r: r }; });
        var a = v.verifyAudit();
        results.appendChild(h('ul', { class: 'small' }, all.map(function (x) { return h('li', null, (x.r.ok ? '✓ ' : '✗ ') + x.t + ' (' + x.r.count + ' records)' + (x.r.ok ? '' : ': ' + x.r.problems.join(' '))); }),
          h('li', null, (a.ok ? '✓ ' : '✗ ') + 'Activity log')));
      } }, 'Check all cases'), results));

    grid.appendChild(h('section', { class: 'panel' }, h('h2', null, 'Passphrase'),
      h('p', { class: 'small' }, 'Changing your passphrase is planned for a later release. Recovery (splitting a backup key among trusted people) is planned too. There is no reset.'),
      h('button', { class: 'btn', type: 'button', disabled: true }, 'Change passphrase (coming later)')));
    view.appendChild(grid);

    view.appendChild(h('section', { class: 'panel', style: null }, h('h2', null, 'Activity log'),
      h('p', { class: 'small muted' }, 'Unlocks, Classified reveals and exports. Kept encrypted and chained like your cases; it can\'t be edited or cleared.'),
      h('table', { class: 'log' }, h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'What'), h('th', null, 'Who'))),
        h('tbody', null, v.auditLog().slice(0, 200).map(function (a) {
          var caseTitle = '';
          if (a.details && a.details.case_id) { try { caseTitle = ' · ' + v.getCase(a.details.case_id).summary.title; } catch (e) { caseTitle = ''; } }
          return h('tr', null, h('td', { class: 'mono' }, X.fmtDateTime(a.created_at)), h('td', null, (EVENT_LABEL[a.event] || a.event) + caseTitle), h('td', null, a.actor));
        })))));
    view.lastChild.style.marginTop = '1.25rem';
  }

  boot();
})(globalThis);
