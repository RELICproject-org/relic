// Tiny DOM helpers. Everything a user typed is inserted as TEXT (never parsed as HTML), so case
// content can't inject code into the app. tools/hardening.js forbids innerHTML-style APIs entirely.
(function (root) {
  'use strict';
  var doc = root.document;

  // h('button', {class:'btn', onclick: fn}, 'Label', childNode, [more])
  function h(tag, attrs) {
    var el = doc.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'required' || k === 'autofocus') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(c instanceof root.Node ? c : doc.createTextNode(String(c)));
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function svg(paths, attrs) {
    var NS = 'http://www.w3.org/2000/svg', s = doc.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    Object.keys(attrs || {}).forEach(function (k) { s.setAttribute(k, attrs[k]); });
    paths.forEach(function (p) {
      var e = doc.createElementNS(NS, p[0]);
      Object.keys(p[1]).forEach(function (k) { e.setAttribute(k, p[1][k]); });
      s.appendChild(e);
    });
    return s;
  }
  function lockIcon() {
    return svg([['rect', { x: '3', y: '7', width: '10', height: '8', rx: '1', fill: 'currentColor' }],
      ['path', { d: 'M5 7V5a3 3 0 0 1 6 0v2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8' }]]);
  }

  // Native <dialog>: focus is trapped and Escape closes it. Returns {dialog, close}.
  function modal(build, opts) {
    opts = opts || {};
    var dlg = h('dialog', { 'aria-labelledby': 'dlg-title' });
    var close = function () { if (dlg.open) dlg.close(); };
    dlg.addEventListener('close', function () { if (dlg.parentNode) dlg.parentNode.removeChild(dlg); if (opts.onClose) opts.onClose(); });
    append(dlg, build(close));
    doc.body.appendChild(dlg);
    dlg.showModal();
    var first = dlg.querySelector('[autofocus]') || dlg.querySelector('input, select, textarea, button');
    if (first) first.focus();
    return { dialog: dlg, close: close };
  }

  function closeAllModals() { Array.prototype.forEach.call(doc.querySelectorAll('dialog'), function (d) { if (d.open) d.close(); }); }

  var toastRegion = null;
  function toast(msg, kind) {
    if (!toastRegion) { toastRegion = h('div', { class: 'toast-region', role: 'status', 'aria-live': 'polite' }); doc.body.appendChild(toastRegion); }
    var t = h('div', { class: 'toast' + (kind === 'error' ? ' error' : '') }, msg);
    clear(toastRegion); // one message at a time; a new one replaces the last
    toastRegion.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, kind === 'error' ? 6000 : 3500);
  }

  // Save a generated file to the user's computer. No network: the bytes come from memory.
  function download(filename, data, type) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: type || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: filename, class: 'visually-hidden' });
    doc.body.appendChild(a); a.click(); doc.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  }

  function field(labelText, control, hint, id) {
    id = id || ('f' + Math.random().toString(36).slice(2, 9));
    control.id = id;
    var hintEl = hint ? h('span', { class: 'hint', id: id + '-hint' }, hint) : null;
    if (hintEl) control.setAttribute('aria-describedby', id + '-hint');
    return h('div', { class: 'field' }, h('label', { for: id }, labelText), control, hintEl);
  }
  function select(options, value, attrs) {
    var s = h('select', attrs || {});
    options.forEach(function (o) { s.appendChild(h('option', { value: o.value, selected: o.value === value, disabled: o.disabled }, o.label)); });
    return s;
  }
  function checkbox(labelText, checked, attrs) {
    var c = h('input', Object.assign({ type: 'checkbox', checked: checked }, attrs || {}));
    return { el: h('label', { class: 'check' }, c, h('span', null, labelText)), input: c };
  }

  root.RELIC = root.RELIC || {};
  root.RELIC.dom = { h: h, append: append, clear: clear, lockIcon: lockIcon, modal: modal, closeAllModals: closeAllModals,
    toast: toast, download: download, field: field, select: select, checkbox: checkbox };
})(globalThis);
