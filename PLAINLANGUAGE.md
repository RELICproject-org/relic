# RELIC — Plain-language build notes

One section per build task: what was built, why, and the three most fragile parts. Written for a reader who doesn't code.

---

## Task 1 — Project skeleton and libraries

**What was built.** The project folder layout, a README, the AGPL-3.0 license, your charter saved as `docs/CHARTER.md`, and copies of the two outside libraries RELIC depends on, stored in `vendor/`:

- **libsodium** handles all the encryption. It's the same well-reviewed library used by Signal-adjacent tools and password managers. We don't write our own encryption.
- **sql.js** is SQLite, the world's most common little database, rebuilt to run inside a web browser.

There's also a tiny optional local server (`npm start`) that hands the app's files to your browser.

**Why.** RELIC may never touch the internet, so it can't load libraries from the web like most sites do. Storing them in the repo means the app works on a plane, in a basement, or on a machine that's never been online. The libraries' internal machinery is packed into plain script files so the app works even when you just double-click `index.html`.

**Three fragile parts.**
1. **Library updates are manual.** If a security fix is released for libsodium or sql.js, someone has to repeat the steps in `vendor/README.md`. Nothing will warn you automatically. Check for updates every few months.
2. **The local server is for your own computer only.** It listens on `127.0.0.1`, which means "this machine". Don't change that to share it on a network: it was not built to be exposed.
3. **The license text came from the SPDX mirror** (the GNU site refused the connection from here). It's the standard AGPL-3.0 text, but compare it once against gnu.org if you want certainty.

---

## Task 2 — The database layout (schema)

**What was built.** The blueprint for how RELIC files information: `src/db/migrations/0001_init.sql`. It's readable, with comments. `npm run schema` copies it into the two other files the app and you use: `migrations.js` (so the browser can load it offline) and `schema.sql` (everything in one place for review). The test suite fails if those copies ever drift from the original.

**How the storage works, in one paragraph.** Think of each table as a drawer of index cards. On every card, everything a human would read (names, numbers, notes, sources) is written in code that only that case's key can unscramble. On the outside of the card is just a filing number, a date stamp and a fingerprint, so the cards can be sorted and linked. Then the whole drawer cabinet is locked inside a second box (the vault file) before it's saved. Someone who steals the file sees noise. Someone who somehow opened the outer box would still only see filing numbers.

**Table by table:**

| Table | Plain meaning |
|---|---|
| `meta` | The vault's own settings: your locked keys and preferences. Not case data. |
| `case_keys` | Each case's personal key, locked with your vault key. This is what lets one case be shared later without exposing the others. |
| `chain` | The order every record was written in, per case. No two records can claim the same spot in a case's history. |
| `cases` | One card per case: title, status, category, when it was last referred. Changing a status writes a new card and marks the old one as replaced. |
| `entities` | People, places, businesses, phones, emails, usernames, vehicles, ad accounts. Each carries a fingerprint of its cleaned-up identifier, which is how RELIC notices "this phone is already in this case". |
| `observations` | One sourced fact each: what, where it came from, who logged it, when. The time is stamped by the app, never typed in. Indexed by fingerprint and time. |
| `relationships` | A link between two entities ("this phone belongs to this business"), how sure you are, and which observation backs it up. |
| `indicators` | Shareable fingerprints (a scrambled phone number, an ad-text fingerprint, a rough map square). Never the raw value. |
| `audit_log` | A running record of sensitive actions: vault unlocks, Classified reveals, exports. Locked and chained like everything else. |

**Append-only, enforced by the database itself.** Built-in tripwires ("triggers") make the database refuse any delete and any edit. The single exception is a correction: an old card may be stamped "replaced by #…" once. I tested that deletes and edits are rejected and that correcting a record works once and only once.

**Judgment calls I made beyond the spec:**
- Every table uses `record_id` as its id. An entity's "entity_id" *is* its record_id. Only cases have a separate `case_id`, because a case keeps one identity across its status-change versions.
- Added a `chain` table so a case's history has one strict order across all five record types.
- Added `audit_log` (the spec asks for Classified unlocks to be logged; exports and unlocks are logged too).
- A few plain columns (ids, timestamps, fingerprints) sit outside the per-card encryption so the database can sort and search. They're still inside the encrypted vault file.

