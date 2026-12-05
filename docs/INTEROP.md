# RELIC ↔ DARKROOM: interoperability contract (v1)

**Status:** v1, agreed by the owner (all five open decisions resolved; see §11). Built in both tools: DARKROOM's "Send to RELIC" export (its Milestone 8) and RELIC's importer (§7, §10).
**Scope:** what RELIC and DARKROOM must agree on so DARKROOM media can be sent to RELIC cases. It covers case identifiers, the "Send to RELIC" bundle, shared crypto conventions, and the safety rules both tools enforce.
**Source:** *DARKROOM Technical Architecture v2 (Ops Gallery Edition)*, reviewed against RELIC v0.2.x.

---

## 1. The seam

The two tools stay separate. DARKROOM is a shared team gallery for field media with its own server and keys. RELIC is the encrypted case file.

- **The only bridge is a bundle file** the user carries from one to the other. There is no live connection between them.
- DARKROOM never writes into RELIC's database, and RELIC never holds DARKROOM's keys.
- Once imported, a photo lives in RELIC under RELIC's own encryption. Each tool's security stands on its own: compromising one never exposes the other.

## 2. Case identifiers

- **RELIC's `case_id` (a random UUID) is the canonical identifier** shared by both tools.
- A human-friendly case label (e.g. `TWMG-2026-014`) is a display name only. It must never be used for matching, and it shouldn't be guessable from outside the team.
- DARKROOM stores, per case: the `relic_case_id` (UUID), its own display label, and its own case key.
- Bundles always carry `relic_case_id`. On import, RELIC refuses a bundle whose case ID doesn't exist in the vault, and offers to pick the case manually instead.

How the UUID gets into DARKROOM: when a DARKROOM case is created, the user pastes the case ID, which RELIC shows on the case's history tab. *(RELIC change needed: a "Copy case ID" button.)*

## 3. Keys

- **Separate key hierarchies, deliberately.** DARKROOM case keys are distributed out of band, per its architecture §2, and are independent of RELIC's per-case keys.
- Linking is by `relic_case_id` only.
- Revisit when RELIC builds team sharing (Phase 2). The key-custodian ritual could become one shared process, but the keys themselves stay separate unless there's a strong reason to merge them.

## 4. Shared crypto conventions

Both tools follow the same primitives, with **libsodium** on both sides:

| Purpose | Primitive | Notes |
|---|---|---|
| Passphrase → key | Argon2id (`crypto_pwhash`, ALG_ARGON2ID13) | 64 MiB; ops tuned to ~0.5 s on the target device |
| Encryption | XChaCha20-Poly1305 IETF AEAD, random 24-byte nonce | Associated data binds each ciphertext to its purpose and ID |
| Key wrapping | XChaCha20-Poly1305 | Per-file keys wrapped by the case key |
| Signatures (later) | Ed25519 | For signed bundles / federation |

**Correction to the DARKROOM architecture:** it says "libsodium (TweetNaCl.js)". TweetNaCl provides neither Argon2id nor XChaCha20-Poly1305 (it has XSalsa20-Poly1305 `secretbox` only). Use **libsodium.js** (sumo), as RELIC vendors in `vendor/sodium.js`.

**Phone risk to test in M2:**
- RELIC's libsodium build runs on WebAssembly. GrapheneOS's Vanadium browser lets users disable JavaScript JIT per site, which can also turn off WebAssembly or make crypto very slow.
- Test unlock and Argon2id on the actual Pixel with the vault site's settings before building further.
- If WebAssembly is unavailable, either document the per-site setting the team must enable, or use a libsodium build with an asm.js fallback, accepting much slower unlocks.

## 5. Hashes: never plaintext fingerprints on a server

DARKROOM's dedupe sends a **plaintext SHA-512** of each file to the server (`/api/assets/hash-check`). That lets anyone who controls or seizes the server test whether the vault holds a known image, for example a photo of an operative or a widely shared picture. That's a confirmation attack, and it undermines "nothing inside but ciphertext".

