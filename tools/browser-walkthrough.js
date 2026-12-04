#!/usr/bin/env node
// OPTIONAL real-browser walkthrough of the whole app (Maria's day, end to end), for developers.
// Needs Playwright, which RELIC itself does not depend on:  npm install --no-save playwright && npx playwright install chromium
// Run:  node tools/browser-walkthrough.js            (opens src/index.html from disk)
//       node tools/browser-walkthrough.js http://localhost:8080/src/index.html   (with `npm start` running)
// Fails if any step fails, if the page makes ANY outside network request, or logs any error. Screenshots go to tests/.tmp/browser/.
const pw = require('playwright');
const ENGINE = process.env.RELIC_BROWSER || 'chromium'; // chromium | firefox | webkit
const path = require('path');
const fs = require('fs');
const SHOTS = path.join(__dirname, '..', 'tests', '.tmp', 'browser') + path.sep;
fs.mkdirSync(SHOTS, { recursive: true });
const URL = process.argv[2] || 'file://' + path.join(__dirname, '..', 'src', 'index.html');
const PASS = 'lantern otter maple ninety';

(async () => {
  const browser = await pw[ENGINE].launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const net = [], errors = [];
  page.on('request', r => { const u = r.url(); if (!u.startsWith('file://') && !u.startsWith('http://localhost') && !u.startsWith('blob:') && !u.startsWith('data:')) net.push(u); });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  const step = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); await page.screenshot({ path: SHOTS + 'fail.png' }); throw e; } };

  await page.goto(URL);
  await step('create form appears', () => page.getByRole('heading', { name: 'Create your vault' }).waitFor({ timeout: 15000 }));
  await page.screenshot({ path: SHOTS + '01-create.png' });
  await step('create vault', async () => {
    await page.getByLabel('Your name or initials').fill('Maria');
    await page.getByLabel('Organization (optional)').fill('Harbor Watch');
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await page.getByLabel('Type it again').fill(PASS);
    await page.getByText('I understand there is no passphrase reset').click();
    const t = Date.now();
    await page.getByRole('button', { name: 'Create vault' }).click();
    await page.getByRole('heading', { name: 'Cases' }).waitFor({ timeout: 20000 });
    console.log('     (vault creation took ' + (Date.now() - t) + ' ms incl. two Argon2id runs)');
  });
  const argonMs = await page.evaluate(() => { const t = performance.now(); RELIC.crypto.deriveRootKey('timing', RELIC.crypto.newSalt()); return Math.round(performance.now() - t); });
  console.log('     Argon2id in browser: ' + argonMs + ' ms');

  await step('quick capture (Q) with new case + new phone, Enter submits', async () => {
    await page.keyboard.press('q');
    await page.getByRole('heading', { name: 'Quick Capture' }).waitFor();
    await page.getByLabel('New case title').fill('Sunshine Spa — Harbor Blvd');
    await page.getByLabel('About').fill('(813) 555-0142');
    await page.getByLabel('Source', { exact: true }).fill('https://classifieds.example/listing/123');
    await page.getByLabel('What did you see?').fill('Ad with this number active; late-night hours advertised.');
    await page.screenshot({ path: SHOTS + '02-quick-capture.png' });
    await page.getByLabel('What did you see?').press('Enter');
    await page.getByRole('heading', { name: 'Sunshine Spa — Harbor Blvd' }).waitFor();
  });
  await step('second capture of same phone typed differently -> duplicate prompt -> link', async () => {
    await page.getByRole('button', { name: '+ Observation' }).click();
    await page.getByLabel('About').fill('813.555.0142');
    await page.getByLabel('Source', { exact: true }).fill('https://classifieds.example/listing/124');
    await page.getByLabel('What did you see?').fill('Second listing with the same phone number.');
    await page.getByLabel('What did you see?').press('Enter');
    await page.getByText('already appears in this case').waitFor();
    await page.screenshot({ path: SHOTS + '03-duplicate.png' });
    await page.getByRole('button', { name: 'Link to existing' }).click();
    await page.waitForFunction(() => !document.querySelector('dialog'));
  });
  await step('add business via quick capture with tip source', async () => {
    await page.keyboard.press('q');
    await page.getByLabel('About').fill('Sunshine Spa');
    await page.getByLabel('Source type').selectOption('tip');
    await page.getByLabel('Source', { exact: true }).fill('Emailed tip from neighbor');
    await page.getByLabel('What did you see?').fill('Three residents appear to live at the business; blinds always drawn.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('dialog'));
  });
  await step('link phone -> business', async () => {
    await page.getByRole('button', { name: 'Link entities' }).click();
    await page.getByLabel('…', { exact: true }).selectOption('contact_for');
    await page.getByRole('button', { name: 'Save link' }).click();
    await page.getByRole('tab', { name: /Links \(1\)/ }).waitFor();
  });
  await step('classified entity, reveal requires passphrase', async () => {
    await page.getByRole('button', { name: '+ Entity' }).click();
    await page.getByLabel('Value').fill('Jane Doe (possible minor)');
    await page.getByLabel('Type').selectOption('person');
    await page.getByText('Classified: hide this behind').click();
    await page.getByRole('button', { name: 'Save entity' }).click();
    await page.getByText('Hidden. Reveal to view').first().waitFor();
    const leaked = await page.locator('body').innerText();
    if (leaked.includes('Jane Doe')) throw new Error('classified value visible before reveal');
    await page.screenshot({ path: SHOTS + '04-entities-classified.png' });
    await page.getByRole('button', { name: 'Reveal' }).first().click();
    await page.getByLabel('Passphrase').fill(PASS);
    await page.getByRole('button', { name: 'Unlock Classified' }).click();
    await page.getByText('Jane Doe (possible minor)').waitFor();
  });
  await step('observations tab with ages', async () => {
    await page.getByRole('tab', { name: /Observations/ }).click();
    await page.getByText('Today').first().waitFor();
    await page.screenshot({ path: SHOTS + '05-case-detail.png', fullPage: true });
  });
  await step('correct an observation', async () => {
    await page.getByRole('button', { name: 'Correct' }).first().click();
    await page.getByLabel('What did you see?').fill('Three adult residents appear to live at the business; blinds always drawn.');
    await page.getByRole('button', { name: 'Save correction' }).click();
    await page.getByText('replaced by a correction').waitFor();
  });
  await step('map tab draws the case network and a dot can be selected by keyboard', async () => {
    await page.getByRole('tab', { name: 'Map' }).click();
    await page.locator('.map-svg').waitFor();
    const nodes = await page.locator('.map-svg .node').count(), edges = await page.locator('.map-svg .edge').count();
    if (nodes < 3 || edges < 1) throw new Error('map has ' + nodes + ' dots and ' + edges + ' lines');
    await page.locator('.map-svg .node').first().focus(); await page.keyboard.press('Enter');
    await page.locator('.map-details .content').waitFor();
    await page.screenshot({ path: SHOTS + '05b-map.png' });
    await page.getByRole('tab', { name: /Observations/ }).click();
  });
  await step('the same phone in a second case is flagged in both cases and on Connections', async () => {
    const caseTitle = await page.locator('h1').first().textContent();
    await page.keyboard.press('q');
    await page.getByLabel('Case', { exact: true }).selectOption('__new');
    await page.getByLabel('New case title').fill('Palm Grove Massage');
    await page.getByLabel('About').fill('+1 813 555 0142');
    await page.getByLabel('Source', { exact: true }).fill('https://reviews.example/palm-grove');
    await page.getByLabel('What did you see?').fill('Same number on a review site.');
    await page.getByLabel('What did you see?').press('Enter');
    await page.waitForFunction(() => !document.querySelector('dialog'));
    await page.locator('.notice.elsewhere').getByRole('button', { name: caseTitle.trim() }).waitFor();
    await page.getByRole('button', { name: 'Connections', exact: true }).click();
    await page.getByRole('heading', { name: 'Connections' }).waitFor();
    if (await page.locator('ul[aria-label="Identifiers shared across cases"] > li').count() !== 1) throw new Error('expected 1 shared identifier');
    await page.getByRole('button', { name: caseTitle.trim(), exact: true }).first().click();
    await page.getByRole('heading', { name: caseTitle.trim() }).waitFor();
  });
  await step('export tip downloads html + json and marks referred', async () => {
    await page.getByRole('button', { name: 'Cover Page: export tip' }).click();
    await page.screenshot({ path: SHOTS + '06-export.png' });
    const d1 = page.waitForEvent('download'); const d2 = page.waitForEvent('download', { predicate: d => d.suggestedFilename().endsWith('.json') });
    await page.getByRole('button', { name: 'Export tip', exact: true }).click();
    const [a, b] = await Promise.all([d1, d2]);
    await a.saveAs(SHOTS + 'tip.html'); await b.saveAs(SHOTS + 'tip.json');
    console.log('     downloads: ' + a.suggestedFilename() + ', ' + b.suggestedFilename());
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByText(/Referred/).first().waitFor();
  });
  await step('case list shows referred card', async () => {
    await page.getByRole('button', { name: 'Cases', exact: true }).click();
    await page.screenshot({ path: SHOTS + '07-case-list.png' });
  });
  await step('settings + activity log + integrity', async () => {
    await page.getByRole('button', { name: 'Settings & activity' }).click();
    await page.getByRole('button', { name: 'Check all cases' }).click();
    await page.getByText('✓ Sunshine Spa').waitFor();
    await page.getByText('Classified item viewed').first().waitFor();
    await page.screenshot({ path: SHOTS + '08-settings.png', fullPage: true });
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download encrypted backup' }).click();
    const f = await dl; await f.saveAs(SHOTS + 'backup.relic');
  });
  await step('lock clears page; unlock restores', async () => {
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await page.getByRole('heading', { name: 'Unlock the vault in this browser' }).waitFor();
    const txt = await page.locator('body').innerText();
    if (txt.includes('Sunshine')) throw new Error('case text still on page after lock');
    await page.getByLabel('Passphrase').fill('wrong passphrase!!');
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    await page.getByText('Wrong passphrase').waitFor();
    await page.getByLabel('Passphrase').fill(PASS);
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    await page.getByText('Sunshine Spa — Harbor Blvd').waitFor();
  });
  await step('stored blob in IndexedDB contains no plaintext', async () => {
    const found = await page.evaluate(() => RELIC.storage.browser.load().then(b => { let s = ''; for (const x of b) s += String.fromCharCode(x); return ['Sunshine', 'Maria', '8135550142', 'Jane'].filter(w => s.includes(w)); }));
    if (found.length) throw new Error('plaintext in storage: ' + found);
  });
  await step('phone-width layout has no horizontal scroll', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByText('Sunshine Spa — Harbor Blvd').click();
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    await page.screenshot({ path: SHOTS + '09-phone.png' });
    if (sw > 390) throw new Error('scrollWidth ' + sw);
  });
  console.log('\nexternal requests: ' + net.length + (net.length ? ' ' + net.join(', ') : ''));
  console.log('console errors/warnings: ' + errors.length + (errors.length ? '\n  ' + errors.join('\n  ') : ''));
  if (net.length || errors.length) process.exitCode = 1;
  await browser.close();
})().catch(e => { console.log('CRASH', e.message); process.exit(1); });
