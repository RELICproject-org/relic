# RELIC backlog: tabled proposals

Ideas that are agreed in principle but deliberately on hold. Nothing here is built or promised. Each entry says what's decided, what's still open, and what to do first when it's picked up.

---

## 1. Darkroom: media vault for the team phase

**Status:** on hold, waiting for the owner's direction.

**What it is.** Darkroom is a separate tool from RELIC: an encrypted media vault (screenshots, photos, files). It must "speak the same language" as RELIC and file media under the same `case_id`s. It's how the charter's Phase 2 item "screenshot/file attachments (encrypted)" gets delivered.

**Already in place in RELIC (Phase 1):**
- **Stable `case_id`s:** random UUIDs that never change across a case's status or title changes, so both tools can file under the same ID.
- **Per-case keys:** each case has its own key, wrapped by the vault key. Phase 2 shares a case by sharing this key.
- **`attachment_ref`:** a reserved field on every observation, empty today, meant to point at an attachment.
- **Documented crypto conventions:** libsodium, XChaCha20-Poly1305, Argon2id, associated-data labels. See `docs/CRYPTO.md`.

**Suggested design for the team phase:**
- **Per-file keys:** each media file gets its own random key. The file is encrypted with it, and the key is wrapped with the **case key**. Granting a teammate a case then grants its media with no extra step, and revoking access by rotating the case key covers both tools.
- **Blind storage:** the sync relay stores media as encrypted blobs it can't read. Large files need object storage (e.g. Cloudflare R2), not the relay's database.
- **`attachment_ref`** holds the Darkroom item ID plus a fingerprint (hash) of the encrypted file, so RELIC can detect a swapped or damaged attachment.

**Non-negotiable: CSAM firewall** (charter, section 7).
- Darkroom must never store child sexual abuse material. Possessing it is illegal for NGOs too, and encryption doesn't change that.
- It needs a hash-blocklist check (PhotoDNA-style integration point), and a clear "report to NCMEC (US), never save" instruction to volunteers.
- A shared team store raises the stakes: one upload could put the whole organization in possession. Get legal review by a specialist before team media ships.

**Still open:**
1. Does Darkroom exist yet, and where does its code live?
2. Confirm shared case keys (above) rather than separate vaults with separate passphrases.
3. Should RELIC show attached media in a case, or only link out to Darkroom?

**First step when picked up:** write `docs/INTEROP.md`, the shared format both tools follow:
- `case_id` format;
- `attachment_ref` format;
- media-key wrapping;
- associated-data labels;
- CSAM rules.

It's a design document only; no code changes until it's agreed.

---

## 2. Mission statement: three tiers of sharing

**Status:** wording agreed in principle, to be published when the time is right.

**Proposed mission statement:**

> **RELIC meets investigators wherever they work: alone, as a team, or alongside other organizations.** A volunteer can keep a fully private case file. A team can share cases safely with each other. Organizations can partner directly with others they trust to spot shared networks. At every level, the data stays encrypted, the owner decides what's shared and with whom, and nothing is exposed that doesn't need to be. Organizations adopt RELIC; nobody has to join anything.

**The three tiers:**

| Tier | Who sees it | Roadmap |
|---|---|---|
| **1. Individual** | Only you | Phase 1 (available now) |
| **2. Team** | People in your organization you grant a case to | Phase 2 (planned) |
| **3. Partner** | Organizations you've paired with: fingerprints only, never raw case data | Phase 4 (planned) |

Each tier is a choice, not a ladder everyone must climb. Moving up a tier never exposes anything automatically.

**Wording rule.** Organizations **adopt** RELIC and **partner directly**; they never "join". There is no network, membership list or central directory (charter, threat model Layer 1). Public copy must never suggest otherwise, because a member list is exactly what an adversary would want.

**Where it goes when published:**
- the opening of `README.md`;
- a short "Why RELIC exists" line near the top of relicproject.org;
- the charter's one-line summary.

