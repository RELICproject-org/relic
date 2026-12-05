#!/usr/bin/env node
// RELIC smoke test. Run with:  npm test
// Exercises the real engine end to end (the same files the browser loads) and prints PASS/FAIL in plain English.
'use strict';
const fs = require('fs');
const path = require('path');
const { heading, check, assert, assertThrows, assertRejects, summary } = require('./harness');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.tmp');

require('../vendor/sodium.js');           // sets globalThis.sodium
require('../vendor/sql-wasm-binary.js');  // sets globalThis.RELIC_SQL_WASM_B64
const initSqlJs = require('../vendor/sql-wasm.js');
const rc = require('../src/core/crypto.js');
const C = require('../src/core/constants.js');
const N = require('../src/core/normalize.js');
const P = require('../src/core/pack.js');
const F = require('../src/core/freshness.js');
const V = require('../src/core/vault.js');
const schemaTool = require('../tools/dump-schema.js');
const hardening = require('../tools/hardening.js');

const PASS = 'maria test passphrase 2026';
const DAY = 24 * 3600 * 1000;

function fileAdapter(file) {
  return {
    load: async () => (fs.existsSync(file) ? new Uint8Array(fs.readFileSync(file)) : null),
    save: async (bytes) => { fs.writeFileSync(file, bytes); }
  };
}
// A controllable clock, so freshness can be tested without waiting days.
function testClock(start) { let t = start; const f = () => t; f.advance = (ms) => { t += ms; }; return f; }

