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
