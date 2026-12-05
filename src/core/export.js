// Export: the one-page tip (Cover Page) and the JSON data bundle.
// The tip is a self-contained HTML page (no scripts, no external anything) that prints on one page.
// Tone: an organized heads-up from volunteers. Classified fields are always withheld.
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var F = isNode ? require('./freshness.js') : root.RELIC.freshness;

  var STATUS_LABEL = { open: 'Open', pending: 'Pending', referral_sent: 'Referral sent', closed: 'Closed' };
  var CONF_LABEL = { confirmed: 'confirmed', probable: 'probable', possible: 'possible' };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmtDateTime(ts) { var d = new Date(ts); return fmtDate(ts) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function label(list, id) { var x = (list || []).filter(function (t) { return t.id === id; })[0]; return x ? x.label : id; }
  function isUrl(s) { return /^https?:\/\/\S+$/i.test(String(s || '')); }

  function footerText(pack, settings) {
    var org = String(settings.org_name || '').trim();
    var t = pack.tip_footer || '';
    return org ? t.replace('{org}', org) : t.replace('{org} ', '').replace('{org}', '');
  }

  function entityName(e) { return e.sealed ? 'Classified (withheld)' : e.display_value; }

  // "Where to re-check": every distinct source once, grouped by source type (in the pack's order),
  // newest first within a group, so law enforcement can retrace the volunteer's steps.
  // Classified observations are never listed; only counted.
  function sourceKey(type, src) {
    var t = String(src || '').trim().replace(/\s+/g, ' ');
    if (isUrl(t)) t = t.replace(/\/+$/, '');
    return type + '\u0000' + t.toLowerCase();
  }
  function sourcesToRecheck(observations, pack) {
    var map = {}, withheld = 0;
    observations.forEach(function (o) {
      if (o.superseded_by) return;
      if (o.sealed) { withheld++; return; }
      var k = sourceKey(o.source_type, o.source_url_or_location);
      var g = map[k] || (map[k] = { source_type: o.source_type, source: String(o.source_url_or_location).trim(), facts: 0, first_seen: o.captured_at, last_seen: o.captured_at });
      g.facts++;
      if (o.captured_at < g.first_seen) { g.first_seen = o.captured_at; g.source = String(o.source_url_or_location).trim(); } // show it as first logged
      if (o.captured_at > g.last_seen) g.last_seen = o.captured_at;
    });
    var order = (pack.source_types || []).map(function (t) { return t.id; });
    var list = Object.keys(map).map(function (k) { return map[k]; });
    list.sort(function (a, b) {
      var oa = order.indexOf(a.source_type), ob = order.indexOf(b.source_type);
      if (oa < 0) oa = order.length; if (ob < 0) ob = order.length;
      return oa - ob || b.last_seen - a.last_seen || (a.source < b.source ? -1 : 1);
    });
    return { sources: list, withheld: withheld };
  }
  function sourceHTML(src) {
    return isUrl(src) ? '<a class="mono" href="' + esc(src) + '" rel="noopener noreferrer">' + esc(src) + '</a>' : esc(src);
  }

  function buildTipHTML(ctx) {
    var d = ctx.data, s = d.summary, pack = ctx.pack, now = ctx.now;
    var ents = d.entities.filter(function (e) { return !e.superseded_by; });
    var byId = {}; d.entities.forEach(function (e) { byId[e.record_id] = e; });
    var obs = d.observations.filter(function (o) { return !o.superseded_by; }).slice().sort(function (a, b) { return a.captured_at - b.captured_at; });
    var rels = d.relationships.filter(function (r) { return !r.superseded_by; });
    var withheld = ents.filter(function (e) { return e.sealed; }).length + obs.filter(function (o) { return o.sealed; }).length;
    var fresh = F.caseState(s, now, pack.stale_threshold_hours);
    var newest = s.newest_observation_at;
    var names = {};
    obs.forEach(function (o) { names[o.captured_by] = true; });

    // Key identifiers grouped by type, e.g. "Phone: +1 (813) 555-0142"
    var groups = {};
    ents.filter(function (e) { return !e.sealed; }).forEach(function (e) {
      var k = label(pack.entity_types, e.entity_type); (groups[k] = groups[k] || []).push(e.display_value);
    });
    var keyRows = Object.keys(groups).map(function (k) {
      return '<tr><th>' + esc(k) + '</th><td>' + groups[k].map(esc).join('<br>') + '</td></tr>';
    }).join('');

    // Photos arrive as data: URLs built by the vault (only for non-Classified observations, only when
    // the volunteer ticked "include photos"). Nothing else may become an image source.
    var photos = {};
    Object.keys(ctx.photos || {}).forEach(function (k) { if (/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(ctx.photos[k])) photos[k] = ctx.photos[k]; });
    var hasPhotos = Object.keys(photos).length > 0;
    var obsRows = obs.map(function (o) {
      var src = o.sealed ? 'Withheld' : (isUrl(o.source_url_or_location) ? '<span class="mono">' + esc(o.source_url_or_location) + '</span>' : esc(o.source_url_or_location));
      return '<tr><td class="mono nowrap">' + esc(fmtDate(o.captured_at)) + '<br><span class="age">' + esc(F.ageLabel(o.captured_at, now)) + '</span></td>' +
        '<td>' + (o.sealed ? '<em>Classified: withheld</em>' : esc(o.content_text)) +
        (photos[o.record_id] ? '<figure><img src="' + photos[o.record_id] + '" alt="Photo for this observation"></figure>' : '') +
        '<div class="meta">About: ' + esc(byId[o.entity_id] ? entityName(byId[o.entity_id]) : '') + ' · ' + esc(label(pack.source_types, o.source_type)) + ' · ' + src + ' · noted by ' + esc(o.captured_by) + '</div></td></tr>';
    }).join('');

    var recheck = sourcesToRecheck(d.observations, pack), lastType = null;
    var recheckRows = recheck.sources.map(function (g) {
      var head = g.source_type !== lastType ? '<tr class="grp"><th colspan="3">' + esc(label(pack.source_types, g.source_type)) + '</th></tr>' : '';
      lastType = g.source_type;
      var age = F.ageLabel(g.last_seen, now);
      return head + '<tr><td>' + sourceHTML(g.source) + '</td>' +
        '<td class="nowrap meta">' + g.facts + ' fact' + (g.facts === 1 ? '' : 's') + '</td>' +
        '<td class="nowrap meta">last seen ' + esc(fmtDate(g.last_seen)) + ' (' + esc(age === 'Today' ? 'today' : age + ' ago') + ')' +
        (g.first_seen !== g.last_seen ? '<br>first seen ' + esc(fmtDate(g.first_seen)) : '') + '</td></tr>';
    }).join('');

    var relRows = rels.map(function (r) {
      return '<li>' + esc(entityName(byId[r.from_entity_id] || {})) + ' <strong>' + esc(label(pack.relation_types, r.relation_type)) + '</strong> ' +
        esc(entityName(byId[r.to_entity_id] || {})) + ' <span class="meta">(' + esc(CONF_LABEL[r.confidence]) + ')</span></li>';
    }).join('');

    var checks = ctx.quick_check.map(function (q) {
      return '<li>' + (q.answer ? '&#9745;' : '&#9744;') + ' ' + esc(q.question) + '</li>';
    }).join('');

    return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'' + (hasPhotos ? '; img-src data:' : '') + '">' +
      '<meta name="referrer" content="no-referrer">' +
      '<title>Tip summary: ' + esc(s.title) + '</title><style>' + TIP_CSS + '</style></head><body><main>' +
      '<header><p class="kicker mono">TIP SUMMARY · prepared ' + esc(fmtDateTime(now)) + '</p>' +
      '<h1>' + esc(s.title) + '</h1>' +
      '<p class="sub">' + (s.classification_tag ? esc(s.classification_tag) + ' · ' : '') + esc(STATUS_LABEL[s.status] || s.status) +
      ' · most recent fact: <strong>' + (newest ? esc(F.ageLabel(newest, now) === 'Today' ? 'today' : F.ageLabel(newest, now) + ' ago') + ' (' + esc(fmtDate(newest)) + ')' : 'none yet') + '</strong>' +
      (fresh.state === 'stale' ? ' · <span class="warn">older than ' + esc(pack.stale_threshold_hours) + ' hours</span>' : '') + '</p></header>' +
      (keyRows ? '<section><h2>Key details to check</h2><table class="keys">' + keyRows + '</table></section>' : '') +
      '<section><h2>What was seen (' + obs.length + ')</h2>' + (obsRows ? '<table class="obs">' + obsRows + '</table>' : '<p>No observations logged.</p>') + '</section>' +
      (recheckRows || recheck.withheld ? '<section><h2>Where to re-check (' + recheck.sources.length + ' source' + (recheck.sources.length === 1 ? '' : 's') + ')</h2>' +
        '<p class="meta">Each source once, so the information can be retraced and validated independently. Ads and listings can be taken down quickly; check the most recent first.</p>' +
        (recheckRows ? '<table class="recheck">' + recheckRows + '</table>' : '') +
        (recheck.withheld ? '<p class="meta">' + recheck.withheld + ' Classified observation' + (recheck.withheld === 1 ? '\'s source is' : 's\' sources are') + ' withheld and can be shared directly on request.</p>' : '') +
        '</section>' : '') +
      (relRows ? '<section><h2>Connections</h2><ul class="rels">' + relRows + '</ul></section>' : '') +
      '<section class="two"><div><h2>Who noticed</h2><p>' + esc(Object.keys(names).join(', ') || 'n/a') + (ctx.settings.org_name ? ' (' + esc(ctx.settings.org_name) + ')' : '') + '</p>' +
      (withheld ? '<p class="meta">' + withheld + ' sensitive item' + (withheld === 1 ? ' was' : 's were') + ' withheld from this summary and can be shared directly on request.</p>' : '') + '</div>' +
      '<div><h2>Quick check before sending</h2><ul class="checks">' + checks + '</ul></div></section>' +
      '<footer><p>' + esc(footerText(pack, ctx.settings)) + '</p>' +
      '<p class="mono meta">RELIC case history fingerprint ' + esc(ctx.chain.head_hash.slice(0, 16)) + ' · ' + ctx.chain.count + ' records' + (ctx.chain.ok ? '' : ' · history check reported problems') + '</p></footer>' +
      '</main></body></html>\n';
  }

  var TIP_CSS = [
    '*{box-sizing:border-box}body{margin:0;background:#fff;color:#111;font:14px/1.45 -apple-system,system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}',
    'main{max-width:780px;margin:0 auto;padding:28px 24px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    'header{border-bottom:4px solid #111;padding-bottom:12px;margin-bottom:16px}.kicker{font-size:11px;letter-spacing:.08em;color:#555;margin:0 0 6px}',
    'h1{font-size:24px;margin:0 0 6px;line-height:1.2}.sub{margin:0;color:#333}.warn{color:#8a4b00;font-weight:600}',
    'h2{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#555;margin:18px 0 6px;font-weight:600}',
    'table{width:100%;border-collapse:collapse}td,th{text-align:left;vertical-align:top;padding:6px 8px;border-top:1px solid #e3e3e3}',
    '.keys th{width:30%;font-weight:600}.keys td{font-size:15px}.obs td:first-child{width:92px}.nowrap{white-space:nowrap}',
    '.age{font-size:11px;color:#555}.meta{font-size:12px;color:#555;margin-top:2px}ul{margin:0;padding-left:18px}.checks{list-style:none;padding:0}',
    '.two{display:grid;grid-template-columns:1fr 1fr;gap:24px}footer{margin-top:22px;border-top:1px solid #111;padding-top:10px}footer p{margin:0 0 4px}',
    '.recheck .grp th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#555;font-weight:600;padding-top:10px}',
    '.recheck td:first-child{word-break:break-all}.recheck a{color:#1f3a8a}',
    'figure{margin:8px 0 4px}figure img{display:block;max-width:100%;max-height:320px;border:1px solid #e3e3e3}@media print{figure{break-inside:avoid}}',
    '@media (max-width:600px){.two{grid-template-columns:1fr}}@media print{main{padding:0}body{font-size:12px}}'
  ].join('');

  // The data bundle: the full case (history included) as JSON. Indicators are not included
  // (they are shared deliberately, separately). Classified values are withheld.
  function scrub(r) {
    var o = JSON.parse(JSON.stringify(r));
    if (o.sealed) { delete o.sealed; delete o.attachment; delete o.attachment_ref; o.withheld_fields = o.classified_fields; }
    delete o.classified_fields;
    return o;
  }
  function buildBundle(ctx) {
    var d = ctx.data;
    return {
      format: 'relic-case-bundle', format_version: 1,
      exported_at: new Date(ctx.now).toISOString(),
      exported_by: ctx.settings.display_name, organization: ctx.settings.org_name || null,
      note: footerText(ctx.pack, ctx.settings),
      pack: { id: ctx.pack.id, version: ctx.pack.version },
      case: { case_id: d.summary.case_id, title: d.summary.title, status: d.summary.status, classification_tag: d.summary.classification_tag,
        created_at: new Date(d.summary.created_at).toISOString(), last_referred_at: d.summary.last_referred_at ? new Date(d.summary.last_referred_at).toISOString() : null },
      quick_check: ctx.quick_check,
      sources_to_recheck: sourcesToRecheck(d.observations, ctx.pack).sources.map(function (g) {
        return { source_type: g.source_type, source: g.source, facts: g.facts,
          first_seen: new Date(g.first_seen).toISOString(), last_seen: new Date(g.last_seen).toISOString() };
      }),
      history: { record_count: ctx.chain.count, fingerprint: ctx.chain.head_hash, intact: ctx.chain.ok },
      case_versions: d.history.map(scrub),
      entities: d.entities.map(scrub),
      observations: d.observations.map(scrub),
      relationships: d.relationships.map(scrub)
    };
  }

  function filename(title, now) {
    var slug = String(title || 'case').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'case';
    return 'relic-tip-' + slug + '-' + fmtDate(now);
  }

  var api = { buildTipHTML: buildTipHTML, buildBundle: buildBundle, sourcesToRecheck: sourcesToRecheck, filename: filename, esc: esc, fmtDate: fmtDate, fmtDateTime: fmtDateTime };
  if (isNode) module.exports = api;
  else { root.RELIC = root.RELIC || {}; root.RELIC.exporter = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
