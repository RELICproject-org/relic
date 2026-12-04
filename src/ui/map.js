// Network map: draws a case's entities and links (or the cross-case Connections) as an SVG diagram.
// Built entirely from SVG elements created in code; all labels are text nodes, so nothing a user typed
// can become markup. No libraries, no network. The text lists remain the primary, accessible view;
// the map is an extra, with keyboard-focusable nodes and a details panel.
(function (root) {
  'use strict';
  var R = root.RELIC, D = R.dom, h = D.h, NS = 'http://www.w3.org/2000/svg';
  var MAX_NODES = 60;
  function A() { return R.app; }

  function el(tag, attrs, text) {
    var e = root.document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, String(attrs[k])); });
    if (text !== undefined) e.appendChild(root.document.createTextNode(String(text)));
    return e;
  }
  function trunc(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  // model: { nodes: [{ id, label, sub, shape: 'circle'|'square', classified, ring, size }], edges: [{ from, to, cls, title }] }
  // opts: { describe(id) -> DOM node(s), ariaLabel }
  function render(container, model, opts) {
    var capped = R.graph.cap(model.nodes, model.edges, MAX_NODES);
    var width = Math.max(320, Math.min(1100, container.clientWidth || 800));
    var height = Math.round(Math.min(560, Math.max(340, width * 0.6)));
    var narrow = width < 560, maxLabel = narrow ? 18 : 26;
    var pos = R.graph.layout(capped.nodes, capped.edges, { width: width, height: height, pad: narrow ? 44 : 56 });

    var svg = el('svg', { viewBox: '0 0 ' + width + ' ' + height, width: width, height: height, role: 'group', 'aria-label': opts.ariaLabel || 'Network map', class: 'map-svg' });
    var edgeEls = [];
    capped.edges.forEach(function (e) {
      var a = pos[e.from], b = pos[e.to];
      if (!a || !b) return;
      var line = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'edge ' + (e.cls || '') });
      if (e.title) line.appendChild(el('title', {}, e.title));
      line.__ends = [e.from, e.to];
      edgeEls.push(line); svg.appendChild(line);
    });

    var details = h('div', { class: 'map-details', 'aria-live': 'polite' },
      h('p', { class: 'small muted' }, 'Select a dot (click, or Tab then Enter) to see its details.'));
    var nodeEls = {};
    function select(id) {
      Object.keys(nodeEls).forEach(function (k) { nodeEls[k].classList.toggle('sel', k === id); });
      edgeEls.forEach(function (l) { l.classList.toggle('hl', l.__ends.indexOf(id) >= 0); });
      D.clear(details);
      D.append(details, opts.describe(id));
    }

    capped.nodes.forEach(function (nd) {
      var p = pos[nd.id], r = nd.size || 10;
      var g = el('g', { class: 'node' + (nd.classified ? ' cls' : '') + (nd.ring ? ' ring' : '') + (nd.shape === 'square' ? ' sq' : ''),
        transform: 'translate(' + p.x + ',' + p.y + ')', tabindex: '0', role: 'button',
        'aria-label': nd.label + (nd.sub ? ', ' + nd.sub : '') });
      if (nd.shape === 'square') g.appendChild(el('rect', { x: -r, y: -r, width: 2 * r, height: 2 * r, rx: 2 }));
      else g.appendChild(el('circle', { r: r }));
      // Labels near the left/right edge align inward so they're never cut off.
      var edge = narrow ? 110 : 140;
      var anchor = p.x < edge ? 'start' : (p.x > width - edge ? 'end' : 'middle');
      var tx = anchor === 'start' ? -r : (anchor === 'end' ? r : 0);
      g.appendChild(el('text', { x: tx, y: r + 15, 'text-anchor': anchor, class: 'lbl' }, trunc(nd.label, maxLabel)));
      if (nd.sub) g.appendChild(el('text', { x: tx, y: r + 28, 'text-anchor': anchor, class: 'sub' }, trunc(nd.sub, maxLabel + 4)));
      g.appendChild(el('title', {}, nd.label + (nd.sub ? ' — ' + nd.sub : '')));
      g.addEventListener('click', function () { select(nd.id); });
      g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(nd.id); } });
      nodeEls[nd.id] = g; svg.appendChild(g);
    });

    var frame = h('div', { class: 'map-frame' });
    frame.appendChild(svg);
    D.append(container, [frame,
      capped.hidden ? h('p', { class: 'small muted' }, 'Showing the ' + capped.nodes.length + ' most-connected items; ' + capped.hidden + ' more are in the list view.') : null,
      details]);
  }

  // ---------------------------------------------------------------- one case
  function caseMap(panel, data, ents, elsewhere) {
    var app = A(), entities = data.entities.filter(function (e) { return !e.superseded_by; });
    if (!entities.length) { panel.appendChild(h('div', { class: 'empty' }, 'Nothing to map yet. Add entities and link them to see the network.')); return; }
    var rels = data.relationships.filter(function (r) { return !r.superseded_by; });
    var deg = {}; rels.forEach(function (r) { deg[r.from_entity_id] = (deg[r.from_entity_id] || 0) + 1; deg[r.to_entity_id] = (deg[r.to_entity_id] || 0) + 1; });
    var obsCount = {}; data.observations.forEach(function (o) { if (!o.superseded_by) obsCount[o.entity_id] = (obsCount[o.entity_id] || 0) + 1; });

    panel.appendChild(h('p', { class: 'map-legend small muted' },
      h('span', { class: 'lg lg-confirmed' }, 'confirmed'), h('span', { class: 'lg lg-probable' }, 'probable'), h('span', { class: 'lg lg-possible' }, 'possible'),
      h('span', { class: 'lg lg-ring' }, 'also in another case'), h('span', { class: 'lg lg-cls' }, 'Classified')));
    if (!rels.length) panel.appendChild(h('p', { class: 'small muted' }, 'No links yet: use "Link entities" to draw lines between them.'));

    render(panel, {
      nodes: entities.map(function (e) {
        var hidden = e.sealed && !app.revealed[e.record_id];
        return { id: e.record_id, label: app.entityText(e), sub: app.typeLabel(e.entity_type), classified: hidden,
          ring: !!(elsewhere && elsewhere[e.record_id]), size: Math.min(18, 9 + 2 * (deg[e.record_id] || 0)) };
      }),
      edges: rels.map(function (r) {
        return { from: r.from_entity_id, to: r.to_entity_id, cls: 'conf-' + r.confidence,
          title: app.entityText(ents[r.from_entity_id]) + ' ' + app.relLabel(r.relation_type) + ' ' + app.entityText(ents[r.to_entity_id]) + ' (' + r.confidence + ')' };
      })
    }, {
      ariaLabel: 'Network map of this case',
      describe: function (id) {
        var e = ents[id], hidden = e.sealed && !app.revealed[id];
        var mine = rels.filter(function (r) { return r.from_entity_id === id || r.to_entity_id === id; });
        return [
          h('p', null, h('span', { class: 'tag' }, app.typeLabel(e.entity_type)), ' ', hidden ? app.classifiedBadge() : null),
          h('p', { class: 'content' }, h('strong', null, app.entityText(e))),
          h('p', { class: 'small muted' }, (obsCount[id] || 0) + ' observation' + (obsCount[id] === 1 ? '' : 's') + ' · ' + mine.length + ' link' + (mine.length === 1 ? '' : 's')),
          mine.length ? h('ul', { class: 'small' }, mine.map(function (r) {
            return h('li', null, app.entityText(ents[r.from_entity_id]) + ' — ' + app.relLabel(r.relation_type) + ' → ' + app.entityText(ents[r.to_entity_id]) + ' (' + app.labels.CONF_LABEL[r.confidence].toLowerCase() + ')');
          })) : null,
          (elsewhere && elsewhere[id]) ? h('p', { class: 'small' }, 'Also in: ', app.caseLinks(elsewhere[id])) : null,
          h('div', { class: 'item-actions' },
            hidden ? h('button', { class: 'btn small ghost', type: 'button', onclick: function () { R.forms.revealClassified(app.caseId, id); } }, 'Reveal') : null,
            h('button', { class: 'btn small ghost', type: 'button', onclick: function () { R.forms.quickCapture({ caseId: app.caseId, entityId: id }); } }, '+ Observation about this'))
        ];
      }
    });
  }

  // ---------------------------------------------------------------- across cases
  function connections(view, shared) {
    var app = A(), cases = {}, nodes = [], edges = [];
    shared.forEach(function (g, i) {
      var gid = 'id:' + i;
      nodes.push({ id: gid, label: g.label === null ? 'Classified ' + app.typeLabel(g.entity_type).toLowerCase() : g.label,
        sub: app.typeLabel(g.entity_type), classified: g.label === null, size: Math.min(16, 8 + 2 * g.cases.length) });
      g.cases.forEach(function (c) {
        if (!cases[c.case_id]) { cases[c.case_id] = { title: c.title, n: 0 }; nodes.push({ id: 'case:' + c.case_id, label: c.title || 'Untitled case', sub: 'case', shape: 'square', size: 11 }); }
        cases[c.case_id].n++;
        edges.push({ from: gid, to: 'case:' + c.case_id, cls: 'conf-confirmed', title: c.title });
      });
    });
    var box = h('section', { class: 'map-section', 'aria-label': 'Map of connections across cases' });
    view.appendChild(box);
    box.appendChild(h('p', { class: 'map-legend small muted' }, h('span', { class: 'lg lg-case' }, 'case'), h('span', { class: 'lg lg-dot' }, 'shared identifier'), h('span', { class: 'lg lg-cls' }, 'Classified')));
    render(box, { nodes: nodes, edges: edges }, {
      ariaLabel: 'Map of identifiers shared across your cases',
      describe: function (id) {
        if (id.indexOf('case:') === 0) {
          var cid = id.slice(5);
          return [h('p', { class: 'content' }, h('strong', null, cases[cid].title || 'Untitled case')),
            h('p', { class: 'small muted' }, cases[cid].n + ' shared identifier' + (cases[cid].n === 1 ? '' : 's')),
            h('div', { class: 'item-actions' }, h('button', { class: 'btn small', type: 'button', onclick: function () { app.go('case', cid); } }, 'Open case'))];
        }
        var g = shared[Number(id.slice(3))];
        return [h('p', null, h('span', { class: 'tag' }, app.typeLabel(g.entity_type)), ' ', g.label === null ? app.classifiedBadge() : null),
          h('p', { class: 'content' }, h('strong', null, g.label === null ? 'Classified ' + app.typeLabel(g.entity_type).toLowerCase() : g.label)),
          h('p', { class: 'small' }, 'In: ', app.caseLinks(g.cases))];
      }
    });
  }

  R.mapView = { caseMap: caseMap, connections: connections, render: render };
})(globalThis);
