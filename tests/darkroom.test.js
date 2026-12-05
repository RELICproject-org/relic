// Photos from DARKROOM: the "Send to RELIC" bundle importer (docs/INTEROP.md §6, §7 and §10).
'use strict';
const zlib = require('zlib');
const { heading, check, assert, assertRejects } = require('./harness');
const { makeZip } = require('../tools/zip.js');
const B = require('../src/core/bundle.js');

// A small but well-formed JPEG layout carrying the metadata DARKROOM must never pass on:
// EXIF with GPS, XMP, a comment. (The importer works on the file structure, not the pixels.)
function seg(marker, payload) { const b = Buffer.from(payload); return Buffer.concat([Buffer.from([0xFF, marker, (b.length + 2) >> 8, (b.length + 2) & 255]), b]); }
function jpeg(seed) {
  return new Uint8Array(Buffer.concat([
    Buffer.from([0xFF, 0xD8]),
    seg(0xE0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'binary')),
    seg(0xE1, 'Exif\0\0GPSLatitude 27.9506 GPSLongitude -82.4572 Model PixelSeven'),
    seg(0xE1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>secret-location</x:xmpmeta>'),
    seg(0xFE, 'comment: home of the photographer'),
    seg(0xE2, 'ICC_PROFILE\0\x01\x01profile-bytes'),
    seg(0xDB, Buffer.alloc(65, 1)),
    seg(0xDA, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from('picture-data-' + seed + '-' + 'x'.repeat(200)),
    Buffer.from([0xFF, 0xD9])
  ]));
}
function sha(b) { return require('crypto').createHash('sha256').update(b).digest('hex'); }

// Builds a relic-bundle v1 zip like DARKROOM's "Send to RELIC". items: [{ id, bytes, ...overrides }]
function bundleZip(caseId, items, opts) { return new Uint8Array(makeZip(bundleFiles(caseId, items, opts))); }
function bundleFiles(caseId, items, opts) {
  opts = opts || {};
  const files = [], list = items.map(it => {
    const file = 'files/' + it.id + (it.kind === 'video' ? '-poster' : '') + '.jpg';
    files.push({ name: (opts.folder || '') + file, data: Buffer.from(it.bytes) });
    return Object.assign({ darkroom_asset_id: it.id, kind: 'image', file, sha256: sha(it.bytes), caption: 'Front door ' + it.id,
      captured_at: '2026-11-06T21:40:00Z', contributor: null, operative_redaction: false, sensitivity: 'normal', produced: false }, it.over || {}, it.kind ? { kind: it.kind } : {});
  });
  const json = { format: 'relic-bundle', format_version: 1, source: 'darkroom', created_at: '2026-11-07T22:10:00Z',
    relic_case_id: opts.caseId || caseId, case_label: 'TWMG-2026-014', items: list };
  files.push({ name: (opts.folder || '') + 'relic-bundle.json', data: Buffer.from(JSON.stringify(json, null, 2)) });
  return files;
}
// The same entries, deflate-compressed (what "Compress" on a Mac or Windows produces).
function deflatedZip(entries) {
  const parts = [], central = []; let off = 0;
  entries.forEach(e => {
    const data = zlib.deflateRawSync(e.data), name = Buffer.from(e.name), crc = require('../tools/zip.js').crc32(e.data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(e.data.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(e.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, name, data); central.push(c, name); off += 30 + name.length + data.length;
  });
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat(parts.concat([cd, end])));
}

module.exports = async function (env) {
  const { SQL, V, rc, C, pack, PASS } = env;
  // What the app does on open: passphrase -> vault key -> the file's parts.
  const split = (file) => {
    const p = rc.unpackVaultFile(file), vk = rc.unwrapKey(rc.deriveRootKey(PASS, p.salt), p.wrappedVaultKey, C.AD_VAULT_KEY);
    return Object.assign({ vk }, p, rc.splitVaultFile(vk, p.rest));
  };
  heading('Photos from DARKROOM (Send to RELIC bundles)');

  let saved = null;
  const adapter = { kind: 'file', label: 'photos.relic', save: async (b) => { saved = b; } };
  const v = await V.create({ SQL, adapter, pack, passphrase: PASS, display_name: 'Maria' });
  const cid = await v.createCase({ title: 'Photo case' });
  const ent = await v.addEntity(cid, { entity_type: 'business', value: 'Lotus Spa' });
  const door = jpeg('door'), victim = jpeg('victim'), poster = jpeg('poster');
  const zip = bundleZip(cid, [
    { id: 'asset-door', bytes: door, over: { operative_redaction: true } },
    { id: 'asset-victim', bytes: victim, over: { sensitivity: 'classified', caption: 'Person at the window, possibly a minor' } },
    { id: 'asset-video', bytes: poster, kind: 'video', over: { caption: '' } }
  ]);

  await check('A bundle is checked (format, case ID, every sha256) and imported as observations with photos', async () => {
    const b = await B.read(zip, cid);
    assert(b.items.length === 3 && b.case_label === 'TWMG-2026-014');
    const p = v.previewBundle(cid, b);
    assert(p.added === 3 && p.updated === 0 && p.classified === 1, JSON.stringify(p));
    const r = await v.importBundle(cid, b, { entity_id: ent, source_type: 'field_note' });
    assert(r.added === 3, JSON.stringify(r));
    const obs = v.getCase(cid).observations.filter(o => o.attachment_ref);
    assert(obs.length === 3, 'three observations with photos');
    const d = obs.find(o => o.attachment.darkroom_asset_id === 'asset-door');
    assert(d.content_text === 'Front door asset-door' && d.source_url_or_location === 'DARKROOM TWMG-2026-014' && d.source_type === 'field_note');
    assert(d.attachment.operative_redaction === true && d.attachment.media_captured_at === Date.parse('2026-11-06T21:40:00Z'));
    const vid = obs.find(o => o.attachment.darkroom_asset_id === 'asset-video');
    assert(vid.attachment.kind === 'video_frame' && /video itself stays in DARKROOM/.test(vid.content_text), 'an empty caption gets a plain description');
    assert(v.verifyCase(cid).ok, v.verifyCase(cid).problems.join('; '));
  });

  await check('Location (EXIF/GPS), XMP and comments are removed from imported photos; the picture itself is kept', async () => {
    const c = v.getCase(cid), d = c.observations.find(o => o.attachment && o.attachment.darkroom_asset_id === 'asset-door');
    const a = v.attachment(cid, d.record_id), text = Buffer.from(a.bytes).toString('latin1');
    assert(B.hasMetadata(door) && !B.hasMetadata(a.bytes), 'EXIF should be gone');
    ['GPSLatitude', 'PixelSeven', 'secret-location', 'photographer'].forEach(w => assert(!text.includes(w), w + ' survived'));
    assert(text.includes('picture-data-door') && text.includes('ICC_PROFILE') && text.includes('JFIF'), 'picture data and color profile must be kept');
    assert(a.bytes[0] === 0xFF && a.bytes[1] === 0xD8 && a.bytes[a.bytes.length - 2] === 0xFF && a.bytes[a.bytes.length - 1] === 0xD9);
  });

  await check('Photos are stored outside the database, each encrypted under its own key', async () => {
    const parts = split(saved);
    assert(parts.blobs.size === 3, 'three photo sections in the vault file, got ' + parts.blobs.size);
    const all = Buffer.from(saved).toString('latin1');
    ['picture-data', 'asset-door', 'JFIF', 'RELIC', 'relic', ...parts.blobs.keys()].forEach(w => assert(!all.includes(w), '"' + w + '" readable in the vault file'));
    const counts = new Array(256).fill(0); saved.forEach(b => counts[b]++);
    const exp = saved.length / 256, chi = counts.reduce((t, c) => t + (c - exp) * (c - exp) / exp, 0);
    assert(chi < 330, 'the vault file with photos should still look like random bytes (chi-square ' + chi.toFixed(1) + ')');
    const db = v._unsafeDbForTests();
    const rows = db.exec('SELECT attachment_id, length(wrapped_key) FROM attachments')[0].values;
    assert(rows.length === 3, 'three key rows');
    const dbBytes = Buffer.from(db.export()).toString('latin1');
    db.exec('PRAGMA foreign_keys = ON');
    assert(!dbBytes.includes('picture-data'), 'photo bytes must not be inside the database');
  });

  await check('Classified photos stay hidden until the logged unlock, and opening one is logged', async () => {
    const c = v.getCase(cid), o = c.observations.find(x => x.attachment && x.attachment.darkroom_asset_id === 'asset-victim');
    assert(o.sealed && !o.content_text && !('caption' in o), 'caption must be sealed');
    let threw = false; try { v.attachment(cid, o.record_id); } catch (e) { threw = /locked/i.test(e.message); }
    assert(threw, 'opening a Classified photo while locked must fail');
    await v.unlockClassified(PASS);
    const a = v.attachment(cid, o.record_id);
    assert(Buffer.from(a.bytes).toString('latin1').includes('picture-data-victim') && a.classified);
    assert(v.auditLog().some(e => e.event === 'classified_viewed' && /^attachments\//.test(e.details.record)), 'view must be logged');
    v.lockClassified();
  });

  await check('Classified photos are never in tip exports, even with "include photos" ticked', async () => {
    await v.unlockClassified(PASS);
    const out = await v.exportTip(cid, { include_photos: true });
    v.lockClassified();
    const imgs = out.html.match(/<img src="data:image\/jpeg;base64,[^"]+"/g) || [];
    assert(imgs.length === 2, 'two non-Classified photos expected, got ' + imgs.length);
    const html = out.html;
    const victimB64 = Buffer.from(B.stripJpeg(victim)).toString('base64');
    assert(!html.includes(victimB64.slice(0, 200)), 'Classified photo leaked into the tip');
    assert(!html.includes('possibly a minor') && !out.json.includes('possibly a minor') && !out.json.includes('asset-victim'), 'Classified caption or ID leaked');
    assert(/img-src data:/.test(html) && !/<script/i.test(html));
    const plain = await v.exportTip(cid, {});
    assert(!/<img/.test(plain.html) && !/img-src/.test(plain.html), 'no photos unless asked');
  });

  await check('A changed sha256 rejects the whole bundle; nothing is imported', async () => {
    const z = bundleZip(cid, [{ id: 'a1', bytes: jpeg('a1') }, { id: 'a2', bytes: jpeg('a2') }]);
    const bad = Buffer.from(z), at = bad.indexOf('picture-data-a2'); bad[at] ^= 1;
    const before = v.getCase(cid).observations.length;
    const e = await assertRejects(() => B.read(new Uint8Array(bad), cid), /failed its checks/);
    assert(e.problems.some(p => /sha256 doesn't match/.test(p)), e.problems.join('; '));
    assert(v.getCase(cid).observations.length === before);
  });

  await check('A bundle for another case, or a file that isn\'t a JPEG, is rejected', async () => {
    const other = 'deadbeef-0000-4000-8000-000000000000';
    await assertRejects(() => B.read(bundleZip(cid, [{ id: 'x', bytes: jpeg('x') }], { caseId: other }), cid), /different RELIC case/);
    const html = new Uint8Array(Buffer.from('<html><script>alert(1)</script></html>'));
    const e = await assertRejects(() => B.read(bundleZip(cid, [{ id: 'h', bytes: html }]), cid), /failed its checks/);
    assert(e.problems.some(p => /not a JPEG/.test(p)), e.problems.join('; '));
    await assertRejects(() => B.read(new Uint8Array(Buffer.from('not a zip at all, just text padding padding')), cid), /zip/);
    const traversal = bundleZip(cid, [{ id: 't', bytes: jpeg('t'), over: { file: '../../etc/passwd.jpg' } }]);
    await assertRejects(() => B.read(traversal, cid), /failed its checks/);
  });

  await check('Re-sending the same DARKROOM item supersedes its observation; the old one stays in the history', async () => {
    const again = await B.read(bundleZip(cid, [{ id: 'asset-door', bytes: door, over: { operative_redaction: true } }]), cid);
    assert(v.previewBundle(cid, again).unchanged === 1, 'identical re-send is unchanged');
    const r0 = await v.importBundle(cid, again, {});
    assert(r0.added === 0 && r0.updated === 0 && r0.records.length === 0);
    const edited = jpeg('door-blurred-again');
    const upd = await B.read(bundleZip(cid, [{ id: 'asset-door', bytes: edited, over: { caption: 'Front door (teammate blurred)', operative_redaction: true } }]), cid);
    const r = await v.importBundle(cid, upd, {}); // no entity needed: it stays on the same one
    assert(r.updated === 1 && r.added === 0, JSON.stringify(r));
    const all = v.getCase(cid).observations.filter(o => o.attachment && o.attachment.darkroom_asset_id === 'asset-door');
    assert(all.length === 2, 'both versions kept');
    const cur = all.find(o => !o.superseded_by), old = all.find(o => o.superseded_by);
    assert(old.superseded_by === cur.record_id && cur.supersedes === old.record_id && cur.entity_id === ent);
    assert(Buffer.from(v.attachment(cid, cur.record_id).bytes).toString('latin1').includes('door-blurred-again'));
    assert(Buffer.from(v.attachment(cid, old.record_id).bytes).toString('latin1').includes('picture-data-door-'), 'old photo still opens');
    assert(v.verifyCase(cid).ok, v.verifyCase(cid).problems.join('; '));
  });

  await check('Correcting a photo entry keeps its photo; its Classified setting can only change in DARKROOM', async () => {
    const cur = v.getCase(cid).observations.find(o => o.attachment && o.attachment.darkroom_asset_id === 'asset-door' && !o.superseded_by);
    const id = await v.addObservation(cid, { entity_id: cur.entity_id, source_type: 'field_note', source_url_or_location: cur.source_url_or_location, content_text: 'Front door, side entrance', supersedes: cur.record_id });
    assert(Buffer.from(v.attachment(cid, id).bytes).toString('latin1').includes('door-blurred-again'), 'photo kept');
    let threw = false;
    try { v.addObservation(cid, { entity_id: cur.entity_id, source_type: 'field_note', source_url_or_location: 'x', content_text: 'y', supersedes: id, classified: true }); }
    catch (e) { threw = /change it in DARKROOM/.test(e.message); }
    assert(threw, 'switching a photo entry to Classified must be refused');
    assert(v.verifyCase(cid).ok, v.verifyCase(cid).problems.join('; '));
  });

  await check('New photos need an entity to be about', async () => {
    const b = await B.read(bundleZip(cid, [{ id: 'asset-new', bytes: jpeg('new') }]), cid);
    let threw = false; try { v.importBundle(cid, b, {}); } catch (e) { threw = /Choose what these photos are about/.test(e.message); }
    assert(threw);
  });

  await check('A re-zipped (compressed) bundle inside a folder also imports', async () => {
    const z = deflatedZip(bundleFiles(cid, [{ id: 'asset-zipped', bytes: jpeg('zipped') }], { folder: 'relic-bundle-20261107/' }));
    const b = await B.read(z, cid);
    assert(b.items.length === 1 && b.items[0].darkroom_asset_id === 'asset-zipped');
  });

  await check('Photos survive reopening the vault file and the encrypted backup', async () => {
    const backup = await v.backupFile();
    await v.lock();
    for (const bytes of [saved, backup]) {
      const back = await V.open({ SQL, adapter: { save: async () => {} }, pack, passphrase: PASS, fileBytes: bytes });
      const o = back.getCase(cid).observations.find(x => x.attachment && x.attachment.darkroom_asset_id === 'asset-door' && !x.superseded_by);
      assert(Buffer.from(back.attachment(cid, o.record_id).bytes).toString('latin1').includes('door-blurred-again'));
      assert(back.verifyCase(cid).ok, back.verifyCase(cid).problems.join('; '));
      await back.lock();
    }
  });

  await check('A missing or swapped photo is caught by the history check and on opening', async () => {
    const parts = split(saved), repack = (blobs) => rc.packVaultFile(parts.salt, parts.wrappedVaultKey, parts.sealedDb, blobs, parts.vk);
    const ids = [...parts.blobs.keys()];
    const missing = new Map(parts.blobs); missing.delete(ids[0]);
    const v1 = await V.open({ SQL, adapter: { save: async () => {} }, pack, passphrase: PASS, fileBytes: repack(missing) });
    const r1 = v1.verifyCase(cid);
    assert(!r1.ok && r1.problems.some(p => /missing from the vault file/.test(p)), r1.problems.join('; '));
    await v1.lock();
    // Swap two photos' encrypted sections: each is bound to its own ID, so neither opens.
    const swapped = new Map(parts.blobs); const a = swapped.get(ids[0]), b = swapped.get(ids[2]);
    swapped.set(ids[0], b); swapped.set(ids[2], a);
    const v2 = await V.open({ SQL, adapter: { save: async () => {} }, pack, passphrase: PASS, fileBytes: repack(swapped) });
    const o = v2.getCase(cid).observations.find(x => x.attachment_ref === ids[0]);
    let msg = ''; try { await v2.unlockClassified(PASS); v2.attachment(cid, o.record_id); } catch (e) { msg = e.message; }
    assert(/integrity check|doesn't match/.test(msg), 'swapped photo must not open: ' + msg);
    await v2.lock();
  });

  await check('In browser storage, photos are separate entries and a save writes only the database plus new photos', async () => {
    const store = { head: null, blobs: new Map(), writes: 0 };
    const browserLike = {
      kind: 'browser', label: 'this browser',
      saveParts: async (head, blobs) => { store.head = head; blobs.forEach((b, id) => { if (!store.blobs.has(id)) { store.blobs.set(id, b.slice()); store.writes++; } }); }
    };
    const bv = await V.create({ SQL, adapter: browserLike, pack, passphrase: PASS, display_name: 'M' });
    const c2 = await bv.createCase({ title: 'Browser photos' });
    const e2 = await bv.addEntity(c2, { entity_type: 'business', value: 'Spa' });
    await bv.importBundle(c2, await B.read(bundleZip(c2, [{ id: 'p1', bytes: jpeg('p1') }, { id: 'p2', bytes: jpeg('p2') }]), c2), { entity_id: e2 });
    assert(store.blobs.size === 2 && store.writes === 2);
    assert(split(store.head).blobs.size === 0, 'the database entry must not carry photos');
    await bv.addObservation(c2, { entity_id: e2, source_type: 'tip', source_url_or_location: 'x', content_text: 'later fact' });
    assert(store.writes === 2, 'an ordinary save must not rewrite photos');
    await bv.lock();
    const back = await V.open({ SQL, adapter: browserLike, pack, passphrase: PASS, fileBytes: store.head, blobs: store.blobs });
    const o = back.getCase(c2).observations.find(x => x.attachment_ref);
    assert(back.attachment(c2, o.record_id).bytes.length > 0 && back.verifyCase(c2).ok);
    await back.lock();
  });

  await check('Vaults without photos keep the original file layout (older RELIC versions can still open them)', async () => {
    let f = null;
    const pv = await V.create({ SQL, adapter: { save: async (b) => { f = b; } }, pack, passphrase: PASS, display_name: 'M' });
    await pv.createCase({ title: 'No photos' });
    await pv.lock();
    const p = split(f);
    assert(p.blobs.size === 0 && p.sealedDb.length === p.rest.length, 'the whole rest of the file is the database, as before');
  });
};
