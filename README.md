# RELIC

**Referred, Encrypted & Localized Intelligence Casefiles**

> *Redacted until it matters.*  ·  **Locked. Logged. Lasting.**

A local-first, encrypted, organized way for NGO investigators to capture, connect, and refer intelligence. Privacy is the product; law enforcement does the validating.

Home: [relicproject.org](https://relicproject.org)  ·  License: AGPL-3.0

---

## Why RELIC exists

**RELIC meets investigators wherever they work: alone, as a team, or alongside other organizations.** A volunteer can keep a fully private case file. A team can share cases safely with each other. Organizations can partner directly with others they trust to spot shared networks. At every level, the data stays encrypted, the owner decides what's shared and with whom, and nothing is exposed that doesn't need to be. Organizations adopt RELIC; nobody has to join anything.

| Tier | Who sees it | Status |
|---|---|---|
| **1. Individual** | Only you | Available now |
| **2. Team** | People in your organization you grant a case to | Planned |
| **3. Partner** | Organizations you've paired with: fingerprints only, never raw case data | Planned |

Each tier is a choice, not a ladder: a volunteer who only ever needs tier 1 loses nothing, and moving up a tier never exposes anything automatically.

RELIC is free, open-source software, built in the open and run for the public good, not for profit.

## What RELIC is, and is not

**RELIC is** privacy-first intelligence capture and referral support for NGO investigators. Volunteers log sourced facts about a case, connect them, keep track of how fresh their leads are, and export a clean one-page tip for a detective.

**RELIC is not** an evidence-production tool. Information referred through RELIC is always independently validated by law enforcement. RELIC does not give investigation directives or legal advice, and it is not a surveillance product. It structurally cannot publish anything: there are no public pages, feeds or accounts.

**Who uses it:** civilian NGO volunteers referring to law enforcement. The security goal is protecting vulnerable-subject data at rest and in transit, not producing evidence.

## Quickstart

### For volunteers: download and run

1. Download the latest release zip (from relicproject.org or this repo's **Releases** page) and check its fingerprint: see [`docs/VERIFYING.md`](docs/VERIFYING.md).
2. Unzip it onto your desktop or a USB stick.
3. Open **`START-HERE.html`** and click **Open RELIC**. Nothing to install, no account, no internet needed.

The illustrated guide is at `site/getting-started.html`. When you create your vault, choose where it lives:
- **In this browser:** simplest.
- **In a file you choose**, e.g. on your USB stick: saves automatically and leaves nothing in the browser (Chrome, Edge, Brave).
- **On any other computer**, use "Open a vault file", or "Open a file without leaving a trace" (any browser).

Keep a second copy: **Settings → Download encrypted backup**. There is no passphrase reset.

### Using RELIC with DARKROOM (teams)

[DARKROOM](https://github.com/RELICproject-org/darkroom) is the team's private, encrypted photo gallery, a separate tool hosted on one team member's computer. Its install guide is DARKROOM's `docs/INSTALL.md`.

- **Link a case:** in RELIC, click **Copy case ID**, and paste the ID into DARKROOM when creating the case there.
- **Bring photos in:** use **Send to RELIC** in DARKROOM, then **Import from DARKROOM** on the same case in RELIC.
- **Version:** this needs RELIC 0.2.1 or later on every computer that opens the vault.
- **Guide:** step 8 of the getting-started guide.
- **Contract between the tools:** [`docs/INTEROP.md`](docs/INTEROP.md).

### For developers

Needs [Node.js](https://nodejs.org) 18+. No `npm install`; there are no dependencies.

```bash
npm test
```

That runs ~60 plain-English checks, including the offline/privacy hardening scan. It prints "(took N ms on this machine)" for passphrase strengthening; if that's well under 400 ms, the Argon2id setting should be raised before real use.

```bash
npm start
```

That serves the app at <http://localhost:8080/>, on this computer only.

```bash
npm run release
```

That builds a reproducible, fingerprinted (and, with your key, signed) release zip into `dist/`. See [`docs/RELEASING.md`](docs/RELEASING.md).

Optional real-browser tests (need Playwright): `node tools/browser-walkthrough.js` and `node tools/browser-portable.js`.

## Contact

**support@relicproject.org**: questions, feedback, and help for organizations adopting RELIC.

Found a security problem? Please email it privately rather than opening a public issue. See [`SECURITY.md`](SECURITY.md).

Please don't send case data, names, or anything sensitive by email. RELIC exists so that information never has to travel that way.

## Release signing key

Every official release is signed with the RELIC release key. Its public key is [`RELEASE-KEY.pub`](RELEASE-KEY.pub), and its fingerprint is:

```
16F7 B8C3 C4A1 5C58 B7A2 9D0C E30C 3661 EAD6 6EBE E5BB C7FA EA7B 801F 8B38 9559
```

The same fingerprint is published on relicproject.org. If they ever differ, don't trust either; ask the maintainers through a channel you already trust, such as support@relicproject.org. How to check a download: [`docs/VERIFYING.md`](docs/VERIFYING.md).

## Project layout

```
relic/
├── README.md            this file
├── PLAINLANGUAGE.md     what each build step made, in plain language, with its fragile parts
├── LICENSE              AGPL-3.0
├── src/                 the app
│   ├── index.html       open this
│   ├── app.css
│   ├── app.js           screens and navigation
│   ├── ui/              small UI helpers (dialogs, quick capture, export)
│   ├── core/            the engine: crypto, normalization, storage, freshness, export (no UI code)
│   └── db/              database schema: edit migrations/*.sql, then `npm run schema` regenerates the rest
├── packs/
│   └── counter-trafficking/pack.js   domain vocabulary and settings, as plain JSON
├── vendor/              libsodium.js and sql.js, stored locally (see vendor/README.md)
├── START-HERE.html      first page volunteers open after unzipping
├── CHANGELOG.md
├── RELEASE-KEY.pub      (after `npm run release:keygen`) public key that signs releases
├── tests/smoke.js       the end-to-end test (`npm test`)
├── tools/               local server, schema dump, hardening scan, release build/sign/verify, optional browser tests
├── docs/                CHARTER.md, PRIVACY.md, CRYPTO.md, VERIFYING.md, RELEASING.md
└── site/                landing page + getting-started guide for relicproject.org
```

## Phase 1 scope

Offline-only, single-user. No network requests of any kind, no accounts, no sync. Later phases (team sync through a blind relay, per-case sharing, cross-org indicator matching) are designed for but not built. See `docs/CHARTER.md`.
