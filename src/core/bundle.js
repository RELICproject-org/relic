// Reading a "Send to RELIC" bundle from DARKROOM (relic-bundle v1, docs/INTEROP.md §6 and §7).
// Everything is checked before anything is imported: the format, the case ID, every file's sha256.
// One problem rejects the whole bundle, so a half-imported bundle can't happen.
// Photos must be JPEGs. Location (EXIF/GPS), XMP and comment sections are removed again on import,
// even though DARKROOM already strips them, so a hand-made bundle can't carry them in.
// No UI code here: the same file runs in the browser and in the Node test.
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = root.RELIC || {};
  var rc = isNode ? require('./crypto.js') : R.crypto;
  var C = isNode ? require('./constants.js') : R.C;

  var MAX_ITEMS = 500, MAX_JSON = 2 * 1024 * 1024, MAX_TOTAL = 1024 * 1024 * 1024;
  var ID = /^[A-Za-z0-9_-]{1,64}$/, FILE = /^files\/[A-Za-z0-9_.-]{1,120}\.jpg$/, HEX64 = /^[0-9a-f]{64}$/;
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  function BundleError(msg, problems) { var e = new Error(msg); e.name = 'BundleError'; e.problems = problems || []; return e; }

  // ---------- zip (read only). Supports what DARKROOM writes (stored) and what operating systems
  // write when someone re-zips the folder (deflate). No zip64, no encrypted zips. ----------
  function u16(b, i) { return b[i] | (b[i + 1] << 8); }
  function u32(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + b[i + 3] * 16777216; }

  function readZip(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 22) throw BundleError('This isn\'t a zip file.');
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) { eocd = i; break; }
    }
    if (eocd < 0) throw BundleError('This isn\'t a zip file, or it is damaged.');
    var count = u16(bytes, eocd + 10), cdOff = u32(bytes, eocd + 16);
    if (count === 0xffff || cdOff === 0xffffffff) throw BundleError('This zip is too large to import (zip64 isn\'t supported). Send fewer items per bundle.');
    var entries = {}, p = cdOff, total = 0;
    for (var n = 0; n < count; n++) {
      if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw BundleError('This zip file is damaged.');
      var flags = u16(bytes, p + 8), method = u16(bytes, p + 10), csize = u32(bytes, p + 20), usize = u32(bytes, p + 24);
      var nlen = u16(bytes, p + 28), xlen = u16(bytes, p + 30), clen = u16(bytes, p + 32), lho = u32(bytes, p + 42);
      var name = rc.fromUtf8(bytes.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (/\/$/.test(name) || /(^|\/)__MACOSX\//.test(name) || /(^|\/)\._/.test(name) || /(^|\/)\.DS_Store$/.test(name)) continue;
      if (flags & 1) throw BundleError('This zip is password-protected. Import the bundle exactly as DARKROOM made it.');
      if (method !== 0 && method !== 8) throw BundleError('This zip uses a compression RELIC can\'t read. Import the bundle exactly as DARKROOM made it.');
      total += usize;
      if (total > MAX_TOTAL) throw BundleError('This bundle is over 1 GB. Send fewer items per bundle.');
      if (lho + 30 > bytes.length || u32(bytes, lho) !== 0x04034b50) throw BundleError('This zip file is damaged.');
      var start = lho + 30 + u16(bytes, lho + 26) + u16(bytes, lho + 28);
      if (start + csize > bytes.length) throw BundleError('This zip file is damaged (it ends early).');
      entries[name] = { method: method, csize: csize, usize: usize, start: start };
    }
    return {
      names: Object.keys(entries),
      has: function (name) { return Object.prototype.hasOwnProperty.call(entries, name); },
      read: function (name, limit) {
        var e = entries[name];
        if (e.usize > limit) return Promise.reject(BundleError(name + ' is too large (' + Math.round(e.usize / 1048576) + ' MB).'));
        var raw = bytes.subarray(e.start, e.start + e.csize);
        if (e.method === 0) return Promise.resolve(raw.slice());
        return inflate(raw).then(function (out) {
          if (out.length !== e.usize) throw BundleError(name + ' is damaged inside the zip.');
          return out;
        });
      }
    };
  }
  function inflate(raw) {
    if (typeof DecompressionStream !== 'function' || typeof Response !== 'function') {
      return Promise.reject(BundleError('This browser can\'t unpack compressed zips. Import the bundle exactly as DARKROOM made it.'));
    }
    var ds;
    try { ds = new DecompressionStream('deflate-raw'); } catch (e) {
      return Promise.reject(BundleError('This browser can\'t unpack compressed zips. Import the bundle exactly as DARKROOM made it.'));
    }
    return new Response(new Blob([raw]).stream().pipeThrough(ds)).arrayBuffer()
      .then(function (ab) { return new Uint8Array(ab); }, function () { throw BundleError('A file inside the zip is damaged.'); });
  }

  // ---------- JPEG: keep the picture, drop metadata ----------
  // Removes APP1 (EXIF, GPS, XMP), APP3-APP13 and APP15 (maker notes, Photoshop/IPTC) and comments.
  // Keeps APP0 (JFIF), APP2 only when it is a color profile, and APP14 "Adobe" (needed to show
  // some JPEGs' colors correctly). Throws if the bytes aren't a JPEG.
  function stripJpeg(b) {
    if (b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) throw BundleError('not a JPEG');
    var out = [b.subarray(0, 2)], i = 2;
    while (i < b.length) {
      if (b[i] !== 0xFF) throw BundleError('a damaged JPEG');
      var marker = b[i + 1];
      if (marker === 0xFF) { i++; continue; }                       // fill byte
      if (marker === 0xD9 || (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
      if (i + 4 > b.length) throw BundleError('a damaged JPEG');
      var len = (b[i + 2] << 8) | b[i + 3], end = i + 2 + len;
      if (len < 2 || end > b.length) throw BundleError('a damaged JPEG');
      var keep = true;
      if (marker === 0xFE) keep = false;                             // comment
      else if (marker >= 0xE0 && marker <= 0xEF) {
        var tag = rc.fromUtf8(b.subarray(i + 4, Math.min(end, i + 4 + 11)));
        keep = marker === 0xE0 || (marker === 0xE2 && tag.indexOf('ICC_PROFILE') === 0) || (marker === 0xEE && tag.indexOf('Adobe') === 0);
      }
      if (keep) out.push(b.subarray(i, end));
      i = end;
      if (marker === 0xDA) { out.push(b.subarray(i)); break; }       // start of scan: the rest is picture data
    }
    return rc.concat(out);
  }
  // For tests and the safety check: does this JPEG still carry EXIF/XMP?
  function hasMetadata(b) {
    var i = 2;
    while (i + 4 <= b.length && b[i] === 0xFF) {
      var m = b[i + 1]; if (m === 0xDA) return false;
      if (m === 0xE1 || m === 0xFE) return true;
      i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
    return false;
  }

  function isoTime(s) {
    if (s === null || s === undefined || s === '') return null;
    var t = Date.parse(s);
    return typeof s === 'string' && isFinite(t) ? t : undefined;
  }

  // Reads and checks a bundle. caseId: the RELIC case it is being imported into.
  // Resolves { created_at, case_label, items: [{ darkroom_asset_id, kind, caption, captured_at (ms|null),
  //   operative_redaction, sensitivity, produced, bytes (metadata-free JPEG), sha256 (of bytes), bundle_sha256 }] }.
  function read(zipBytes, caseId) {
    var zip;
    try { zip = readZip(zipBytes); } catch (e) { return Promise.reject(e); }
    // The JSON may sit at the top of the zip or inside one folder (when someone re-zipped the folder).
    var jsonName = zip.names.filter(function (n) { return /(^|\/)relic-bundle\.json$/.test(n); })
      .sort(function (a, b) { return a.split('/').length - b.split('/').length; })[0];
    if (!jsonName) return Promise.reject(BundleError('This zip has no relic-bundle.json, so it isn\'t a DARKROOM "Send to RELIC" bundle.'));
    var prefix = jsonName.slice(0, jsonName.length - 'relic-bundle.json'.length);
    return zip.read(jsonName, MAX_JSON).then(function (jb) {
      var meta;
      try { meta = JSON.parse(rc.fromUtf8(jb)); } catch (e) { throw BundleError('relic-bundle.json can\'t be read.'); }
      if (!meta || meta.format !== 'relic-bundle') throw BundleError('This isn\'t a relic-bundle file.');
      if (meta.format_version !== 1) throw BundleError('This bundle is format version ' + meta.format_version + '. This version of RELIC reads version 1; update RELIC.');
      if (typeof meta.relic_case_id !== 'string' || !UUID.test(meta.relic_case_id.toLowerCase())) throw BundleError('This bundle has no valid RELIC case ID. In DARKROOM, paste the case ID from RELIC\'s "Copy case ID" button.');
      if (meta.relic_case_id.toLowerCase() !== String(caseId).toLowerCase()) {
        throw BundleError('This bundle is for a different RELIC case (' + meta.relic_case_id + '). Open that case and import it there.');
      }
      if (!Array.isArray(meta.items) || !meta.items.length) throw BundleError('This bundle has no items.');
      if (meta.items.length > MAX_ITEMS) throw BundleError('This bundle has more than ' + MAX_ITEMS + ' items. Send fewer at a time.');
      var problems = [], seen = {};
      meta.items.forEach(function (it, i) {
        var where = 'Item ' + (i + 1) + ': ';
        if (!it || typeof it !== 'object') { problems.push(where + 'not readable.'); return; }
        if (typeof it.darkroom_asset_id !== 'string' || !ID.test(it.darkroom_asset_id)) problems.push(where + 'missing or invalid darkroom_asset_id.');
        else if (seen[it.darkroom_asset_id]) problems.push(where + 'appears twice.');
        else seen[it.darkroom_asset_id] = true;
        if (it.kind !== 'image' && it.kind !== 'video') problems.push(where + 'kind must be image or video.');
        if (typeof it.file !== 'string' || !FILE.test(it.file)) problems.push(where + 'file must be files/<name>.jpg.');
        else if (!zip.has(prefix + it.file)) problems.push(where + it.file + ' is missing from the zip.');
        if (typeof it.sha256 !== 'string' || !HEX64.test(it.sha256)) problems.push(where + 'missing sha256.');
        if (it.caption !== undefined && it.caption !== null && (typeof it.caption !== 'string' || it.caption.length > 4000)) problems.push(where + 'caption is not text, or too long.');
        if (isoTime(it.captured_at) === undefined) problems.push(where + 'captured_at is not a date.');
        if (it.sensitivity !== 'normal' && it.sensitivity !== 'classified') problems.push(where + 'sensitivity must be normal or classified.');
        ['operative_redaction', 'produced'].forEach(function (k) { if (it[k] !== undefined && typeof it[k] !== 'boolean') problems.push(where + k + ' must be true or false.'); });
      });
      if (problems.length) throw BundleError('This bundle failed its checks. Nothing was imported.', problems);

      var items = [], i = 0;
      function next() {
        if (i >= meta.items.length) {
          if (problems.length) throw BundleError('This bundle failed its checks. Nothing was imported.', problems);
          return { created_at: isoTime(meta.created_at) || null, case_label: String(meta.case_label || '').slice(0, 200), items: items };
        }
        var it = meta.items[i++], where = 'Item ' + i + ' (' + it.file + '): ';
        return zip.read(prefix + it.file, C.MAX_ATTACHMENT_BYTES).then(function (raw) {
          var got = rc.sha256Hex(raw);
          if (got !== it.sha256) { problems.push(where + 'its sha256 doesn\'t match. The file was changed or damaged after DARKROOM made the bundle.'); return next(); }
          var clean;
          try { clean = stripJpeg(raw); } catch (e) { problems.push(where + 'is ' + e.message + ', not a photo RELIC can store.'); return next(); }
          items.push({
            darkroom_asset_id: it.darkroom_asset_id, kind: it.kind, caption: String(it.caption || '').trim(),
            captured_at: isoTime(it.captured_at), operative_redaction: it.operative_redaction === true,
            sensitivity: it.sensitivity, produced: it.produced === true,
            bytes: clean, sha256: rc.sha256Hex(clean), bundle_sha256: it.sha256
          });
          return next();
        }, function (e) { problems.push(where + e.message); return next(); });
      }
      return next();
    });
  }

  var api = { read: read, readZip: readZip, stripJpeg: stripJpeg, hasMetadata: hasMetadata, BundleError: BundleError };
  if (isNode) module.exports = api;
  else { root.RELIC = root.RELIC || {}; root.RELIC.bundle = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
