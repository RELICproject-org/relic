#!/usr/bin/env node
// Hardening scan: greps RELIC's own code (not vendor/) for things Phase 1 must never do.
// Run alone with `npm run audit:offline`; it also runs inside `npm test`.
'use strict';
const fs = require('fs');
const path = require('path');

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(js|html|css|json|sql)$/.test(name)) out.push(p);
  }
  return out;
}

function grep(files, re, root, opts) {
  opts = opts || {};
  const hits = [];
  for (const f of files) {
    const rel = path.relative(root, f);
    if (opts.skip && opts.skip(rel)) continue;
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (opts.ignoreComments && /^\s*(\/\/|\*|\/\*|--)/.test(line)) return;
      if (re.test(line) && !(opts.allow && opts.allow(rel, line))) hits.push(rel + ':' + (i + 1) + '  ' + line.trim().slice(0, 120));
    });
  }
  return hits;
}

const REMOTE_LOAD = /(src|href)\s*=\s*["']\s*(https?:)?\/\/|@import\s+url\(\s*["']?https?:|url\(\s*["']?https?:/i;

// The one exception: on the website's HTML pages, a plain <a> link (which loads nothing until a person clicks it)
// to RELIC's own GitHub repository, with rel="noopener" and no attributes besides class, href and rel.
// Only that tag is set aside; anything else on the same line is still scanned.
const PROJECT_REPO = /^https:\/\/github\.com\/RELICproject-org\/relic(\/[A-Za-z0-9._-]+)*$/;
function isProjectLink(tag) {
  if (!/^<a(\s+(class|href|rel)="[^"]*")+>$/.test(tag)) return false;
  const names = [], attrs = {};
  tag.replace(/\s(class|href|rel)="([^"]*)"/g, (m, name, value) => { names.push(name); attrs[name] = value; return m; });
  return new Set(names).size === names.length && attrs.rel === 'noopener' &&
    PROJECT_REPO.test(attrs.href || '') && !/\/\.{1,2}(\/|$)/.test(attrs.href);
}
function onlyProjectLinks(rel, line) {
  if (!/^site[\\/].*\.html$/.test(rel)) return false;
  return !REMOTE_LOAD.test(line.replace(/<a\s[^<>]*>/g, tag => (isProjectLink(tag) ? '' : tag)));
}

// True if the /* block of site/_headers (Cloudflare Pages) sends Cache-Control with no-transform. Comments don't count.
function siteForbidsTransform(root) {
  const file = path.join(root, 'site', '_headers');
  if (!fs.existsSync(file)) return false;
  let block = '', found = false;
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(line => {
    if (/^\s*(#|$)/.test(line)) return;
    if (/^\S/.test(line)) { block = line.trim(); return; }
    const m = /^\s+Cache-Control:\s*(.*)$/i.exec(line);
    if (block === '/*' && m && m[1].toLowerCase().split(',').some(d => d.trim() === 'no-transform')) found = true;
  });
  return found;
}

function scan(root) {
  const app = walk(path.join(root, 'src'), []).concat(walk(path.join(root, 'packs'), []));
  const site = walk(path.join(root, 'site'), []).concat([path.join(root, 'START-HERE.html')].filter(f => fs.existsSync(f)));
  const all = app.concat(site);
  return [
    {
      rule: 'No network calls in RELIC\'s code (fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon)',
      findings: grep(all, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts/, root)
    },
    {
      rule: 'No files loaded from the internet (every script, style, font and image is local)',
      findings: grep(all, REMOTE_LOAD, root, { allow: onlyProjectLinks })
    },
    {
      rule: 'The website tells Cloudflare not to alter its pages or inject scripts (Cache-Control: no-transform in site/_headers)',
      findings: siteForbidsTransform(root) ? [] : ['site/_headers has no Cache-Control header with no-transform under /*']
    },
    {
      rule: 'No console logging anywhere in the app (nothing sensitive can end up in browser logs)',
      findings: grep(app, /\bconsole\.(log|info|debug|warn|error|trace|dir|table)\b/, root)
    },
    {
      rule: 'No plaintext browser storage: no localStorage, sessionStorage or cookies',
      findings: grep(app, /localStorage|sessionStorage|document\.cookie/, root)
    },
    {
      rule: 'Browser database (IndexedDB) is used in exactly one place, which stores only the encrypted vault file',
      findings: grep(app, /indexedDB/, root, { allow: (rel) => rel === path.join('src', 'ui', 'storage.js') })
    },
    {
      rule: 'Browser spell-check and auto-translate are switched off for the app (they can send typed text to cloud services)',
      findings: (function () {
        const html = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
        const need = [[/<html[^>]*translate="no"/, 'index.html <html> is missing translate="no"'],
          [/<meta name="google" content="notranslate">/, 'index.html is missing the notranslate meta tag'],
          [/<body[^>]*spellcheck="false"/, 'index.html <body> is missing spellcheck="false"']];
        return need.filter(n => !n[0].test(html)).map(n => n[1]);
      })()
    },
    {
      rule: 'No raw HTML insertion in the app (innerHTML, outerHTML, insertAdjacentHTML, document.write, eval)',
      findings: grep(app, /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(/, root)
    },
    {
      rule: 'Append-only in code too: no DELETE statements, and the only UPDATE fills in superseded_by',
      findings: grep(app, /\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b|\bDROP\s+(TABLE|TRIGGER)\b/i, root, {
        ignoreComments: true,
        skip: (rel) => rel.startsWith(path.join('src', 'db')),
        allow: (rel, line) => /UPDATE ' \+ table \+ ' SET superseded_by = \?/.test(line)
      })
    },
    {
      rule: 'No evidentiary wording in app, pack or site text ("court", "evidence", "admissible", "custody", "certified", "verified")',
      findings: grep(all, /\b(court|evidence|evidentiary|admissible|custody|certified|verified)\b/i, root, {
        skip: (rel) => rel.startsWith(path.join('src', 'db')),
        // Street-suffix abbreviation table ("Court" -> "CT") is address parsing, not UI copy.
        allow: (rel, line) => rel === path.join('src', 'core', 'normalize.js') && /COURT: 'CT'/.test(line)
      })
    }
  ];
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  let bad = 0;
  process.stdout.write('RELIC hardening scan\n====================\n');
  for (const r of scan(root)) {
    process.stdout.write((r.findings.length ? '[ ] ' : '[x] ') + r.rule + '\n');
    r.findings.forEach(f => process.stdout.write('      ' + f + '\n'));
    bad += r.findings.length;
  }
  process.stdout.write(bad ? '\n' + bad + ' finding(s).\n' : '\nAll clear.\n');
  process.exit(bad ? 1 : 0);
}

module.exports = { scan };
