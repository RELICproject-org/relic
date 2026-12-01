# RELIC

**Referred, Encrypted & Localized Intelligence Casefiles**

> *Redacted until it matters.*  ·  **Locked. Logged. Lasting.**

A local-first, encrypted, organized way for NGO investigators to capture, connect, and refer intelligence. Privacy is the product; law enforcement does the validating.

Home: [relicproject.org](https://relicproject.org)  ·  License: AGPL-3.0

---

## What RELIC is, and is not

**RELIC is** privacy-first intelligence capture and referral support for NGO investigators. Volunteers log sourced facts about a case, connect them, keep track of how fresh their leads are, and export a clean one-page tip for a detective.

**RELIC is not** an evidence-production tool. Information referred through RELIC is always independently validated by law enforcement. RELIC does not give investigation directives or legal advice, and it is not a surveillance product. It structurally cannot publish anything: there are no public pages, feeds or accounts.

**Who uses it:** civilian NGO volunteers referring to law enforcement. The security goal is protecting vulnerable-subject data at rest and in transit, not producing evidence.

## Quickstart

You need [Node.js](https://nodejs.org) 18 or newer (only for the test and the optional local server; the app itself is plain files).

**Run the tests** (one command, no install step, no internet needed):

```bash
npm test
```

**Open the app**, either way works:

1. **Simplest:** double-click `src/index.html`. It opens in your browser and runs completely offline.
2. **Local server** (recommended if your browser forgets your vault between sessions when opened as a file):

```bash
npm start
```

Then open <http://localhost:8080/> in your browser. The server only listens on your own computer.

**First run:** create your vault (your name, organization, a passphrase of 4–5 unrelated words). Then press **Q** anywhere to Quick Capture a fact. `docs/PRIVACY.md` has the one-page good-habits list.

**Check your passphrase-strengthening speed once:** `npm test` prints "(took N ms on this machine)". If it's well under 400 ms, ask for the setting to be raised *before* creating your real vault.

**Your vault lives inside the browser** you open RELIC in (encrypted, in the browser's own storage). Use **Settings → Download encrypted backup** regularly and keep the `.relic` file somewhere safe. Without your passphrase, that file (and the browser copy) is unreadable to anyone, including you. There is no password reset.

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
├── tests/smoke.js       the end-to-end test (`npm test`)
├── tools/               local server, schema dump, hardening scan, optional browser walkthrough
├── docs/                CHARTER.md, PRIVACY.md, CRYPTO.md
└── site/                landing page for relicproject.org
```

## Phase 1 scope

Offline-only, single-user. No network requests of any kind, no accounts, no sync. Later phases (team sync through a blind relay, per-case sharing, cross-org indicator matching) are designed for but not built. See `docs/CHARTER.md`.