**Rule:**
- The server only ever sees a **keyed** fingerprint: `HMAC-SHA-256(key = per-case dedupe key derived from the case key, msg = file bytes)`.
- Dedupe still works within a case, but the server can't test images it doesn't hold the key for.
- Bundle files to RELIC carry a SHA-256 of the *exported* file, for transfer verification only.

## 6. The "Send to RELIC" bundle: `relic-bundle` v1

(The DARKROOM architecture calls it `reliv-bundle`; the name is `relic-bundle`.)

A folder (or a zip of one):

```
relic-bundle.json
files/
  <asset_id>.jpg
  <asset_id>-poster.jpg
```

```json
{
  "format": "relic-bundle",
  "format_version": 1,
  "source": "darkroom",
  "created_at": "2026-11-07T22:10:00Z",
  "relic_case_id": "4c4a0fc0-33c5-4f49-9677-5c8fe3046609",
  "case_label": "TWMG-2026-014",
  "items": [
    {
      "darkroom_asset_id": "b3f1…",
      "kind": "image",
      "file": "files/b3f1….jpg",
      "sha256": "…",
      "caption": "Front door, Thu 21:40",
      "captured_at": "2026-11-06T21:40:00Z",
      "contributor": "M.",
      "operative_redaction": true,
      "sensitivity": "normal",
      "produced": false
    }
  ]
}
```

- **Files** are derivatives, not originals: images at 1600 px long edge, JPEG q85 (full resolution optional); videos as a poster frame only, with "▶ video in DARKROOM".
- **Location metadata (EXIF/GPS) and device identifiers are stripped** from every exported file by default. Where a location matters, it belongs in the caption or a RELIC observation, deliberately.
- **`operative_redaction`** replaces the architecture's `blurred` flag and means only "an operative-redaction edit was applied".
- **`sensitivity`** is `normal` or `classified`; see §8.
- **`produced`** marks finished videos and cuts, never raw field media.

The bundle **is not encrypted**, so treat it like an exported tip: carry it directly (USB or local folder), import it, then delete it. Never send it by email or chat.

## 7. What RELIC does on import

*(Built: the **Import from DARKROOM** button on a case. Code: `src/core/bundle.js` and `importBundle` in `src/core/vault.js`.)*

1. **The user drops the bundle on a case.** RELIC checks the format, the `relic_case_id` and every `sha256`; anything that doesn't match is rejected.
2. **Each item becomes an attachment** on an observation, with the caption as the fact text, source type `field_note` (or `ad` etc., chosen per item), the source `DARKROOM <case_label>` and the `captured_at`. The observation's `attachment_ref` points at the stored image.
3. **Images are encrypted under the RELIC case key** and stored as separate encrypted blobs, not inside the main database file (see §10).
4. **Re-sending the same `darkroom_asset_id`** creates a *superseding* observation (RELIC is append-only), so the figure updates and the old one stays in the history.
5. **Items marked `classified`** are imported into RELIC's Classified tier: hidden until the logged unlock, and never in tip exports.
6. **Tip export (Cover Page)** may include images, for law enforcement's benefit, with an "include photos" option. Classified images are never included.

## 8. Safety rules both tools must enforce

### 8.1 CSAM firewall (charter §7): missing from DARKROOM v2 and **mandatory**

A phone-to-team gallery in counter-trafficking work will, sooner or later, receive child sexual abuse material. Possessing it is a serious crime for anyone, including NGOs; encryption doesn't change that; and a *shared* gallery puts the whole team in possession.

- **Policy and training, before M4:** never photograph, screenshot or upload suspected CSAM. Note the location, URL and time in RELIC as text, and report to the NCMEC CyberTipline (US) or the local equivalent. The drop flow shows this rule.
- **Product:**
  - a "Report & remove" action that deletes immediately (bypassing trash) and logs only that a removal happened, never the content;
  - no export path for removed items.
