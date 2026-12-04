# RELIC — Architecture Charter

**Referred, Encrypted & Localized Intelligence Casefiles**
Open-Source Counter-Trafficking Case Platform

*Recursive reading (the open-source in-joke, GNU-style): RELIC Encrypts Local Intelligence Casefiles.* Home: relicproject.org. Institutional framing (SIPRNet-style): the acronym is the name in daily use ("log it in RELIC"); the full expansion lives in the charter, README header, and site footer.

**Motto:** "Redacted until it matters." **Stamp:** "Locked. Logged. Lasting."
(Motto rationale: everything is hidden by default and revealed only to the right person. Anti-twist note for skeptics: revelation is always logged and intentional — controlled disclosure, never convenient disclosure.)

**RELIC in one line:** a local-first, encrypted, organized way for NGO investigators to capture, connect, and refer intelligence — alone, as a team, or alongside partner organizations they trust. Privacy is the product; law enforcement does the validating.

**Operational reality this charter is built around:** RELIC users are NGO volunteers, not licensed investigators. Their intelligence mobilizes law enforcement; it is not evidence. LE independently confirms and validates every referral — that's the case almost everywhere. Therefore: privacy is the first-order design goal; organization and freshness are the second; courtroom-grade chain-of-custody is a free structural bonus, not a marketed pillar. This is a referral-support tool, not an evidence-production tool, and the entire posture is safer and more honest for it.

**Design principle: open code, closed data.** The server is a "blind relay." It stores encrypted blobs and never holds a decryption key. Plaintext only ever exists on the investigator's own machine.

**Shape of the product:** RELIC is one application, not a suite. Its named features (not modules) are:

