// Tests the hardening scan's "No files loaded from the internet" rule itself: which links it accepts and what it must reject.
// Each case is written into a throwaway project folder and scanned on its own.
'use strict';
const fs = require('fs');
const path = require('path');
const { check, assert } = require('./harness');
const hardening = require('../tools/hardening.js');

const REPO = 'https://github.com/RELICproject-org/relic';
const OK = `<a href="${REPO}" rel="noopener">x</a>`;
const PAGE = 'site/index.html';

const ALLOWED = [
  [PAGE, OK],
  [PAGE, `<a class="btn" href="${REPO}/blob/main/docs/CHARTER.md" rel="noopener">c</a>${OK}`],
  [PAGE, `<a href="${REPO}/releases/tag/v0.2.0" rel="noopener">`]
];

const REJECTED = [
  // rel="noopener" missing or wrong
  [PAGE, `<a href="${REPO}">`],
  [PAGE, `<a href="${REPO}" rel="opener">`],
  // other addresses, lookalikes and ways of escaping the repo's path
  [PAGE, '<a href="https://evil.example" rel="noopener">'],
  [PAGE, '<a href="http://github.com/RELICproject-org/relic" rel="noopener">'],
  [PAGE, '<a href="//github.com/RELICproject-org/relic" rel="noopener">'],
  [PAGE, `<a href="${REPO}-evil" rel="noopener">`],
  [PAGE, `<a href="${REPO}.evil.com" rel="noopener">`],
  [PAGE, `<a href="${REPO}/../../evil" rel="noopener">`],
  [PAGE, `<a href="${REPO}/.." rel="noopener">`],
  [PAGE, `<a href="${REPO}/%2e%2e/evil" rel="noopener">`],
  [PAGE, `<a href="${REPO}?x=1" rel="noopener">`],
  [PAGE, '<a href="https://github.com@evil.example/RELICproject-org/relic" rel="noopener">'],
  // repeated or extra attributes
  [PAGE, `<a href="${REPO}" href="https://evil.example" rel="noopener">`],
  [PAGE, `<a href="${REPO}" rel="noopener" ping="https://evil.example">`],
  [PAGE, `<a href="${REPO}" rel="noopener" style="background:url(https://evil.example/x)">`],
  [PAGE, `<a href="${REPO}" rel="noopener" onclick="x">`],
  // things a browser loads without a click, even from RELIC's own repo
  [PAGE, `<script src="${REPO}/x.js"></script>`],
  [PAGE, `<link rel="stylesheet" href="${REPO}/x.css">`],
  [PAGE, `<link href="${REPO}" rel="noopener">`],
  [PAGE, `<img src="${REPO}/x.png">`],
  [PAGE, `<style>@import url(${REPO}/x.css)</style>`],
  [PAGE, `<style>a{background:url('${REPO}/x')}</style>`],
  // something bad sharing a line with an allowed link
  [PAGE, OK + '<img src="https://evil.example/x.png">'],
  [PAGE, OK + "<script src='//evil.example/x.js'></script>"],
  [PAGE, OK + `<link rel="stylesheet" href="${REPO}/x.css">`],
  // an allowed link anywhere other than the website's HTML pages
  ['src/app.html', OK],
  ['src/ui/a.js', OK],
  ['packs/a/p.js', OK],
  ['START-HERE.html', OK],
  ['site/assets/a.js', OK],
  ['site/assets/a.css', OK]
];

module.exports = async function (tmp) {
  function findings(file, line) {
    const root = path.join(tmp, 'hardening');
    fs.rmSync(root, { recursive: true, force: true });
    for (const [name, text] of [['src/index.html', '<html>'], [file, line]]) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), text);
    }
    const rule = hardening.scan(root).find(r => /^No files loaded from the internet/.test(r.rule));
    assert(rule, 'the "No files loaded from the internet" rule is missing from the scan');
    return rule.findings;
  }
  const list = cases => cases.map(([file, line]) => file + '  ' + line).join('\n        ');

  await check('The internet-files rule accepts plain links to RELIC\'s own GitHub repo on website pages (' + ALLOWED.length + ' cases)', () => {
    const wrong = ALLOWED.filter(([file, line]) => findings(file, line).length !== 0);
    assert(wrong.length === 0, 'wrongly rejected:\n        ' + list(wrong));
  });
  await check('The internet-files rule rejects everything else, including beside an allowed link (' + REJECTED.length + ' cases)', () => {
    const wrong = REJECTED.filter(([file, line]) => findings(file, line).length === 0);
    assert(wrong.length === 0, 'wrongly allowed:\n        ' + list(wrong));
  });
};
