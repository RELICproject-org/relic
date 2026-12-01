// RELIC crypto core. Small on purpose. Every function here is a thin, documented wrapper around
// libsodium; nothing is hand-rolled. FROZEN after review: feature work must not modify this file.
//
// Key hierarchy (Bitwarden-style):
//   passphrase --Argon2id(salt)--> root key --unwraps--> vault key (random, 256-bit)
//   vault key --unwraps--> per-case keys (random)  --encrypt--> every record in that case
//   vault key --encrypts--> the whole database file before it is saved
//   passphrase --Argon2id(second salt)--> unwraps the restricted ("Classified") key, only on deliberate request
//
// All encryption is XChaCha20-Poly1305 (AEAD) with a fresh random 24-byte nonce per message and an
// associated-data label that binds each ciphertext to its purpose and row.
(function (root) {
  'use strict';
  var C = (typeof module !== 'undefined' && module.exports) ? require('./constants.js') : root.RELIC.C;
  var S = null; // libsodium instance, set by init()

  function RelicAuthError(message) {
    var e = new Error(message || 'Decryption failed: wrong key, or the data was altered or damaged.');
    e.name = 'RelicAuthError';
    return e;
  }

  function need() { if (!S) throw new Error('RELIC crypto used before init()'); return S; }

  // ---- setup ---------------------------------------------------------------
  function init(sodium) {
    return sodium.ready.then(function () { S = sodium; return api; });
  }

  // ---- encoding helpers ------------------------------------------------------
  function utf8(s) { return need().from_string(s); }
  function fromUtf8(b) { return need().to_string(b); }
  function toB64(b) { return need().to_base64(b, need().base64_variants.ORIGINAL); }
  function fromB64(s) { return need().from_base64(s, need().base64_variants.ORIGINAL); }
  function toHex(b) { return need().to_hex(b); }
  function concat(parts) {
    var n = 0, i, out, o = 0;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    out = new Uint8Array(n);
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }

  // ---- randomness (libsodium CSPRNG only) -------------------------------------
  function randomBytes(n) { return need().randombytes_buf(n); }
  function newKey() { return randomBytes(C.KEY_BYTES); }
  function newSalt() { return randomBytes(C.SALT_BYTES); }
  function uuid() {
    var b = randomBytes(16);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 v4
    var h = toHex(b);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // ---- key derivation ---------------------------------------------------------
  // Passphrase is Unicode-normalized (NFKC) so the same words typed on different keyboards/OSes
  // produce the same key.
  function deriveRootKey(passphrase, salt) {
    if (typeof passphrase !== 'string' || passphrase.length === 0) throw new Error('Passphrase required');
    if (!(salt instanceof Uint8Array) || salt.length !== C.SALT_BYTES) throw new Error('Bad salt');
    var s = need();
    return s.crypto_pwhash(C.KEY_BYTES, utf8(passphrase.normalize('NFKC')), salt,
      C.ARGON2_OPSLIMIT, C.ARGON2_MEMLIMIT, s.crypto_pwhash_ALG_ARGON2ID13);
  }

  // ---- authenticated encryption ------------------------------------------------
  // Output layout: nonce (24 bytes) || ciphertext+tag. `ad` (a string) is authenticated, not encrypted.
  function seal(key, plaintext, ad) {
    var s = need();
    if (!(key instanceof Uint8Array) || key.length !== C.KEY_BYTES) throw new Error('Bad key');
    var nonce = randomBytes(C.NONCE_BYTES);
    var ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, ad == null ? null : utf8(ad), null, nonce, key);
    return concat([nonce, ct]);
  }

  // Throws RelicAuthError (loudly) if the key is wrong, the label doesn't match, or ANY byte changed.
  function open(key, sealed, ad) {
    var s = need();
    if (!(key instanceof Uint8Array) || key.length !== C.KEY_BYTES) throw new Error('Bad key');
    if (!(sealed instanceof Uint8Array) || sealed.length < C.NONCE_BYTES + C.TAG_BYTES) throw RelicAuthError('Encrypted data is truncated or damaged.');
    try {
      return s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, sealed.subarray(C.NONCE_BYTES),
        ad == null ? null : utf8(ad), sealed.subarray(0, C.NONCE_BYTES), key);
    } catch (e) {
      throw RelicAuthError();
    }
  }

  function sealJSON(key, obj, ad) { return seal(key, utf8(JSON.stringify(obj)), ad); }
  function openJSON(key, sealed, ad) {
    var bytes = open(key, sealed, ad);
    try { return JSON.parse(fromUtf8(bytes)); } finally { memzero(bytes); }
  }

  // Key wrapping = encrypting one key with another, under a purpose label.
  function wrapKey(kek, key, ad) { return seal(kek, key, ad); }
  function unwrapKey(kek, wrapped, ad) {
    var k = open(kek, wrapped, ad);
    if (k.length !== C.KEY_BYTES) { memzero(k); throw RelicAuthError('Unwrapped key has the wrong length.'); }
    return k;
  }

  // ---- restricted (Classified) tier: public-key sealed boxes ------------------------
  // The restricted tier uses an X25519 key pair. Anyone with the vault open can LOCK a value with the
  // public key; only the private key (itself locked behind a separate Argon2id derivation) can OPEN it.
  // So marking something Classified never requires unlocking, but reading it always does.
  // crypto_box_seal has no associated data, so callers put a binding label INSIDE the plaintext
  // and check it on open (see vault.js).
  function newBoxKeyPair() {
    var kp = need().crypto_box_keypair();
    return { publicKey: kp.publicKey, privateKey: kp.privateKey };
  }
  function sealBox(publicKey, plaintext) { return need().crypto_box_seal(plaintext, publicKey); }
  function openBox(publicKey, privateKey, sealed) {
    try { return need().crypto_box_seal_open(sealed, publicKey, privateKey); }
    catch (e) { throw RelicAuthError(); }
  }

  // ---- hashing ------------------------------------------------------------------
  function sha256Hex(input) {
    return toHex(need().crypto_hash_sha256(typeof input === 'string' ? utf8(input) : input));
  }

  // Deterministic JSON: object keys sorted at every level, so the same record always hashes the same.
  function canonicalJSON(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canonicalJSON).join(',') + ']';
    return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort()
      .map(function (k) { return JSON.stringify(k) + ':' + canonicalJSON(v[k]); }).join(',') + '}';
  }

  // Hash-chain link: H(previous hash || canonical record). Changing any earlier record changes every later hash.
  function chainHash(prevHash, envelope) {
    return sha256Hex(prevHash + '\n' + canonicalJSON(envelope));
  }

  // Salted SHA-256 of a normalized identifier, for duplicate spotting now and cross-org matching later.
  // The salt is shared within a "matching network" (set in the pack), NOT secret per install,
  // otherwise two organizations could never match. See docs/CRYPTO.md for the trade-off.
  function derivativeHash(salt, normalized) {
    return sha256Hex(String(salt) + '\u0000' + String(normalized));
  }

  // ---- vault file -------------------------------------------------------------------
  // Layout (no header, no magic bytes, so the file is indistinguishable from random):
  //   salt (16) || wrapped vault key (24 nonce + 32 key + 16 tag = 72) || sealed database (24 + n + 16)
  var WRAPPED_KEY_LEN = C.NONCE_BYTES + C.KEY_BYTES + C.TAG_BYTES;

  function packVaultFile(salt, wrappedVaultKey, sealedDb) {
    if (salt.length !== C.SALT_BYTES || wrappedVaultKey.length !== WRAPPED_KEY_LEN) throw new Error('Bad vault parts');
    return concat([salt, wrappedVaultKey, sealedDb]);
  }
  function unpackVaultFile(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < C.SALT_BYTES + WRAPPED_KEY_LEN + C.NONCE_BYTES + C.TAG_BYTES) {
      throw RelicAuthError('This is not a RELIC vault file, or it is damaged.');
    }
    return {
      salt: bytes.slice(0, C.SALT_BYTES),
      wrappedVaultKey: bytes.slice(C.SALT_BYTES, C.SALT_BYTES + WRAPPED_KEY_LEN),
      sealedDb: bytes.slice(C.SALT_BYTES + WRAPPED_KEY_LEN)
    };
  }

  // ---- memory hygiene ------------------------------------------------------------------
  // Best effort only: JavaScript may have copied key bytes elsewhere (engine internals, strings).
  function memzero(buf) {
    if (buf instanceof Uint8Array) { try { need().memzero(buf); } catch (e) { buf.fill(0); } }
  }

  var api = {
    init: init, RelicAuthError: RelicAuthError,
    utf8: utf8, fromUtf8: fromUtf8, toB64: toB64, fromB64: fromB64, toHex: toHex, concat: concat,
    randomBytes: randomBytes, newKey: newKey, newSalt: newSalt, uuid: uuid,
    deriveRootKey: deriveRootKey,
    seal: seal, open: open, sealJSON: sealJSON, openJSON: openJSON, wrapKey: wrapKey, unwrapKey: unwrapKey,
    newBoxKeyPair: newBoxKeyPair, sealBox: sealBox, openBox: openBox,
    sha256Hex: sha256Hex, canonicalJSON: canonicalJSON, chainHash: chainHash, derivativeHash: derivativeHash,
    packVaultFile: packVaultFile, unpackVaultFile: unpackVaultFile, WRAPPED_KEY_LEN: WRAPPED_KEY_LEN,
    memzero: memzero
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RELIC = root.RELIC || {}; root.RELIC.crypto = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