**Rule when publishing:** the site must label tiers 2 and 3 as *planned* until they're actually built, as the roadmap already does. It must never present unbuilt features as available.

---

## 3. Tip export: a "Where to re-check" section

**Status:** agreed in principle; small change, not scheduled.

**Why.** RELIC tips are warm leads, not evidence. Law enforcement validates by retracing the volunteer's steps. The one-page tip should therefore work as a route to follow, not just a summary. Today each fact lists its source in small grey text under the fact, which is easy to miss when scanning in 30 seconds.

**Proposed change** (Cover Page only; `src/core/export.js` and its tests):
- Add a **"Where to re-check"** section to the one-page tip, listing every distinct source once, grouped by type:
  - online ads and other links, **clickable**;
  - public registries, named, with the date each was checked;
  - tips received (how and when);
  - field notes (place and time).
- Show each source's **"last seen"** date and age ("today", "3d"), since ads come down quickly and the detective needs to know how stale each trail is.
- Classified sources stay withheld, as everywhere else in exports.
- Keep the existing per-fact source lines.

**No data-model or security change needed:** every observation already stores `source_type`, `source_url_or_location` and `captured_at`.

**Wording rule:** keep the "warm lead / law enforcement validates independently" framing. No evidentiary or custody language (the hardening scan enforces this).

**When picked up:**
- update the tip layout;
- add tests that the section lists each source once, that links are escaped and clickable, and that Classified sources never appear;
- regenerate the guide's tip screenshot (`tools/guide-screenshots.js`).

---

## 4. Nonprofit status and how RELIC describes itself

**Status:** decision pending (charter, section 13: "separate foundation OR fiscal sponsorship … decide after confirming first-wave interest from 2–3 orgs").

**Intent.** RELIC should sit in the same tradition as open-source, public-interest privacy projects such as Tor, Tails, Signal, Meshtastic and GrapheneOS: open code, built in the open, run for the public good rather than profit.

**What those projects are** (verify before citing any of them publicly):
- **Tor** (The Tor Project) and **Signal** (Signal Foundation) are US 501(c)(3) nonprofits.
- **Tails** merged into the Tor Project in 2024.
- **GrapheneOS** is run by a nonprofit foundation registered in Canada.
- **Meshtastic** is an open-source project; its nonprofit status is unconfirmed.

**Wording rule: "nonprofit" is a legal claim.** Donors, partners and law enforcement read it as "registered charity", so use the wording that matches RELIC's actual status:

| RELIC's status | Public wording |
|---|---|
| Not yet incorporated or sponsored | "RELIC is free, open-source software, built in the open and run for the public good, not for profit." |
| Fiscally sponsored | "RELIC is an open-source project fiscally sponsored by [Sponsor], a 501(c)(3) nonprofit." |
| Own registered nonprofit | "RELIC is an open-source nonprofit project of [Legal name], a 501(c)(3)." |

Never say "nonprofit" or invite donations before one of the last two is true. If donations are accepted, say plainly whether they're tax-deductible.

**Describe the model, don't name peers.** Public copy (site, README) should not present RELIC as a peer of named projects ("in the ranks of Tor and Signal"). It can read as an endorsement they haven't given, and RELIC should earn trust on its own. Internal documents, like the charter's "What makes RELIC Meshtastic-like", may reference them as inspiration.

**Options when deciding:**
- **Fiscal sponsorship:** fastest. An established 501(c)(3) holds RELIC as a project and can receive tax-deductible donations for it. Software Freedom Conservancy is one long-standing sponsor of open-source projects; compare several on fees, independence and how they handle sensitive projects.
- **Own nonprofit:** slower and costlier, with full independence; the route Signal and the Tor Project took.

**When decided, update:**
- the README opening;
- the site footer and "What it is" section;
- `START-HERE.html`;
- the charter;
- donation information, if any.