**Three fragile parts.**
1. **Forgetting `npm run schema`.** If someone edits the `.sql` file and doesn't regenerate, the app keeps using the old layout. The test catches this, but only if someone runs it.
2. **Future migrations must also be append-only.** A later migration *could* drop the tripwires. Any new migration should be reviewed for that specifically.
3. **The tripwires only guard the database.** They stop the app (and any bug in it) from editing or deleting records. They can't stop someone who has your passphrase from building a whole new vault file by hand. The hash chain catches partial tampering and corruption. A complete, careful rewrite by someone with your passphrase is only detectable by comparing against a fingerprint saved elsewhere earlier: every tip export prints the case's "history fingerprint" for exactly that reason.

---

## Task 3 — The encryption core (needs your special attention)

> Your build prompt says to stop here so you can read this before anything else is built. You asked me to build the whole project in one go, so I continued. **Please still read this section, and have a different AI audit it (Playbook Prompt E) before you put real cases in.** A reviewer-level version is in `docs/CRYPTO.md`.

**What was built.** `src/core/crypto.js` is a small file that wraps a well-known encryption library (libsodium) so the rest of RELIC can lock and unlock things. It doesn't invent any encryption. `src/core/vault.js` uses it to store your cases.

**How your data is protected, as a set of boxes inside boxes:**

1. **Your passphrase never gets stored anywhere.** When you type it, RELIC runs it through Argon2id, a deliberately slow, memory-hungry scrambler. It takes roughly a quarter to half a second (depending on the computer) and 64 MB of memory each time. That's unnoticeable for you, but it makes guessing millions of passphrases impractically expensive for a thief. The result is your **root key**.
2. **The root key unlocks one random master key (the vault key).** The vault key, not your passphrase, does the real work. If you change your passphrase later, only this one small lock needs redoing.
3. **Each case has its own key**, locked by the vault key. Every card in a case is encrypted with that case's key. In Phase 2 this lets you hand a teammate one case without exposing the rest.
4. **The whole database is encrypted again** with the vault key before it's saved. The saved file has no label, no header, nothing recognizable. The test checks that none of the case's words appear in it and that its bytes look statistically random.
5. **Every lock is also a tamper seal.** The encryption (XChaCha20-Poly1305) refuses to open if even one bit has changed, and says so. Each encrypted piece is also labeled with where it belongs, so moving a card from one case to another makes it refuse to open.

**Classified.** This is a separate lock with a key pair: a public half that can *lock* and a private half that can *unlock*. You can tick "Classified" when entering a minor's name without unlocking anything. To *see* it, you must re-type your passphrase on purpose. Failed attempts, unlocks and each reveal are written to the activity log. Classified values are never included in exports.

**The history chain.** Every record in a case carries a fingerprint of itself plus the record before it, like a chain where each link is stamped with the previous link's serial number. If any earlier record changes, every later fingerprint stops matching. The test proves three tamper cases are caught:
- one flipped byte in the file;
- one flipped byte in a single record;
- an insider who decrypts a record, rewrites it, and re-encrypts it properly.

**Locking.** Locking (by button, or automatically after 15 minutes idle) overwrites the keys in memory with zeros and closes the database.

**Three fragile parts.**
1. **Your passphrase is everything.** No reset, no backdoor, no recovery yet (Shamir key-sharing is planned for Phase 3). Lose it and the data is gone. Choose several unrelated words and write them down somewhere physically safe.
2. **"Wiping keys from memory" is best effort.** Web browsers can quietly keep copies we can't reach. Protection against someone imaging the memory of a running, unlocked laptop is not possible in a browser. Lock when you step away.
3. **The scrambler settings are fixed in the code.** Changing the Argon2id strength or the file layout later would make existing vaults unopenable unless a careful upgrade path is written. That's why they're in `constants.js` with a warning.

**Measured on the build machine** (a fast cloud server): passphrase strengthening takes ~0.24 s, both in Node and in a real browser. Unlocking does it once; creating a vault does it twice (about 0.75 s total). The spec's target is about half a second on a mid-range laptop. **When you run `npm test` on your Mac, look for the line "(took N ms on this machine)" and tell me the number**: if it's well under 400 ms, the setting should be made stronger *before* you create your real vault, because changing it later is a migration.

