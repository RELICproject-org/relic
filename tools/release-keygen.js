#!/usr/bin/env node
// One-time setup of YOUR release signing key:  npm run release:keygen
//
// Run this on your own computer only. It creates:
//   ~/.relic/release-key.pem   PRIVATE key: never commit, upload, email or share it. Back it up offline (e.g. a USB stick in a drawer).
//   RELEASE-KEY.pub            PUBLIC key, in the repo: commit it, and publish its fingerprint on relicproject.org.
// Anyone can then check that a download was signed by you, and not swapped by someone else.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const keyPath = process.env.RELIC_RELEASE_KEY || path.join(os.homedir(), '.relic', 'release-key.pem');
const pubPath = path.join(__dirname, '..', 'RELEASE-KEY.pub');

function fingerprint(pubPem) {
  const der = crypto.createPublicKey(pubPem).export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex').toUpperCase().match(/.{4}/g).join(' ');
}

if (require.main === module) {
  if (fs.existsSync(keyPath)) {
    process.stdout.write('A release key already exists at ' + keyPath + '. Not overwriting it.\n' +
      (fs.existsSync(pubPath) ? 'Public key fingerprint: ' + fingerprint(fs.readFileSync(pubPath)) + '\n' : ''));
    process.exit(1);
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(pubPath, pub);
  process.stdout.write('Release signing key created.\n\n' +
    '  Private key (keep secret, back up offline): ' + keyPath + '\n' +
    '  Public key (commit to the repo):            RELEASE-KEY.pub\n\n' +
    'Public key fingerprint (publish this on relicproject.org and in the README):\n  ' + fingerprint(pub) + '\n');
}

module.exports = { fingerprint };
