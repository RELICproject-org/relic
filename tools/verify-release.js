#!/usr/bin/env node
// Check that a RELIC download is genuine:
//   node tools/verify-release.js path/to/relic-0.2.0.zip
// Looks for SHA256SUMS.txt (and SHA256SUMS.txt.sig) next to the zip, and RELEASE-KEY.pub in this repo
// (or pass --pub path/to/RELEASE-KEY.pub). Prints a plain verdict.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function verify(zipPath, opts) {
  opts = opts || {};
  const dir = path.dirname(zipPath);
  const sumsPath = opts.sums || path.join(dir, 'SHA256SUMS.txt');
  const sigPath = opts.sig || path.join(dir, 'SHA256SUMS.txt.sig');
  const pubPath = opts.pub || path.join(__dirname, '..', 'RELEASE-KEY.pub');
  const result = { checksum: false, signature: 'missing', sha: null };
  const sums = fs.readFileSync(sumsPath);
  result.sha = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
  const line = String(sums).split('\n').find(l => l.trim().endsWith(' ' + path.basename(zipPath)));
  result.checksum = !!line && line.split(/\s+/)[0].toLowerCase() === result.sha;
  if (fs.existsSync(sigPath)) {
    if (!fs.existsSync(pubPath)) result.signature = 'no-public-key';
    else {
      const ok = crypto.verify(null, sums, crypto.createPublicKey(fs.readFileSync(pubPath)), Buffer.from(String(fs.readFileSync(sigPath)).trim(), 'base64'));
      result.signature = ok ? 'valid' : 'INVALID';
    }
  }
  return result;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const zip = args.find(a => a.endsWith('.zip'));
  const pubIdx = args.indexOf('--pub');
  if (!zip) { process.stdout.write('Usage: node tools/verify-release.js relic-<version>.zip [--pub RELEASE-KEY.pub]\n'); process.exit(2); }
  try {
    const r = verify(zip, { pub: pubIdx >= 0 ? args[pubIdx + 1] : undefined });
    process.stdout.write('File fingerprint: ' + r.sha + '\n');
    process.stdout.write((r.checksum ? '✓' : '✗') + ' Fingerprint ' + (r.checksum ? 'matches' : 'DOES NOT MATCH') + ' SHA256SUMS.txt\n');
    const sigMsg = { valid: '✓ Signature is valid: SHA256SUMS.txt was signed with the RELIC release key',
      INVALID: '✗ Signature is INVALID: do not use this download', missing: '– No signature file found (unsigned release)',
      'no-public-key': '– Signature present, but RELEASE-KEY.pub was not found; pass --pub' }[r.signature];
    process.stdout.write(sigMsg + '\n');
    const good = r.checksum && r.signature !== 'INVALID';
    process.stdout.write(good ? '\nLooks genuine.' + (r.signature === 'valid' ? '' : ' (Compare the fingerprint above with the one published on relicproject.org.)') + '\n' : '\nDO NOT USE this download. Get a fresh copy from the official release page.\n');
    process.exit(good ? 0 : 1);
  } catch (e) { process.stdout.write('Could not verify: ' + e.message + '\n'); process.exit(1); }
}

module.exports = { verify };
