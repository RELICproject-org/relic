#!/usr/bin/env node
// OPTIONAL real-browser test of the three places a vault can live: a file (e.g. USB stick), memory-only
// ("no trace"), and a browser without file support. Needs Playwright, like tools/browser-walkthrough.js.
//
// Browsers don't let automated tests click through the real "choose a file" window, so this script swaps
// in a stand-in for that window (an in-memory "disk") BEFORE the page loads. Everything else is the real app.
// The real picker still needs a one-time manual check in Chrome/Edge (see PLAINLANGUAGE.md, Task 9).
'use strict';
const pw = require('playwright');
const ENGINE = process.env.RELIC_BROWSER || 'chromium'; // chromium | firefox | webkit
const path = require('path');
const fs = require('fs');
const SHOTS = path.join(__dirname, '..', 'tests', '.tmp', 'browser') + path.sep;
fs.mkdirSync(SHOTS, { recursive: true });
const URL = process.argv[2] || 'file://' + path.join(__dirname, '..', 'src', 'index.html');
const PASS = 'lantern otter maple ninety';

// Stand-in for the File System Access API: a fake USB stick that can be "unplugged".
const FAKE_DISK = () => {
  window.__disk = {}; window.__unplugged = false;
  function handle(name) {
    return {
      kind: 'file', name,
      queryPermission: async () => 'prompt',
      requestPermission: async () => 'granted',
      getFile: async () => new File([window.__disk[name] || new Uint8Array(0)], name),
      createWritable: async () => {
        if (window.__unplugged) throw new DOMException('The file could not be found.', 'NotFoundError');
        let buf = null;
        return { write: async (b) => { buf = new Uint8Array(b); }, close: async () => { window.__disk[name] = buf; }, abort: async () => {} };
      }
    };
  }
  window.showSaveFilePicker = async (o) => handle(o.suggestedName);
  window.showOpenFilePicker = async () => [handle(Object.keys(window.__disk)[0])];
};
const NO_FILE_API = () => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined; };