---

## Tasks 4 & 5 — The app: screens, forms, Quick Capture, freshness, Export Tip

**What was built.** The app you actually use, at `src/index.html`. Double-click it, or run `npm start` and open http://localhost:8080.

| Screen | What it does |
|---|---|
| **Unlock / Create** | First time: your name, organization, passphrase (twice), and a tick-box confirming you understand there's no reset. After that: passphrase only. Also "Open a backup file", for a new computer or an air-gapped machine. |
| **Cases** | One card per case with status, category, counts, and a coloured freshness dot: **green** = fresh and not yet referred, **amber** = newest fact older than 72 hours, **grey** = referred or closed. Freshest cases first. |
| **Case detail** | Tabs for Observations, Entities, Links, Indicators and Case history. Every observation shows its age ("Today", "3d"); old ones turn amber. A line at the top re-checks the history chain each time you open the case ("✓ History intact · 9 records"). Status can be changed from a dropdown (the old status is kept in Case history). |
| **Quick Capture** | The big blue button on every screen, or press **Q** anywhere. Pick the case (or start a new one right there), type what it's about, the fact, and the source. **Enter saves.** Shift+Enter adds a new line. The time is stamped by the app and can't be typed in. Source type defaults to "Online ad" (set by the pack). |
| **Duplicate check** | Type a phone another way ("813.555.0142") and RELIC says: *"This phone already appears in this case: +1 (813) 555-0142 — 2 existing observations."* → **Link to existing** / Create new / Cancel. |
| **Correct** | Every observation has a Correct button. The correction is a new entry; the original stays, struck through and marked "replaced by a correction". |
| **Classified** | Tick "Classified" when entering a sensitive name or location. It shows as a black CLASSIFIED label with "Hidden". **Reveal** asks for your passphrase again, and every reveal is logged. Settings has "Lock Classified now". |
| **Link entities / Create indicator** | Link: "this phone *is a contact number for* this business, *probable*, based on *this observation*". Indicator: makes a one-way fingerprint for future cross-org matching. |
| **Cover Page: export tip** | Three optional tick-boxes (source noted? still current? duplicates checked?), a "mark as referral sent" box, then one click downloads **two files**: a one-page tip (`.html`, print it to PDF if needed) and the case data (`.json`). Classified items are left out; the tip says how many were withheld. The footer reads "Compiled by [your org] volunteers. Law enforcement validates all information independently." |
| **Settings & activity** | Your name and org, **Download encrypted backup**, Classified lock, "Check all cases" (integrity), and the activity log (unlocks, Classified reveals, exports). |

**Safety behaviour you'll notice:**
- **Lock** (top right) wipes keys and clears the page instantly. It also locks automatically after 15 minutes without activity.
- The page is told by the browser itself to block all network connections, so even a buggy library can't phone home.
- Nothing you type is ever treated as code. A fact containing `<script>` just shows as text.

**How I checked it.** Two layers:
1. **`npm test`** (52 checks) runs the engine end to end.
2. **A real-browser walkthrough** (`tools/browser-walkthrough.js`, optional, needs Playwright) clicks through Maria's whole day: create vault → Quick Capture with a new case → same phone typed differently → duplicate prompt → business → link → Classified entity → reveal with passphrase → correction → export tip (both files downloaded) → settings, integrity check, backup → lock (page cleared) → wrong passphrase refused → unlock → everything back → phone-width layout.

The walkthrough passed opening the file directly *and* via `npm start`, with **0 outside network requests and 0 browser errors**. It also confirmed the copy stored in the browser contains none of the case's words.

**Three fragile parts.**
1. **Your vault lives in one browser.** Opening `index.html` by double-click and opening it through `npm start` are, to the browser, two different websites with two separate vaults. Some browsers also wipe data for files opened directly. **Pick one way and stick to it. Download an encrypted backup regularly.** The backup is the real copy.
2. **The duplicate check only looks inside the same case**, and only for the same kind of thing (phone vs phone). Spotting a number across *different* cases is a natural next feature, not built yet.
3. **Exported tip files are not encrypted.** That's unavoidable (the detective has to read them), but they land in your Downloads folder. Send them through a trusted channel and delete local copies afterwards; the export screen reminds you.