- **RELIC core** — the case manager: cases, entities, observations, relationships, encrypted local storage
- **Classified** — the restricted-field tier (second key layer for the most sensitive fields)
- **Cover Page** — the one-page, detective-legible tip export
- **Off Record** — the air-gapped / fully offline deployment mode
- **Quick Capture** — the under-60-second observation flow (an evolution of field-note workflows like the owner's personal "Pocket Log" habit — the workflow inspired the feature; it is not a separate product)

No other products exist under the RELIC name. Anything else is a roadmap item at most, and the landing page never lists software that doesn't exist.

## 1. System Overview

```
┌─────────────────────────────────────────────────────────────┐
│                    INVESTIGATOR'S MACHINE                     │
│                                                               │
│  ┌──────────────┐     ┌──────────────┐     ┌─────────────┐  │
│  │  RELIC (app) │────▶│  Local Store │────▶│ Crypto Core │  │
│  │  local-first │     │  (SQLite +   │     │ (libsodium) │  │
│  │              │◀────│  IndexedDB)  │◀────│             │  │
│  └──────────────┘     └──────────────┘     └─────────────┘  │
│         │                                          │          │
└─────────┼──────────────────────────────────────────┼──────────┘
          │ encrypted envelopes only                 │ keys never leave
          ▼                                          ▼
┌──────────────────────────┐            ┌──────────────────────┐
│   SYNC RELAY (server)    │            │  KEY STORE           │
│  • Stores ciphertext     │            │  • Passphrase-derived│
│  • Never sees plaintext  │            │  • Per-case keys,    │
│  • Dumb write/read queue │            │    group keys        │
│  • Or fully offline      │            │  • Never synced      │
└──────────────────────────┘            └──────────────────────┘
          │
          ▼ optional federated exchange
┌─────────────────────────────────────────────────────────────┐
│  INDICATOR EXCHANGE (org-to-org)                             │
│  • Paired peers only — mutual key exchange & approval first  │
│  • Hashed derivatives only (hashed phones, ad fingerprints)  │
│  • Import/export bundles — never raw case data               │
│  • One-way confirmation: importer learns; exporter is blind  │
└─────────────────────────────────────────────────────────────┘
```

Three trust zones: (1) your device — full trust, holds keys; (2) the relay — zero trust, stores ciphertext only; (3) exchange partners — partial trust, receive derivatives only.

**Local-first, not cloud-first.** The intelligence lives with the investigator. The cloud component (the relay) is optional, blind, and disposable — a dumb courier of encrypted parcels, never a brain. If the relay disappears, nothing of value is lost. Multi-device access works via local-first sync: every change is encrypted on-device, queued offline if needed, and merged when devices reconnect. The same relay pattern lets organizations share their relay (deployed on their own Cloudflare free tier) or a shared one — either way the server holds nothing readable.

## 2. Deployment Modes (same codebase, three configs)

| Mode | Hardware | Sync | Who it's for |
|---|---|---|---|
| Solo/offline | Laptop only | None — local SQLite only | Individual volunteer |
| Relay | Cloudflare Workers + D1 | Full sync across devices/teammates | Small orgs, low overhead |
| Off Record (air-gapped) | Dedicated offline machine | USB "sneakernet" export/import | Sensitive/high-risk casework |

This mirrors Meshtastic's appeal: one project, runs on whatever hardware you have. The relay mode fits the existing stack (Workers + D1); Off Record mode is what makes the tool credible to law-enforcement partners.

Multi-device access is a core requirement, not an add-on: both devices hold their own keys (derived from the passphrase, keys never synced), every change is encrypted locally before it touches the network, conflicts are merged on reconnect, and compromised devices can be revoked by rotating case keys at next sync.

## 3. Data Model (five objects)

Everything is append-only — records are never edited or deleted, only superseded. This keeps case histories truthful and disputes resolvable.

- **Case** — investigation container: case ID, title, status (open/pending/referral-sent/closed), classification tag (e.g., IMB / escort / online exploitation), creation timestamp. Stored encrypted.
- **Entity** — a person, place, business, phone, email, username, vehicle, or ad account. Typed fields with built-in normalization (US phone → E.164, address → parsed components). Entities are deduplicated within a case and linked across observations.
- **Observation** — the atomic unit of intelligence. One fact, captured once: "phone 555-X appeared in ad posted 2026-11-02 on source Y." Immutable, timestamped, source-linked. Every observation carries:
  - source_type (ad / registry / review-site / field note / tip / LE referral)
  - source_url or physical location
  - captured_by (volunteer identity, local only)
  - captured_at (machine time — cannot be backdated)
  - freshness display: computed age at render time (today / N days / stale >7 days), surfaced prominently because leads die fast
  - optional screenshot/file reference (stored encrypted)
- **Relationship** — a typed edge between two entities: "this phone belongs-to this business," with a confidence level (confirmed / probable / possible) and the observation ID that supports it.
- **Indicator (shareable derivative)** — a safe-to-share record for other orgs: a salted hash of a phone/email/username, an ad-text fingerprint, a rounded location grid. Created deliberately, one at a time — never exported wholesale.

**The hash chain stays — repositioned.** Every record links cryptographically to the previous one. Not courtroom theater — structural truth for free: accidental corruption is detectable, "was this edited after we sent it?" has an honest answer, and the internal timeline is provable to ourselves. Integrity is a private discipline, not a marketed evidentiary claim.

## 4. Encryption Design

Following the proven pattern used by Bitwarden and Standard Notes:

- **Root key:** derived from your passphrase with Argon2id on your machine. Never transmitted.
- **Vault key:** a random 256-bit key encrypts all data (fast, per-record encryption).
- **Per-case keys:** each case gets its own key, wrapped by the vault key. Sharing a case = giving someone the case key, not your vault key.
- **Group keys:** your org has a group key; cases shared with the team are wrapped for the group.
- **Org signing keys (federation):** each org generates a signing keypair locally; the public key represents the org in exchanges. There is no global directory of orgs.
- **Transport:** TLS everywhere; payloads are already encrypted, so a compromised relay exposes only ciphertext and timestamps.
- **Nothing usable if a laptop is seized:** strong passphrase (optionally + YubiKey challenge-response) means the local database is just noise without your credentials.

**Classified fields (restricted tier):** names of suspected minors, addresses of suspected victim locations get one extra encryption layer with a separate key, so a teammate with access to the case still needs deliberate action to view the most sensitive fields — and their unlock is logged.

**Recovery:** passphrase loss is the honest weak point of local-first design. Recovery options (Shamir secret sharing across trusted org members — e.g., 2-of-3) will be a documented setup choice, never a default backdoor.

## 5. Technology Stack (deliberately boring)

| Layer | Choice | Why |
|---|---|---|
| Client UI | Plain web app (HTML/JS) or Tauri desktop wrapper | Runs in browser or installs on Mac/Windows; no Electron bloat |
| Local store | SQLite (desktop) / IndexedDB (browser) | Battle-tested, single file, easy backup |
| Crypto | libsodium (sodium-native / libsodium.js) | The standard; don't hand-roll crypto |
| Sync relay | Cloudflare Worker + D1 (encrypted blobs) | Existing stack; ~free at small scale |
| Export | JSON bundle + one-page tip summary (Cover Page) | Detective-legible in 30 seconds; LE validates independently |
| License | AGPL or Apache-2 with an ethics clause | Keeps it open, deters proprietary forks |

Intentionally avoided: blockchain, custom protocols, exotic databases, anything needing a DevOps hire.

**Modularity rule (the MISP pattern):** the RELIC engine is domain-neutral — Case/Entity/Observation/Relationship/Indicator know nothing about trafficking. All domain-specific content (entity types for IMBs and ads, referral-readiness checklist, classification vocabularies) lives in a separate counter-trafficking pack — config and content files layered on the engine. Future packs (missing persons, fraud, journalism) can be contributed without touching core code. The flagship story stays counter-trafficking; the code stays reusable.

## 6. Sharing & Federation (the MISP-inspired layer)

This is Phase 4, but the schema must anticipate it now.

**Peer pairing — the prerequisite for everything.** Before any indicator ever moves between two orgs, a deliberate human sequence must complete:

- **Identity exists locally only.** Each org's signing keypair is generated inside its own instance. There is no registry, no directory, no way to discover an org you haven't been introduced to.
- **Human introduction.** One org contacts another out-of-band (existing relationship, mutual LE contact, conference). They exchange and verify public keys the way Signal users compare safety numbers.
- **Mutual approval, local and silent.** Each org independently adds the other to its trusted-peers list. Approval is bidirectional but invisible: A approving B does nothing on B's side, and an unanswered approval is indistinguishable from absence. Both must pair before any exchange is possible.
- **Only then, deliberate bundles.** Even between paired peers, nothing syncs ambiently — every bundle is composed and sent by a human analyst on purpose.

**Exchange mechanics:**

**Export:** an analyst selects specific entities/observations → RELIC generates a "derivative bundle" — hashed identifiers, ad fingerprints, coarse geography — salted per exchange and signed with the org's key. **Import:** the peer loads the bundle; their client flags any local match ("this bundle matches 3 observations in your cases"). **One-way confirmation:** match results flow only to the importing org. The exporter receives no notification of matches, ever. Matching is a doorbell that rings only inside the house. Nobody exchanges raw data. The protocol answers "are we looking at the same network?" without either side revealing casework.

**Data model hook:** every Observation carries a pre-computed derivative_hash field from day one, so matching later requires no retroactive processing.

## 7. Safety Rails (non-negotiable, built into the product)

- **CSAM firewall:** no image-viewing of flagged content in-app; media stays encrypted blobs opened only in an external, logged viewer. Explicit prohibition + hash-blocklist hook for known CSAM hashes (PhotoDNA-style list integration point).
- **No doxxing pipeline:** RELIC structurally cannot publish — no public pages, no public feeds. Sharing is always point-to-point, key-wrapped.
- **Referral-readiness gate:** before exporting a tip to LE, a light-touch checklist (source noted? still current? duplicates checked?) — an organization-quality check, not an evidentiary attestation. No legal-weight wording anywhere in the flow.
- **Freshness-first UI:** observation age is visible at a glance; cases nearing stale (48h rule of thumb for lead-actionable intel) are flagged in the case list. Helping volunteers not waste LE time is a feature.
- **Operational separation:** no telemetry, no analytics, no crash reporters that could capture case content. Errors are local logs only.
- **Legal posture doc shipped with the code:** plain-language README on what RELIC is (privacy-first intelligence capture and referral support) and is not (evidence production, investigation directives, legal advice). LE validates everything independently — say so plainly.

## 8. Build Sequence (MVP → v1 → v2)

**Phase 1 — MVP (~4–8 weeks of build time):**
- Local-only RELIC client: create case, add entities, log observations, link relationships
- Single-user, passphrase encryption, SQLite local storage
- Freshness display baked in; Quick Capture flow; export to JSON/one-page tip
- Dogfood it in your own IMB workflow before anyone else sees it

**Phase 2 — Team sync:**
- Cloudflare Worker relay (ciphertext-only sync)
- Per-case sharing via case keys, multi-device access
- Screenshot/file attachments (encrypted)

**Phase 3 — Trust refinements:**
- Hash-chain verification tooling (internal integrity — "prove to ourselves")
- Referral-readiness checklist + Cover Page polish
- Classified restricted-field tier
- Key revocation + Shamir-style recovery

**Phase 4 — Federation:**
- Org signing keys + peer pairing flow (out-of-band key exchange, mutual trusted-peers lists)
- Signed, salted derivative bundles
- Cross-org import/match with one-way confirmation
- Publish protocol spec so other orgs can implement compatible exporters

## 9. What Makes RELIC Meshtastic-Like

- **Infra, not product:** solves plumbing every small org lacks, doesn't compete with existing NGOs — it makes them stronger
- Runs on commodity hardware, three deployment tiers from laptop to air-gapped
- **Community-extensible:** open schema means others add connectors (county registries, review-site monitors, hotline feeds) and domain packs
- **No one owns the data,** including you — orgs run their own instances
- **Survives the foundation:** local-first means an org's casework keeps working even if this project vanishes
- **Named, adoptable, forkable** — the network effect is orgs adopting the case-file format, not signing up for a service

## 10. A Day in the Life (plain-language walkthrough)

*A fictional volunteer using RELIC from first tip to referral — no jargon.*

**Meet Maria.** She's a 52-year-old schoolteacher who volunteers ten hours a week with a small anti-trafficking nonprofit in a mid-sized Florida city. She knows how to use a web browser, Gmail, and Google Maps. That's the extent of her technical skill — and that's fine, because that's who RELIC is for.

**Monday morning — the tip.** Maria's nonprofit gets an email from a worried neighbor: three women appear to live at a local massage business, the blinds are always drawn, and men come and go late at night. Before RELIC existed, she'd paste this into her org's sprawling Signal group and hope someone wrote it down somewhere.

Instead, she opens RELIC and clicks New Case. She types a title ("Sunshine Spa — Harbor Blvd") and picks a category: Illicit Massage Business. Thirty seconds, done. She's created a folder — but unlike a normal folder, everything that goes in it will be scrambled into gibberish the moment it leaves her laptop, and only teammates with the right key can unscramble it.

**Monday afternoon — recording the first facts.** Maria adds three entries, what RELIC calls observations. One fact per entry, each with a built-in source and timestamp:

- "Neighbor report: residents observed at business." Source: emailed tip, Nov 2.
- "Business registered to LL Holdings LLC." Source: Florida Division of Corporations, Nov 2. (She looked this up on a public state website — took her four minutes.)
- "Ad with matching phone number active on classifieds site." Source: public listing, Nov 2, screenshot attached.

The screenshot gets encrypted automatically. If her laptop were stolen tonight, the thief would see nothing but noise.

**Thursday — connecting dots.** While adding a second listing for the same phone number, RELIC quietly tells her: "This phone already appears in this case — 2 observations." Small moment, big deal. Cross-referencing by hand is exactly the tedious, error-prone work that makes volunteers quit. She links the phone to both listings, and the case starts to look like an investigation instead of a pile of notes.

**Friday — freshness nudge.** The case list shows a small amber marker: the newest observation is 2 days old and this tip was never referred. RELIC surfaces the age quietly, without nagging — because leads have a shelf life, and a tip that sits two weeks is a tip LE can't use.

**Week two — the referral.** Her coordinator decides it's time to send this to the sheriff's detective who works trafficking cases. Maria clicks Cover Page — Export Tip. A quick check — sources noted? still current? duplicates checked? — then one click produces a clean one-page summary: what was seen, where, when, who noticed it, all in plain language. Not evidence — a well-organized heads-up from citizens doing their homework.

**The detective's experience.** He gets tips constantly, usually rambling emails. This one arrives organized, dated, sourced to public records, and current. He spends thirty seconds scanning it instead of thirty minutes deciphering it. He doesn't take it at face value — he never does, with any tip — but it's easy to act on: the phone number is there to run, the address is there to check, the LLC name is there to pull. He opens a workup. RELIC did its whole job: it got the tip moved.

**Meanwhile, quietly, elsewhere.** Months later, another nonprofit two counties over (running their own RELIC instance on their own server) wonders if they're seeing the same "LL Holdings" phone number. Through an existing human relationship, the two orgs pair up — keys exchanged and verified, both added to each other's trusted-peers lists. Their analysts then swap nothing raw — just sealed, salted fingerprints in a signed bundle. Org B's copy of RELIC quietly flags three local matches. A match lights up on their side. Two teams now know they're looking at the same network and coordinate through the detective. Neither ever saw the other's case files, and neither learned anything they couldn't have guarded anyway — the exporter never even finds out a match occurred.

**Nothing else changed for Maria.** She still just types facts into a form. The security, the timestamps, the encryption, the cross-org matching — that's all plumbing she never thinks about. Tools win when they disappear into the work.

## 11. Threat Model — For Skeptics

An honest answer to the question every partner org, donor, and detective should ask: *"What stops an adversary from turning RELIC against us?"*

### The question behind the question

Because the code is open, anyone — including traffickers — can download it. So can they join this network and work against the good guys? The honest answer: they can download it, and they gain nothing by doing so. Here's why, layer by layer.

### Layer 1 — There is nothing to infiltrate

RELIC is not a club with a membership list or a central database. It's software, like Tor or Meshtastic — there is no "network to join." Every organization runs its own private instance on its own hardware, holding only its own cases. An adversary who downloads RELIC gets an empty filing cabinet, identical to the one every legitimate user starts with.

### Layer 2 — Outside attack: assumed, and priced in

The design assumes laptops get stolen and servers get breached. That assumption is the architecture:

- All data is encrypted on the investigator's device, before it is ever stored or synced. The server is a blind relay for ciphertext.
- Keys live only on user devices, derived from passphrases (Argon2id) and optionally hardware keys. A seized server yields locked boxes without keys.
- A seized laptop yields the same, assuming a strong passphrase — the same protection model as Bitwarden or Standard Notes.

### Layer 3 — Insider threat: shrunk, slowed, and made visible

Could an adversary pose as a volunteer and join an org? Yes — that risk predates RELIC and exists in every organization on earth. Software doesn't fix human deception; vetting does. What the design does is limit the blast radius of a successful mole:

- **Compartmentalization:** each case is sealed with its own key. A volunteer sees only the cases the coordinator explicitly grants.
- **No wholesale leak channel:** RELIC has no public feed, no browse-all feature, no bulk export of everything. It structurally cannot "publish." Mass exfiltration would require many deliberate, slow, individually-keyed actions.
- **Classified fields:** the most sensitive data (suspected minors, victim locations) sits behind a second key tier, unlocked deliberately and logged every time — even for teammates with general case access.
- **Full audit trail:** every view, unlock, and export is timestamped and attributed inside the tamper-evident chain. "Who accessed the Sunshine Spa case in the last 30 days?" has an instant, unfalsifiable answer. A mole leaves a trail they cannot scrub.

### Layer 4 — The collaboration layer gives adversaries nothing to steal

Even the cross-org indicator exchange shares sealed fingerprints, never raw data. An infiltrator inside Org A cannot harvest Org B's casework through the exchange, because Org B's raw records never leave Org B. Worst case for an adversary: they learn a hashed phone number they already knew — they own it.

### Layer 5 — Probing the exchange: the reconnaissance attack, and why it's architecturally worthless

The sharpest attack against federation: an adversary (or a turned partner) submits a bundle containing fingerprints of their own phone numbers, aliases, and properties — hoping an importing org's matches reveal "someone is investigating me." This is a classic membership-inference / probing attack, and the design kills it three ways:

- **Confirmation is one-way — the load-bearing defense.** Match results flow only to the importing org; the exporting org receives no match notification, ever. Run the attack through: the attacker sends a bundle of their own identifiers → the victim org's copy of RELIC quietly flags matches to itself → the attacker hears silence. The probing side is blind by architecture. A doorbell that rings only inside the house tells the visitor nothing about who's home.
- **Pairing gates the probe behind a human relationship.** Bundles cannot be sent to strangers — there is no directory, no pool, no discovery mechanism. Two orgs must first exchange and verify signing keys out-of-band, and mutually add each other to their trusted-peers lists, before any bundle can move. An attacker must first become a vetted, trusted partner — which reduces the attack to the insider-threat problem of Layer 3, where the honest answer is vetting, not code.
- **Salts defeat precomputation.** Bundle fingerprints are salted per exchange, so an attacker cannot pre-hash their empire's identifiers once and reuse the results. Every probe is relationship-specific, deliberate, and leaves the standard logged, signed trail (who sent what, when, to whom).

**Honest residuals for this layer:** (a) a malicious importer — a vetted partner who turns — learns whatever the exporter deliberately placed in a bundle; mitigated by the share-minimum-necessary design (coarse subsets, never full entity lists) and vetting discipline, which is the same exposure as any intelligence sharing, digital or over coffee. (b) Humans can still probe socially ("are you looking at 555-0143?") — that is opsec territory, not software; RELIC's standing answer is to shrink what bad actors can reach, make every exchange deliberate and logged, and give silent probing no payoff.

### Honest residual risks (what RELIC does NOT fix)

Credibility with skeptics requires naming the limits plainly:

- **Patient long-game infiltration** — a disciplined adversary who volunteers for months. Mitigated by compartmentalization, logging, and vetting — not eliminated by code.
- **Coercion and corruption of individuals** — historically the trafficker's preferred method, and no software prevents it. Restricted-field locks and access logs at least make compromise visible and bounded.
- **Compromised endpoint** — malware on a volunteer's machine can read plaintext while it's on screen. True of every tool, everywhere. Defense is operational discipline, not cryptography.
- **Metadata on the relay** — timestamps and ciphertext sizes are visible to the sync server (when sync is used). Avoided entirely by solo and Off Record modes.
- **Human error** — weak passphrases, mishandled exports, talking about cases in the wrong channel. Verification gates and logging help catch this; they cannot prevent it.

### The uncomfortable symmetry, stated openly

The encryption protecting RELIC case files is the same class of technology traffickers already use daily — burner phones, encrypted chat, onion routing. That's not a flaw; it's the baseline. Defenders having equivalent operational hygiene to attackers is long overdue. What breaks the symmetry in the good guys' favor is discipline and structure: organized, fresh, sourced referrals that get acted on instead of ignored. Adversaries don't need to crack the crypto; they never will. They need to beat the humans. And RELIC is engineered so that when they try, they reach less, move slower, and leave fingerprints.

### One-line summary for partner meetings

> "Open code, closed data. Nothing centralized to hack, nothing raw to steal, nothing silent to do — and every access leaves a record. We organize and refer; law enforcement validates."

## 12. Why Not Google Workspace / Notion / Airtable?

The first objection every nonprofit board raises — answered before it's asked.

### The framing that wins the room

Not "RELIC is better than Google Workspace." Rather: "Google Workspace was never built for this, and everyone quietly knows it." Every org tracking tips in Sheets has felt the low hum of unease about victim-adjacent data living in a consumer cloud. RELIC gives that discomfort a name and a fix.

### Where repurposed consumer tools fail this mission

- **The vendor can read everything.** Google data sits on Google's systems — readable by employees, reachable by subpoena, indexed in ways users don't control. For casework adjacent to suspected minors, that's an unacceptable failure mode — yet it's the default for nearly every small org. *RELIC: encrypted on-device before anything is stored or synced; keys never leave investigators.*
- **No integrity structure.** Docs get silently edited; version histories expire; nothing can prove a record is as-captured. Even for non-evidentiary work, that erodes trust in your own files. *RELIC: append-only, hash-chained records — internal truth, kept for free.*
- **Sharing is all-or-nothing.** A shared Drive folder shares everything in it. No per-case compartments, no restricted fields, no revocation trail. *RELIC: per-case keys, Classified tier, logged unlocks, coordinator-controlled revocation.*
- **Account dependency.** Casework lives under someone's Gmail. A volunteer leaves, a password is compromised — and casework is stranded. *RELIC: data lives locally-first with every org; no account is a single point of failure.*

### Where Google will still score — stay honest

- **Frictionlessness:** everyone already knows Docs; zero learning curve. RELIC requires passphrase discipline and an onboarding hour. Recovery (Shamir-style key shards) is a documented setup choice, not a backdoor.
- **Real-time co-editing:** live drafting is something Google does brilliantly, and append-only intelligence records deliberately don't.
- **Cost:** Workspace is free for nonprofits. So is RELIC — and free of the compliance baggage.

### The honest comparison in one table

| Dimension | Google Workspace (repurposed) | RELIC (purpose-built) |
|---|---|---|
| Vendor can read data | Yes | Structurally no |
| Internal record integrity | No | Hash-chained, built-in |
| Per-case access control | Folder-level at best | Per-case keys + Classified tier |
| Revocation & audit | Weak/absent | Designed-in, tamper-evident |
| Learning curve | Near zero | An hour + passphrase habit |
| Live co-editing | Excellent | Not the model (append-only) |
| Survives vendor/account loss | No | Yes — local-first |

**The close for board meetings:** purpose-built beats repurposed wherever casework is sensitive — and hands the detective a clean, current, one-page tip instead of a link to a folder.

## 13. Immediate Next Steps

- Register relicproject.org today (grab relicproject.com if cheap; 301-redirect).
- Final name check: USPTO quick-screen for "RELIC" in software classes; search the expansion ("Referred, Encrypted & Localized Intelligence Casefiles") for collisions with real government program names.
- Stand up the repo: GitHub org (public code from day one), README = motto + one-liner + expansion + operational-reality statement, license chosen (AGPL vs Apache + ethics clause).
- Register the identity: separate foundation OR fiscal sponsorship under an existing 501(c)(3) — decide after confirming first-wave interest from 2–3 orgs.
- Build Phase 1: use the Master Build Prompt v2 (referral-support posture; personal-workflow module names removed); dogfood in your own IMB workflow first.
- Bootstrap economics: no fundraising until 5–10 orgs are using it. Grants become winnable only after real adoption exists.
