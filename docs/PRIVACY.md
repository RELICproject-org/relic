# RELIC — How your data is handled (plain language)

**Who this is for:** adopters are civilian NGOs referring to law enforcement. RELIC's security goal is protecting vulnerable-subject data in transit and at rest, not producing evidence. Law enforcement independently validates everything referred to them.

## Where your data lives

Your vault is one encrypted file, unreadable without your passphrase (including by us: there is no "us" server at all). You choose where it lives:
- **In this browser:** in the browser's own storage on this computer.
- **In a file you choose**, e.g. on a USB stick (Chrome, Edge, Brave): saved there automatically after every change. Nothing is kept in the browser.
- **"Without leaving a trace"** (any browser): opened from a file into memory only. Nothing is written to the computer until you click "Save vault file", which downloads the updated encrypted file.
- **Plus any backup files you download** (`.relic`): same encryption, same passphrase.
- **Nowhere else.** RELIC makes no network connections. The browser enforces this: the app's security policy blocks all outgoing connections. There's no account, no cloud, no analytics, no crash reporting, no cookies.

## What leaves the vault, and only when you click

| You click | What's created | Encrypted? |
|---|---|---|
| Download encrypted backup | `relic-vault-DATE.relic` | **Yes** |
| Cover Page: export tip | `relic-tip-….html` (one page) and `relic-tip-….json` (case data) | **No**, so the detective can read them. Classified items are left out. |

Send exported tips only through a channel you trust (your organization's agreed method with the agency), then delete the local copies from your Downloads folder.

## What RELIC protects against

- **A stolen or seized laptop or backup file:** unreadable without the passphrase. The file has no recognizable markers and looks like random noise.
- **Someone altering records later:** every record is sealed and chained to the one before it. Changes are detected and shown as "History check found problems".
- **Someone glancing at your screen when you've walked away:** auto-lock after 15 minutes, and a Lock button on every screen. Locking clears the page and wipes the keys from memory.
- **Accidental exposure of the most sensitive details:** Classified fields need a second, deliberate passphrase entry to view, and every reveal is logged.
- **Browser features leaking typed text:** cloud spell-check and auto-translate are switched off for the app.

## What RELIC can't protect against (be honest with your team)

1. **A forgotten passphrase.** There is no reset and no backdoor. The data is gone. Write your passphrase down and keep it somewhere physically safe.
2. **Malware or a malicious browser extension on your computer.** Anything shown on screen or typed can be read. Use a dedicated browser profile with no extensions for RELIC, and keep your computer updated.
3. **Someone using your unlocked computer.** Lock it when you step away. Use your computer's own screen lock too.
4. **Your browser saving your passphrase.** If your browser offers to remember the RELIC passphrase, say **no**.
5. **Clearing browser data, or losing a USB stick.** Clearing browser data deletes a vault kept in the browser. A lost or broken stick takes its vault file with it (unreadable to the finder, but gone for you). Keep a second encrypted copy: download a backup regularly.
6. **Traces on a borrowed computer.** "Without leaving a trace" keeps nothing in the browser, but the computer's own Downloads folder will hold any file you save or export. Delete those copies before you leave.
7. **Exports, once sent.** After a tip leaves your computer, it's protected only by how it was sent and stored.
8. **People.** Coercion, misplaced trust, talking about cases in the wrong place. Software can make these visible and limited, not impossible.

## Good habits (the one-page version)

- Use a long passphrase: four or five unrelated words.
- Use one browser and one way of opening RELIC, consistently.
- Download an encrypted backup at the end of every session in which you added something.
- Mark sensitive names and victim locations **Classified**.
- Export only what's ready to refer. Delete local copies of exports after sending.
- Lock when you step away.

Technical details for reviewers: [`CRYPTO.md`](CRYPTO.md).
