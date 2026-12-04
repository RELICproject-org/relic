#!/usr/bin/env node
// Regenerates the screenshots in site/assets/guide/ for the getting-started guide, from the real app.
// OPTIONAL developer tool; needs Playwright (see tools/browser-walkthrough.js). Uses fictional data only.
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const OUT = path.join(__dirname, '..', 'site', 'assets', 'guide');
fs.mkdirSync(OUT, { recursive: true });
const URL = 'file://' + path.join(__dirname, '..', 'src', 'index.html');
const PASS = 'lantern otter maple ninety';
const DAY = 24 * 3600 * 1000;

const FAKE_DISK = () => {
  window.__disk = {}; window.__unplugged = false;
  const handle = (name) => ({ kind: 'file', name, queryPermission: async () => 'granted', requestPermission: async () => 'granted',
    getFile: async () => new File([window.__disk[name] || new Uint8Array(0)], name),
    createWritable: async () => { if (window.__unplugged) throw new DOMException('The file could not be found.', 'NotFoundError'); let b; return { write: async (x) => { b = new Uint8Array(x); }, close: async () => { window.__disk[name] = b; }, abort: async () => {} }; } });
  window.showSaveFilePicker = async (o) => handle(o.suggestedName);
  window.showOpenFilePicker = async () => [handle(Object.keys(window.__disk)[0])];
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 1, acceptDownloads: true, colorScheme: 'light' });
  await ctx.addInitScript(FAKE_DISK);
  const page = await ctx.newPage();
  // Shift the app's clock so the guide can show a stale (amber) case. Counts as activity, so auto-lock doesn't fire.
  await ctx.addInitScript(() => { const real = Date.now; window.__offset = new Date('2026-11-02T10:00:00').getTime() - real(); Date.now = () => real() + window.__offset; });
  const fastForward = (ms) => page.evaluate((m) => { window.__offset += m; RELIC.app.lastActivity = Date.now(); }, ms);
  const hideToasts = () => page.evaluate(() => { RELIC.dom.toast = function () {}; }); // the app's CSP rightly blocks injected styles
  const shot = async (name, target) => { await (target || page).screenshot({ path: path.join(OUT, name + '.png') }); process.stdout.write('  ' + name + '.png\n'); };
  const noDialog = () => page.waitForFunction(() => !document.querySelector('dialog'));
  const capture = async (o) => {
    await page.keyboard.press('q');
    await page.getByRole('heading', { name: 'Quick Capture' }).waitFor();
    if (o.caseTitle) {
      if (!(await page.getByLabel('New case title').isVisible())) await page.getByLabel('Case', { exact: true }).selectOption('__new');
      await page.getByLabel('New case title').fill(o.caseTitle);
    }
    else if (o.caseName) await page.getByLabel('Case', { exact: true }).selectOption({ label: o.caseName });
    await page.getByLabel('About').fill(o.about);
    if (o.type) await page.getByLabel('It\'s a').selectOption(o.type);
    if (o.sourceType) await page.getByLabel('Source type').selectOption(o.sourceType);
    await page.getByLabel('Source', { exact: true }).fill(o.source);
    await page.getByLabel('What did you see?').fill(o.fact);
    if (o.shot) await shot(o.shot, page.locator('dialog'));
    await page.getByLabel('What did you see?').press('Enter');
    await page.waitForFunction(() => !document.querySelector('dialog') || /Already in this case/.test(document.body.innerText));
    if (await page.getByRole('heading', { name: 'Already in this case' }).count()) {
      if (o.dupShot) await shot(o.dupShot, page.locator('dialog').last());
      await page.getByRole('button', { name: 'Link to existing' }).click();
    }
    await noDialog();
  };

  await page.goto(URL);
  await hideToasts();
  await page.getByLabel('Your name or initials').fill('Maria');
  await page.getByLabel('Organization (optional)').fill('Harbor Watch');
  await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
  await page.getByLabel('Type it again').fill(PASS);
  await page.getByText('In a file I choose').click();
  await page.getByText('I understand there is no passphrase reset').click();
  await shot('create', page.locator('form.panel'));
  await page.getByRole('button', { name: 'Create vault' }).click();
  await page.getByRole('heading', { name: 'Cases' }).waitFor();
  await hideToasts();

  // An older case that has gone stale
  await capture({ caseTitle: 'Palm Grove Massage', about: 'Palm Grove Massage', type: 'business', sourceType: 'review_site', source: 'reviews.example/palm-grove', fact: 'Reviews mention "new girls every week".' });
  await capture({ caseName: 'Palm Grove Massage', about: '(813) 555-0142', type: 'phone', sourceType: 'review_site', source: 'reviews.example/palm-grove', fact: 'Same phone number listed on the review page.' });
  await fastForward(4 * DAY);
  // The main fictional case from the charter
  await capture({ caseTitle: 'Sunshine Spa — Harbor Blvd', about: 'Sunshine Spa', type: 'business', sourceType: 'tip', source: 'Emailed tip from neighbor', fact: 'Three residents appear to live at the business; blinds always drawn.' });
  await capture({ caseName: 'Sunshine Spa — Harbor Blvd', about: 'LL Holdings LLC', type: 'llc', sourceType: 'registry', source: 'Florida Division of Corporations', fact: 'Business registered to LL Holdings LLC.' });
  await capture({ caseName: 'Sunshine Spa — Harbor Blvd', about: '(813) 555-0142', sourceType: 'ad', source: 'https://classifieds.example/listing/123', fact: 'Ad with matching phone number active; late-night hours advertised.', shot: 'capture' });
  await fastForward(DAY);
  await capture({ caseName: 'Sunshine Spa — Harbor Blvd', about: '813.555.0142', sourceType: 'ad', source: 'https://classifieds.example/listing/124', fact: 'Second listing with the same phone number.', dupShot: 'duplicate' });

  // Link and a Classified entity
  await page.getByRole('button', { name: 'Link entities' }).click();
  await page.getByLabel('This', { exact: true }).selectOption({ label: '+1 (813) 555-0142 (Phone)' });
  await page.getByLabel('…', { exact: true }).selectOption('contact_for');
  await page.getByLabel('…this').selectOption({ label: 'Sunshine Spa (Business / storefront)' });
  await page.getByRole('button', { name: 'Save link' }).click(); await noDialog();
  await page.getByRole('button', { name: 'Link entities' }).click();
  await page.getByLabel('This', { exact: true }).selectOption({ label: 'Sunshine Spa (Business / storefront)' });
  await page.getByLabel('…', { exact: true }).selectOption('registered_to');
  await page.getByLabel('…this').selectOption({ label: 'LL Holdings LLC (Registered company (LLC/corp))' });
  await page.getByLabel('How sure?').selectOption('confirmed');
  await page.getByRole('button', { name: 'Save link' }).click(); await noDialog();
  await page.getByRole('button', { name: '+ Entity' }).click();
  await page.getByLabel('Value').fill('First name given by neighbor (possible minor)');
  await page.getByLabel('Type').selectOption('person');
  await page.getByText('Classified: hide this behind').click();
  await page.getByRole('button', { name: 'Save entity' }).click(); await noDialog();
  await shot('classified', page.locator('.item').filter({ hasText: 'CLASSIFIED' }).first());

  await page.getByRole('tab', { name: /Observations/ }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('case');
  await shot('also-in', page.locator('.notice.elsewhere'));
  await page.getByRole('tab', { name: 'Map' }).click();
  await page.locator('.map-svg').waitFor();
  await page.locator('.map-svg .node.ring').first().focus(); await page.keyboard.press('Enter');
  await page.evaluate(() => { document.querySelector('.topbar').style.position = 'static'; window.scrollTo(0, 0); }); // keep the sticky bar out of the shot
  await shot('map', page.locator('#tabpanel'));
  await page.getByRole('tab', { name: /Observations/ }).click();

  await page.getByRole('button', { name: 'Cover Page: export tip' }).click();
  for (const q of ['Is a source noted for every fact?', 'Is the information still current?', 'Have you checked for duplicates?']) await page.getByText(q).click();
  await shot('export', page.locator('dialog'));
  const dl = page.waitForEvent('download', { predicate: d => d.suggestedFilename().endsWith('.html') });
  await page.getByRole('button', { name: 'Export tip', exact: true }).click();
  const tipFile = path.join(OUT, '..', '..', '..', 'tests', '.tmp', 'guide-tip.html');
  fs.mkdirSync(path.dirname(tipFile), { recursive: true });
  await (await dl).saveAs(tipFile);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Cases', exact: true }).click();
  await page.screenshot({ path: path.join(OUT, 'cases.png'), clip: { x: 0, y: 0, width: 1100, height: 520 } }); process.stdout.write('  cases.png\n');

  await page.getByRole('button', { name: 'Settings & activity' }).click();
  await shot('settings', page.locator('section.panel').filter({ hasText: 'Where your vault is saved' }));

  await page.evaluate(() => { window.__unplugged = true; });
  await page.getByRole('button', { name: 'Cases', exact: true }).click();
  await capture({ caseName: 'Sunshine Spa — Harbor Blvd', about: 'Sunshine Spa', sourceType: 'field_note', source: 'Drive-by, public street', fact: 'Lights on at 2 a.m.; posted hours end at 9 p.m.' });
  await page.getByText('Is the USB stick or folder still connected?').first().waitFor();
  await shot('unplugged', page.locator('#save-status'));
  await page.evaluate(() => { window.__unplugged = false; });
  await page.locator('#save-status').getByRole('button', { name: 'Save now' }).click();

  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await page.getByRole('heading', { name: 'Create your vault' }).waitFor();
  await shot('other-ways', page.locator('section.other-ways'));

  const tip = await ctx.newPage();
  await tip.setViewportSize({ width: 820, height: 760 });
  await tip.goto('file://' + tipFile);
  await tip.screenshot({ path: path.join(OUT, 'tip.png') }); process.stdout.write('  tip.png\n');
  await browser.close();
})().catch(e => { process.stdout.write('FAILED: ' + e.message + '\n'); process.exit(1); });
