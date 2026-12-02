# Security policy

RELIC protects sensitive casework, so security reports are our highest priority.

## Reporting a problem

Email **support@relicproject.org** with "SECURITY" in the subject. Please:
- describe the problem and how to reproduce it;
- say which version (shown on RELIC's unlock screen) and browser you used;
- **not** open a public GitHub issue until it's fixed;
- **not** include real case data. Use made-up examples.

We'll acknowledge reports as quickly as we can and keep you updated until a fix is released. With your permission, we'll credit you in the changelog.

## What counts

Anything that could expose case data or undermine trust in RELIC, for example:
- plaintext reaching disk, browser storage, logs or the network;
- weaknesses in the encryption, key handling or Classified tier;
- ways to alter case history without the integrity check noticing;
- problems with release signing or verification;
- the app or website contacting any outside server.

## Supported versions

Only the latest release receives security fixes. Check you have a genuine copy with [`docs/VERIFYING.md`](docs/VERIFYING.md).

The design and its known limits are documented in [`docs/CRYPTO.md`](docs/CRYPTO.md) and [`docs/PRIVACY.md`](docs/PRIVACY.md).
