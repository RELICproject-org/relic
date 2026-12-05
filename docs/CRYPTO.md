# RELIC encryption design (for security reviewers)

Status: **Phase 1, not yet independently audited.** Please run the adversarial review (Build Playbook, Prompt E) with a different reviewer than the author before trusting real casework to it.

Code: `src/core/crypto.js` (primitives), `src/core/vault.js` (how they're used), `src/core/constants.js` (parameters). Library: libsodium.js 0.8.4 (sumo), vendored.

## Key hierarchy

```
passphrase ──Argon2id(salt_v, 64 MiB, ops 7)──▶ root key ──unwraps──▶ VAULT KEY (random 256-bit)
                                                                       │
             ┌─────────────────────────────────────────────────────────┼───────────────────────────┐
             ▼                                                         ▼                           ▼
   whole-database encryption                              CASE KEYS (random, one per case)   settings + activity log
   (file at rest)                                          └─encrypts every record in that case

passphrase ──Argon2id(salt_r)──▶ restricted root ──unwraps──▶ Classified PRIVATE key (X25519)
Classified PUBLIC key (stored in the vault) ──crypto_box_seal──▶ Classified fields
```

| Choice | Why |
|---|---|
| **Argon2id**, 64 MiB, opslimit 7, 16-byte random salt | Memory-hard; libsodium's recommended KDF. Tuned to ~0.5 s on the owner's MacBook Air (4 passes measured 278 ms); Firefox runs within ~20% of Node. Parameters are constants, not stored in the file (see "Vault file"). Passphrase is NFKC-normalized first. Minimum length 12 characters (UI); no strength meter yet. |
| **Random vault key** wrapped by the root key | Changing the passphrase only re-wraps one key (passphrase change is stubbed for now). |
| **XChaCha20-Poly1305** (IETF AEAD), random 24-byte nonce per message | Authenticated; 192-bit nonces make random-nonce collisions negligible, so no nonce state to manage. |
| **Associated data on every ciphertext** | Labels such as `relic/v1/record|observations|<record_id>|<case_id>` bind a ciphertext to its purpose and row. Swapping ciphertexts between rows, cases or purposes fails authentication. |
| **Per-case keys** wrapped by the vault key | Phase 2 can share one case by re-wrapping one key for a teammate, without re-encrypting data. |
| **Classified tier = X25519 sealed boxes** (`crypto_box_seal`) | Marking a field Classified needs only the public key (no unlock); reading needs the private key, which is wrapped under a *second* Argon2id derivation of the passphrase with its own salt and is held in memory only after an explicit unlock. Sealed boxes have no AD, so the plaintext carries a `bind` label (`table|record_id|case_id`) that is checked on open. Unlock attempts (success and failure) and every reveal are written to the activity log. |
| **Hash chain** (SHA-256 over `prev_hash + "\n" + canonical JSON`) | Per case, every record links to the previous one. Canonical JSON (sorted keys) makes hashes deterministic. Verification re-reads rows from the database, decrypts, recomputes, and checks plain columns against the payload. The activity log has its own chain. |
| **derivative_hash** = SHA-256(`network_salt` ‖ 0x00 ‖ `kind:normalized`) | For duplicate detection now and cross-org matching later. The salt comes from the pack (`derivative_salt`) and is recorded in the vault at creation. It is *shared within a matching network by design*, so it is not secret. See residual risks. |
| **Randomness** | `randombytes_buf` (libsodium CSPRNG → `crypto.getRandomValues`) only. UUIDs are v4 from the same source. |

## Vault file (what is saved)

```
salt_v (16) ‖ wrapped vault key (24 nonce + 32 + 16 tag = 72) ‖ sealed SQLite database (24 + n + 16)
```

With photos (imported from DARKROOM), the photos follow the database, then two more sealed parts:

```
… ‖ sealed SQLite database ‖ sealed photo 1 ‖ sealed photo 2 ‖ … ‖ sealed index (photo ids and lengths) ‖ sealed layout (database and index lengths; 24 + 8 + 16 = 48)
```

The layouts are told apart by trying to open the last 48 bytes as a layout record (AD `relic/v1/vault-layout`) with the vault key; the index uses AD `relic/v1/vault-index`. A file without photos is written in the first layout, so older versions still open it.

Each photo has its own random key. The photo is sealed with AD `relic/v1/attachment|<case_id>|<attachment_id>`. Its key is wrapped by the case key with AD `relic/v1/attachment-key|<case_id>|<attachment_id>`, or, for a Classified photo, sealed to the Classified tier's public key. The `attachments` table holds the wrapped keys, sizes and SHA-256 fingerprints, and the observation showing the photo carries the same fingerprint, so the case's hash chain covers the photo's content. The history check confirms each photo is present and the right size. Opening a photo checks its fingerprint. In browser storage, each photo is its own IndexedDB entry, so a save writes only the database and new photos.

No header, magic bytes or version field: the file is indistinguishable from random (tested with a byte-distribution chi-square check and a known-plaintext search). The trade-off is that Argon2 parameters and format version are fixed constants: a future change needs a trial-open-with-old-params migration path. `format_version` *is* stored inside the encrypted database.

Inside the decrypted SQLite database, each record row stores its human-readable content only as a per-case AEAD ciphertext (`payload`). The plain columns (ids, timestamps, sequence numbers, hashes, foreign keys) are visible only after the outer layer is removed.

Where it lives (`src/ui/storage.js`), always as the same opaque file and never anything else:
- the browser's IndexedDB; or
- a user-chosen file via the File System Access API, written with `createWritable()`, which swaps in atomically on `close()` so an interrupted write leaves the previous version intact; or
- memory only ("no trace"), saved by download.

Plus user-initiated `.relic` backup downloads. Nothing is written to localStorage, sessionStorage, cookies or console. A failed save never blocks later saves: the next save writes the newest complete file.

## What is NOT protected, honestly

1. **JavaScript cannot guarantee key erasure.** `lock()` zeroes key buffers with `sodium_memzero`, closes the database, and drops references, but engine copies, strings (the passphrase itself is a JS string), and garbage-collector timing are outside our control. Full protection against memory forensics on a running machine is not possible in a browser.
2. **A compromised endpoint** (malware, a malicious browser extension) can read anything shown on screen or typed. Recommend a dedicated browser profile with no extensions.
3. **Exports are plaintext by design.** The tip (HTML) and data bundle (JSON) are written only when the user clicks export, and the UI says so. Classified fields are always withheld from both.
4. **derivative_hash is guessable for small spaces.** US phone numbers (~10¹⁰) and common names can be brute-forced given the network salt. This is inherent to any matchable hash. Within a vault it sits inside two encryption layers. For Phase 4, per-exchange salting stops precomputed tables across exchanges, but a paired partner holding one bundle can still brute-force small spaces like phone numbers against that bundle's salt. That's why bundles carry the minimum necessary, and pairing requires real trust.
5. **Vault size is visible** (ciphertext length ≈ database size).
6. **A key holder can forge a fully consistent history** by rebuilding every record and hash. The chain detects partial tampering and corruption. Detecting a full rewrite needs the history fingerprint recorded elsewhere earlier; every tip export prints it for that reason.
7. **No rollback protection.** An older backup file opens fine. That's by design for backups, but it means "latest" is not provable.
8. **Same-origin storage.** IndexedDB is per browser origin. Opening the app via `file://` vs `http://localhost:8080` gives two separate browser vaults; some browsers treat every `file://` page as its own origin or clear it. File mode avoids this. Backups are the source of truth.

## Phase 4 readiness: per-exchange salts and one-way matching

The charter's federation design (peer pairing, signed bundles **salted per exchange**, one-way confirmation) needs **no schema change**:

- Each entity/observation already stores `derivative_hash = SHA-256(network_salt ‖ 0x00 ‖ kind:normalized)`, computed at save time.
- A bundle value will be `HMAC-SHA-256(key = fresh random exchange_salt, msg = derivative_hash)`, with `exchange_salt` carried inside the signed bundle. The importer computes the same HMAC over its own stored hashes and compares locally. No raw identifier is needed on either side, and a precomputed table of hashes is useless for the next exchange.
- One-way confirmation is a protocol property, not a storage one: the import path will simply have no reply channel. Results are written only to the importer's own activity log.
- Org signing keys (Ed25519, `crypto_sign`) and a trusted-peers list will live in new `meta`/table rows added by a future migration (`0002_…`), wrapped by the vault key like everything else.

Phase 1 indicators store the network-salted hash itself. They are never exported, and the HMAC layer is applied at bundle time.

## Tests

`npm test` covers: KDF determinism and cost, AEAD round trip, unique nonces, single-byte tamper at several offsets, wrong key, AD mismatch, key wrap/unwrap, sealed-box round trip and tamper, vault-file split, canonical-hash determinism, UUID format, memzero, no plaintext in the saved file, randomness of the file, wrong-passphrase rejection, whole-file tamper, single-record tamper, and decrypt-alter-re-encrypt tamper (caught by the chain).
