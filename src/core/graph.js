// Network-map layout. Pure and deterministic: the same nodes and links always produce the same
// picture (no randomness), so a case looks the same every time it's opened. A small force-directed
// layout (Fruchterman-Reingold) with a pull toward the centre so separate groups stay on screen.
(function (root) {
  'use strict';

  // nodes: [{ id }...] in a stable order; edges: [{ from, to }...]; opts: { width, height, pad, iterations }
  // Returns { id: { x, y } } with every point inside the padded box.
  function layout(nodes, edges, opts) {
    opts = opts || {};
    var W = opts.width || 800, H = opts.height || 520, pad = opts.pad == null ? 40 : opts.pad;
    var iw = Math.max(1, W - 2 * pad), ih = Math.max(1, H - 2 * pad);
    var n = nodes.length, pos = {}, idx = {};
    if (!n) return pos;
    nodes.forEach(function (nd, i) { idx[nd.id] = i; });
    var cx = W / 2, cy = H / 2;
    if (n === 1) { pos[nodes[0].id] = { x: cx, y: cy }; return pos; }

    // Start on an ellipse, in input order (deterministic).
    var P = nodes.map(function (nd, i) {
      var a = (2 * Math.PI * i) / n;
      return { x: cx + (iw / 2) * 0.8 * Math.cos(a), y: cy + (ih / 2) * 0.8 * Math.sin(a) };
    });
    var E = edges.filter(function (e) { return idx[e.from] !== undefined && idx[e.to] !== undefined && e.from !== e.to; })
      .map(function (e) { return [idx[e.from], idx[e.to]]; });

    var k = Math.sqrt((iw * ih) / n) * 0.75;          // ideal distance between nodes
    var iterations = opts.iterations || 300;
    var t = Math.min(iw, ih) / 8;                       // "temperature": max move per step, cools to 0
    for (var it = 0; it < iterations; it++) {
      var D = P.map(function () { return { x: 0, y: 0 }; });
      for (var i = 0; i < n; i++) {
        for (var j = i + 1; j < n; j++) {
          var dx = P[i].x - P[j].x, dy = P[i].y - P[j].y;
          var d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = 0.1 * (i - j); dy = 0.1; d2 = dx * dx + dy * dy; } // deterministic nudge
          var d = Math.sqrt(d2), f = (k * k) / d;
          D[i].x += (dx / d) * f; D[i].y += (dy / d) * f;
          D[j].x -= (dx / d) * f; D[j].y -= (dy / d) * f;
        }
      }
      E.forEach(function (e) {
        var a = e[0], b = e[1], dx = P[a].x - P[b].x, dy = P[a].y - P[b].y;
        var d = Math.sqrt(dx * dx + dy * dy) || 0.01, f = (d * d) / k;
        D[a].x -= (dx / d) * f; D[a].y -= (dy / d) * f;
        D[b].x += (dx / d) * f; D[b].y += (dy / d) * f;
      });
      for (var m = 0; m < n; m++) {
        D[m].x += (cx - P[m].x) * 0.05 * (k / 10);      // gentle pull to the centre
        D[m].y += (cy - P[m].y) * 0.05 * (k / 10);
        var len = Math.sqrt(D[m].x * D[m].x + D[m].y * D[m].y) || 1;
        var step = Math.min(len, t);
        P[m].x = Math.min(W - pad, Math.max(pad, P[m].x + (D[m].x / len) * step));
        P[m].y = Math.min(H - pad, Math.max(pad, P[m].y + (D[m].y / len) * step));
      }
      t = Math.max(0.5, t * 0.985);
    }
    nodes.forEach(function (nd, i) { pos[nd.id] = { x: Math.round(P[i].x * 10) / 10, y: Math.round(P[i].y * 10) / 10 }; });
    return pos;
  }

  // Keep the most-connected nodes when a graph is too big to draw legibly.
  function cap(nodes, edges, max) {
    if (nodes.length <= max) return { nodes: nodes, edges: edges, hidden: 0 };
    var deg = {};
    edges.forEach(function (e) { deg[e.from] = (deg[e.from] || 0) + 1; deg[e.to] = (deg[e.to] || 0) + 1; });
    var keep = nodes.map(function (nd, i) { return { nd: nd, i: i, d: deg[nd.id] || 0 }; })
      .sort(function (a, b) { return b.d - a.d || a.i - b.i; }).slice(0, max)
      .sort(function (a, b) { return a.i - b.i; }).map(function (x) { return x.nd; });
    var ok = {}; keep.forEach(function (nd) { ok[nd.id] = true; });
    return { nodes: keep, edges: edges.filter(function (e) { return ok[e.from] && ok[e.to]; }), hidden: nodes.length - keep.length };
  }

  var api = { layout: layout, cap: cap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RELIC = root.RELIC || {}; root.RELIC.graph = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
