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
