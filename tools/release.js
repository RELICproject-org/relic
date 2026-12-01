#!/usr/bin/env node
// Builds a RELIC release for volunteers:  npm run release
//
//   dist/relic-<version>.zip        the app, docs and getting-started guide (no tests or developer tools)
//   dist/SHA256SUMS.txt             the zip's fingerprint: publish it on GitHub AND relicproject.org
//   dist/SHA256SUMS.txt.sig         a signature over the fingerprint, IF your release key is on this computer
//
// The zip is deterministic: the same source gives a byte-identical zip on any computer, so anyone can
// rebuild it and check the fingerprint. The test suite runs first and the build stops if anything fails.
// Options: --skip-tests
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { makeZip } = require('./zip');

const ROOT = path.join(__dirname, '..');
// What volunteers get. Developer-only material (tests/, tools/, package.json) stays out of the zip.
const INCLUDE = ['START-HERE.html', 'README.md', 'CHANGELOG.md', 'LICENSE', 'docs', 'src', 'vendor', 'packs', 'site'];
const EXCLUDE = [/(^|\/)\./, /(^|\/)_headers$/, /\.relic$/];

function defaultKeyPath() { return process.env.RELIC_RELEASE_KEY || path.join(os.homedir(), '.relic', 'release-key.pem'); }

function collect(root) {
  const out = [];
  function walk(rel) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) throw new Error('Missing from the repo: ' + rel);
    const st = fs.statSync(abs);
    if (st.isDirectory()) fs.readdirSync(abs).sort().forEach(n => walk(rel + '/' + n));
    else if (!EXCLUDE.some(re => re.test(rel))) out.push(rel);
  }
  INCLUDE.forEach(walk);
  return out;
}

function build(opts) {
  opts = opts || {};
  const root = opts.root || ROOT;
  const outDir = opts.outDir || path.join(root, 'dist');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const base = 'relic-' + version;
  const files = collect(root);
  const zip = makeZip(files.map(f => ({ name: base + '/' + f, data: fs.readFileSync(path.join(root, f)) })));
  fs.mkdirSync(outDir, { recursive: true });
  const zipName = base + '.zip';
  fs.writeFileSync(path.join(outDir, zipName), zip);
  const sha = crypto.createHash('sha256').update(zip).digest('hex');
  const sums = sha + '  ' + zipName + '\n';
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), sums);

  let signed = false;
  const keyPath = opts.keyPath === undefined ? defaultKeyPath() : opts.keyPath;
  const sigFile = path.join(outDir, 'SHA256SUMS.txt.sig');
  if (fs.existsSync(sigFile)) fs.unlinkSync(sigFile);
  if (keyPath && fs.existsSync(keyPath)) {
    const priv = crypto.createPrivateKey(fs.readFileSync(keyPath));
    const pubPath = opts.pubPath || path.join(root, 'RELEASE-KEY.pub');
    if (!fs.existsSync(pubPath)) throw new Error('RELEASE-KEY.pub is missing from the repo; run `npm run release:keygen` first.');
    const expected = crypto.createPublicKey(fs.readFileSync(pubPath)).export({ type: 'spki', format: 'der' });
    const actual = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' });
    if (!expected.equals(actual)) throw new Error('Your release key does not match RELEASE-KEY.pub in the repo. Refusing to sign.');
    fs.writeFileSync(sigFile, crypto.sign(null, Buffer.from(sums), priv).toString('base64') + '\n');
    signed = true;
  }
  return { version, zipName, zipPath: path.join(outDir, zipName), sha, files: files.length, bytes: zip.length, signed, outDir };
}

if (require.main === module) {
  if (!process.argv.includes('--skip-tests')) {
    process.stdout.write('Running the test suite first…\n');
    const t = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'smoke.js')], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (t.status !== 0) { process.stdout.write(String(t.stdout).split('\n').filter(l => /FAIL|CRASHED/.test(l)).join('\n') + '\n\nTests failed: no release built.\n'); process.exit(1); }
    process.stdout.write('All tests passed.\n\n');
  }
  try {
    const r = build();
    process.stdout.write(
      'Built ' + path.relative(ROOT, r.zipPath) + '  (' + r.files + ' files, ' + (r.bytes / 1e6).toFixed(1) + ' MB)\n' +
      'SHA-256 fingerprint:\n  ' + r.sha + '\n' +
      (r.signed ? 'Signed with your release key: dist/SHA256SUMS.txt.sig\n'
        : 'NOT signed (no release key found at ' + defaultKeyPath() + '). Run `npm run release:keygen` once on your own computer to set one up.\n') +
      '\nNext: create a GitHub release for v' + r.version + ', attach the files in dist/, and paste the fingerprint into the release notes and onto relicproject.org.\n');
  } catch (e) { process.stdout.write('Release failed: ' + e.message + '\n'); process.exit(1); }
}

module.exports = { build, collect, INCLUDE };