- **Hash-matching hook.** Integrating known-CSAM hash lists (PhotoDNA-style) requires partnerships, such as with NCMEC. Design the client-side check point now; enable it if access is ever obtained.
- **Legal review by a specialist before team media ships.** This is a hard gate, not a nice-to-have.

### 8.2 Faces: operatives, targets, and a third category

DARKROOM's face policy (§4.1: operatives blurred destructively and early; targets intact as the intel) is sound. **It needs a third category: victims and possible minors.**

- Their identity is often essential for law enforcement, so don't blur them in the vault.
- But their images must travel with extra protection: mark such items `sensitivity: classified` in DARKROOM (a per-item flag, not face labels), so RELIC imports them into the Classified tier.
- The production export warns before including them.
- Public or donor-facing material must never show them, under any circumstances.

### 8.3 Destructive edits and deletion: be honest about the limits

"The unblurred version is gone" is true **on the DARKROOM server**: the new file key plus the deleted wrapped key make the old blob unreadable (crypto-shredding). That's what actually guarantees it, because on SSDs "secure delete" of the old bytes isn't reliable.

It is *not* true of copies made before the edit:
- production exports already on someone's disk;
- RELIC bundles already imported;
- a teammate's open viewer.

The blur banner and README should say so, which is one more reason to blur operatives *at drop time*.

## 9. Things DARKROOM's server can still see

Even with everything encrypted, the server holds:
- case labels;
- contributor names;
- timestamps;
- file sizes and counts;
- the activity feed;
- captions, if kept in plaintext.

**Decision: captions are encrypted from the start.** The gallery already decrypts each thumbnail client-side, so decrypting the caption alongside adds little cost. It keeps DARKROOM's own rule ("nothing inside but ciphertext") literally true, and captions are exactly where sensitive words slip in.

Tailscale's coordination service (run by Tailscale Inc.) sees device names, IP addresses and when devices connect, though not the traffic. Use neutral device names; consider self-hosted Headscale if that metadata matters.

## 10. RELIC changes this contract implies

All five are built (tests: `tests/darkroom.test.js`). Notes on how:

- Photos are kept in the browser's storage as one entry each, or after the database in a `.relic` file (layout in `docs/CRYPTO.md`, "Vault file"). A save writes only new photos to browser storage and never re-encrypts them.
- A Classified photo's key is sealed to the Classified tier's key, not wrapped by the case key, so the photo can't be opened without the logged unlock.
- A correction of a photo observation keeps its photo. Whether a photo is Classified can only be changed in DARKROOM, then sent again.
- On import, RELIC removes EXIF/GPS, XMP and comment sections from every JPEG again, and accepts only JPEGs.

The original list:

1. **Attachment storage:**
   - store images as separate encrypted blobs (their own IndexedDB entries, or files next to the vault file in file mode), each with its own key wrapped by the case key, and referenced by `attachment_ref`;
   - don't embed them in the SQLite file, which is re-encrypted as a whole on every save and would get slow and large.
2. **A bundle importer**, with checks and Classified routing, per §7.
3. **Inline figures** in the case view, and optional photos in the tip export.
4. **A "Copy case ID" button** on the case page.
5. **Tests:**
   - import round trip;
   - hash mismatch rejected;
   - Classified items never exported;
   - EXIF absent;
   - a supersede on re-send.

## 11. Decisions (resolved by the owner)

1. **Case IDs:** RELIC's UUID is the canonical shared case ID. Labels like `TWMG-2026-014` are display names only.
2. **Victims and possible minors:** DARKROOM gets a per-item `classified` sensitivity flag (§8.2). RELIC imports flagged items into its Classified tier.
3. **Captions:** encrypted client-side with the case key from the start (§9).
4. **Repository:** DARKROOM lives in its own repository, `RELICproject-org/darkroom`, and both tools follow this contract.
5. **Trash window:** 72 hours by default (configurable down to 0), with "delete immediately" for hot material. Every sweep crypto-shreds.
