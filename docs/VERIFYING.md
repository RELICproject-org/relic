# Checking a RELIC download is genuine

RELIC is a security tool, so a tampered copy is a real risk: someone could pass around a version that leaks data. Every release comes with three things on its GitHub release page:

| File | What it is |
|---|---|
| `relic-<version>.zip` | The download |
| `SHA256SUMS.txt` | The zip's **fingerprint** (SHA-256), also published on relicproject.org |
| `SHA256SUMS.txt.sig` | A **signature** over that fingerprint, made with the RELIC release key |

If a fingerprint or signature doesn't match, don't use the download, and please tell us at support@relicproject.org.

## 1. Check the fingerprint (everyone)

**Mac (Terminal):**

```bash
shasum -a 256 ~/Downloads/relic-0.2.0.zip
```

**Windows (PowerShell):**

```powershell
Get-FileHash $HOME\Downloads\relic-0.2.0.zip
```

The long string it prints must match `SHA256SUMS.txt` **and** the fingerprint on relicproject.org exactly (Windows prints it in capitals; that's fine). Two independent places have to agree, so tampering would need both the GitHub release and the website to be compromised.

## 2. Check the signature (technical volunteers)

With Node.js 18+ and a copy of the RELIC source (which contains `RELEASE-KEY.pub`):

```bash
node tools/verify-release.js ~/Downloads/relic-0.2.0.zip
```

Put `SHA256SUMS.txt` and `SHA256SUMS.txt.sig` in the same folder as the zip first. Expected output ends with **"Looks genuine."** and "Signature is valid".

The release key's fingerprint, also published in the README and on relicproject.org, is:

```
16F7 B8C3 C4A1 5C58 B7A2 9D0C E30C 3661 EAD6 6EBE E5BB C7FA EA7B 801F 8B38 9559
```
 Check that the `RELEASE-KEY.pub` you're using has that fingerprint: `node -e "console.log(require('./tools/release-keygen').fingerprint(require('fs').readFileSync('RELEASE-KEY.pub')))"`.

## 3. Rebuild it yourself (strongest check)

Releases are **reproducible**: the same source always produces a byte-identical zip. Check out the release's tag and run:

```bash
node tools/release.js --skip-tests
```

`dist/SHA256SUMS.txt` must match the published fingerprint. GitHub's automatic check (CI) does this on every change and prints the fingerprint in its log.
