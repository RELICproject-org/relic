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

      return renderUnlock();
    }).catch(function (e) {
      if (status) status.textContent = 'RELIC could not start: ' + (e && e.message ? e.message : e);
    });
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, function () { A.lastActivity = Date.now(); }, { passive: true, capture: true });
    });
    setInterval(function () {
      if (A.vault && Date.now() - A.lastActivity > C.AUTO_LOCK_MS) lock('Locked automatically after 15 minutes without activity.', true);
    }, 15000);
    // Warn before closing the tab if changes haven't reached the vault file yet.
    root.addEventListener('beforeunload', function (e) { if (hasUnsaved()) { e.preventDefault(); e.returnValue = ''; } });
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
  function isAbort(e) { return e && (e.name === 'AbortError'); }

  // opts.create: show the create form even if this browser already holds a vault (for a new vault FILE).
  function renderUnlock(message, opts) {
    opts = opts || {};
    return R.storage.browser.load().catch(function () { return null; }).then(function (stored) {
      var app = appRoot();
      var box = h('div', { class: 'unlock' },
        h('img', { class: 'mark', src: 'assets/relic-mark.svg', alt: '' }),
        h('h1', { class: 'wordmark' }, 'RELIC'),
        h('p', { class: 'expansion' }, 'Referred, Encrypted & Localized Intelligence Casefiles'));
      if (message) box.appendChild(h('p', { class: 'notice', role: 'status' }, message));
      if (stored && !opts.create) box.appendChild(unlockForm(stored));
      else box.appendChild(createForm({ browserTaken: !!stored }));
      if (opts.create && stored) box.appendChild(h('p', null, h('button', { class: 'linkbtn', type: 'button', onclick: function () { renderUnlock(); } }, '← Back to unlocking the vault in this browser')));
      box.appendChild(otherWays(!!stored));
      box.appendChild(h('p', { class: 'small muted' }, 'Everything stays on this computer (or your USB stick). RELIC makes no network connections. Version ' + C.APP_VERSION + '.'));
      app.appendChild(h('main', { id: 'main' }, box));
      var first = app.querySelector('input'); if (first) first.focus();
    });
  }

  function unlockForm(stored) {
    var pass = h('input', { type: 'password', autocomplete: 'off', required: true });
    var err = h('p', { class: 'error', role: 'alert' });
    var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Unlock');
    return h('form', { class: 'panel', onsubmit: function (e) {
      e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Unlocking…';
      wait().then(function () {
        return R.storage.browser.loadBlobs().then(function (blobs) {
          return R.vault.open({ SQL: A.SQL, adapter: R.storage.browser, pack: A.pack, passphrase: pass.value, fileBytes: stored, blobs: blobs });
        });
      }).then(function (v) { pass.value = ''; enter(v, R.storage.browser); })
        .catch(function (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Unlock'; pass.select(); });
    } },
      h('span', { class: 'bar-rule' }),
      h('h2', null, 'Unlock the vault in this browser'),
      D.field('Passphrase', pass), err,
      h('div', { class: 'form-actions' }, btn));
  }

  function radio(name, value, checked, label, hint, disabled) {
    var r = h('input', { type: 'radio', name: name, value: value, checked: checked, disabled: disabled });
    return { input: r, el: h('label', { class: 'check' + (disabled ? ' muted' : '') }, r, h('span', null, h('strong', null, label), h('br'), h('span', { class: 'small muted' }, hint))) };
  }

  function createForm(opts) {
    opts = opts || {};
    var fileOk = R.storage.fileSupported();
    var name = h('input', { type: 'text', autocomplete: 'name', required: true });
    var org = h('input', { type: 'text', autocomplete: 'organization', value: A.pack.org_name || '' });
    var p1 = h('input', { type: 'password', autocomplete: 'off', required: true, minlength: C.MIN_PASSPHRASE_LENGTH });
    var p2 = h('input', { type: 'password', autocomplete: 'off', required: true });
    var inBrowser = radio('where', 'browser', !opts.browserTaken, 'In this browser',
      opts.browserTaken ? 'This browser already holds a vault. Unlock that one, or choose a file instead.' : 'Simplest. Kept on this computer, inside this browser.', opts.browserTaken);
    var inFile = radio('where', 'file', !!opts.browserTaken && fileOk, 'In a file I choose, e.g. on a USB stick',
      fileOk ? 'Saves to that file automatically after every change and leaves nothing in the browser. Take it anywhere.' : 'Needs Chrome, Edge or Brave. In this browser, use "Open a file without leaving a trace" instead.', !fileOk);
    var ack = D.checkbox('I understand there is no passphrase reset. If I forget it, this vault cannot be opened by anyone, including me.', false, { required: true });
    var err = h('p', { class: 'error', role: 'alert' });
    var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Create vault');
    function reset() { btn.disabled = false; btn.textContent = 'Create vault'; }
    return h('form', { class: 'panel', onsubmit: function (e) {
      e.preventDefault(); err.textContent = '';
      if (p1.value !== p2.value) { err.textContent = 'The two passphrases don\'t match.'; p2.focus(); return; }
      if (!inBrowser.input.checked && !inFile.input.checked) { err.textContent = 'Choose where to keep the vault.'; return; }
      btn.disabled = true;
      var useFile = inFile.input.checked;
      // The file picker must open straight from this click, before the slow passphrase work.
      (useFile ? R.storage.pickNewFile().then(function (handle) { return R.storage.fileAdapter(handle); }) : Promise.resolve(R.storage.browser))
        .then(function (adapter) {
          btn.textContent = 'Creating… (a few seconds)';
          return wait().then(function () {
            return R.vault.create({ SQL: A.SQL, adapter: adapter, pack: A.pack, passphrase: p1.value, display_name: name.value, org_name: org.value });
          }).then(function (v) {
            p1.value = p2.value = '';
            if (adapter.kind === 'browser') R.storage.browser.requestPersistence();
            enter(v, adapter);
            D.toast(adapter.kind === 'file' ? 'Vault created in ' + adapter.label + '. It saves automatically.' : 'Vault created. Download an encrypted backup from Settings once you have added some cases.');
          });
        })
        .catch(function (e2) { if (!isAbort(e2)) err.textContent = e2.message; reset(); });
    } },
      h('span', { class: 'bar-rule' }),
      h('h2', null, 'Create your vault'),
      h('p', { class: 'small muted' }, 'Your vault is one encrypted file. Only your passphrase opens it.'),
      D.field('Your name or initials', name, 'Shown as "noted by" on everything you log.'),
      D.field('Organization (optional)', org, 'Appears in the footer of exported tips.'),
      D.field('Passphrase', p1, 'At least ' + C.MIN_PASSPHRASE_LENGTH + ' characters. Four or five unrelated words work well, e.g. "lantern otter maple ninety".'),
      D.field('Type it again', p2),
      h('fieldset', { class: 'where' }, h('legend', { class: 'label' }, 'Where should RELIC keep this vault?'), inBrowser.el, inFile.el),
      ack.el, err,
      h('div', { class: 'form-actions' }, btn));
  }

  function otherWays(hasBrowserVault) {
    var fileOk = R.storage.fileSupported();
    function way(btn, hint) { return h('li', null, btn, h('span', { class: 'small muted' }, hint)); }
    return h('section', { class: 'panel other-ways', 'aria-labelledby': 'ow-h' },
      h('h2', { id: 'ow-h' }, hasBrowserVault ? 'Other ways to open' : 'Already have a vault file?'),
      h('ul', { class: 'ways' },
        fileOk ? way(h('button', { class: 'btn', type: 'button', onclick: openVaultFileFlow }, 'Open a vault file'),
          'Keeps working in that file, e.g. on a USB stick. Saves automatically. Leaves nothing in this browser.') : null,
        (fileOk && hasBrowserVault) ? way(h('button', { class: 'btn ghost', type: 'button', onclick: function () { renderUnlock(null, { create: true }); } }, 'Create a new vault file'),
          'Start a separate vault saved in a file of your choice.') : null,
        way(h('button', { class: 'btn ghost', type: 'button', onclick: openNoTraceFlow }, 'Open a file without leaving a trace'),
          'Works in any browser. Changes stay in memory until you click "Save vault file".'),
        way(h('button', { class: 'btn ghost', type: 'button', onclick: function () { restoreFlow(hasBrowserVault); } }, 'Restore a backup into this browser'),
          'Copies a backup into this browser' + (hasBrowserVault ? ', replacing the vault stored here.' : '.'))),
      fileOk ? null : h('p', { class: 'small muted' }, 'Saving straight to a file (e.g. on a USB stick) needs Chrome, Edge or Brave.'));
  }

  // Ask the user to pick a .relic file with the ordinary file chooser (works in every browser).
  function pickBytes(cb) {
    var input = h('input', { type: 'file', accept: '.relic,application/octet-stream', class: 'visually-hidden' });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0]; if (!file) return;
      file.arrayBuffer().then(function (buf) { cb(file, new Uint8Array(buf)); });
    });
    document.body.appendChild(input); input.click();
    setTimeout(function () { if (input.parentNode) input.parentNode.removeChild(input); }, 60000);
  }

  // One passphrase dialog for every way of opening a vault file.
  function openWithPassphrase(o) {
    D.modal(function (close) {
      var pass = h('input', { type: 'password', autocomplete: 'off', required: true, autofocus: true });
      var err = h('p', { class: 'error', role: 'alert' });
      var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Open');
      return h('form', { onsubmit: function (e) {
        e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Opening…';
        // beforeOpen (asking to save to the file) must run straight from this click.
        Promise.resolve(o.beforeOpen ? o.beforeOpen() : null).then(wait).then(function () {
          return o.bytes ? o.bytes : o.adapter.load();
        }).then(function (bytes) {
          if (!bytes) throw new Error('That file is empty. Is it the right file?');
          return R.vault.open({ SQL: A.SQL, adapter: o.adapter, pack: A.pack, passphrase: pass.value, fileBytes: bytes });
        }).then(function (v) {
          pass.value = ''; close();
          if (o.adapter.markClean) o.adapter.markClean(); // opening is not an unsaved change
          enter(v, o.adapter); D.toast(o.done);
        }).catch(function (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Open'; pass.select(); });
      } },
        h('h2', { id: 'dlg-title' }, o.title),
        h('p', { class: 'small mono' }, o.fileName),
        o.note ? h('p', { class: 'notice' + (o.amber ? ' amber' : '') + ' small' }, o.note) : null,
        D.field('Passphrase for this vault', pass), err,
        h('div', { class: 'form-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'), btn));
    });
  }

  function openVaultFileFlow() {
    R.storage.pickExistingFile().then(function (handle) {
      var ad = R.storage.fileAdapter(handle);
      openWithPassphrase({ title: 'Open vault file', fileName: handle.name, adapter: ad, beforeOpen: ad.ensureWritable,
        note: 'RELIC will save changes back to this file automatically. Your browser may ask for permission.',
        done: 'Opened ' + handle.name + '. Changes save to this file automatically.' });
    }).catch(function (e) { if (!isAbort(e)) D.toast(e.message, 'error'); });
  }

  function openNoTraceFlow() {
    pickBytes(function (file, bytes) {
      openWithPassphrase({ title: 'Open without leaving a trace', fileName: file.name, bytes: bytes, adapter: R.storage.memoryAdapter(file.name),
        note: 'Nothing will be stored in this browser. Your changes stay in memory until you click "Save vault file", which downloads the updated file. Move it back to your USB stick afterwards.',
        done: 'Opened. Nothing is stored in this browser: click "Save vault file" to keep changes.' });
    });
  }

  function restoreFlow(hasExisting) {
    pickBytes(function (file, bytes) {
      openWithPassphrase({ title: 'Restore backup into this browser', fileName: file.name, bytes: bytes, adapter: R.storage.browser, amber: hasExisting,
        note: hasExisting ? 'This replaces the vault currently stored in this browser. If that vault has anything you haven\'t backed up, cancel and back it up first.' : 'The vault will be copied into this browser.',
        done: 'Backup restored into this browser.' });
    });
  }

  function enter(v, adapter) {
    A.vault = v; A.adapter = adapter; A.view = 'cases'; A.caseId = null; A.revealed = {}; forgetPhotos(); A.lastActivity = Date.now();
    v.onSaveState(function () { renderSaveStatus(); });
    if (adapter.kind === 'memory') adapter.onchange = renderSaveStatus;
    renderShell();
  }

  // ---------------------------------------------------------------- saving status (file / memory modes)
  function hasUnsaved() {
    if (!A.vault) return false;
    return !!A.vault.saveState().error || !!(A.adapter && A.adapter.kind === 'memory' && A.adapter.dirty);
  }
  function saveMemoryFile() {
    var ad = A.adapter;
    if (!ad || ad.kind !== 'memory' || !ad.latest) return false;
    D.download(ad.label, ad.latest);
    ad.markClean();
    return true;
  }
  A.saveMemoryFile = saveMemoryFile;
  function saveNow() {
    A.vault.saveNow().then(function () { D.toast('Saved.'); }).catch(function (e) { D.toast(e.message, 'error'); });
  }
  A.saveNow = saveNow;

  function renderSaveStatus() {
    var bar = document.getElementById('save-status');
    if (!bar || !A.vault) return;
    D.clear(bar); bar.hidden = true; bar.className = 'save-status';
    var st = A.vault.saveState();
    if (st.error) {
      bar.hidden = false; bar.className = 'save-status error'; bar.setAttribute('role', 'alert');
      D.append(bar, h('div', { class: 'wrap' }, h('span', null, st.error), h('button', { class: 'btn small', type: 'button', onclick: saveNow }, 'Save now')));
    } else if (A.adapter && A.adapter.kind === 'memory' && A.adapter.dirty) {
      bar.hidden = false; bar.className = 'save-status amber'; bar.setAttribute('role', 'status');
      D.append(bar, h('div', { class: 'wrap' }, h('span', null, 'Changes are only in memory. Save the vault file to keep them (nothing is stored in this browser).'),
        h('button', { class: 'btn small', type: 'button', onclick: function () { saveMemoryFile(); D.toast('Saved ' + A.adapter.label + ' to your downloads. Move it back to your USB stick.'); } }, 'Save vault file')));
    }
  }

  function lock(message, auto) {
    if (!A.vault) return;
    if (hasUnsaved()) {
      if (auto) {
        if (saveMemoryFile()) message = (message || 'Vault locked.') + ' Your unsaved changes were downloaded as ' + A.adapter.label + '.';
        else message = (message || 'Vault locked.') + ' The last changes could not be saved: ' + A.vault.saveState().error;
      } else return confirmUnsavedLock(message);
    }
    doLock(message);
  }
  function confirmUnsavedLock(message) {
    var memory = A.adapter && A.adapter.kind === 'memory';
    D.modal(function (close) {
      return h('div', { class: 'dlg' },
        h('h2', { id: 'dlg-title' }, 'Unsaved changes'),
        h('p', null, memory ? 'Some changes haven\'t been saved to a file yet. If you lock now without saving, they are lost.' : 'The last save failed: ' + A.vault.saveState().error),
        h('div', { class: 'form-actions' },
          h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'),
          h('button', { class: 'btn danger', type: 'button', onclick: function () { close(); doLock(message); } }, 'Lock without saving'),
          memory
            ? h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: function () { saveMemoryFile(); close(); doLock((message || 'Vault locked.') + ' The vault file was saved to your downloads.'); } }, 'Save file, then lock')
            : h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: function () {
              A.vault.saveNow().then(function () { close(); doLock(message); }).catch(function (e) { D.toast(e.message, 'error'); });
            } }, 'Try saving again')));
    });
  }
  function doLock(message) {
    D.closeAllModals();
    var v = A.vault; A.vault = null; A.adapter = null; A.revealed = {}; forgetPhotos();
    appRoot(); // remove all case content from the page immediately
    (v ? v.lock() : Promise.resolve()).then(function () { return renderUnlock(message || 'Vault locked.'); });
  }
  A.lock = lock;

  // ---------------------------------------------------------------- shell
  function navBtn(label, view) {
    return h('button', { type: 'button', 'aria-current': A.view === view || (view === 'cases' && A.view === 'case') ? 'page' : null,
      onclick: function () { go(view); } }, label);
  }

  function whereLabel() {
    var a = A.adapter || {};
    if (a.kind === 'file') return 'Vault file: ' + a.label + ' (saves automatically)';
    if (a.kind === 'memory') return 'Opened from ' + a.label + ' (no trace: save before closing)';
    return 'Vault: in this browser';
  }
  A.whereLabel = whereLabel;

  function renderShell() {
    var app = appRoot();
    app.appendChild(h('header', { class: 'topbar' }, h('div', { class: 'wrap' },
      h('button', { class: 'brand', type: 'button', onclick: function () { go('cases'); }, 'aria-label': 'RELIC: all cases' },
        h('img', { class: 'mark', src: 'assets/relic-mark.svg', alt: '' }), 'RELIC'),
      h('nav', { class: 'topnav', 'aria-label': 'Main' }, navBtn('Cases', 'cases'), navBtn('Connections', 'connections'), navBtn('Settings & activity', 'settings')),
      h('div', { class: 'top-actions' },
        h('button', { class: 'btn accent', type: 'button', title: 'Quick Capture (press Q)',
          onclick: function () { R.forms.quickCapture({ caseId: A.view === 'case' ? A.caseId : null }); } }, '+ Quick Capture ', h('span', { class: 'kbd', 'aria-hidden': 'true' }, 'Q')),
        h('button', { class: 'btn ghost', type: 'button', onclick: function () { lock(); } }, 'Lock')))));
    app.appendChild(h('div', { id: 'save-status', class: 'save-status', hidden: true }));
    app.appendChild(h('main', { id: 'main', tabindex: '-1' }, h('div', { class: 'wrap', id: 'view' })));
    app.appendChild(h('footer', { class: 'foot' }, h('div', { class: 'wrap' },
      whereLabel() + ' · Pack: ' + A.pack.name + ' · No network · Locks after 15 min idle · Logged in as ' + A.vault.settings().display_name + ' · v' + C.APP_VERSION)));
    renderSaveStatus();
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
    else if (A.view === 'connections') connectionsView(view);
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
      h('button', { class: 'btn', type: 'button', onclick: function () { R.forms.importDarkroom(A.caseId); } }, 'Import from DARKROOM'),
      h('button', { class: 'btn ghost', type: 'button', onclick: function () { R.forms.copyCaseId(A.caseId); } }, 'Copy case ID'),
      h('button', { class: 'btn primary', type: 'button', onclick: function () { R.forms.exportTip(A.caseId); } }, 'Cover Page: export tip')));

    var chk = v.verifyCase(A.caseId);
    view.appendChild(h('p', { class: 'integrity ' + (chk.ok ? 'ok' : 'bad'), role: chk.ok ? null : 'alert' },
      chk.ok ? '✓ History intact' : '✗ History check found problems: ' + chk.problems.join(' '),
      h('span', { class: 'muted' }, '· ' + chk.count + ' records · fingerprint ' + chk.head_hash.slice(0, 12))));

    var elsewhere = v.matchesElsewhere(A.caseId), shared = Object.keys(elsewhere);
    if (shared.length) {
      view.appendChild(h('div', { class: 'notice elsewhere', role: 'note' },
        h('p', { class: 'small' }, h('strong', null, 'Also in your other cases. '), 'These identifiers appear in other cases in this vault. It may be the same network, or a coincidence: check before linking anything.'),
        h('ul', { class: 'small' }, shared.slice(0, 5).map(function (id) {
          return h('li', null, h('strong', null, A.entityText(ents[id])), ' → ', caseLinks(elsewhere[id]));
        })),
        shared.length > 5 ? h('p', { class: 'small' }, h('button', { class: 'linkbtn', type: 'button', onclick: function () { go('connections'); } }, 'See all ' + shared.length + ' in Connections')) : null));
    }

    var tabs = [
      { id: 'observations', label: 'Observations (' + curObs.length + ')' },
      { id: 'entities', label: 'Entities (' + curEnt.length + ')' },
      { id: 'relationships', label: 'Links (' + data.relationships.length + ')' },
      { id: 'map', label: 'Map' },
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
    else if (A.tab === 'entities') entitiesTab(panel, data, now, elsewhere);
    else if (A.tab === 'relationships') relationshipsTab(panel, data, ents, obsById);
    else if (A.tab === 'map') R.mapView.caseMap(panel, data, ents, elsewhere);
    else if (A.tab === 'indicators') indicatorsTab(panel, data);
    else historyTab(panel, data);
  }

  // ---- photos (decrypted only while shown; the object URLs are dropped on lock) ----
  var photoUrls = {};
  function forgetPhotos() { Object.keys(photoUrls).forEach(function (k) { if (photoUrls[k].url) URL.revokeObjectURL(photoUrls[k].url); }); photoUrls = {}; }
  function photoUrl(o) {
    var k = o.attachment_ref;
    if (!photoUrls[k]) {
      try {
        var a = A.vault.attachment(A.caseId, o.record_id);
        photoUrls[k] = { url: URL.createObjectURL(new Blob([a.bytes], { type: a.type })) };
        a.bytes.fill(0);
      } catch (e) { photoUrls[k] = { error: e.message }; }
    }
    return photoUrls[k];
  }
  function photoFigure(o) {
    var p = photoUrl(o), m = o.attachment || {};
    var notes = [m.kind === 'video_frame' ? 'Frame from a DARKROOM video' : 'Photo from DARKROOM',
      m.media_captured_at ? 'taken ' + X.fmtDateTime(m.media_captured_at) : null,
      m.operative_redaction ? 'teammates blurred' : null, m.produced ? 'finished cut' : null].filter(Boolean).join(' · ');
    if (p.error) return h('p', { class: 'error small' }, p.error);
    return h('figure', { class: 'photo' },
      h('button', { class: 'photo-open', type: 'button', 'aria-label': 'Open the photo full size', onclick: function () {
        D.modal(function (close) {
          return h('div', { class: 'photo-full' }, h('h2', { id: 'dlg-title', class: 'visually-hidden' }, 'Photo'),
            h('img', { src: p.url, alt: o.sealed ? 'Classified photo' : 'Photo: ' + (o.content_text || '') }),
            h('p', { class: 'small muted' }, notes),
            h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, 'Close')));
        });
      } }, h('img', { src: p.url, alt: 'Photo', loading: 'lazy' })),
      h('figcaption', { class: 'small muted' }, notes));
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
        o.attachment_ref ? (hidden ? h('p', { class: 'small muted' }, 'Has a Classified photo.') : photoFigure(o)) : null,
        h('div', { class: 'item-actions' },
          hidden ? revealButton(o) : null,
          o.superseded_by ? null : h('button', { class: 'btn small ghost', type: 'button', onclick: function () { R.forms.quickCapture({ caseId: A.caseId, correct: o }); } }, 'Correct')));
    })));
  }

  function entitiesTab(panel, data, now, elsewhere) {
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
        (elsewhere && elsewhere[e.record_id]) ? h('p', { class: 'small also-in' }, 'Also in: ', caseLinks(elsewhere[e.record_id])) : null,
        h('div', { class: 'item-actions' }, hidden ? revealButton(e) : null,
          h('button', { class: 'btn small ghost', type: 'button', onclick: function () { R.forms.quickCapture({ caseId: A.caseId, entityId: e.record_id }); } }, '+ Observation about this')));
    })));
  }

  // Buttons that open other cases (used by cross-case matching).
  function caseLinks(list) {
    var out = [];
    list.forEach(function (m, i) {
      if (i) out.push(', ');
      out.push(h('button', { class: 'linkbtn', type: 'button', onclick: function () { go('case', m.case_id); } }, m.title || 'Untitled case'));
      if (m.sealed) out.push(h('span', { class: 'muted' }, ' (Classified there)'));
    });
    return out;
  }

  A.caseLinks = caseLinks;

  // ---------------------------------------------------------------- connections across cases
  function connectionsView(view) {
    var shared = A.vault.sharedIdentifiers();
    view.appendChild(h('div', { class: 'page-head' }, h('div', null, h('span', { class: 'bar-rule' }), h('h1', null, 'Connections'),
      h('p', { class: 'muted small' }, 'Phones, emails, usernames, businesses and people that appear in more than one of your cases. Matching happens only inside this vault; nothing leaves your computer.'))));
    if (!shared.length) {
      view.appendChild(h('div', { class: 'empty' }, 'No identifier appears in more than one case yet.'));
      return;
    }
    if (R.graph && R.mapView) R.mapView.connections(view, shared);
    view.appendChild(h('ul', { class: 'list', 'aria-label': 'Identifiers shared across cases' }, shared.map(function (g) {
      return h('li', { class: 'item' },
        h('div', { class: 'item-head' }, h('span', { class: 'tag' }, typeLabel(g.entity_type)),
          g.label === null ? classifiedBadge() : null,
          h('span', null, 'in ' + g.cases.length + ' cases')),
        h('p', { class: 'content' }, g.label === null ? 'Classified ' + typeLabel(g.entity_type).toLowerCase() + ' (open a case and reveal it to see the value)' : g.label),
        h('p', { class: 'small' }, caseLinks(g.cases)));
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

    var kind = (A.adapter || {}).kind, ss = v.saveState();
    var whereText = {
      browser: 'Your vault lives in this browser on this computer. Clearing browser data, or switching browsers, loses it, so keep encrypted backups.',
      file: 'Your vault lives in the file "' + A.adapter.label + '" (for example on your USB stick). Every change is saved there automatically, and nothing is kept in this browser. Keep a second copy somewhere safe too: USB sticks get lost and break.',
      memory: 'You opened "' + A.adapter.label + '" without leaving a trace. Nothing is stored in this browser, so changes are only kept when you click "Save vault file". That downloads the updated file; move it back to your USB stick.'
    }[kind] || '';
    grid.appendChild(h('section', { class: 'panel' }, h('h2', null, 'Where your vault is saved'),
      h('p', { class: 'small' }, whereText),
      ss.error ? h('p', { class: 'notice amber small', role: 'alert' }, ss.error) : null,
      h('div', { class: 'actions' },
        kind === 'memory' ? h('button', { class: 'btn primary', type: 'button', onclick: function () { if (saveMemoryFile()) D.toast('Saved ' + A.adapter.label + ' to your downloads.'); else D.toast('Nothing new to save.'); } }, 'Save vault file') : null,
        ss.error ? h('button', { class: 'btn primary', type: 'button', onclick: saveNow }, 'Save now') : null,
        h('button', { class: kind === 'memory' ? 'btn' : 'btn primary', type: 'button', onclick: function () {
          v.backupFile().then(function (bytes) { D.download('relic-vault-' + X.fmtDate(Date.now()) + '.relic', bytes); D.toast('Encrypted backup downloaded.'); });
        } }, 'Download encrypted backup')),
      h('p', { class: 'small muted' }, 'A backup is unreadable without your passphrase. For an air-gapped (Off Record) machine, carry it by USB and use "Open a vault file" or "Open a file without leaving a trace" on the unlock screen.')));

    grid.appendChild(h('section', { class: 'panel' }, h('h2', null, 'Classified'),
      h('p', { class: 'small' }, v.isClassifiedUnlocked() ? 'Classified fields are unlocked for this session. Each item you reveal is still logged.' : 'Classified fields are locked. Revealing one asks for your passphrase again, and is logged.'),
      v.isClassifiedUnlocked() ? h('button', { class: 'btn', type: 'button', onclick: function () { v.lockClassified(); A.revealed = {}; forgetPhotos(); D.toast('Classified fields locked.'); A.refresh(); } }, 'Lock Classified now') : null));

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
