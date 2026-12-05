// Crypto core tests: round trips, tamper detection, wrong keys, vault file layout.
'use strict';
const { heading, check, assert, assertThrows } = require('./harness');
const C = require('../src/core/constants.js');

module.exports = async function cryptoTests(rc) {
  heading('Encryption core');

  await check('A passphrase turns into the same key every time (with the same salt), and a different one with a different salt', () => {
    const salt = rc.newSalt();
    const a = rc.deriveRootKey('correct horse battery staple', salt);
    const b = rc.deriveRootKey('correct horse battery staple', salt);
    const c = rc.deriveRootKey('correct horse battery staple', rc.newSalt());
    assert(a.length === 32, 'key should be 32 bytes');
    assert(rc.toHex(a) === rc.toHex(b), 'same passphrase + salt must give same key');
    assert(rc.toHex(a) !== rc.toHex(c), 'different salt must give different key');
  });

  await check('Passphrase strengthening (Argon2id) uses 64 MB of memory and takes a noticeable fraction of a second', () => {
    assert(C.ARGON2_MEMLIMIT >= 64 * 1024 * 1024, 'memory must be at least 64 MB');
    const t = Date.now();
    rc.deriveRootKey('timing check passphrase', rc.newSalt());
    const ms = Date.now() - t;
    process.stdout.write('        (took ' + ms + ' ms on this machine)\n');
    assert(ms > 50, 'derivation suspiciously fast (' + ms + ' ms)');
  });

  await check('Encrypting then decrypting gives back exactly the original text', () => {
    const k = rc.newKey();
    const msg = 'Phone +18135550142 seen in ad on 2026-11-02';
    const sealed = rc.seal(k, rc.utf8(msg), 'test');
    assert(rc.fromUtf8(rc.open(k, sealed, 'test')) === msg);
  });

  await check('The same text encrypted twice looks completely different (fresh random nonce each time)', () => {
    const k = rc.newKey();
    const a = rc.toHex(rc.seal(k, rc.utf8('same'), 'x'));
    const b = rc.toHex(rc.seal(k, rc.utf8('same'), 'x'));
    assert(a !== b);
  });

  await check('Flipping a single byte anywhere in encrypted data makes decryption fail loudly', () => {
    const k = rc.newKey();
    const sealed = rc.seal(k, rc.utf8('Sunshine Spa, Harbor Blvd'), 'rec');
    for (const pos of [0, 10, 24, 30, sealed.length - 1]) {
      const bad = sealed.slice(); bad[pos] ^= 0x01;
      assertThrows(() => rc.open(k, bad, 'rec'), /Decryption failed|truncated/, 'byte ' + pos + ' flip was not detected');
    }
  });

  await check('Decrypting with the wrong key fails', () => {
    const sealed = rc.seal(rc.newKey(), rc.utf8('secret'), 'rec');
    assertThrows(() => rc.open(rc.newKey(), sealed, 'rec'), /Decryption failed/);
  });

  await check('Ciphertext moved to a different purpose/row (different label) fails to decrypt', () => {
    const k = rc.newKey();
    const sealed = rc.seal(k, rc.utf8('row A content'), 'observations|row-A');
    assertThrows(() => rc.open(k, sealed, 'observations|row-B'), /Decryption failed/);
  });

  await check('Keys can be locked inside other keys and unlocked again (key wrapping)', () => {
    const kek = rc.newKey(); const caseKey = rc.newKey();
    const wrapped = rc.wrapKey(kek, caseKey, 'case|c1');
    assert(rc.toHex(rc.unwrapKey(kek, wrapped, 'case|c1')) === rc.toHex(caseKey));
    assertThrows(() => rc.unwrapKey(rc.newKey(), wrapped, 'case|c1'), /Decryption failed/);
  });

  await check('The vault file has no header or recognizable marker: it splits back into its parts by length alone', () => {
    const salt = rc.newSalt(); const vk = rc.newKey();
    const wrapped = rc.wrapKey(rc.newKey(), vk, C.AD_VAULT_KEY);
    const db = rc.seal(vk, rc.utf8('db bytes'), C.AD_VAULT_DB);
    const file = rc.packVaultFile(salt, wrapped, db);
    const parts = rc.unpackVaultFile(file);
    assert(rc.toHex(parts.salt) === rc.toHex(salt) && rc.toHex(parts.wrappedVaultKey) === rc.toHex(wrapped));
    assert(rc.toHex(rc.splitVaultFile(vk, parts.rest).sealedDb) === rc.toHex(db) && rc.splitVaultFile(vk, parts.rest).blobs.size === 0);
    assertThrows(() => rc.unpackVaultFile(new Uint8Array(20)), /not a RELIC vault/);
  });

  await check('With photos, the layout is encrypted too: the parts come back only with the vault key', () => {
    const salt = rc.newSalt(); const vk = rc.newKey();
    const wrapped = rc.wrapKey(rc.newKey(), vk, C.AD_VAULT_KEY);
    const db = rc.seal(vk, rc.utf8('db bytes'), C.AD_VAULT_DB);
    const id1 = rc.uuid(), id2 = rc.uuid(), p1 = rc.randomBytes(300), p2 = rc.randomBytes(5);
    const file = rc.packVaultFile(salt, wrapped, db, new Map([[id1, p1], [id2, p2]]), vk);
    const text = Buffer.from(file).toString('latin1');
    assert(!text.includes(id1) && !text.includes(id2), 'photo IDs must not be readable in the file');
    const rest = rc.unpackVaultFile(file).rest, back = rc.splitVaultFile(vk, rest);
    assert(rc.toHex(back.sealedDb) === rc.toHex(db) && back.blobs.size === 2 && rc.toHex(back.blobs.get(id1)) === rc.toHex(p1) && rc.toHex(back.blobs.get(id2)) === rc.toHex(p2));
    // With the wrong key, the file reads as the old layout, and the database then fails to open.
    const wrong = rc.splitVaultFile(rc.newKey(), rest);
    assert(wrong.blobs.size === 0);
    assertThrows(() => rc.open(vk, wrong.sealedDb, C.AD_VAULT_DB), /Decryption failed|failed/i);
  });

  await check('Record fingerprints (hash chain) are deterministic and change if any field changes', () => {
    const env = { b: 2, a: { y: 'x', z: [1, 2] } };
    const h1 = rc.chainHash(C.GENESIS_HASH, env);
    const h2 = rc.chainHash(C.GENESIS_HASH, { a: { z: [1, 2], y: 'x' }, b: 2 }); // same content, different key order
    const h3 = rc.chainHash(C.GENESIS_HASH, { b: 3, a: { y: 'x', z: [1, 2] } });
    assert(h1 === h2, 'key order must not matter');
    assert(h1 !== h3, 'content change must change the hash');
    assert(/^[0-9a-f]{64}$/.test(h1));
  });

  await check('Random IDs look like standard UUIDs and do not repeat', () => {
    const seen = new Set();
    for (let i = 0; i < 1000; i++) { const u = rc.uuid(); assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(u)); seen.add(u); }
    assert(seen.size === 1000);
  });

  await check('Classified tier: anyone can lock a value with the public key, but only the private key opens it', () => {
    const kp = rc.newBoxKeyPair();
    const sealed = rc.sealBox(kp.publicKey, rc.utf8('Name of suspected minor'));
    assert(rc.fromUtf8(rc.openBox(kp.publicKey, kp.privateKey, sealed)) === 'Name of suspected minor');
    const other = rc.newBoxKeyPair();
    assertThrows(() => rc.openBox(other.publicKey, other.privateKey, sealed), /Decryption failed/);
    const bad = sealed.slice(); bad[bad.length - 1] ^= 1;
    assertThrows(() => rc.openBox(kp.publicKey, kp.privateKey, bad), /Decryption failed/);
  });

  await check('Wiping a key from memory overwrites it with zeros', () => {
    const k = rc.newKey(); rc.memzero(k);
    assert(k.every(b => b === 0));
  });
};