(async function main() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  await rc.init(globalThis.sodium);
  const SQL = await initSqlJs({ wasmBinary: Buffer.from(globalThis.RELIC_SQL_WASM_B64, 'base64') });

  await require('./crypto.test.js')(rc);

  // ------------------------------------------------------------------
  heading('Database layout');
  await check('The generated schema files match the SQL migrations (run `npm run schema` if this fails)', () => {
    const m = schemaTool.readMigrations();
    assert(fs.readFileSync(path.join(ROOT, 'src/db/migrations.js'), 'utf8') === schemaTool.renderJs(m), 'src/db/migrations.js is out of date');
    assert(fs.readFileSync(path.join(ROOT, 'src/db/schema.sql'), 'utf8') === schemaTool.renderSql(m), 'src/db/schema.sql is out of date');
  });

  // ------------------------------------------------------------------
  heading('Cleaning up identifiers (normalization)');
  await check('US phone numbers typed different ways become the same +1 number', () => {
    const forms = ['(813) 555-0142', '813.555.0142', '+1 813 555 0142', '1-813-555-0142', '8135550142'];
    forms.forEach(f => assert(N.normalize('phone', f).normalized === '+18135550142', f + ' -> ' + N.normalize('phone', f).normalized));
    assert(N.normalize('phone', '555-0142').valid === false, 'a 7-digit number should be flagged');
  });
  await check('Emails are lowercased and usernames lose their @', () => {
    assert(N.normalize('email', '  Tips@Example.ORG ').normalized === 'tips@example.org');
    assert(N.normalize('username', '@SunnySpa_FL').normalized === 'sunnyspa_fl');
  });
  await check('Addresses are split into parts and common words standardized', () => {
    const a = N.normalize('address', '123 Harbor Boulevard, Suite 4, Tampa, FL 33602');
    const b = N.normalize('address', '123 harbor blvd ste 4, tampa, fl 33602');
    assert(a.normalized === b.normalized, a.normalized + ' vs ' + b.normalized);
    assert(a.components.street_number === '123' && a.components.state === 'FL' && a.components.zip === '33602' && a.components.city === 'TAMPA', JSON.stringify(a.components));
  });
  await check('Quick Capture can guess what kind of identifier was typed', () => {
    assert(N.detectKind('(813) 555-0142') === 'phone');
    assert(N.detectKind('a@b.co') === 'email');
    assert(N.detectKind('@handle') === 'username');
    assert(N.detectKind('Sunshine Spa') === null);
  });

  // ------------------------------------------------------------------
  heading('Domain packs');
  P._reset();
  await check('The engine runs with zero packs loaded, using generic defaults', async () => {
    const generic = P.resolve(null);
    assert(generic.id === 'generic' && generic.entity_types.length > 0 && generic.source_types.length === 6);
    const v = await V.create({ SQL, adapter: fileAdapter(path.join(TMP, 'generic.relic')), pack: generic, passphrase: PASS, display_name: 'Tester' });
    const id = await v.createCase({ title: 'Generic case' });
    const e = await v.addEntity(id, { entity_type: 'phone', value: '8135550100' });
    await v.addObservation(id, { entity_id: e, source_type: 'tip', source_url_or_location: 'Phone call', content_text: 'Generic fact' });
    assert(v.verifyCase(id).ok);
    await v.lock();
  });
  const packSrc = fs.readFileSync(path.join(ROOT, 'packs/counter-trafficking/pack.js'), 'utf8');
  await check('The counter-trafficking pack is valid JSON and loads', () => {
    P.registerPack(P.parsePackSource(packSrc));
    const p = P.resolve('counter-trafficking');
    assert(p.classification_tags.includes('Illicit massage business'));
    assert(p.entity_types.some(t => t.id === 'phone') && p.entity_types.some(t => t.id === 'llc'), 'pack types should add to engine types');
    assert(p.quick_check.length <= 3 && p.stale_threshold_hours === 72);
    assert(p.entity_types.find(t => t.id === 'business').label === 'Business / storefront', 'pack should be able to relabel a built-in type');
    assert(P.resolve(null).entity_types.find(t => t.id === 'business').label === 'Business', 'relabeling must not leak into the defaults');
  });
  const pack = P.resolve('counter-trafficking');

  // ------------------------------------------------------------------
  heading('End-to-end: a case from first tip to export');
  const vaultFile = path.join(TMP, 'vault.relic');
  const clock = testClock(Date.UTC(2026, 10, 2, 14, 0));
  let vault, caseId, phoneId, bizId, obs1, obs2, relId, exported;

  await check('A new vault is created with a passphrase and saved to disk', async () => {
    await assertRejects(() => V.create({ SQL, adapter: fileAdapter(vaultFile), pack, passphrase: 'short', display_name: 'Maria' }), /at least 12/);
    vault = await V.create({ SQL, adapter: fileAdapter(vaultFile), pack, passphrase: PASS, display_name: 'Maria', org_name: 'Harbor Watch', now: clock });
    assert(fs.existsSync(vaultFile) && fs.statSync(vaultFile).size > 1000);
  });

  await check('A case is created', async () => {
    caseId = await vault.createCase({ title: 'Sunshine Spa — Harbor Blvd', classification_tag: 'Illicit massage business' });
    const list = vault.listCases();
    assert(list.length === 1 && list[0].title === 'Sunshine Spa — Harbor Blvd' && list[0].status === 'open');
  });

  await check('Entities are added (a phone and a business)', async () => {
    phoneId = await vault.addEntity(caseId, { entity_type: 'phone', value: '(813) 555-0142' });
    bizId = await vault.addEntity(caseId, { entity_type: 'business', value: 'Sunshine Spa' });
    const c = vault.getCase(caseId);
    assert(c.entities.length === 2 && c.entities[0].display_value === '+1 (813) 555-0142');
  });

  await check('Two observations are logged, each stamped with the app clock and a fingerprint', async () => {
    obs1 = await vault.addObservation(caseId, { entity_id: bizId, source_type: 'tip', source_url_or_location: 'Emailed tip from neighbor', content_text: 'Residents observed living at business; blinds always drawn.' });
    clock.advance(2 * 3600 * 1000);
    obs2 = await vault.addObservation(caseId, { entity_id: phoneId, source_type: 'ad', source_url_or_location: 'https://classifieds.example/listing/123', content_text: 'Ad with matching phone number active, late-night hours advertised.' });
    const o = vault.getCase(caseId).observations;
    assert(o.length === 2 && o.every(x => x.captured_at === x.created_at && x.captured_by === 'Maria'));
    assert(/^[0-9a-f]{64}$/.test(o[0].derivative_hash));
  });

  await check('The app ignores any attempt to supply a capture time (it cannot be backdated)', async () => {
    const id = await vault.addObservation(caseId, { entity_id: phoneId, source_type: 'ad', source_url_or_location: 'https://classifieds.example/listing/124', content_text: 'Second listing, same phone.', captured_at: 0, created_at: 0 });
    const o = vault.getCase(caseId).observations.find(x => x.record_id === id);
    assert(o.captured_at === clock(), 'captured_at should be the app clock');
  });

  await check('Typing the same phone a different way is recognized as a duplicate, with its observation count', () => {
    const d = vault.findDuplicate(caseId, 'phone', '813.555.0142');
    assert(d && d.entity.record_id === phoneId && d.observation_count === 2, JSON.stringify(d && d.observation_count));
    assert(vault.findDuplicate(caseId, 'phone', '813.555.9999') === null);
  });

  await check('A relationship links the phone to the business, backed by an observation', async () => {
    relId = await vault.addRelationship(caseId, { from_entity_id: phoneId, to_entity_id: bizId, relation_type: 'contact_for', confidence: 'probable', supporting_observation_id: obs2 });
    assert(vault.getCase(caseId).relationships.length === 1);
    await assertRejects(() => vault.addRelationship(caseId, { from_entity_id: phoneId, to_entity_id: phoneId, relation_type: 'same_as', confidence: 'possible', supporting_observation_id: obs2 }), /two different/);
  });

  await check('A correction creates a new record and marks the old one replaced (nothing is edited)', async () => {
    const fixed = await vault.addObservation(caseId, { entity_id: bizId, source_type: 'tip', source_url_or_location: 'Emailed tip from neighbor', content_text: 'Three residents observed living at business; blinds always drawn.', supersedes: obs1 });
    const c = vault.getCase(caseId);
    assert(c.observations.find(o => o.record_id === obs1).superseded_by === fixed);
    await assertRejects(() => vault.addObservation(caseId, { entity_id: bizId, source_type: 'tip', source_url_or_location: 'x', content_text: 'y', supersedes: obs1 }), /already been corrected/);
  });

  await check('The database itself refuses to edit or delete records', () => {
    const db = vault._unsafeDbForTests();
    assertThrows(() => db.run('DELETE FROM observations'), /append-only/);
    assertThrows(() => db.run("UPDATE observations SET payload = x'00'"), /append-only/);
    assertThrows(() => db.run('DELETE FROM audit_log'), /append-only/);
  });

  await check('Indicators store only hashes or fingerprints, never the raw phone number', async () => {
    const i1 = await vault.addIndicator(caseId, { kind: 'hashed_phone', entity_id: phoneId });
    await vault.addIndicator(caseId, { kind: 'ad_fingerprint', observation_id: obs2 });
    await vault.addIndicator(caseId, { kind: 'grid_ref', lat: 27.950575, lng: -82.457178 });
    const ind = vault.getCase(caseId).indicators;
    assert(ind.length === 3);
    assert(!JSON.stringify(ind).includes('8135550142'), 'raw phone found in an indicator');
    assert(ind.find(i => i.record_id === i1).value.length === 64);
    assert(ind.find(i => i.kind === 'grid_ref').value === '27.95,-82.46');
    await assertRejects(() => vault.addIndicator(caseId, { kind: 'hashed_email', entity_id: phoneId }), /not a email/);
  });

  await check('Classified: a value can be marked Classified without unlocking, and is hidden until deliberately unlocked', async () => {
    const minor = await vault.addEntity(caseId, { entity_type: 'person', value: 'Jane Doe (possible minor)', classified: true });
    const e = vault.getCase(caseId).entities.find(x => x.record_id === minor);
    assert(e.display_value === undefined && e.sealed && e.classified_fields.includes('display_value'));
    assertThrows(() => vault.reveal(caseId, minor), /locked/);
    await assertRejects(() => vault.unlockClassified('wrong passphrase here'), /Wrong passphrase/);
    await vault.unlockClassified(PASS);
    assert(vault.reveal(caseId, minor).display_value === 'Jane Doe (possible minor)');
    const log = vault.auditLog().map(a => a.event);
    assert(log.includes('classified_unlock_failed') && log.includes('classified_unlocked') && log.includes('classified_viewed'), 'unlocks and views must be logged: ' + log.join(','));
    vault.lockClassified();
    assertThrows(() => vault.reveal(caseId, minor), /locked/);
  });

  await check('Freshness: ages show as "Today" and then "Nd"; the case turns stale after 72 hours', () => {
    assert(F.ageLabel(clock(), clock()) === 'Today');
    assert(F.ageLabel(clock() - 23 * 3600 * 1000, clock()) === 'Today');
    assert(F.ageLabel(clock() - 2 * DAY - 1000, clock()) === '2d');
    assert(vault.listCases()[0].freshness.state === 'fresh');
    clock.advance(3 * DAY + 3600 * 1000);
    const s = vault.listCases()[0].freshness;
    assert(s.state === 'stale' && s.tone === 'amber', JSON.stringify(s));
  });

  await check('Exporting a tip produces a one-page summary and a JSON bundle, and can mark the case referred', async () => {
    exported = await vault.exportTip(caseId, { quick_check: [true, true, false], mark_referred: true });
    assert(exported.html.includes('Sunshine Spa') && exported.html.includes('+1 (813) 555-0142'));
    assert(exported.html.includes('Compiled by Harbor Watch volunteers. Law enforcement validates all information independently.'));
    assert(exported.html.includes('withheld'), 'Classified count should be mentioned');
    assert(!exported.html.includes('Jane Doe'), 'Classified value leaked into the tip');
    assert(!/<script/i.test(exported.html), 'tip must not contain scripts');
    const b = JSON.parse(exported.json);
    assert(b.format === 'relic-case-bundle' && b.observations.length === 4 && b.history.intact === true);
    assert(!exported.json.includes('Jane Doe') && !exported.json.includes('"sealed"'));
    assert(b.quick_check[2].answer === false);
    const list = vault.listCases()[0];
    assert(list.status === 'referral_sent' && list.freshness.state === 'referred' && list.last_referred_at === clock());
    fs.writeFileSync(path.join(TMP, exported.filename + '.html'), exported.html);
  });

  await check('Exported text from users is escaped (a fact cannot inject code into the tip)', async () => {
    const e = await vault.addEntity(caseId, { entity_type: 'other', value: '<img src=x onerror=alert(1)>' });
    await vault.addObservation(caseId, { entity_id: e, source_type: 'tip', source_url_or_location: '"><script>alert(1)</script>', content_text: '<b>bold</b>' });
    const out = await vault.exportTip(caseId, { quick_check: [] });
    assert(!out.html.includes('<img src=x') && !out.html.includes('<script>') && out.html.includes('&lt;b&gt;'));
  });

  await check('The tip lists each source once under "Where to re-check", with ad links clickable and Classified sources withheld', async () => {
    const rv = await V.create({ SQL, adapter: fileAdapter(path.join(TMP, 'recheck.relic')), pack, passphrase: PASS, display_name: 'Maria' });
    const cid = await rv.createCase({ title: 'Re-check case' });
    const e = await rv.addEntity(cid, { entity_type: 'phone', value: '8135550199' });
    const add = (type, src, text, extra) => rv.addObservation(cid, Object.assign({ entity_id: e, source_type: type, source_url_or_location: src, content_text: text }, extra || {}));
    await add('tip', 'Emailed tip from neighbor', 'Tip about the phone');
    await add('ad', 'https://classifieds.example/listing/123', 'Ad seen');
    await add('ad', 'https://classifieds.example/listing/123/', 'Same ad again, trailing slash');
    await add('ad', 'javascript:alert(1)', 'Fake link source');
    await add('field_note', 'secret-safehouse.example', 'Classified sighting', { classified: true });
    const out = await rv.exportTip(cid, { quick_check: [] });
    const at = out.html.indexOf('Where to re-check');
    const section = out.html.slice(at, out.html.indexOf('</section>', at));
    assert(at > 0, 'section missing');
    assert(section.split('classifieds.example/listing/123').length - 1 === 2, 'the ad should be listed once (link text + href)');
    assert(section.includes('<a class="mono" href="https://classifieds.example/listing/123" rel="noopener noreferrer">'), 'URL should be a safe clickable link');
    assert(section.includes('2 facts'), 'the ad should count both facts');
    assert(!/href="javascript:/i.test(out.html), 'javascript: must never become a link');
    assert(section.includes('Emailed tip from neighbor') && !section.includes('href="Emailed'), 'non-URL sources are plain text');
    assert(!out.html.includes('secret-safehouse') && /Classified observation.{0,20}withheld/.test(section), 'Classified source must be withheld but counted');
    const b = JSON.parse(out.json);
    assert(b.sources_to_recheck.length === 3, 'bundle should list 3 sources, got ' + b.sources_to_recheck.length);
    assert(!out.json.includes('secret-safehouse'), 'Classified source leaked into the JSON bundle');
    await rv.lock();
  });

  await check('The hash chain checks out from the first record to the last', () => {
    const r = vault.verifyCase(caseId);
    assert(r.ok, r.problems.join('; '));
    assert(r.count === vault.getCase(caseId).history.length + vault.getCase(caseId).entities.length + vault.getCase(caseId).observations.length + 1 + 3);
    assert(vault.verifyAudit().ok);
  });

  let headBefore;
  await check('Closing (locking) the vault wipes keys and makes the vault unusable until unlocked', async () => {
    headBefore = vault.verifyCase(caseId).head_hash;
    await vault.lock();
    assert(vault.isLocked());
    assertThrows(() => vault.listCases(), /locked/);
  });

  // ------------------------------------------------------------------
  heading('What is actually on disk');
  const onDisk = new Uint8Array(fs.readFileSync(vaultFile));
  await check('None of the case\'s words or numbers appear anywhere in the saved file', () => {
    const asText = Buffer.from(onDisk).toString('latin1');
    ['Sunshine', 'Harbor', 'Maria', '8135550142', '813', 'Jane Doe', 'classifieds.example', 'Illicit', 'SQLite format', 'CREATE TABLE', 'observations', 'relic']
      .forEach(w => assert(!asText.toLowerCase().includes(w.toLowerCase()), '"' + w + '" found in the vault file'));
    const utf16 = Buffer.from(onDisk).toString('utf16le');
    assert(!utf16.includes('Sunshine'), 'found as UTF-16 text');
  });
  await check('The saved file is statistically indistinguishable from random bytes', () => {
    const counts = new Array(256).fill(0);
    onDisk.forEach(b => counts[b]++);
    const expected = onDisk.length / 256;
    const chi = counts.reduce((s, c) => s + (c - expected) * (c - expected) / expected, 0);
    // For truly random data, chi-square with 255 degrees of freedom is below ~330 with 99.9% probability.
    assert(chi < 330, 'byte distribution looks non-random (chi-square ' + chi.toFixed(1) + ')');
  });

  // ------------------------------------------------------------------
  heading('Reopening');
  await check('A wrong passphrase cannot open the vault', async () => {
    await assertRejects(() => V.open({ SQL, adapter: fileAdapter(vaultFile), pack, passphrase: 'not the passphrase', fileBytes: onDisk }), /Wrong passphrase/);
  });
  await check('Reopening with the passphrase restores every record, and they all decrypt and parse', async () => {
    vault = await V.open({ SQL, adapter: fileAdapter(vaultFile), pack, passphrase: PASS, fileBytes: onDisk, now: clock });
    const c = vault.getCase(caseId);
    assert(c.summary.title === 'Sunshine Spa — Harbor Blvd' && c.observations.length === 5 && c.entities.length === 4 && c.relationships.length === 1 && c.indicators.length === 3);
    assert(c.observations.some(o => o.content_text === 'Three residents observed living at business; blinds always drawn.'));
    assert(vault.findDuplicate(caseId, 'phone', '+18135550142').entity.record_id === phoneId);
  });
  await check('After reopening, the hash chain still validates end to end and ends at the same fingerprint', () => {
    const r = vault.verifyCase(caseId);
    assert(r.ok, r.problems.join('; '));
    assert(r.head_hash === headBefore);
  });

  // ------------------------------------------------------------------
  heading('Tamper detection');
  await check('Flipping one byte of the saved vault file makes it refuse to open', async () => {
    const bad = onDisk.slice(); bad[Math.floor(bad.length / 2)] ^= 0x01;
    await assertRejects(() => V.open({ SQL, adapter: fileAdapter(path.join(TMP, 'x.relic')), pack, passphrase: PASS, fileBytes: bad }), /damaged/);
  });
  await check('Flipping one byte of a stored record is caught by the history check', () => {
    const db = vault._unsafeDbForTests();
    db.exec('DROP TRIGGER observations_supersede_only'); // simulate an attacker bypassing the database's own guard
    const row = db.exec("SELECT record_id, payload FROM observations WHERE record_id = '" + obs2 + "'")[0].values[0];
    const p = row[1].slice(); p[40] ^= 0x01;
    db.run('UPDATE observations SET payload = ? WHERE record_id = ?', [p, obs2]);
    const r = vault.verifyCase(caseId);
    assert(!r.ok && r.problems.some(x => /could not be decrypted/.test(x)), r.problems.join('; '));
  });
  await check('A record decrypted, altered, and re-encrypted with the correct key is still caught (the hash chain no longer matches)', async () => {
    // Fresh copy of the vault, then an "insider" rewrites one fact properly encrypted.
    const v2 = await V.open({ SQL, adapter: fileAdapter(path.join(TMP, 'tamper.relic')), pack, passphrase: PASS, fileBytes: onDisk, now: clock });
    assert(v2.verifyCase(caseId).ok, 'copy should start intact');
    const db = v2._unsafeDbForTests();
    db.exec('DROP TRIGGER observations_supersede_only');
    // Recover the case key the same way the app does, decrypt, change the text, re-encrypt.
    const parts = rc.unpackVaultFile(onDisk);
    const vk = rc.unwrapKey(rc.deriveRootKey(PASS, parts.salt), parts.wrappedVaultKey, C.AD_VAULT_KEY);
    const wrapped = db.exec("SELECT wrapped_key FROM case_keys WHERE case_id = '" + caseId + "'")[0].values[0][0];
    const ck = rc.unwrapKey(vk, wrapped, 'relic/v1/case-key|' + caseId);
    const label = 'relic/v1/record|observations|' + obs2 + '|' + caseId;
    const payload = db.exec("SELECT payload FROM observations WHERE record_id = '" + obs2 + "'")[0].values[0][0];
    const body = rc.openJSON(ck, payload, label);
    body.content_text = 'Nothing unusual observed.';
    db.run('UPDATE observations SET payload = ? WHERE record_id = ?', [rc.sealJSON(ck, body, label), obs2]);
    const r = v2.verifyCase(caseId);
    assert(!r.ok && r.problems.some(x => /changed after it was written/.test(x)), r.problems.join('; '));
    await v2.lock();
  });
  await vault.lock();

  // ------------------------------------------------------------------
  heading('Connections across cases');
  await check('An identifier typed differently in another case is found as a cross-case match; unrelated cases are not', async () => {
    const xv = await V.create({ SQL, adapter: fileAdapter(path.join(TMP, 'cross.relic')), pack, passphrase: PASS, display_name: 'Maria' });
    const a = await xv.createCase({ title: 'Case A' }), b = await xv.createCase({ title: 'Case B' }), c = await xv.createCase({ title: 'Case C' });
    const aPhone = await xv.addEntity(a, { entity_type: 'phone', value: '(813) 555-0142' });
    const aBiz = await xv.addEntity(a, { entity_type: 'business', value: 'Sunshine Spa' });
    const aMinor = await xv.addEntity(a, { entity_type: 'person', value: 'Jane Doe (possible minor)', classified: true });
    await xv.addEntity(b, { entity_type: 'phone', value: '813.555.0142' });
    await xv.addEntity(b, { entity_type: 'business', value: 'Other Spa' });
    await xv.addEntity(b, { entity_type: 'person', value: 'jane doe (possible minor)', classified: true });
    await xv.addEntity(c, { entity_type: 'phone', value: '813-555-9999' });
    const m = xv.matchesElsewhere(a);
    assert(m[aPhone] && m[aPhone].length === 1 && m[aPhone][0].title === 'Case B', 'phone should match Case B');
    assert(!m[aBiz], 'different businesses must not match');
    assert(m[aMinor] && m[aMinor][0].sealed === true, 'Classified entries match by fingerprint');
    assert(Object.keys(xv.matchesElsewhere(c)).length === 0, 'Case C has no matches');
    const shared = xv.sharedIdentifiers();
    assert(shared.length === 2, 'two identifiers are shared, got ' + shared.length);
    const phone = shared.find(x => x.identifier_kind === 'phone');
    assert(phone.label === '+1 (813) 555-0142' && phone.cases.length === 2);
    const hidden = shared.find(x => x.identifier_kind === 'text');
    assert(hidden.label === null, 'a Classified-only identifier has no readable label');
    assert(!/jane/i.test(JSON.stringify(shared)) && !/jane/i.test(JSON.stringify(m)), 'Classified value leaked through matching');
    await xv.lock();
  });
  await check('The network map layout is the same every time, stays inside the frame, and keeps linked items closer', () => {
    const G = require('../src/core/graph.js');
    const nodes = Array.from({ length: 12 }, (_, i) => ({ id: 'n' + i }));
    const edges = [['n0', 'n1'], ['n1', 'n2'], ['n2', 'n0'], ['n3', 'n4'], ['n5', 'n0']].map(([from, to]) => ({ from, to }));
    const a = G.layout(nodes, edges, { width: 800, height: 520, pad: 40 }), b = G.layout(nodes, edges, { width: 800, height: 520, pad: 40 });
    assert(JSON.stringify(a) === JSON.stringify(b), 'layout must be deterministic');
    const pts = Object.values(a);
    assert(pts.length === 12 && pts.every(p => isFinite(p.x) && isFinite(p.y) && p.x >= 40 && p.x <= 760 && p.y >= 40 && p.y <= 480), 'points out of bounds');
    const d = (x, y) => Math.hypot(a[x].x - a[y].x, a[x].y - a[y].y);
    assert(d('n0', 'n1') < d('n0', 'n9'), 'linked items should sit closer than unlinked ones');
    const big = Array.from({ length: 100 }, (_, i) => ({ id: 'b' + i }));
    const capped = G.cap(big, [{ from: 'b99', to: 'b98' }], 60);
    assert(capped.nodes.length === 60 && capped.hidden === 40 && capped.nodes.some(n => n.id === 'b99'), 'cap should keep the most-connected items');
    assert(Object.keys(G.layout([], [])).length === 0 && G.layout([{ id: 'x' }], []).x.x === 400, 'empty and single-node graphs');
  });
  await check('A vault made before this update gains the cross-case index automatically when opened', async () => {
    const file = path.join(TMP, 'upgrade.relic');
    const uv = await V.create({ SQL, adapter: fileAdapter(file), pack, passphrase: PASS, display_name: 'Maria' });
    const db = uv._unsafeDbForTests();
    db.exec('DROP INDEX idx_entities_derivative_hash; PRAGMA user_version = 1;'); // simulate a v0.2.0 vault
    await uv.updateSettings({ display_name: 'Maria' });
    await uv.lock();
    const ov = await V.open({ SQL, adapter: fileAdapter(file), pack, passphrase: PASS, fileBytes: new Uint8Array(fs.readFileSync(file)) });
    const odb = ov._unsafeDbForTests();
    assert(odb.exec('PRAGMA user_version')[0].values[0][0] === 3, 'schema should be at the latest version (3)');
    assert(odb.exec("SELECT name FROM sqlite_master WHERE name = 'idx_entities_derivative_hash'").length === 1, 'index missing after upgrade');
    await ov.lock();
  });

  // ------------------------------------------------------------------
  heading('Saving to a file that goes away (USB stick unplugged)');
  await check('If a save fails, nothing is lost: the change stays open, the problem is reported, and "Save now" recovers', async () => {
    const usbFile = path.join(TMP, 'usb.relic');
    let unplugged = false;
    const usb = {
      kind: 'file', label: 'usb.relic',
      save: async (bytes) => { if (unplugged) { const e = new Error('Couldn\'t save to usb.relic. Is the USB stick still connected?'); throw e; } fs.writeFileSync(usbFile, bytes); }
    };
    const v = await V.create({ SQL, adapter: usb, pack, passphrase: PASS, display_name: 'Maria' });
    const states = [];
    v.onSaveState(s => states.push(s.error));
    const cid = await v.createCase({ title: 'USB case' });
    unplugged = true;
    const ent = await v.addEntity(cid, { entity_type: 'business', value: 'Unplugged Spa' }); // must NOT throw
    await v.addObservation(cid, { entity_id: ent, source_type: 'tip', source_url_or_location: 'call', content_text: 'Logged while unplugged' });
    assert(v.saveState().error && /USB stick/.test(v.saveState().error), 'save error should be reported');
    assert(v.getCase(cid).observations.length === 1, 'the change must still be in memory');
    await assertRejects(() => v.saveNow(), /USB stick/);
    unplugged = false;
    await v.saveNow();
    assert(v.saveState().error === null && states[states.length - 1] === null, 'error should clear after a good save');
    await v.lock();
    const back = await V.open({ SQL, adapter: usb, pack, passphrase: PASS, fileBytes: new Uint8Array(fs.readFileSync(usbFile)) });
    assert(back.getCase(cid).observations[0].content_text === 'Logged while unplugged', 'reopened file should contain the change');
    await back.lock();
  });
  await check('Locking still works even when the last save failed', async () => {
    const v = await V.create({ SQL, adapter: { kind: 'file', label: 'x', save: async () => { throw new Error('gone'); } }, pack, passphrase: PASS, display_name: 'M' });
    await v.lock();
    assert(v.isLocked());
  });
  await check('The app version in the code matches package.json', () => {
    assert(C.APP_VERSION === require('../package.json').version, C.APP_VERSION + ' vs ' + require('../package.json').version);
  });

  await require('./darkroom.test.js')({ SQL, V, rc, C, pack, PASS });

  // ------------------------------------------------------------------
  heading('Release packaging');
  const release = require('../tools/release.js');
  const { listZip } = require('../tools/zip.js');
  const { verify } = require('../tools/verify-release.js');
  const relDir = path.join(TMP, 'release');
  const keyDir = path.join(TMP, 'key');
  let rel;
  await check('Building the release twice gives byte-identical zips (anyone can rebuild and compare)', () => {
    const a = release.build({ outDir: path.join(relDir, 'a'), keyPath: null });
    const b = release.build({ outDir: path.join(relDir, 'b'), keyPath: null });
    assert(a.sha === b.sha, a.sha + ' vs ' + b.sha);
    rel = a;
  });
  await check('The release zip has the app, docs and START-HERE page, and no tests, tools or vault files', () => {
    const names = listZip(fs.readFileSync(rel.zipPath));
    const base = 'relic-' + rel.version + '/';
    ['START-HERE.html', 'src/index.html', 'vendor/sodium.js', 'packs/counter-trafficking/pack.js', 'docs/PRIVACY.md', 'site/getting-started.html', 'LICENSE']
      .forEach(f => assert(names.includes(base + f), 'missing ' + f));
    assert(!names.some(n => /\/(tests|tools|\.github)\/|\.relic$|\/\.|package\.json$/.test(n)), 'developer or private file in zip');
  });
  await check('If RELEASE-KEY.pub is present, it matches the fingerprint published in the README and on the website', () => {
    const pubFile = path.join(ROOT, 'RELEASE-KEY.pub');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const site = fs.readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8');
    const m = readme.match(/## Release signing key[\s\S]*?```\n([0-9A-F ]{79})\n```/);
    assert(m, 'README has no published fingerprint');
    assert(site.includes(m[1]), 'website fingerprint differs from README');
    if (!fs.existsSync(pubFile)) { process.stdout.write('        (RELEASE-KEY.pub not in this copy yet; fingerprint text checked only)\n'); return; }
    const fp = require('../tools/release-keygen.js').fingerprint(fs.readFileSync(pubFile));
    assert(fp === m[1], 'RELEASE-KEY.pub fingerprint ' + fp + ' does not match the published one');
  });
  await check('A signed release verifies, and a tampered zip or a signature from the wrong key is rejected', () => {
    fs.mkdirSync(keyDir, { recursive: true });
    const crypto = require('crypto');
    const mk = () => { const k = crypto.generateKeyPairSync('ed25519'); return { priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }), pub: k.publicKey.export({ type: 'spki', format: 'pem' }) }; };
    const mine = mk(), other = mk();
    fs.writeFileSync(path.join(keyDir, 'k.pem'), mine.priv); fs.writeFileSync(path.join(keyDir, 'k.pub'), mine.pub); fs.writeFileSync(path.join(keyDir, 'o.pub'), other.pub);
    const out = path.join(relDir, 'signed');
    const r = release.build({ outDir: out, keyPath: path.join(keyDir, 'k.pem'), pubPath: path.join(keyDir, 'k.pub') });
    assert(r.signed);
    let v = verify(r.zipPath, { pub: path.join(keyDir, 'k.pub') });
    assert(v.checksum && v.signature === 'valid', JSON.stringify(v));
    v = verify(r.zipPath, { pub: path.join(keyDir, 'o.pub') });
    assert(v.signature === 'INVALID', 'wrong key accepted');
    const z = fs.readFileSync(r.zipPath); z[1000] ^= 1; fs.writeFileSync(r.zipPath, z);
    v = verify(r.zipPath, { pub: path.join(keyDir, 'k.pub') });
    assert(!v.checksum, 'tampered zip accepted');
    assertThrows(() => release.build({ outDir: out, keyPath: path.join(keyDir, 'k.pem'), pubPath: path.join(keyDir, 'o.pub') }), /does not match/);
  });

  // ------------------------------------------------------------------
  heading('Offline and privacy rules (hardening scan)');
  const report = hardening.scan(ROOT);
  for (const item of report) {
    await check(item.rule, () => { assert(item.findings.length === 0, item.findings.slice(0, 5).join('\n        ')); });
  }
  await require('./hardening.test.js')(TMP);

  const ok = summary();
  process.exit(ok ? 0 : 1);
})().catch(e => { process.stdout.write('\nTEST RUN CRASHED: ' + (e && e.stack || e) + '\n'); process.exit(1); });
