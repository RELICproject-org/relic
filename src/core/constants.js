// RELIC constants. Security parameters live here, in one place, so a reviewer can see them at a glance.
// Changing ARGON2 or the vault-file layout makes EXISTING vault files unopenable: bump
// VAULT_FORMAT_VERSION and add a migration path before touching them.
(function (root) {
  'use strict';
  var C = {
    APP_VERSION: '0.2.1',      // keep in step with package.json (the test checks)
    VAULT_FORMAT_VERSION: 1,

    // Argon2id (libsodium crypto_pwhash, ALG_ARGON2ID13). 64 MiB of memory, 7 passes.
    // Tuned on the owner's MacBook Air: 4 passes took 278 ms in Node, so 7 passes ~ 0.5 s per unlock
    // (Firefox measured within ~20% of Node). `npm test` prints the time on any machine.
    ARGON2_OPSLIMIT: 7,
    ARGON2_MEMLIMIT: 64 * 1024 * 1024,

    SALT_BYTES: 16,      // crypto_pwhash_SALTBYTES
    KEY_BYTES: 32,       // 256-bit keys everywhere
    NONCE_BYTES: 24,     // XChaCha20-Poly1305 nonce (random per message; 192 bits makes collisions negligible)
    TAG_BYTES: 16,       // Poly1305 authentication tag

    // Associated-data labels: bind each ciphertext to its purpose so one can't be swapped for another.
    AD_VAULT_KEY: 'relic/v1/vault-key',
    AD_VAULT_DB: 'relic/v1/vault-db',
    AD_RESTRICTED_KEY: 'relic/v1/restricted-key',
    AD_SETTINGS: 'relic/v1/settings',
    // Photos (attachments): each has its own key. Both labels end in |caseId|attachmentId.
    AD_ATTACHMENT_KEY: 'relic/v1/attachment-key',
    AD_ATTACHMENT: 'relic/v1/attachment',

    // Vault files with photos carry them after the database, with an encrypted layout record at the
    // end (see packVaultFile). The file still has no readable header. Files without photos keep the
    // original layout, so they still open in older RELIC versions.
    AD_VAULT_LAYOUT: 'relic/v1/vault-layout',
    AD_VAULT_INDEX: 'relic/v1/vault-index',
    MAX_ATTACHMENT_BYTES: 30 * 1024 * 1024,

    GENESIS_HASH: '0000000000000000000000000000000000000000000000000000000000000000',

    AUTO_LOCK_MS: 15 * 60 * 1000,
    DEFAULT_STALE_HOURS: 72,
    MIN_PASSPHRASE_LENGTH: 12
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else { root.RELIC = root.RELIC || {}; root.RELIC.C = C; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
