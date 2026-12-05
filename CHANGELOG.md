# Changelog

## 0.2.1 (not released yet)

- **Photos from DARKROOM.** A case has two new buttons:
  - **Copy case ID**, to paste into DARKROOM so both tools file under the same case.
  - **Import from DARKROOM**, which reads a "Send to RELIC" bundle. RELIC checks the format, the case ID and every file's fingerprint (sha256) before importing anything, and removes location and camera data from every photo again.

  Each photo becomes an observation with the photo shown under it. Sending the same item again updates it, and the earlier version stays in the history. Photos marked Classified in DARKROOM (victims, possible minors) go into the Classified tier: hidden until the logged unlock, and never in tip exports. The tip export has a new "Include photos" option. Photos are encrypted, each with its own key, and kept outside the database so saves stay fast. Vaults with photos still have no readable header; vaults without photos keep the old file layout. (Migration 0003; contract: `docs/INTEROP.md`.)

- **Mission and tiers.** The README and website explain the three tiers of sharing (individual: available now; team and partner: planned), and describe RELIC as free, open-source software run for the public good, not for profit.
- **Network map.** A new **Map** tab on every case draws its people, phones, businesses, places and accounts as connected dots. Solid, dashed and dotted lines show confirmed, probable and possible links. A blue ring marks items also found in another case, and Classified entries are solid dots with no name until revealed. Click or Tab to a dot for its details. The **Connections** page has a map too, of cases and the identifiers they share. It's drawn locally (no libraries, no network) and lays out the same way every time. The text lists remain the main, screen-reader-friendly view.
- **Connections across cases.** RELIC now spots when a phone, email, username, business or person in one case also appears in another case in your vault, even typed differently. You see a notice on the case, "Also in" links on each entity, a note when you save, and a new **Connections** page listing everything shared. Matching happens only inside your vault. Classified entries match without revealing their value. Older vaults upgrade automatically (new database index, migration 0002).
- **Tip: "Where to re-check".** The one-page tip lists every source once, grouped by type, with clickable links, how many facts came from each, and when each was first and last seen, so law enforcement can retrace the steps. Classified sources stay withheld. The JSON bundle gets the same list (`sources_to_recheck`).
- **Website:** the GitHub, download, charter and privacy links now work, and the 0.2.0 release fingerprint is published on the page.
- **Hardening scan:** the website's HTML pages may contain plain links to RELIC's own GitHub repository (with `rel="noopener"`). Any other outside address is still rejected, and the app itself allows none.

## 0.2.0

- **Portable vaults.** Choose where your vault lives when you create it:
  - **In this browser** (as before).
  - **In a file you choose**, e.g. on a USB stick. It saves automatically after every change and leaves nothing in the browser (Chrome, Edge, Brave).
- **Open without leaving a trace.** In any browser, open a vault file into memory only. Changes are kept by clicking "Save vault file".
- **Unplugged-USB safety.** If a save fails, nothing is lost: a red banner explains, and "Save now" retries. Success messages no longer say "saved" when the save failed. Locking with unsaved changes asks first.
- **Releases.** Deterministic, reproducible release zips with a published SHA-256 fingerprint and an optional Ed25519 signature (`npm run release`, `tools/verify-release.js`).
- **Getting started.** `START-HERE.html` in every download, and an illustrated guide (`site/getting-started.html`).
- **Stronger passphrase protection:** Argon2id raised from 4 to 7 passes (~0.5 s per unlock on a MacBook Air). Vaults made with earlier test builds won't open; no real vaults existed yet.
- **Tested in Firefox** as well as Chrome.
- **Fix:** hidden form fields (e.g. "New case title") were showing when they shouldn't.

## 0.1.0

- First Phase 1 build:
  - encrypted local vault, cases, entities, observations and relationships;
  - Quick Capture, duplicate detection and freshness tracking;
  - Classified tier, Cover Page tip export and activity log;
  - hash-chained history and hardening scan.