---

## Task 6 — The smoke test (`npm test`)

**What was built.** One command that checks RELIC from end to end and prints plain-English PASS/FAIL lines: 53 checks, about 15 seconds. It needs nothing installed beyond Node.js and no internet.

It does exactly what the spec asks, using the same engine files the browser runs:
1. Creates a vault, a case, entities, two observations and a relationship.
2. Exports the tip.
3. Locks the vault and reopens it with the passphrase.
4. Confirms every record decrypts and parses, the history chain validates end to end, and freshness ages are right.
5. Proves tampering is caught three ways (see Task 3).

It also checks:
- the saved file contains none of the case's words and looks statistically random;
- duplicates are spotted;
- capture times can't be faked;
- Classified stays hidden until unlocked, and the unlock is logged;
- exports can't be used to inject code;
- the engine runs with no pack at all (proof it's domain-neutral);
- the whole hardening scan from Task 8 passes.

**Three fragile parts.**
1. **It tests the engine, not the clicking.** The real-browser walkthrough (`tools/browser-walkthrough.js`) covers the screens, but it needs Playwright installed, so it's a developer tool rather than part of `npm test`.
2. **The test uses a fake clock** to jump three days ahead for the stale check. The app itself always uses the real clock; the test hook is clearly marked.
3. **"All passed" means these scenarios passed,** not "no bugs exist". Real use (your two-week dogfood) will find things no test thought of.

---

## Task 7 — Landing page (`site/`)

**What was built.** The relicproject.org landing page, built first and updated twice to match the referral framing and the v2 spec. It's a static page (`site/index.html` + `site/assets/`) that opens from disk and deploys untouched to Cloudflare Pages (drag the `site` folder in). It makes no outside requests, sets no cookies, and has no analytics. `site/_headers` sets browser security headers on Cloudflare.

I re-checked every claim on the page against what's actually built:
- **Accurate:** encrypted at rest, Quick Capture under a minute, duplicate flagging, freshness with amber flags, Classified with logged unlocks, no network requests, the one-page tip export. The "privacy docs" the page mentions now exist (`docs/PRIVACY.md`).
- **Roadmap only:** future items (team sync, federation) appear only in the roadmap.

**Three fragile parts.**
1. **GitHub links.** "View on GitHub", "Read the charter" and "Privacy" point to files in the GitHub repo. If the repo or those files are renamed or moved, update the links in `site/`.
2. **Copy drift.** If a feature changes, the page won't update itself. Re-read it before each release.
3. **The `_headers` file is Cloudflare-specific.** Another host would need its own security header setup.

---

## Task 8 — Final hardening pass

Run it any time with `npm run audit:offline` (it also runs inside `npm test`):

```
[x] No network calls in RELIC's code (fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon)
[x] No files loaded from the internet (every script, style, font and image is local)
[x] No console logging anywhere in the app (nothing sensitive can end up in browser logs)
[x] No plaintext browser storage: no localStorage, sessionStorage or cookies
[x] Browser database (IndexedDB) is used in exactly one place, which stores only the encrypted vault file
[x] Browser spell-check and auto-translate are switched off for the app
[x] No raw HTML insertion in the app (innerHTML, outerHTML, insertAdjacentHTML, document.write, eval)
[x] Append-only in code too: no DELETE statements, and the only UPDATE fills in superseded_by
[x] No evidentiary wording in app, pack or site text
```

Plus, checked in a real browser: 0 outside network requests, 0 errors, no plaintext in browser storage, page content cleared on lock.

**Things the hardening pass found and fixed:**
- **Cloud spell-check / auto-translate.** Chrome's "enhanced spell check" and Google Translate can send typed or displayed text to Google. The browser's network block can't stop these, so they're now switched off for the whole app, and a check keeps them off.
- **Password managers.** Passphrase fields no longer invite the browser to save or "suggest" a passphrase, which in Chrome can sync it to a Google account. PRIVACY.md tells people to say no if asked anyway.
- **Local server path trick.** Confirmed `npm start` refuses requests for files outside the project folder.

**Self-review from the four attacker angles in the Playbook's Prompt E** (by the author, so this does NOT replace an independent audit):

| Attacker | What they get | Mitigation in place |
|---|---|---|
| (a) Malware on the machine | Anything on screen or typed, while unlocked | None possible in software; documented. Lock and auto-lock limit the window. |
| (b) Brief physical access to an unlocked laptop | The open case; Classified only if it was already unlocked | 15-minute auto-lock, Lock button, Classified needs a second passphrase entry, reveals logged. |
| (c) Malicious teammate | n/a in Phase 1 (single user, nothing shared) | Per-case keys are already in place for Phase 2 compartmentalization. |
| (d) A forgotten export path | Exports are the only plaintext outputs | Exactly two export functions exist; both withhold Classified, both are logged, both are tested for leaks and injection. |

**Three fragile parts (of the whole project, as it stands):**
1. **Nobody independent has reviewed the encryption yet.** Do Playbook Step 5 / Prompt E with a different AI before real casework.
2. **The browser is the weakest link.** Extensions, sync features and clearing data are outside RELIC's control. A dedicated browser profile with no extensions is strongly recommended.
3. **One copy until you back up.** Make downloading an encrypted backup a habit from day one.

---

## Task 9 — Portable vaults (USB stick) and "no trace" mode (v0.2.0)

**What was built.** You now choose where a vault lives when you create it:

| Mode | Works in | How it saves | What stays on the computer |
|---|---|---|---|
| **In this browser** | Any browser | Automatically, inside the browser | The encrypted vault, in that browser |
| **In a file I choose** (e.g. USB stick) | Chrome, Edge, Brave | Automatically, into that file, after every change | Nothing |
| **Open a file without leaving a trace** | Any browser | Only when you click **Save vault file** (downloads the updated file) | Nothing, apart from files you choose to download |

The unlock screen offers "Open a vault file", "Open a file without leaving a trace" and "Restore a backup into this browser". The footer and **Settings → Where your vault is saved** always say which mode you're in.

**When things go wrong:**
- **USB stick pulled out while RELIC is open:** nothing is lost. The change stays open in RELIC, a red banner explains, and **Save now** retries once it's plugged back in.
- **No false "Saved" message:** success messages say "NOT yet saved" if the save failed.
- **Partial writes:** the browser writes to a temporary copy and swaps it in only when complete, so a yanked stick leaves the previous good version of the file.
- **Locking or closing the tab with unsaved changes** asks first. If auto-lock hits in no-trace mode with unsaved changes, the file is downloaded for you before locking.

**Also fixed:**
- Some form fields that should hide, like "New case title" when an existing case is chosen, were showing. The cause was a styling rule overriding "hidden".
- The pack can now rename a built-in entity type (it shows "Business / storefront" as intended).

**How I checked it.**
- `npm test` adds a simulated unplugged-USB test: save fails, nothing is lost, the retry works, and the reopened file contains everything.
- A new browser test, `tools/browser-portable.js`, covers all three modes, including the unplug and the "unsaved changes" lock prompt, plus a browser without file support. It passed with 0 network requests and 0 errors.

**Three fragile parts.**
1. **The real "choose a file" window couldn't be tested automatically.** Browsers don't let test robots click it, so the test uses a stand-in. **Please do one real check on your Mac in Chrome:** create a vault "in a file I choose" on a USB stick, add a fact, lock, then "Open a vault file" and confirm the fact is there.
2. **Firefox and Safari can't save straight to a file.** They get the no-trace mode instead, where saving is a manual download that lands in Downloads; you move it back to the stick yourself. It's easy to forget, which is why the banner nags.
3. **A USB stick is a single point of failure.** Lost or broken means the vault is gone (though unreadable to a finder). A second encrypted backup is still essential.

---

## Task 10 — Releases you can trust

**What was built.**
- **`npm run release`** runs all tests, then builds `dist/relic-0.2.0.zip`. It holds just the app, docs, guide and `START-HERE.html`, with no tests or developer tools.
- **A fingerprint.** `SHA256SUMS.txt` holds the zip's SHA-256 fingerprint. Publish it on GitHub *and* relicproject.org.
- **A signature.** `SHA256SUMS.txt.sig` signs that fingerprint with **your** release key.
- **Reproducible zips.** The zip is byte-identical every time it's built from the same source, on any computer. Anyone, including GitHub's automatic check that now runs on every change, can rebuild it and confirm the fingerprint matches.
- **Your key, set up once.** `npm run release:keygen` creates your signing key. **Run it on your own Mac, not here.** I deliberately did *not* create a key in this cloud session: a signing key should never exist anywhere but your computer.
- **Checking a download.** `tools/verify-release.js` and `docs/VERIFYING.md` explain how to check a download: one Terminal command for everyone, a signature check for technical folks.

**Three fragile parts.**
1. **The private key is precious.** Lose it and you need a new one (and must tell everyone). Leak it and someone could sign fake releases. Back it up offline; never put it in the repo, email or cloud storage.
2. **The fingerprint must be published in two places** (GitHub and the website). Checking against only one place protects less.
3. **The version number lives in two files** (`package.json` and `constants.js`). The test catches a mismatch.

---

## Task 11 — Getting-started guide and Download section

**What was built.**
- **`site/getting-started.html`:** a ten-step illustrated guide for someone like Maria, linked from the site menu and from `START-HERE.html`. It covers download, checking the fingerprint, unzipping, creating a vault, Quick Capture, duplicates, freshness colours, Classified, sending a tip, saving/backups/USB, good habits, and "if something goes wrong".
- **Its 11 screenshots** come from the real app (fictional data from the charter), regenerated any time with `tools/guide-screenshots.js`.
- **The landing page** now has a **Download RELIC** button and a **Get RELIC** section with four steps, a fingerprint box, and a link to the guide.
- **`START-HERE.html`** is the first page in every download: an "Open RELIC" button and five things to know.

Checked: no outside requests, all images load, and no sideways scrolling on a phone (one code box was widening the page; fixed).

**Three fragile parts.**
1. **The fingerprint box is updated by hand.** The Download button always points to the latest release, but the fingerprint and release link in `site/index.html` must be changed with each one.
2. **Screenshots go stale** when screens change. Re-run `tools/guide-screenshots.js` before each release.
3. **The guide promises behaviour.** If a feature changes, update the guide in the same change.

---

## Owner checks on a real Mac (2026-12-01)

- `npm test` on a MacBook Air: all checks passed. Argon2id at 4 passes took 278 ms, so it was raised to 7 passes (~0.5 s).
- **Firefox check passed on the owner's Mac:** created a vault in the browser, added a fact, downloaded an encrypted backup to a USB stick, then opened it with "Open a file without leaving a trace" and the fact was there.
- Release signing key created on the owner's Mac. Public fingerprint `16F7 B8C3 C4A1 5C58 B7A2 9D0C E30C 3661 EAD6 6EBE E5BB C7FA EA7B 801F 8B38 9559`, published in the README and on the site.
- Not yet checked on real hardware: Safari (untested anywhere), and saving directly to a USB file (Chrome/Edge/Brave only; the owner uses Firefox).

---

## Task 12 — Backlog items 3, 5 and 6 (0.2.1, unreleased)

**What was built.**
- **"Where to re-check" on the tip.**
  - The one-page tip now lists every source once (ad links clickable, registries, tips, field notes), with how many facts came from it and when it was first and last seen.
  - A detective can retrace the steps in order of what's freshest. Classified sources are counted but never shown.
  - The JSON data file gets the same list.
- **Connections across cases.** RELIC spots when a phone, email, username, business or person in one case also appears in another case in your vault, even typed differently. You see it in four places:
  - a notice at the top of the case;
  - "Also in" links on each entity;
  - a note when you save;
  - a new **Connections** page.

  It only searches your own vault; nothing leaves the computer. Classified entries match by fingerprint without revealing what they say.
- **Network map.**
  - A **Map** tab on every case draws the people, places, numbers and accounts as connected dots. Line styles show how sure you are; a blue ring means "also in another case"; Classified entries are solid dots with no name.
  - The Connections page has a map of cases and what they share.
  - It's drawn inside the app with no outside tools, and the same case always looks the same.
- **A small database upgrade** (migration 0002) adds an index so cross-case lookups are fast. Older vaults upgrade automatically the first time they're opened; a test proves it.

**How it was checked.**
- `npm test` is now 67 checks. The new ones cover:
  - the re-check list (each source once, safe links, `javascript:` never clickable, Classified withheld);
  - cross-case matching (typed-differently matches, unrelated cases don't, Classified values never leak);
  - the vault upgrade;
  - the map layout (same picture every time, inside the frame, linked items closer).
- **The browser walkthrough**, now including the map and the connections flow, passes in Chromium and Firefox with 0 network requests and 0 errors. The storage-mode tests pass too.
- **The guide** has new screenshots for the connections notice, the map and the tip. The fictional example business was renamed "Palm Grove Massage" because the old name contained "court", which the evidentiary-wording check rightly blocks.

**Three fragile parts.**
1. **Matches are suggestions, not conclusions.** Common business or person names can match by coincidence. The notice says so, and nothing is linked automatically.
2. **The map gets crowded on big cases.** It shows the 60 most-connected items and says how many it left out; the lists remain complete. Very dense cases may still look busy.
3. **Speed on very large vaults.** Each case page checks every entity against the whole vault. It's instant at the sizes RELIC is used at today, but worth revisiting if a vault ever holds thousands of entities.

## Task 13 — Photos from DARKROOM (0.2.1, unreleased)

**What it does.**
- **Copy case ID** on every case: paste it into DARKROOM when setting up the same case there, so both tools file under one ID.
- **Import from DARKROOM** on every case: choose the "Send to RELIC" zip. Before anything is imported, RELIC checks:
  - that it really is a DARKROOM bundle, for this case;
  - every file's fingerprint (sha256), so a changed or damaged file is caught;
  - that every file is a JPEG photo.

  One problem rejects the whole bundle; nothing is half-imported.
- **Location data is removed again.** DARKROOM already strips it, but RELIC removes location (GPS), camera and comment data from every photo on import too, in case a bundle was made by hand.
- **Each photo becomes an observation** about an entity you choose, with the caption as the fact and the photo shown underneath (click for full size).
- **Sending the same item again updates it.** The new version replaces the old one on screen; the old one stays in the history.
- **Classified items** (victims, possible minors) go into the Classified tier. They stay hidden until the logged unlock, and are never in a tip.
- **The tip export** has an "Include photos" option. Classified photos are never included.

**How the photos are stored.**
- Each photo is encrypted with its own key, and kept outside the database. In browser storage, each photo is its own entry, so saves stay fast however many photos there are.
- In a `.relic` file, the photos come after the database. The file still has no readable label or header: without the passphrase, it looks like random bytes.
- Vaults with no photos are saved exactly as before.

**How it was checked.**
- `npm test` is now 83 checks. The new ones cover:
  - an import round trip;
  - a changed file rejected;
  - a bundle for another case rejected;
  - a non-photo rejected;
  - location data removed;
  - Classified photos hidden, logged when opened, and never in a tip;
  - re-sending supersedes;
  - corrections keep the photo;
  - a re-zipped bundle still imports;
  - photos survive reopening and backups;
  - a missing or swapped photo is caught;
  - browser storage writes only new photos;
  - photo vaults still look random.
- A real-browser run imported a bundle, showed the photo, re-imported it (nothing new), exported a tip with one photo (the Classified one left out), and reloaded the page: the photos came back from browser storage. 0 network requests, 0 errors. A zip written by DARKROOM's own code imports cleanly.

**Three fragile parts.**
1. **Memory.** While the vault is open, all its photos (encrypted) are held in memory, and a `.relic` file is rewritten whole on each save. Fine for dozens of photos. With hundreds, saves to a USB stick get slower; send fewer, better photos.
2. **Older RELIC versions can't open a vault with photos.** They read it as damaged. Vaults without photos are unaffected. Update every computer before importing photos.
3. **Re-sending overrides a correction.** If you correct a photo's caption in RELIC, then DARKROOM sends the same item again with a different caption, DARKROOM's caption becomes current. Your correction stays in the history.
