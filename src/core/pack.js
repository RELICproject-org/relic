// Domain packs. The engine ships with generic defaults and knows nothing about any particular kind of
// investigation. A pack (plain JSON, wrapped in RELIC_PACK(...) so browsers can load it from disk
// without a network request) adds vocabulary: entity types, categories, relation types, the
// pre-referral quick check, stale threshold, and the tip footer.
(function (root) {
  'use strict';
  var C = (typeof module !== 'undefined' && module.exports) ? require('./constants.js') : root.RELIC.C;

  // Source types are a fixed engine enum (the data model depends on them). Packs may ADD more.
  var SOURCE_TYPES = [
    { id: 'tip', label: 'Tip' },
    { id: 'ad', label: 'Online ad' },
    { id: 'registry', label: 'Public registry' },
    { id: 'review_site', label: 'Review site' },
    { id: 'field_note', label: 'Field note' },
    { id: 'le_referral', label: 'LE referral' }
  ];

  var DEFAULTS = {
    id: 'generic',
    name: 'Generic (no pack loaded)',
    version: '1',
    org_name: '',
    derivative_salt: 'relic/generic/v1',
    stale_threshold_hours: C.DEFAULT_STALE_HOURS,
    default_source_type: 'tip',
    classification_tags: [],
    entity_types: [
      { id: 'person', label: 'Person', identifier: 'text' },
      { id: 'place', label: 'Place / address', identifier: 'address' },
      { id: 'business', label: 'Business', identifier: 'text' },
      { id: 'phone', label: 'Phone', identifier: 'phone' },
      { id: 'email', label: 'Email', identifier: 'email' },
      { id: 'username', label: 'Username', identifier: 'username' },
      { id: 'vehicle', label: 'Vehicle (plate)', identifier: 'plate' },
      { id: 'ad_account', label: 'Ad account', identifier: 'username' },
      { id: 'website', label: 'Website / URL', identifier: 'url' },
      { id: 'other', label: 'Other', identifier: 'text' }
    ],
    relation_types: [
      { id: 'related_to', label: 'is related to' },
      { id: 'same_as', label: 'is the same as' },
      { id: 'belongs_to', label: 'belongs to' }
    ],
    source_types_extra: [],
    quick_check: [
      'Is a source noted for every fact?',
      'Is the information still current?',
      'Have you checked for duplicates?'
    ],
    tip_footer: 'Compiled by {org} volunteers. Law enforcement validates all information independently.'
  };

  var registry = {};

  function validate(p) {
    if (!p || typeof p !== 'object') throw new Error('Pack must be an object');
    if (!/^[a-z0-9-]+$/.test(p.id || '')) throw new Error('Pack id must be lowercase letters, numbers and dashes');
    if (p.quick_check && p.quick_check.length > 3) throw new Error('Pack quick_check allows at most three questions');
    var kinds = ['phone', 'email', 'username', 'address', 'url', 'plate', 'text'];
    (p.entity_types || []).forEach(function (t) {
      if (!t.id || !t.label || kinds.indexOf(t.identifier) < 0) throw new Error('Bad entity type in pack: ' + JSON.stringify(t));
    });
    return p;
  }

  function registerPack(p) { validate(p); registry[p.id] = p; return p; }

  // Pack entries are added to the engine's list. A pack entry with the same id as a built-in one
  // updates it (e.g. a clearer label) but can never remove it.
  function unionById(base, extra) {
    var out = base.map(function (x) { return Object.assign({}, x); }), at = {};
    out.forEach(function (x, i) { at[x.id] = i; });
    (extra || []).forEach(function (x) {
      if (at[x.id] === undefined) { at[x.id] = out.length; out.push(Object.assign({}, x)); }
      else out[at[x.id]] = Object.assign(out[at[x.id]], x);
    });
    return out;
  }

  // Merge a pack over the defaults. Lists of typed things are unioned (a pack can relabel but not remove engine types);
  // scalar settings and vocabulary lists are replaced.
  function resolve(packId) {
    var p = packId ? registry[packId] : null;
    if (packId && !p) throw new Error('Pack not loaded: ' + packId);
    var d = JSON.parse(JSON.stringify(DEFAULTS));
    if (!p) return finish(d);
    var r = {};
    Object.keys(d).forEach(function (k) { r[k] = (p[k] !== undefined) ? p[k] : d[k]; });
    r.id = p.id; r.name = p.name || p.id;
    r.entity_types = unionById(d.entity_types, p.entity_types);
    r.relation_types = unionById(d.relation_types, p.relation_types);
    return finish(r);
  }

  function finish(r) {
    r.source_types = unionById(SOURCE_TYPES, r.source_types_extra);
    if (!r.source_types.some(function (s) { return s.id === r.default_source_type; })) r.default_source_type = 'tip';
    return r;
  }

  function loaded() { return Object.keys(registry); }

  // For Node (tests, tools): read a pack.js file's text and parse the JSON inside RELIC_PACK( ... ).
  function parsePackSource(src) {
    var m = /^RELIC_PACK\(/m.exec(src);
    var b = src.lastIndexOf(')');
    if (!m || b < m.index) throw new Error('Pack file must contain a line starting RELIC_PACK({ ...json... });');
    return JSON.parse(src.slice(m.index + 'RELIC_PACK('.length, b));
  }

  var api = { SOURCE_TYPES: SOURCE_TYPES, DEFAULTS: DEFAULTS, registerPack: registerPack, resolve: resolve,
    loaded: loaded, parsePackSource: parsePackSource, _reset: function () { registry = {}; } };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.RELIC = root.RELIC || {}; root.RELIC.packs = api;
    root.RELIC_PACK = function (p) { registerPack(p); }; // called by packs/*/pack.js
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
