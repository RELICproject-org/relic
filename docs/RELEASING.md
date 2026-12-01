# Making a RELIC release (maintainers)

## One-time setup: your signing key

On **your own computer** (never on a shared machine, a cloud session or CI):

```bash
npm run release:keygen
```

- This creates `~/.relic/release-key.pem` (**private**): never commit, upload, email or share it. Back it up offline, e.g. on a USB stick in a drawer. If it's lost, you'll need a new key and must announce the change.
- It also creates `RELEASE-KEY.pub` (**public**): commit it.
- It prints the public key fingerprint. Put that in the README and on relicproject.org.

## Each release

1. Update the version in **both** `package.json` and `src/core/constants.js` (`APP_VERSION`); the test checks they match. Add a section to `CHANGELOG.md`.
2. Run `npm test`, and, if you have Playwright, `node tools/browser-walkthrough.js` and `node tools/browser-portable.js`.
3. Run `npm run release`. It runs the tests, then builds `dist/relic-<version>.zip`, `dist/SHA256SUMS.txt` and (with your key) `dist/SHA256SUMS.txt.sig`.
4. Commit, tag (`git tag v<version>`) and push the tag.
5. On GitHub: **Releases → Draft a new release** → choose the tag → attach the three files from `dist/` → paste the fingerprint and the changelog section into the notes → publish.
6. Check the CI run for that tag printed the **same** fingerprint (proof the zip matches the public source).
7. Update relicproject.org:
   - the release fingerprint box in `site/index.html` (the zip name and SHA-256), and the link below it to that release;
   - the zip file names in `site/getting-started.html` and `docs/VERIFYING.md`.

   The "Download the latest release" button always points to the latest release, so it needs no change.
   `site/` and `docs/` are inside the release zip, so commit these updates after tagging and raise the version on `main` straight away. Otherwise `main` would build a different zip with the released version's name.

   Then redeploy `site/` to Cloudflare Pages.

## If the screenshots need updating

`node tools/guide-screenshots.js` (needs Playwright) regenerates `site/assets/guide/*.png` from the real app, using fictional data.
