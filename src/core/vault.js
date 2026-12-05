// RELIC vault: the engine. Owns the in-memory database while unlocked, writes append-only records
// with per-case encryption and a per-case hash chain, and saves the whole thing as one encrypted file.
// No UI code here, so the same engine runs in the browser and in the Node test.
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = root.RELIC || {};
  var C = isNode ? require('./constants.js') : R.C;
  var rc = isNode ? require('./crypto.js') : R.crypto;
  var N = isNode ? require('./normalize.js') : R.normalize;
  var F = isNode ? require('./freshness.js') : R.freshness;
  var X = isNode ? require('./export.js') : R.exporter;
  var MIGRATIONS = isNode ? require('../db/migrations.js') : R.MIGRATIONS;

  var TABLES = ['cases', 'entities', 'observations', 'relationships', 'indicators'];
  var STATUSES = ['open', 'pending', 'referral_sent', 'closed'];
  var CONFIDENCE = ['confirmed', 'probable', 'possible'];
  var INDICATOR_KINDS = ['hashed_phone', 'hashed_email', 'hashed_username', 'ad_fingerprint', 'grid_ref'];
  // Which fields move behind the Classified key when a record is marked Classified.
  var CLASSIFIABLE = {
    entities: ['display_value', 'normalized_value', 'components', 'notes'],
    observations: ['content_text', 'source_url_or_location']
  };
  // Plain columns that duplicate payload fields; verification checks they still agree.
  var COLS = {
    cases: [], indicators: [],
    entities: ['derivative_hash'],
    observations: ['captured_at', 'entity_id', 'derivative_hash'],
    relationships: ['from_entity_id', 'to_entity_id', 'supporting_observation_id']
  };

  function RelicError(msg) { var e = new Error(msg); e.name = 'RelicError'; return e; }
  function recordAd(table, id, caseId) { return 'relic/v1/record|' + table + '|' + id + '|' + caseId; }
  function caseKeyAd(caseId) { return 'relic/v1/case-key|' + caseId; }
  function auditAd(id) { return 'relic/v1/audit|' + id; }
  function attKeyAd(caseId, id) { return C.AD_ATTACHMENT_KEY + '|' + caseId + '|' + id; }
  function attAd(caseId, id) { return C.AD_ATTACHMENT + '|' + caseId + '|' + id; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ---- small SQL helpers ------------------------------------------------------
  function q(db, sql, params) {
    var st = db.prepare(sql), out = [];
    try { if (params) st.bind(params); while (st.step()) out.push(st.getAsObject()); } finally { st.free(); }
    return out;
  }
  function run(db, sql, params) { db.run(sql, params || []); }
  function tx(db, fn) {
    db.exec('BEGIN');
    try { var r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function getMeta(db, key) { var r = q(db, 'SELECT value FROM meta WHERE key = ?', [key]); return r.length ? r[0].value : null; }
  function setMeta(db, key, value) { run(db, 'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, value]); }

  function migrate(db) {
    var v = db.exec('PRAGMA user_version')[0].values[0][0];
    MIGRATIONS.forEach(function (m) {
      if (m.id > v) tx(db, function () { db.exec(m.sql); db.exec('PRAGMA user_version = ' + m.id); });
    });
    db.exec('PRAGMA foreign_keys = ON');
  }

  // ---- the Vault object -----------------------------------------------------------
  function Vault(s) {
    var self = this;

    function now() { return s.now(); }
    function live() { if (s.locked) throw RelicError('The vault is locked.'); }
    function pack() { return s.pack; }
    function typeDef(id) {
      var t = s.pack.entity_types.filter(function (x) { return x.id === id; })[0];
      if (!t) throw RelicError('Unknown entity type: ' + id);
      return t;
    }
    function derivHash(kind, normalized) { return rc.derivativeHash(s.derivSalt, kind + ':' + normalized); }
    function caseOf(caseId) { var c = s.cases.get(caseId); if (!c) throw RelicError('No such case.'); return c; }

    // ---- persistence ----
    function persist() {
      var bytes = s.db.export();
      s.db.exec('PRAGMA foreign_keys = ON'); // sql.js export() resets connection pragmas
      var sealed = rc.seal(s.vaultKey, bytes, C.AD_VAULT_DB);
      rc.memzero(bytes);
      s.lastSealed = sealed;
      // Photos are already sealed under their own keys, so a save never re-encrypts them. Browser
      // storage keeps each photo as its own entry (saveParts writes only the new ones); a .relic file
      // carries them after the database.
      var write = s.adapter.saveParts
        ? function () { return s.adapter.saveParts(rc.packVaultFile(s.salt, s.wrappedVK, sealed), s.blobs); }
        : function () { return s.adapter.save(rc.packVaultFile(s.salt, s.wrappedVK, sealed, s.blobs, s.vaultKey)); };
      // Saves run one after another. A failed save (e.g. USB stick unplugged) must not block later
      // saves, and must not make the action that triggered it look failed: the change is already in
      // memory. So failures are recorded and reported via onSaveState, and the next save retries
      // with the newest file (which contains everything).
      var attempt = s.saveChain.catch(function () {}).then(write);
      s.saveChain = attempt;
      return attempt.then(function () { s.saveError = null; notifySave(); },
        function (e) { s.saveError = e; notifySave(); });
    }
    function notifySave() { if (s.onSave) { try { s.onSave({ error: s.saveError ? s.saveError.message : null }); } catch (e) { /* UI callback errors must not break saving */ } } }

    // ---- activity log (its own chain, encrypted with the vault key) ----
    function audit(event, details) {
      var id = rc.uuid(), seq = s.auditHead.seq + 1, created_at = now(), prev = s.auditHead.hash;
      var body = { event: event, details: details || {}, actor: s.settings.display_name || '' };
      var hash = rc.chainHash(prev, { table: 'audit_log', record_id: id, seq: seq, created_at: created_at, body: body });
      run(s.db, 'INSERT INTO audit_log (record_id, seq, created_at, prev_record_hash, record_hash, payload) VALUES (?,?,?,?,?,?)',
        [id, seq, created_at, prev, hash, rc.sealJSON(s.vaultKey, body, auditAd(id))]);
      s.auditHead = { seq: seq, hash: hash };
    }

    // ---- Classified sealing ----
    function sealClassified(table, id, caseId, body) {
      var fields = CLASSIFIABLE[table], inner = { bind: table + '|' + id + '|' + caseId, fields: {} };
      fields.forEach(function (f) { if (body[f] !== undefined) { inner.fields[f] = body[f]; delete body[f]; } });
      body.classified_fields = Object.keys(inner.fields);
      body.sealed = rc.toB64(rc.sealBox(s.rPub, rc.utf8(JSON.stringify(inner))));
    }

    // ---- the one way anything is written ----
    function append(caseId, table, body, opts) {
      opts = opts || {};
      var c = caseOf(caseId);
      var id = opts.record_id || rc.uuid();
      var seq = c.head.seq + 1, created_at = now(), prev = c.head.hash;
      if (table === 'observations') body.captured_at = created_at; // app clock only; never user input
      if (opts.classified) sealClassified(table, id, caseId, body);
      var hash = rc.chainHash(prev, { table: table, record_id: id, case_id: caseId, seq: seq, created_at: created_at, body: body });
      var cols = ['record_id', 'case_id', 'seq', 'created_at', 'prev_record_hash', 'record_hash', 'payload'].concat(COLS[table]);
      var vals = [id, caseId, seq, created_at, prev, hash, rc.sealJSON(c.key, body, recordAd(table, id, caseId))]
        .concat(COLS[table].map(function (k) { return body[k]; }));
      tx(s.db, function () {
        run(s.db, 'INSERT INTO ' + table + ' (' + cols.join(',') + ') VALUES (' + cols.map(function () { return '?'; }).join(',') + ')', vals);
        run(s.db, 'INSERT INTO chain (case_id, seq, record_table, record_id) VALUES (?,?,?,?)', [caseId, seq, table, id]);
        if (opts.supersedes) run(s.db, 'UPDATE ' + table + ' SET superseded_by = ? WHERE record_id = ?', [id, opts.supersedes]);
        if (opts.within) opts.within();
        if (opts.audit) audit(opts.audit.event, opts.audit.details);
      });
      var rec = Object.assign({}, body, { record_id: id, case_id: caseId, seq: seq, created_at: created_at,
        prev_record_hash: prev, record_hash: hash, superseded_by: null, _table: table });
      c[table].push(rec); c.byId[id] = rec;
      if (opts.supersedes) c.byId[opts.supersedes].superseded_by = id;
      if (table === 'cases') c.current = rec;
      c.head = { seq: seq, hash: hash };
      return rec;
    }

    function current(list) { return list.filter(function (r) { return !r.superseded_by; }); }

    function summarize(c) {
      var obs = current(c.observations), newest = null;
      obs.forEach(function (o) { if (newest === null || o.captured_at > newest) newest = o.captured_at; });
      var cur = c.current;
      var sum = {
        case_id: c.case_id, title: cur.title, status: cur.status, classification_tag: cur.classification_tag || '',
        created_at: c.cases[0].created_at, last_referred_at: cur.last_referred_at || null,
        entity_count: current(c.entities).length, observation_count: obs.length,
        relationship_count: current(c.relationships).length, newest_observation_at: newest
      };
      sum.freshness = F.caseState(sum, now(), s.pack.stale_threshold_hours);
      return sum;
    }

    // ================= public API =================

    self.pack = pack;
    self.now = now;
    self.isLocked = function () { return s.locked; };
    self.settings = function () { live(); return clone(s.settings); };
    self.updateSettings = function (changes) {
      live();
      ['display_name', 'org_name'].forEach(function (k) { if (typeof changes[k] === 'string') s.settings[k] = changes[k].trim(); });
      if (!s.settings.display_name) throw RelicError('Your name or initials are required (they appear on what you log).');
      setMeta(s.db, 'settings', rc.sealJSON(s.vaultKey, s.settings, C.AD_SETTINGS));
      audit('settings_changed', { fields: Object.keys(changes) });
      return persist();
    };

    self.listCases = function () {
      live();
      var out = []; s.cases.forEach(function (c) { out.push(summarize(c)); });
      return out.sort(function (a, b) { return (b.newest_observation_at || b.created_at) - (a.newest_observation_at || a.created_at); });
    };

    self.createCase = function (input) {
      live();
      var title = String(input.title || '').trim();
      if (!title) throw RelicError('A case needs a title.');
      var caseId = rc.uuid(), key = rc.newKey(), created = now();
      run(s.db, 'INSERT INTO case_keys (case_id, wrapped_key, created_at) VALUES (?,?,?)', [caseId, rc.wrapKey(s.vaultKey, key, caseKeyAd(caseId)), created]);
      s.cases.set(caseId, { case_id: caseId, key: key, head: { seq: -1, hash: C.GENESIS_HASH }, byId: {}, current: null,
        cases: [], entities: [], observations: [], relationships: [], indicators: [] });
      append(caseId, 'cases', { title: title, status: 'open', classification_tag: String(input.classification_tag || '').trim(), last_referred_at: null, supersedes: null });
      return persist().then(function () { return caseId; });
    };

    // Status/title/category changes write a new version of the case and supersede the old one.
    self.updateCase = function (caseId, changes) {
      live();
      var c = caseOf(caseId), cur = c.current;
      var body = { title: cur.title, status: cur.status, classification_tag: cur.classification_tag, last_referred_at: cur.last_referred_at || null, supersedes: cur.record_id };
      if (changes.title !== undefined) { body.title = String(changes.title).trim(); if (!body.title) throw RelicError('A case needs a title.'); }
      if (changes.classification_tag !== undefined) body.classification_tag = String(changes.classification_tag).trim();
      if (changes.status !== undefined) {
        if (STATUSES.indexOf(changes.status) < 0) throw RelicError('Unknown status: ' + changes.status);
        body.status = changes.status;
      }
      if (changes.mark_referred) { body.status = 'referral_sent'; body.last_referred_at = now(); }
      append(caseId, 'cases', body, { supersedes: cur.record_id });
      return persist();
    };

    self.getCase = function (caseId) {
      live();
      var c = caseOf(caseId);
      function pub(list) { return list.map(function (r) { var o = clone(r); delete o._table; return o; }); }
      return {
        summary: summarize(c),
        history: pub(c.cases),
        entities: pub(c.entities),
        observations: pub(c.observations).sort(function (a, b) { return b.captured_at - a.captured_at || b.seq - a.seq; }),
        relationships: pub(c.relationships),
        indicators: pub(c.indicators)
      };
    };

    // Look for an existing entity in this case with the same normalized identifier.
    self.findDuplicate = function (caseId, entityType, value) {
      live();
      var t = typeDef(entityType), n = N.normalize(t.identifier, value);
      if (!n.normalized) return null;
      var h = derivHash(t.identifier, n.normalized);
      var rows = q(s.db, 'SELECT record_id FROM entities WHERE case_id = ? AND derivative_hash = ? AND superseded_by IS NULL ORDER BY seq', [caseId, h]);
      if (!rows.length) return null;
      var c = caseOf(caseId), ent = c.byId[rows[0].record_id];
      var count = current(c.observations).filter(function (o) { return o.entity_id === ent.record_id; }).length;
      return { entity: clone(ent), observation_count: count, kind: t.identifier };
    };

    // ---- cross-case matching ----
    // Only searches cases already in this vault; nothing leaves the device. Matches are by fingerprint
    // (derivative_hash), so a Classified entity can match without its value being revealed.
    function caseTitle(id) { var c = s.cases.get(id); return c && c.current ? c.current.title : ''; }

    // For each current entity in caseId: the OTHER cases containing the same identifier.
    // Returns { entity_id: [{ case_id, title, entity_id, sealed }] } (one entry per other case).
    self.matchesElsewhere = function (caseId) {
      live();
      var c = caseOf(caseId), out = {};
      current(c.entities).forEach(function (e) {
        var seen = {}, list = [];
        q(s.db, 'SELECT record_id, case_id FROM entities WHERE derivative_hash = ? AND case_id <> ? AND superseded_by IS NULL ORDER BY created_at',
          [e.derivative_hash, caseId]).forEach(function (r) {
          if (seen[r.case_id]) return;
          seen[r.case_id] = true;
          var other = s.cases.get(r.case_id).byId[r.record_id];
          list.push({ case_id: r.case_id, title: caseTitle(r.case_id), entity_id: r.record_id, sealed: !!other.sealed });
        });
        if (list.length) out[e.record_id] = list;
      });
      return out;
    };

    // Every identifier that appears in more than one case, most widely shared first.
    // label is a readable value from a non-Classified copy, or null if every copy is Classified.
    self.sharedIdentifiers = function () {
      live();
      var rows = q(s.db, 'SELECT derivative_hash AS h, COUNT(DISTINCT case_id) AS n FROM entities WHERE superseded_by IS NULL GROUP BY derivative_hash HAVING n > 1');
      return rows.map(function (row) {
        var cases = [], seen = {}, label = null, kind = null, type = null;
        q(s.db, 'SELECT record_id, case_id FROM entities WHERE derivative_hash = ? AND superseded_by IS NULL ORDER BY created_at', [row.h]).forEach(function (r) {
          var e = s.cases.get(r.case_id).byId[r.record_id];
          kind = kind || e.identifier_kind; type = type || e.entity_type;
          if (!e.sealed && label === null) { label = e.display_value; type = e.entity_type; }
          if (seen[r.case_id]) return;
          seen[r.case_id] = true;
          cases.push({ case_id: r.case_id, title: caseTitle(r.case_id), entity_id: r.record_id, sealed: !!e.sealed });
        });
        return { derivative_hash: row.h, identifier_kind: kind, entity_type: type, label: label, cases: cases };
      }).sort(function (a, b) { return b.cases.length - a.cases.length || String(a.label).localeCompare(String(b.label)); });
    };

    self.addEntity = function (caseId, input) {
      live();
      var t = typeDef(input.entity_type), n = N.normalize(t.identifier, input.value);
      if (!String(input.value || '').trim()) throw RelicError('Enter the ' + t.label.toLowerCase() + '.');
      if (n.valid === false && (t.identifier === 'phone' || t.identifier === 'email')) throw RelicError(n.note);
      var body = { entity_type: t.id, identifier_kind: t.identifier, display_value: n.display, normalized_value: n.normalized,
        components: n.components || null, notes: String(input.notes || '').trim(), derivative_hash: derivHash(t.identifier, n.normalized) };
      var rec = append(caseId, 'entities', body, { classified: !!input.classified });
      return persist().then(function () { return rec.record_id; });
    };

    self.addObservation = function (caseId, input) {
      live();
      var c = caseOf(caseId), ent = c.byId[input.entity_id];
      if (!ent || ent._table !== 'entities') throw RelicError('Choose what this fact is about.');
      var st = s.pack.source_types.map(function (x) { return x.id; });
      if (st.indexOf(input.source_type) < 0) throw RelicError('Choose a source type.');
      var text = String(input.content_text || '').trim(), src = String(input.source_url_or_location || '').trim();
      if (!text) throw RelicError('Describe what was seen.');
      if (!src) throw RelicError('Note where this came from (a link, a place, or who told you).');
      if (input.supersedes) {
        var old = c.byId[input.supersedes];
        if (!old || old._table !== 'observations') throw RelicError('The entry being corrected was not found.');
        if (old.superseded_by) throw RelicError('That entry has already been corrected.');
        // A correction keeps the entry's photo. The photo's Classified protection is set when it is
        // imported, so it can't be switched here.
        if (old.attachment_ref && !!input.classified !== !!old.sealed) {
          throw RelicError('This entry has a photo from DARKROOM. To change whether it is Classified, change it in DARKROOM and send it again.');
        }
      }
      var body = { entity_id: ent.record_id, source_type: input.source_type, source_url_or_location: src, content_text: text,
        captured_by: s.settings.display_name, attachment_ref: null, derivative_hash: ent.derivative_hash, supersedes: input.supersedes || null };
      if (old && old.attachment_ref) { body.attachment_ref = old.attachment_ref; body.attachment = clone(old.attachment); }
      var rec = append(caseId, 'observations', body, { classified: !!input.classified, supersedes: input.supersedes || null });
      return persist().then(function () { return rec.record_id; });
    };

    self.addRelationship = function (caseId, input) {
      live();
      var c = caseOf(caseId);
      var a = c.byId[input.from_entity_id], b = c.byId[input.to_entity_id], o = c.byId[input.supporting_observation_id];
      if (!a || a._table !== 'entities' || !b || b._table !== 'entities') throw RelicError('Choose two entities from this case.');
      if (a.record_id === b.record_id) throw RelicError('A link needs two different entities.');
      if (!o || o._table !== 'observations') throw RelicError('Choose the observation that supports this link.');
      if (!s.pack.relation_types.some(function (r) { return r.id === input.relation_type; })) throw RelicError('Choose a link type.');
      if (CONFIDENCE.indexOf(input.confidence) < 0) throw RelicError('Choose a confidence level.');
      var body = { from_entity_id: a.record_id, to_entity_id: b.record_id, relation_type: input.relation_type,
        confidence: input.confidence, supporting_observation_id: o.record_id };
      var rec = append(caseId, 'relationships', body);
      return persist().then(function () { return rec.record_id; });
    };

    // Indicators: deliberately created, one at a time. Only hashes, fingerprints or coarse grids are stored.
    self.addIndicator = function (caseId, input) {
      live();
      var c = caseOf(caseId), kind = input.kind, value, sourceId = null;
      if (INDICATOR_KINDS.indexOf(kind) < 0) throw RelicError('Unknown indicator kind.');
      if (kind === 'grid_ref') {
        var lat = Number(input.lat), lng = Number(input.lng);
        if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw RelicError('Enter a valid latitude and longitude.');
        value = lat.toFixed(2) + ',' + lng.toFixed(2); // ~1 km square: coarse on purpose
      } else if (kind === 'ad_fingerprint') {
        var o = c.byId[input.observation_id];
        if (!o || o._table !== 'observations') throw RelicError('Choose the ad observation to fingerprint.');
        var txt = o.content_text;
        if (o.sealed) txt = self.reveal(caseId, o.record_id).content_text;
        var norm = N.adText(txt);
        if (norm.length < 20) throw RelicError('That text is too short to fingerprint usefully.');
        value = rc.derivativeHash(s.derivSalt, 'ad:' + norm); sourceId = o.record_id;
      } else {
        var e = c.byId[input.entity_id], want = kind.replace('hashed_', '');
        if (!e || e._table !== 'entities') throw RelicError('Choose the entity to hash.');
        if (e.identifier_kind !== want) throw RelicError('That entity is not a ' + want + '.');
        value = e.derivative_hash; sourceId = e.record_id;
      }
      var rec = append(caseId, 'indicators', { kind: kind, value: value, source_record_id: sourceId });
      return persist().then(function () { return rec.record_id; });
    };

    // ---- photos from DARKROOM (docs/INTEROP.md §7) ----
    function attachmentRow(id) { var r = q(s.db, 'SELECT * FROM attachments WHERE attachment_id = ?', [id]); return r[0] || null; }
    // The newest version of the observation showing DARKROOM item assetId, if any.
    function fromDarkroom(c, assetId) {
      return current(c.observations).filter(function (o) { return o.attachment && o.attachment.darkroom_asset_id === assetId; })[0] || null;
    }
    function itemText(it) { return it.caption || (it.kind === 'video' ? 'Video frame from DARKROOM (the video itself stays in DARKROOM).' : 'Photo from DARKROOM.'); }
    function sameAsBefore(o, it) {
      var classified = it.sensitivity === 'classified';
      return o.attachment.sha256 === it.sha256 && !!o.sealed === classified && (classified || o.content_text === itemText(it)) &&
        o.attachment.operative_redaction === it.operative_redaction && o.attachment.produced === it.produced;
    }

    // What importing would do, so the screen can say it before anything is written.
    self.previewBundle = function (caseId, bundle) {
      live();
      var c = caseOf(caseId), out = { added: 0, updated: 0, unchanged: 0, classified: 0 };
      bundle.items.forEach(function (it) {
        var old = fromDarkroom(c, it.darkroom_asset_id);
        if (!old) out.added++; else if (sameAsBefore(old, it)) out.unchanged++; else out.updated++;
        if (it.sensitivity === 'classified') out.classified++;
      });
      return out;
    };

    // Import a checked bundle (from RELIC.bundle.read) into a case. Each item becomes an observation
    // with the photo attached. Re-sent items supersede their earlier observation (the old one stays in
    // the history); unchanged items are skipped. Classified items go into the Classified tier: their
    // text is sealed like any Classified observation, and the photo's key is sealed to the Classified
    // key, so the photo can't be opened without the logged unlock.
    // input: { entity_id (for new items), source_type }.
    self.importBundle = function (caseId, bundle, input) {
      live();
      input = input || {};
      var c = caseOf(caseId), plan = self.previewBundle(caseId, bundle);
      var source = ('DARKROOM ' + (bundle.case_label || '')).trim();
      var st = s.pack.source_types.map(function (x) { return x.id; });
      var sourceType = input.source_type || 'field_note';
      if (st.indexOf(sourceType) < 0) throw RelicError('Choose a source type.');
      var ent = c.byId[input.entity_id];
      if (plan.added && (!ent || ent._table !== 'entities' || ent.superseded_by)) throw RelicError('Choose what these photos are about.');
      bundle.items.forEach(function (it) {
        if (it.bytes.length > C.MAX_ATTACHMENT_BYTES) throw RelicError('A photo is too large to store.');
        if (rc.sha256Hex(it.bytes) !== it.sha256) throw RelicError('A photo changed after it was checked. Import the bundle again.');
      });
      var ids = [];
      bundle.items.forEach(function (it) {
        var old = fromDarkroom(c, it.darkroom_asset_id);
        if (old && sameAsBefore(old, it)) return;
        var classified = it.sensitivity === 'classified', attId = rc.uuid(), key = rc.newKey(), created = now();
        var sealed = rc.seal(key, it.bytes, attAd(caseId, attId));
        var wrapped = classified ? rc.sealBox(s.rPub, key) : rc.wrapKey(c.key, key, attKeyAd(caseId, attId));
        rc.memzero(key);
        var on = old ? c.byId[old.entity_id] : ent;
        var body = { entity_id: on.record_id, source_type: old ? old.source_type : sourceType, source_url_or_location: source,
          content_text: itemText(it), captured_by: s.settings.display_name, attachment_ref: attId,
          attachment: { kind: it.kind === 'video' ? 'video_frame' : 'photo', sha256: it.sha256, byte_length: it.bytes.length,
            darkroom_asset_id: it.darkroom_asset_id, media_captured_at: it.captured_at, operative_redaction: it.operative_redaction, produced: it.produced },
          derivative_hash: on.derivative_hash, supersedes: old ? old.record_id : null };
        var rec = append(caseId, 'observations', body, { classified: classified, supersedes: old ? old.record_id : null, within: function () {
          run(s.db, 'INSERT INTO attachments (attachment_id, case_id, created_at, classified, wrapped_key, byte_length, sha256) VALUES (?,?,?,?,?,?,?)',
            [attId, caseId, created, classified ? 1 : 0, wrapped, it.bytes.length, it.sha256]);
        } });
        s.blobs.set(attId, sealed);
        ids.push(rec.record_id);
      });
      audit('darkroom_imported', { case_id: caseId, added: plan.added, updated: plan.updated, unchanged: plan.unchanged, classified: plan.classified });
      return persist().then(function () { return { added: plan.added, updated: plan.updated, unchanged: plan.unchanged, classified: plan.classified, records: ids }; });
    };

    // The photo attached to an observation, decrypted. Classified photos need the Classified unlock,
    // and every view of one is written to the activity log.
    self.attachment = function (caseId, recordId) {
      live();
      var c = caseOf(caseId), o = c.byId[recordId];
      if (!o || !o.attachment_ref) throw RelicError('That entry has no photo.');
      var row = attachmentRow(o.attachment_ref), blob = s.blobs.get(o.attachment_ref), key;
      if (!row || row.case_id !== caseId) throw RelicError('This photo\'s record is missing from the vault.');
      if (!blob) throw RelicError('This photo is missing from the vault file. Restore it from a backup.');
      if (row.classified) {
        if (!s.rPriv) throw RelicError('Classified fields are locked. Unlock them first.');
        key = rc.openBox(s.rPub, s.rPriv, row.wrapped_key);
      } else key = rc.unwrapKey(c.key, row.wrapped_key, attKeyAd(caseId, row.attachment_id));
      var bytes;
      try { bytes = rc.open(key, blob, attAd(caseId, row.attachment_id)); }
      catch (e) { throw RelicError('This photo failed its integrity check (damaged or altered).'); }
      finally { rc.memzero(key); }
      var h = rc.sha256Hex(bytes);
      if (h !== row.sha256 || !o.attachment || h !== o.attachment.sha256) throw RelicError('This photo doesn\'t match the case history (damaged or altered).');
      if (row.classified) { audit('classified_viewed', { case_id: caseId, record: 'attachments/' + row.attachment_id }); persist(); }
      return { bytes: bytes, type: 'image/jpeg', classified: !!row.classified };
    };

    // ---- integrity ----
    // Re-reads every record of a case straight from the database, decrypts it, and recomputes the chain.
    self.verifyCase = function (caseId) {
      live();
      var c = caseOf(caseId), problems = [], prev = C.GENESIS_HASH;
      var links = q(s.db, 'SELECT seq, record_table, record_id FROM chain WHERE case_id = ? ORDER BY seq', [caseId]);
      links.forEach(function (l, i) {
        if (l.seq !== i) problems.push('History has a gap or repeat at position ' + i + '.');
        var rows = q(s.db, 'SELECT * FROM ' + l.record_table + ' WHERE record_id = ?', [l.record_id]);
        if (!rows.length) { problems.push('Record #' + l.seq + ' is missing.'); return; }
        var r = rows[0], body;
        try { body = rc.openJSON(c.key, r.payload, recordAd(l.record_table, r.record_id, r.case_id)); }
        catch (e) { problems.push('Record #' + l.seq + ' could not be decrypted (damaged or altered).'); prev = r.record_hash; return; }
        if (r.case_id !== caseId) problems.push('Record #' + l.seq + ' belongs to another case.');
        if (r.seq !== l.seq) problems.push('Record #' + l.seq + ' has the wrong position.');
        if (r.prev_record_hash !== prev) problems.push('Record #' + l.seq + ' does not link to the record before it.');
        var h = rc.chainHash(r.prev_record_hash, { table: l.record_table, record_id: r.record_id, case_id: r.case_id, seq: r.seq, created_at: r.created_at, body: body });
        if (h !== r.record_hash) problems.push('Record #' + l.seq + ' was changed after it was written.');
        COLS[l.record_table].forEach(function (k) { if (r[k] !== body[k]) problems.push('Record #' + l.seq + ' has a mismatched ' + k + '.'); });
        prev = r.record_hash;
      });
      var total = 0;
      TABLES.forEach(function (t) { total += q(s.db, 'SELECT COUNT(*) AS n FROM ' + t + ' WHERE case_id = ?', [caseId])[0].n; });
      if (total !== links.length) problems.push('There are records outside the case history (' + total + ' records, ' + links.length + ' in history).');
      // Photos: each one is referenced by exactly one observation, has its encrypted file, and matches
      // the fingerprint in the history. (Opening a photo also re-checks its content.)
      // (A correction of a photo entry shows the same photo, so one photo can have several entries.)
      var refs = {};
      c.observations.forEach(function (o) { if (o.attachment_ref) (refs[o.attachment_ref] = refs[o.attachment_ref] || []).push(o); });
      q(s.db, 'SELECT attachment_id, classified, byte_length, sha256 FROM attachments WHERE case_id = ?', [caseId]).forEach(function (a) {
        var list = refs[a.attachment_id], blob = s.blobs.get(a.attachment_id);
        if (!list) { problems.push('A photo is outside the case history.'); return; }
        delete refs[a.attachment_id];
        list.forEach(function (o) {
          if (!o.attachment || o.attachment.sha256 !== a.sha256 || o.attachment.byte_length !== a.byte_length) problems.push('Record #' + o.seq + '\'s photo doesn\'t match its fingerprint.');
          if (!!o.sealed !== !!a.classified) problems.push('Record #' + o.seq + '\'s photo has the wrong Classified setting.');
        });
        if (!blob) problems.push('Record #' + list[0].seq + '\'s photo is missing from the vault file.');
        else if (blob.length !== a.byte_length + C.NONCE_BYTES + C.TAG_BYTES) problems.push('Record #' + list[0].seq + '\'s photo is damaged.');
      });
      Object.keys(refs).forEach(function (id) { problems.push('Record #' + refs[id][0].seq + '\'s photo record is missing.'); });
      return { ok: problems.length === 0, count: links.length, head_hash: links.length ? prev : C.GENESIS_HASH, problems: problems };
    };

    self.verifyAudit = function () {
      live();
      var prev = C.GENESIS_HASH, problems = [];
      q(s.db, 'SELECT * FROM audit_log ORDER BY seq').forEach(function (r, i) {
        var body;
        try { body = rc.openJSON(s.vaultKey, r.payload, auditAd(r.record_id)); } catch (e) { problems.push('Log entry ' + i + ' could not be decrypted.'); return; }
        if (r.seq !== i || r.prev_record_hash !== prev) problems.push('Log entry ' + i + ' is out of order or unlinked.');
        if (rc.chainHash(r.prev_record_hash, { table: 'audit_log', record_id: r.record_id, seq: r.seq, created_at: r.created_at, body: body }) !== r.record_hash) problems.push('Log entry ' + i + ' was changed.');
        prev = r.record_hash;
      });
      return { ok: problems.length === 0, problems: problems };
    };

    self.auditLog = function () {
      live();
      return q(s.db, 'SELECT record_id, created_at, payload FROM audit_log ORDER BY seq DESC').map(function (r) {
        var b = rc.openJSON(s.vaultKey, r.payload, auditAd(r.record_id));
        return { created_at: r.created_at, event: b.event, details: b.details, actor: b.actor };
      });
    };

    // ---- Classified tier ----
    self.isClassifiedUnlocked = function () { return !!s.rPriv; };
    self.unlockClassified = function (passphrase) {
      live();
      var k;
      try { k = rc.deriveRootKey(passphrase, s.rSalt); s.rPriv = rc.unwrapKey(k, s.rWrapped, C.AD_RESTRICTED_KEY); }
      catch (e) { audit('classified_unlock_failed'); return persist().then(function () { throw RelicError('Wrong passphrase. Classified fields stay locked.'); }); }
      finally { if (k) rc.memzero(k); }
      audit('classified_unlocked');
      return persist();
    };
    self.lockClassified = function () { if (s.rPriv) rc.memzero(s.rPriv); s.rPriv = null; };
    // Reveal a Classified record's hidden fields. Every reveal is written to the activity log.
    self.reveal = function (caseId, recordId) {
      live();
      var c = caseOf(caseId), r = c.byId[recordId];
      if (!r || !r.sealed) return {};
      if (!s.rPriv) throw RelicError('Classified fields are locked. Unlock them first.');
      var inner = JSON.parse(rc.fromUtf8(rc.openBox(s.rPub, s.rPriv, rc.fromB64(r.sealed))));
      if (inner.bind !== r._table + '|' + r.record_id + '|' + caseId) throw RelicError('Classified data does not belong to this record.');
      audit('classified_viewed', { case_id: caseId, record: r._table + '/' + r.record_id });
      persist();
      return inner.fields;
    };

    // ---- export (tip + data bundle). Classified fields are always withheld. ----
    self.exportTip = function (caseId, options) {
      live();
      options = options || {};
      var data = self.getCase(caseId), chain = self.verifyCase(caseId);
      var answers = (s.pack.quick_check || []).map(function (question, i) { return { question: question, answer: !!(options.quick_check && options.quick_check[i]) }; });
      // Photos, only when asked for, and never Classified ones (their observations are withheld anyway;
      // the attachment's own flag is checked too).
      var photos = {}, photoCount = 0;
      if (options.include_photos) {
        data.observations.forEach(function (o) {
          if (o.superseded_by || o.sealed || !o.attachment_ref) return;
          var row = attachmentRow(o.attachment_ref);
          if (!row || row.classified) return;
          var a = self.attachment(caseId, o.record_id);
          photos[o.record_id] = 'data:image/jpeg;base64,' + rc.toB64(a.bytes);
          rc.memzero(a.bytes); photoCount++;
        });
      }
      var ctx = { data: data, settings: clone(s.settings), pack: s.pack, quick_check: answers, chain: chain, now: now(), photos: photos };
      var out = { html: X.buildTipHTML(ctx), json: JSON.stringify(X.buildBundle(ctx), null, 2), filename: X.filename(data.summary.title, now()) };
      audit('tip_exported', { case_id: caseId, history_fingerprint: chain.head_hash, quick_check: answers.map(function (a) { return a.answer; }), photos: photoCount });
      var p = options.mark_referred ? self.updateCase(caseId, { mark_referred: true }) : persist();
      return p.then(function () { return out; });
    };

    // The encrypted vault file, for "Download encrypted backup".
    self.backupFile = function () {
      live();
      audit('backup_downloaded');
      var saving = persist(); // seals the database now (s.lastSealed), including the log entry above
      var file = rc.packVaultFile(s.salt, s.wrappedVK, s.lastSealed, s.blobs, s.vaultKey);
      return saving.then(function () { return file; });
    };

    // Save status, and a manual retry ("Save now") for when a save failed.
    self.saveState = function () { return { error: s.saveError ? s.saveError.message : null, where: s.adapter.label || '', kind: s.adapter.kind || 'custom' }; };
    self.onSaveState = function (fn) { s.onSave = fn; };
    self.saveNow = function () { live(); return persist().then(function () { if (s.saveError) throw s.saveError; }); };

    self.changePassphrase = function () { throw RelicError('Changing your passphrase is not available yet (planned).'); };

    // Wipe keys from memory and close the database. Best effort: see docs/CRYPTO.md for JavaScript's limits.
    self.lock = function () {
      if (s.locked) return s.saveChain.catch(function () {});
      var done = s.saveChain.catch(function () {}); // lock even if the last save failed
      rc.memzero(s.vaultKey); if (s.rPriv) rc.memzero(s.rPriv);
      s.cases.forEach(function (c) { rc.memzero(c.key); });
      try { s.db.close(); } catch (e) { /* already closed */ }
      s.cases = new Map(); s.blobs = new Map(); s.db = null; s.vaultKey = null; s.rPriv = null; s.settings = {}; s.locked = true;
      return done;
    };

    // Internal: write one activity-log entry and save (used by create/open).
    self._logAndSave = function (event, details) { audit(event, details); return persist(); };

    // Test hook only: lets the test suite reach the raw database to simulate tampering.
    self._unsafeDbForTests = function () { return s.db; };
  }

  // ---- loading ----------------------------------------------------------------------
  function loadAll(s) {
    s.cases = new Map();
    q(s.db, 'SELECT case_id, wrapped_key FROM case_keys').forEach(function (r) {
      s.cases.set(r.case_id, { case_id: r.case_id, key: rc.unwrapKey(s.vaultKey, r.wrapped_key, caseKeyAd(r.case_id)),
        head: { seq: -1, hash: C.GENESIS_HASH }, byId: {}, current: null, cases: [], entities: [], observations: [], relationships: [], indicators: [] });
    });
    TABLES.forEach(function (t) {
      q(s.db, 'SELECT * FROM ' + t + ' ORDER BY seq').forEach(function (r) {
        var c = s.cases.get(r.case_id);
        var body = rc.openJSON(c.key, r.payload, recordAd(t, r.record_id, r.case_id));
        var rec = Object.assign(body, { record_id: r.record_id, case_id: r.case_id, seq: r.seq, created_at: r.created_at,
          prev_record_hash: r.prev_record_hash, record_hash: r.record_hash, superseded_by: r.superseded_by, _table: t });
        c[t].push(rec); c.byId[rec.record_id] = rec;
        if (t === 'cases' && !rec.superseded_by) c.current = rec;
        if (rec.seq > c.head.seq) c.head = { seq: rec.seq, hash: rec.record_hash };
      });
    });
    var a = q(s.db, 'SELECT seq, record_hash FROM audit_log ORDER BY seq DESC LIMIT 1');
    s.auditHead = a.length ? { seq: a[0].seq, hash: a[0].record_hash } : { seq: -1, hash: C.GENESIS_HASH };
    s.rSalt = getMeta(s.db, 'restricted_salt');
    s.rPub = getMeta(s.db, 'restricted_public');
    s.rWrapped = getMeta(s.db, 'restricted_private_wrapped');
    s.derivSalt = rc.fromUtf8(getMeta(s.db, 'derivative_salt'));
    s.settings = rc.openJSON(s.vaultKey, getMeta(s.db, 'settings'), C.AD_SETTINGS);
    // Keep only the photo sections this vault's database lists; anything else in the file is ignored
    // (and dropped at the next save).
    var known = {};
    q(s.db, 'SELECT attachment_id FROM attachments').forEach(function (r) { known[r.attachment_id] = true; });
    s.blobs.forEach(function (b, id) { if (!known[id]) s.blobs.delete(id); });
  }

  function baseState(opts) {
    if (!opts.SQL || !opts.adapter || !opts.pack) throw RelicError('Vault needs SQL, adapter and pack.');
    return { SQL: opts.SQL, adapter: opts.adapter, pack: opts.pack, now: opts.now || Date.now,
      saveChain: Promise.resolve(), locked: false, rPriv: null, lastSealed: null, blobs: new Map(), saveError: null, onSave: null };
  }

  // Create a brand-new vault. Two Argon2id derivations (vault + Classified tier), so this takes ~1 second.
  function create(opts) {
    var pass = opts.passphrase || '';
    if (pass.length < C.MIN_PASSPHRASE_LENGTH) return Promise.reject(RelicError('Use a passphrase of at least ' + C.MIN_PASSPHRASE_LENGTH + ' characters. Several unrelated words work well.'));
    if (!String(opts.display_name || '').trim()) return Promise.reject(RelicError('Enter your name or initials.'));
    var s = baseState(opts);
    s.salt = rc.newSalt();
    var root = rc.deriveRootKey(pass, s.salt);
    s.vaultKey = rc.newKey();
    s.wrappedVK = rc.wrapKey(root, s.vaultKey, C.AD_VAULT_KEY);
    rc.memzero(root);

    s.db = new s.SQL.Database();
    migrate(s.db);
    var rSalt = rc.newSalt(), rRoot = rc.deriveRootKey(pass, rSalt), kp = rc.newBoxKeyPair();
    setMeta(s.db, 'format_version', rc.utf8(String(C.VAULT_FORMAT_VERSION)));
    setMeta(s.db, 'restricted_salt', rSalt);
    setMeta(s.db, 'restricted_public', kp.publicKey);
    setMeta(s.db, 'restricted_private_wrapped', rc.wrapKey(rRoot, kp.privateKey, C.AD_RESTRICTED_KEY));
    rc.memzero(rRoot); rc.memzero(kp.privateKey);
    setMeta(s.db, 'derivative_salt', rc.utf8(opts.pack.derivative_salt));
    var settings = { display_name: String(opts.display_name).trim(), org_name: String(opts.org_name || opts.pack.org_name || '').trim(), created_at: s.now() };
    setMeta(s.db, 'settings', rc.sealJSON(s.vaultKey, settings, C.AD_SETTINGS));
    loadAll(s);
    var v = new Vault(s);
    return v._logAndSave('vault_created', { pack: opts.pack.id }).then(function () { return v; });
  }

  // Open an existing vault file with the passphrase.
  function open(opts) {
    var s = baseState(opts), parts, root;
    try {
      parts = rc.unpackVaultFile(opts.fileBytes);
      root = rc.deriveRootKey(opts.passphrase || ' ', parts.salt);
      s.vaultKey = rc.unwrapKey(root, parts.wrappedVaultKey, C.AD_VAULT_KEY);
    } catch (e) {
      return Promise.reject(RelicError('Wrong passphrase, or this is not a RELIC vault file.'));
    } finally { if (root) rc.memzero(root); }
    var dbBytes, inner;
    try { inner = rc.splitVaultFile(s.vaultKey, parts.rest); dbBytes = rc.open(s.vaultKey, inner.sealedDb, C.AD_VAULT_DB); }
    catch (e) { rc.memzero(s.vaultKey); return Promise.reject(RelicError('The vault file is damaged: it failed its integrity check.')); }
    s.salt = parts.salt; s.wrappedVK = parts.wrappedVaultKey;
    s.blobs = inner.blobs;
    if (opts.blobs) opts.blobs.forEach(function (b, id) { if (!s.blobs.has(id)) s.blobs.set(id, b); });
    s.db = new s.SQL.Database(dbBytes);
    rc.memzero(dbBytes);
    migrate(s.db);
    loadAll(s);
    var v = new Vault(s);
    return v._logAndSave('vault_unlocked', {}).then(function () { return v; });
  }

  var api = { create: create, open: open, STATUSES: STATUSES, CONFIDENCE: CONFIDENCE, INDICATOR_KINDS: INDICATOR_KINDS, RelicError: RelicError };
  if (isNode) module.exports = api;
  else { root.RELIC = root.RELIC || {}; root.RELIC.vault = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
