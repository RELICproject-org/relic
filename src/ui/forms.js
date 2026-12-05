// RELIC dialogs: Quick Capture, new case/entity/link/indicator, duplicate prompt, Classified reveal, Export Tip.
(function (root) {
  'use strict';
  var R = root.RELIC, D = R.dom, h = D.h;
  function A() { return R.app; }
  function V() { return R.app.vault; }

  // Success messages must not claim "saved" when the save to the vault file failed (e.g. USB unplugged).
  function toastSaved(msg) {
    var st = V().saveState();
    if (st.error) D.toast('Logged in RELIC, but NOT yet saved to ' + st.where + '. See the red warning at the top.', 'error');
    else D.toast(msg);
  }

  // " · also in 2 other cases of yours", when an entity matches elsewhere in this vault.
  function elsewhereNote(caseId, entityId) {
    var n = ((V().matchesElsewhere(caseId) || {})[entityId] || []).length;
    return n ? ' · also in ' + n + ' other case' + (n === 1 ? '' : 's') + ' of yours' : '';
  }

  function actions(close, submitLabel) {
    return h('div', { class: 'form-actions' },
      h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'),
      h('button', { class: 'btn primary', type: 'submit' }, submitLabel));
  }
  function guard(err, fn) {
    return function (e) {
      if (e) e.preventDefault();
      err.textContent = '';
      Promise.resolve().then(fn).catch(function (x) { err.textContent = x && x.message ? x.message : String(x); });
    };
  }
  function entityOptions(caseId, filter) {
    return V().getCase(caseId).entities.filter(function (e) { return !e.superseded_by && (!filter || filter(e)); })
      .map(function (e) { return { value: e.record_id, label: A().entityText(e) + ' (' + A().typeLabel(e.entity_type) + ')' }; });
  }
  function typeOptions() { return A().pack.entity_types.map(function (t) { return { value: t.id, label: t.label }; }); }

  // ---------------------------------------------------------------- duplicate prompt
  // Resolves to 'link', 'new' or null (cancel).
  function confirmDuplicate(dup, typeId) {
    return new Promise(function (resolve) {
      var answer = null;
      D.modal(function (close) {
        var noun = A().typeLabel(typeId).toLowerCase();
        return h('div', { class: 'dlg' },
          h('h2', { id: 'dlg-title' }, 'Already in this case'),
          h('p', null, 'This ' + noun + ' already appears in this case: ', h('strong', null, A().entityText(dup.entity)), ' — ' +
            dup.observation_count + ' existing observation' + (dup.observation_count === 1 ? '' : 's') + '.'),
          h('p', { class: 'small muted' }, 'Link this fact to the existing entry (recommended), or create a separate entry.'),
          h('div', { class: 'form-actions' },
            h('button', { class: 'btn ghost', type: 'button', onclick: function () { answer = null; close(); } }, 'Cancel'),
            h('button', { class: 'btn', type: 'button', onclick: function () { answer = 'new'; close(); } }, 'Create new'),
            h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: function () { answer = 'link'; close(); } }, 'Link to existing')));
      }, { onClose: function () { resolve(answer); } });
    });
  }

  // Create (or reuse) an entity, asking about duplicates. Resolves to an entity id or null if cancelled.
  function resolveEntity(caseId, typeId, value, extra) {
    var dup = V().findDuplicate(caseId, typeId, value);
    var p = dup ? confirmDuplicate(dup, typeId) : Promise.resolve('new');
    return p.then(function (choice) {
      if (!choice) return null;
      if (choice === 'link') return dup.entity.record_id;
      return V().addEntity(caseId, Object.assign({ entity_type: typeId, value: value }, extra || {}));
    });
  }

  // ---------------------------------------------------------------- new case
  function newCase(opts) {
    opts = opts || {};
    D.modal(function (close) {
      var title = h('input', { type: 'text', required: true, autofocus: true, placeholder: 'e.g. Sunshine Spa — Harbor Blvd' });
      var tagList = h('datalist', { id: 'tag-list' }, A().pack.classification_tags.map(function (t) { return h('option', { value: t }); }));
      var tag = h('input', { type: 'text', list: 'tag-list', placeholder: A().pack.classification_tags[0] || '' });
      var err = h('p', { class: 'error', role: 'alert' });
      return h('form', { onsubmit: guard(err, function () {
        return V().createCase({ title: title.value, classification_tag: tag.value }).then(function (id) {
          close(); toastSaved('Case created.');
          if (opts.then) opts.then(id); else A().go('case', id);
        });
      }) }, h('h2', { id: 'dlg-title' }, 'New case'),
        D.field('Title', title, 'A short name you\'ll recognize, often the place or business.'),
        D.field('Category', tag, 'Pick a suggestion or type your own.'), tagList, err, actions(close, 'Create case'));
    });
  }

  // ---------------------------------------------------------------- new entity
  function newEntity(caseId) {
    D.modal(function (close) {
      var type = D.select(typeOptions(), 'phone');
      var value = h('input', { type: 'text', required: true, autofocus: true });
      var notes = h('input', { type: 'text' });
      var cls = D.checkbox('Classified: hide this behind the second lock (e.g. a possible minor\'s name or a victim\'s location)', false);
      var err = h('p', { class: 'error', role: 'alert' });
      value.addEventListener('input', function () { var k = R.normalize.detectKind(value.value); var t = A().pack.entity_types.filter(function (x) { return x.identifier === k; })[0]; if (t && !type.dataset.touched) type.value = t.id; });
      type.addEventListener('change', function () { type.dataset.touched = '1'; });
      return h('form', { onsubmit: guard(err, function () {
        if (!value.value.trim()) throw new Error('Enter a value.');
        return resolveEntity(caseId, type.value, value.value, { notes: notes.value, classified: cls.input.checked }).then(function (id) {
          if (!id) return; close(); toastSaved('Entity saved' + elsewhereNote(caseId, id) + '.'); A().tab = 'entities'; A().refresh();
        });
      }) }, h('h2', { id: 'dlg-title' }, 'Add entity'),
        h('div', { class: 'row two' }, D.field('Value', value, 'Phone, name, address, username…'), D.field('Type', type)),
        D.field('Notes (optional)', notes), cls.el, err, actions(close, 'Save entity'));
    });
  }

  // ---------------------------------------------------------------- quick capture
  // opts: { caseId, entityId, correct: observation }
  function quickCapture(opts) {
    opts = opts || {};
    var cases = V().listCases();
    var correcting = opts.correct || null;
    D.modal(function (close) {
      var caseSel = D.select([{ value: '', label: 'Choose a case…', disabled: true }].concat(cases.map(function (c) { return { value: c.case_id, label: c.title }; }), [{ value: '__new', label: '+ New case…' }]),
        opts.caseId || (cases[0] ? cases[0].case_id : '__new'), { required: true, disabled: !!correcting });
      var newTitle = h('input', { type: 'text', placeholder: 'New case title' });
      var newTitleField = D.field('New case title', newTitle);
      var about = h('input', { type: 'text', autocomplete: 'off', placeholder: 'Phone, business, address, username…', disabled: !!correcting });
      var list = h('datalist', { id: 'qc-entities' });
      about.setAttribute('list', 'qc-entities');
      var type = D.select(typeOptions(), 'business', { disabled: !!correcting });
      var typeField = D.field('It\'s a', type);
      var text = h('textarea', { required: true, rows: 3, placeholder: 'One fact. e.g. "Ad with this number posted, late-night hours advertised."' });
      var sourceType = D.select(A().pack.source_types.map(function (s) { return { value: s.id, label: s.label }; }), A().pack.default_source_type);
      var source = h('input', { type: 'text', required: true, placeholder: 'Link, place, or who told you' });
      var cls = D.checkbox('Classified (hide the text and source behind the second lock)', false);
      var err = h('p', { class: 'error', role: 'alert' });
      var map = {};

      function fillEntities() {
        D.clear(list); map = {};
        var cid = caseSel.value;
        if (!cid || cid === '__new') return;
        V().getCase(cid).entities.filter(function (e) { return !e.superseded_by; }).forEach(function (e) {
          var label = A().entityText(e) + ' (' + A().typeLabel(e.entity_type) + ')';
          map[label] = e; list.appendChild(h('option', { value: label }));
        });
      }
      function syncCase() { newTitleField.hidden = caseSel.value !== '__new'; fillEntities(); syncType(); }
      function syncType() {
        var match = map[about.value];
        typeField.hidden = !!match;
        if (!match && !type.dataset.touched) {
          var k = R.normalize.detectKind(about.value), t = A().pack.entity_types.filter(function (x) { return x.identifier === k; })[0];
          if (t) type.value = t.id;
        }
      }
      caseSel.addEventListener('change', syncCase);
      about.addEventListener('input', syncType);
      type.addEventListener('change', function () { type.dataset.touched = '1'; });
      // Enter saves; Shift+Enter adds a new line.
      text.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });

      if (opts.entityId && opts.caseId) {
        fillEntities();
        var ent = V().getCase(opts.caseId).entities.filter(function (e) { return e.record_id === opts.entityId; })[0];
        if (ent) about.value = A().entityText(ent) + ' (' + A().typeLabel(ent.entity_type) + ')';
      }
      if (correcting) {
        var c0 = V().getCase(opts.caseId), e0 = c0.entities.filter(function (e) { return e.record_id === correcting.entity_id; })[0];
        about.value = A().entityText(e0) + ' (' + A().typeLabel(e0.entity_type) + ')';
        var rv = correcting.sealed ? (A().revealed[correcting.record_id] || {}) : correcting;
        text.value = rv.content_text || ''; source.value = rv.source_url_or_location || '';
        sourceType.value = correcting.source_type; cls.input.checked = !!correcting.sealed;
      }

      var me = V().settings().display_name;
      var form = h('form', { onsubmit: guard(err, function () {
        var caseId = caseSel.value, savedEntity = null;
        if (!caseId) throw new Error('Choose a case.');
        if (!about.value.trim()) throw new Error('Say what this fact is about (a phone, business, person…).');
        if (!text.value.trim()) throw new Error('Describe what was seen.');
        if (!source.value.trim()) throw new Error('Note where this came from.');
        var start = caseId === '__new'
          ? (newTitle.value.trim() ? V().createCase({ title: newTitle.value }) : Promise.reject(new Error('Give the new case a title.')))
          : Promise.resolve(caseId);
        return start.then(function (cid) {
          caseId = cid;
          if (correcting) return correcting.entity_id;
          var match = map[about.value];
          if (match) return match.record_id;
          return resolveEntity(cid, type.value, about.value, {});
        }).then(function (entityId) {
          if (!entityId) return null;
          savedEntity = entityId;
          return V().addObservation(caseId, { entity_id: entityId, source_type: sourceType.value, source_url_or_location: source.value,
            content_text: text.value, classified: cls.input.checked, supersedes: correcting ? correcting.record_id : null });
        }).then(function (obsId) {
          if (!obsId) return;
          close(); toastSaved(correcting ? 'Correction saved. The original is kept and marked replaced.' : 'Saved · time-stamped now' + elsewhereNote(caseId, savedEntity));
          if (A().view === 'case' && A().caseId === caseId) { A().tab = 'observations'; A().refresh(); } else A().go('case', caseId);
        });
      }) },
        h('h2', { id: 'dlg-title' }, correcting ? 'Correct this observation' : 'Quick Capture'),
        correcting ? h('p', { class: 'small muted' }, 'The original stays in the record, marked as replaced. Nothing is overwritten.') : null,
        D.field('Case', caseSel), newTitleField,
        D.field('About', about, correcting ? null : 'Start typing to pick something already in the case, or enter something new.'), list, typeField,
        D.field('What did you see?', text, 'Enter saves · Shift+Enter for a new line'),
        h('div', { class: 'row two' }, D.field('Source type', sourceType), D.field('Source', source)),
        cls.el,
        h('p', { class: 'locked-field' }, 'Noted by ' + me + ' · time is stamped automatically when you save'),
        err, actions(close, correcting ? 'Save correction' : 'Save'));
      syncCase();
      setTimeout(function () { (correcting ? text : (opts.entityId ? text : (caseSel.value === '__new' ? newTitle : about))).focus(); }, 0);
      return form;
    });
  }

  // ---------------------------------------------------------------- relationships
  function newRelationship(caseId) {
    var data = V().getCase(caseId);
    D.modal(function (close) {
      var ents = entityOptions(caseId);
      var from = D.select(ents, ents[0] && ents[0].value, { autofocus: true });
      var rel = D.select(A().pack.relation_types.map(function (r) { return { value: r.id, label: r.label }; }), A().pack.relation_types[0].id);
      var to = D.select(ents, ents[1] && ents[1].value);
      var conf = D.select(['probable', 'possible', 'confirmed'].map(function (c) { return { value: c, label: A().labels.CONF_LABEL[c] }; }), 'probable');
      var obs = D.select(data.observations.filter(function (o) { return !o.superseded_by; }).map(function (o) {
        var t = o.sealed ? (A().revealed[o.record_id] ? A().revealed[o.record_id].content_text : 'Classified observation') : o.content_text;
        return { value: o.record_id, label: R.exporter.fmtDate(o.captured_at) + ' · ' + String(t).slice(0, 70) };
      }), null);
      var err = h('p', { class: 'error', role: 'alert' });
      return h('form', { onsubmit: guard(err, function () {
        return V().addRelationship(caseId, { from_entity_id: from.value, to_entity_id: to.value, relation_type: rel.value, confidence: conf.value, supporting_observation_id: obs.value })
          .then(function () { close(); toastSaved('Link saved.'); A().tab = 'relationships'; A().refresh(); });
      }) }, h('h2', { id: 'dlg-title' }, 'Link two entities'),
        D.field('This', from), D.field('…', rel), D.field('…this', to),
        h('div', { class: 'row two' }, D.field('How sure?', conf), D.field('Based on which observation?', obs)),
        err, actions(close, 'Save link'));
    });
  }

  // ---------------------------------------------------------------- indicators
  function newIndicator(caseId) {
    var data = V().getCase(caseId);
    D.modal(function (close) {
      var kinds = ['hashed_phone', 'hashed_email', 'hashed_username', 'ad_fingerprint', 'grid_ref'];
      var kind = D.select(kinds.map(function (k) { return { value: k, label: A().labels.KIND_LABEL[k] }; }), 'hashed_phone', { autofocus: true });
      var holder = h('div');
      var err = h('p', { class: 'error', role: 'alert' });
      var current = {};
      function build() {
        D.clear(holder); current = {};
        var k = kind.value;
        if (k === 'grid_ref') {
          current.lat = h('input', { type: 'text', inputmode: 'decimal', placeholder: '27.9506' });
          current.lng = h('input', { type: 'text', inputmode: 'decimal', placeholder: '-82.4572' });
          holder.appendChild(h('div', { class: 'row two' }, D.field('Latitude', current.lat), D.field('Longitude', current.lng)));
          holder.appendChild(h('p', { class: 'small muted' }, 'Rounded to 2 decimal places (about 1 km) before saving.'));
        } else if (k === 'ad_fingerprint') {
          var os = data.observations.filter(function (o) { return !o.superseded_by && o.source_type === 'ad'; });
          if (!os.length) { holder.appendChild(h('p', { class: 'small' }, 'No ad observations in this case yet.')); return; }
          current.obs = D.select(os.map(function (o) { return { value: o.record_id, label: R.exporter.fmtDate(o.captured_at) + ' · ' + (o.sealed ? 'Classified' : String(o.content_text).slice(0, 70)) }; }), null);
          holder.appendChild(D.field('Ad observation', current.obs, 'The text is normalized and hashed; only the hash is stored.'));
        } else {
          var want = k.replace('hashed_', '');
          var es = entityOptions(caseId, function (e) { return e.identifier_kind === want; });
          if (!es.length) { holder.appendChild(h('p', { class: 'small' }, 'No ' + want + ' entities in this case yet.')); return; }
          current.ent = D.select(es, null);
          holder.appendChild(D.field('Which ' + want + '?', current.ent, 'Stored only as a salted hash. The original never leaves the case.'));
        }
      }
      kind.addEventListener('change', build); build();
      return h('form', { onsubmit: guard(err, function () {
        var k = kind.value, input = { kind: k };
        if (k === 'grid_ref') { input.lat = current.lat.value; input.lng = current.lng.value; }
        else if (k === 'ad_fingerprint') { if (!current.obs) throw new Error('Nothing to fingerprint yet.'); input.observation_id = current.obs.value; }
        else { if (!current.ent) throw new Error('Nothing to hash yet.'); input.entity_id = current.ent.value; }
        return V().addIndicator(caseId, input).then(function () { close(); toastSaved('Indicator created.'); A().tab = 'indicators'; A().refresh(); });
      }) }, h('h2', { id: 'dlg-title' }, 'Create indicator'),
        h('p', { class: 'small muted' }, 'A shareable one-way fingerprint for future cross-organization matching. Made deliberately, one at a time.'),
        D.field('Kind', kind), holder, err, actions(close, 'Create'));
    });
  }

  // ---------------------------------------------------------------- Classified reveal
  function revealClassified(caseId, recordId) {
    function doReveal() {
      var fields = V().reveal(caseId, recordId);
      A().revealed[recordId] = fields;
      A().refresh();
    }
    if (V().isClassifiedUnlocked()) { try { doReveal(); } catch (e) { D.toast(e.message, 'error'); } return; }
    D.modal(function (close) {
      var pass = h('input', { type: 'password', autocomplete: 'off', required: true, autofocus: true });
      var err = h('p', { class: 'error', role: 'alert' });
      var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Unlock Classified');
      return h('form', { onsubmit: guard(err, function () {
        btn.disabled = true; btn.textContent = 'Checking…';
        return new Promise(function (r) { setTimeout(r, 40); }).then(function () { return V().unlockClassified(pass.value); })
          .then(function () { pass.value = ''; close(); doReveal(); D.toast('Classified unlocked for this session. Each reveal is logged.'); })
          .catch(function (e) { btn.disabled = false; btn.textContent = 'Unlock Classified'; pass.select(); throw e; });
      }) }, h('h2', { id: 'dlg-title' }, A().classifiedBadge(), ' Unlock Classified fields'),
        h('p', { class: 'small' }, 'Classified fields hold the most sensitive details. Re-enter your passphrase to view them. This unlock, and every item you reveal, is written to the activity log.'),
        D.field('Passphrase', pass), err,
        h('div', { class: 'form-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'), btn));
    });
  }

  // ---------------------------------------------------------------- Export Tip (Cover Page)
  function exportTip(caseId) {
    var pack = A().pack, data = V().getCase(caseId);
    D.modal(function (close) {
      var checks = pack.quick_check.map(function (q) { return D.checkbox(q, false); });
      var mark = D.checkbox('Mark this case as "referral sent" now', data.summary.status !== 'referral_sent');
      // Photos that may go in the tip: current, not Classified. (Classified ones never do.)
      var nPhotos = data.observations.filter(function (o) { return !o.superseded_by && !o.sealed && o.attachment_ref; }).length;
      var photos = nPhotos ? D.checkbox('Include photos (' + nPhotos + '). Classified photos are never included.', false) : null;
      var err = h('p', { class: 'error', role: 'alert' });
      var done = h('div', { 'aria-live': 'polite' });
      var go = h('button', { class: 'btn primary', type: 'submit', autofocus: true }, 'Export tip');
      return h('form', { onsubmit: guard(err, function () {
        go.disabled = true;
        return V().exportTip(caseId, { quick_check: checks.map(function (c) { return c.input.checked; }), mark_referred: mark.input.checked, include_photos: !!(photos && photos.input.checked) })
          .then(function (out) {
            D.download(out.filename + '.html', out.html, 'text/html');
            setTimeout(function () { D.download(out.filename + '.json', out.json, 'application/json'); }, 400);
            D.clear(done);
            done.appendChild(h('div', { class: 'notice' },
              h('p', null, h('strong', null, 'Two files were saved to your Downloads:')),
              h('ul', { class: 'small' }, h('li', null, out.filename + '.html: the one-page tip (open it and print to PDF if needed)'), h('li', null, out.filename + '.json: the case data')),
              h('p', { class: 'small' }, 'These files are NOT encrypted. Send them only through a channel you trust, and delete your local copies when you\'re done.')));
            go.textContent = 'Done'; go.disabled = true;
            go.parentNode.replaceChild(h('button', { class: 'btn primary', type: 'button', onclick: function () { close(); A().refresh(); } }, 'Close'), go);
          });
      }) }, h('h2', { id: 'dlg-title' }, 'Cover Page: export tip'),
        h('p', { class: 'small' }, 'Makes a one-page summary a detective can scan in 30 seconds, plus a data file. Classified items are left out. Law enforcement validates everything independently.'),
        h('fieldset', { style: null, class: 'panel' }, h('legend', { class: 'tag' }, 'Quick check (optional, ~10 seconds)'), checks.map(function (c) { return c.el; })),
        h('div', { style: null }, mark.el), photos ? h('div', null, photos.el) : null, err, done,
        h('div', { class: 'form-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'), go));
    });
  }

  // ---------------------------------------------------------------- DARKROOM bundles (docs/INTEROP.md §7)
  function copyCaseId(caseId) {
    function show() {
      D.modal(function (close) {
        var box = h('input', { type: 'text', readonly: true, value: caseId, class: 'mono', 'aria-label': 'Case ID', onfocus: function (e) { e.target.select(); } });
        return h('div', null, h('h2', { id: 'dlg-title' }, 'Case ID'),
          h('p', { class: 'small' }, 'Copy this and paste it into DARKROOM when you set up the case there. It is only an ID: it contains nothing about the case.'),
          box, h('div', { class: 'form-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, 'Done')));
      });
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(caseId).then(function () { D.toast('Case ID copied. Paste it into DARKROOM when you set up the case there.'); }, show);
      }
    } catch (e) { /* fall through */ }
    show();
  }

  function importDarkroom(caseId) {
    var ents = entityOptions(caseId);
    D.modal(function (close) {
      var file = h('input', { type: 'file', accept: '.zip,application/zip' });
      var err = h('div', { class: 'error', role: 'alert' });
      var plan = h('div', { 'aria-live': 'polite' });
      var go = h('button', { class: 'btn primary', type: 'submit', disabled: true }, 'Import');
      var bundle = null, entSel = null, srcSel = null;
      function fail(e) {
        D.clear(err); bundle = null; go.disabled = true; D.clear(plan);
        err.appendChild(h('p', null, e && e.message ? e.message : String(e)));
        if (e && e.problems && e.problems.length) {
          err.appendChild(h('ul', { class: 'small' }, e.problems.slice(0, 12).map(function (p) { return h('li', null, p); })));
          if (e.problems.length > 12) err.appendChild(h('p', { class: 'small' }, '…and ' + (e.problems.length - 12) + ' more.'));
        }
      }
      file.addEventListener('change', function () {
        D.clear(err); D.clear(plan); bundle = null; go.disabled = true;
        var f = file.files && file.files[0];
        if (!f) return;
        plan.appendChild(h('p', { class: 'small muted' }, 'Checking the bundle…'));
        f.arrayBuffer().then(function (ab) { return R.bundle.read(new Uint8Array(ab), caseId); }).then(function (b) {
          bundle = b; D.clear(plan);
          var p = V().previewBundle(caseId, b), n = b.items.length;
          plan.appendChild(h('div', { class: 'notice' },
            h('p', null, h('strong', null, n + ' item' + (n === 1 ? '' : 's') + ' checked.'), ' ',
              [p.added ? p.added + ' new' : null, p.updated ? p.updated + ' updated (the earlier version stays in the history)' : null, p.unchanged ? p.unchanged + ' already imported, unchanged' : null].filter(Boolean).join(', ') + '.'),
            p.classified ? h('p', { class: 'small' }, A().classifiedBadge(), ' ' + p.classified + ' marked Classified in DARKROOM (a victim or possible minor). They go into the Classified tier: hidden until the logged unlock, and never in tip exports.') : null,
            h('p', { class: 'small' }, 'Location and camera data were removed from every photo.')));
          if (p.added) {
            if (!ents.length) { fail(new Error('This case has no entities yet. Add one first (who or what these photos are about), then import.')); return; }
            entSel = D.select(ents, ents[0].value, { required: true });
            srcSel = D.select(A().pack.source_types.map(function (t) { return { value: t.id, label: t.label }; }), 'field_note');
            plan.appendChild(D.field('The new photos are about', entSel, 'Each photo becomes an observation about this entity. You can correct any of them later.'));
            plan.appendChild(D.field('Source type', srcSel));
          }
          go.disabled = !(p.added || p.updated);
          if (go.disabled) plan.appendChild(h('p', { class: 'small' }, 'Nothing new to import.'));
        }).catch(fail);
      });
      return h('form', { onsubmit: guard(err, function () {
        if (!bundle) return;
        go.disabled = true; go.textContent = 'Importing…';
        return V().importBundle(caseId, bundle, { entity_id: entSel && entSel.value, source_type: srcSel && srcSel.value }).then(function (r) {
          bundle = null; close();
          toastSaved('Imported from DARKROOM: ' + [r.added ? r.added + ' new' : null, r.updated ? r.updated + ' updated' : null].filter(Boolean).join(', ') + '. Now delete the bundle file.');
          A().refresh();
        }, function (e) { go.disabled = false; go.textContent = 'Import'; throw e; });
      }) }, h('h2', { id: 'dlg-title' }, 'Import from DARKROOM'),
        h('p', { class: 'small' }, 'Choose the "Send to RELIC" zip made in DARKROOM for this case. RELIC checks the case ID and every file before importing anything. Photos are encrypted into this vault.'),
        h('p', { class: 'notice amber small' }, 'The bundle file itself is NOT encrypted. Carry it on a USB stick or local folder only, never by email or chat, and delete it after importing.'),
        D.field('Bundle (.zip)', file), err, plan,
        h('div', { class: 'form-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'), go));
    });
  }

  R.forms = { quickCapture: quickCapture, copyCaseId: copyCaseId, importDarkroom: importDarkroom, newCase: newCase, newEntity: newEntity, newRelationship: newRelationship,
    newIndicator: newIndicator, revealClassified: revealClassified, exportTip: exportTip };
})(globalThis);