(async () => {
  const browser = await pw[ENGINE].launch();
  const net = [], errors = [];
  let failed = false;
  const watch = (page) => {
    page.on('request', r => { const u = r.url(); if (!/^(file:|http:\/\/localhost|blob:|data:)/.test(u)) net.push(u); });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  };
  const step = async (page, name, fn) => {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failed = true; console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); await page.screenshot({ path: SHOTS + 'portable-fail.png' }); throw e; }
  };
  const noDialog = (page) => page.waitForFunction(() => !document.querySelector('dialog'));
  const capture = async (page, about, fact) => {
    await page.keyboard.press('q');
    if (await page.getByLabel('New case title').isVisible()) await page.getByLabel('New case title').fill('USB case');
    await page.getByLabel('About').fill(about);
    await page.getByLabel('Source', { exact: true }).fill('field note');
    await page.getByLabel('What did you see?').fill(fact);
    await page.getByLabel('What did you see?').press('Enter');
    // If RELIC spots a duplicate, link to the existing entry.
    await page.waitForFunction(() => !document.querySelector('dialog') || /Already in this case/.test(document.body.innerText));
    if (await page.getByRole('heading', { name: 'Already in this case' }).count()) await page.getByRole('button', { name: 'Link to existing' }).click();
    await noDialog(page);
  };

  // ---------- 1. Vault kept in a file (Chrome/Edge) ----------
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 860 }, acceptDownloads: true });
  await ctx.addInitScript(FAKE_DISK);
  const page = await ctx.newPage(); watch(page);
  await page.goto(URL);
  await step(page, 'create a vault saved to a file (USB stick)', async () => {
    await page.getByLabel('Your name or initials').fill('Maria');
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await page.getByLabel('Type it again').fill(PASS);
    await page.getByText('In a file I choose').click();
    await page.getByText('I understand there is no passphrase reset').click();
    await page.screenshot({ path: SHOTS + 'portable-01-create.png', fullPage: true });
    await page.getByRole('button', { name: 'Create vault' }).click();
    await page.getByText('Vault file: my-relic-vault.relic (saves automatically)').waitFor();
  });
  await step(page, 'changes save straight into the file, and nothing is stored in the browser', async () => {
    await capture(page, '(813) 555-0142', 'Ad seen with this number.');
    const r = await page.evaluate(async () => ({ disk: (window.__disk['my-relic-vault.relic'] || []).length, browser: await RELIC.storage.browser.load() }));
    if (!(r.disk > 1000)) throw new Error('file not written');
    if (r.browser !== null) throw new Error('something was stored in the browser');
  });
  await step(page, 'USB unplugged: the change is kept, a clear warning appears, and "Save now" recovers', async () => {
    await page.evaluate(() => { window.__unplugged = true; });
    const before = await page.evaluate(() => Array.from(window.__disk['my-relic-vault.relic']).join(','));
    await capture(page, 'Sunshine Spa', 'Logged while the stick was out.');
    await page.getByText('Is the USB stick or folder still connected?').first().waitFor();
    await page.getByText('NOT yet saved to my-relic-vault.relic').waitFor(); // no false "Saved" message
    await page.screenshot({ path: SHOTS + 'portable-02-unplugged.png' });
    await page.evaluate(() => { window.__unplugged = false; });
    await page.locator('#save-status').getByRole('button', { name: 'Save now' }).click();
    await page.waitForFunction(() => document.getElementById('save-status').hidden);
    const after = await page.evaluate(() => Array.from(window.__disk['my-relic-vault.relic']).join(','));
    if (after === before) throw new Error('file was not updated by Save now');
  });
  await step(page, 'lock, then reopen the same file with "Open a vault file"', async () => {
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await page.getByRole('heading', { name: 'Create your vault' }).waitFor(); // browser holds no vault
    await page.getByRole('button', { name: 'Open a vault file' }).click();
    await page.getByLabel('Passphrase for this vault').fill(PASS);
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByText('Vault file: my-relic-vault.relic').waitFor();
    await page.getByText('USB case').first().click();
    await page.getByText('Logged while the stick was out.').waitFor();
  });

  // ---------- 2. "No trace" (memory only) ----------
  await step(page, 'open the file without leaving a trace; unsaved changes show a banner', async () => {
    const bytes = await page.evaluate(() => Array.from(window.__disk['my-relic-vault.relic']));
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Open a file without leaving a trace' }).click();
    await (await chooser).setFiles({ name: 'usb-copy.relic', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
    await page.getByLabel('Passphrase for this vault').fill(PASS);
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByText('Opened from usb-copy.relic (no trace').waitFor();
    if (!(await page.evaluate(() => document.getElementById('save-status').hidden))) throw new Error('banner shown before any change');
    await capture(page, 'Sunshine Spa', 'Added in no-trace mode.');
    await page.getByText('Changes are only in memory').waitFor();
    await page.screenshot({ path: SHOTS + 'portable-03-notrace.png' });
    if (await page.evaluate(() => RELIC.storage.browser.load()) !== null) throw new Error('no-trace mode stored something in the browser');
  });
  await step(page, 'locking with unsaved changes asks first; "Save file, then lock" downloads the vault', async () => {
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await page.getByRole('heading', { name: 'Unsaved changes' }).waitFor();
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save file, then lock' }).click();
    const d = await dl;
    if (d.suggestedFilename() !== 'usb-copy.relic') throw new Error('unexpected file name ' + d.suggestedFilename());
    await page.getByText('The vault file was saved to your downloads.').waitFor();
  });
  await ctx.close();

  // ---------- 3. A browser without file support (e.g. Firefox, Safari) ----------
  const ctx2 = await browser.newContext({ viewport: { width: 1200, height: 860 } });
  await ctx2.addInitScript(NO_FILE_API);
  const p2 = await ctx2.newPage(); watch(p2);
  await p2.goto(URL);
  await step(p2, 'without file support, the file option is greyed out with an explanation, and no-trace is offered', async () => {
    await p2.getByRole('heading', { name: 'Create your vault' }).waitFor();
    if (!(await p2.getByRole('radio', { name: /In a file I choose/ }).isDisabled())) throw new Error('file option should be disabled');
    if (await p2.getByRole('button', { name: 'Open a vault file' }).count()) throw new Error('"Open a vault file" should be hidden');
    await p2.getByRole('button', { name: 'Open a file without leaving a trace' }).waitFor();
    await p2.screenshot({ path: SHOTS + 'portable-04-nofileapi.png', fullPage: true });
  });
  await ctx2.close();

  console.log('\nexternal requests: ' + net.length + (net.length ? ' ' + net.join(', ') : ''));
  console.log('page errors: ' + errors.length + (errors.length ? '\n  ' + errors.join('\n  ') : ''));
  if (failed || net.length || errors.length) process.exitCode = 1;
  await browser.close();
})().catch(e => { console.log('CRASH', e.message); process.exit(1); });
