// Where the encrypted vault is kept. Three options, all holding ONLY the encrypted vault file:
//
//   browser  - inside this browser's own storage (IndexedDB). Simplest. Tied to this browser on this computer.
//   file     - a .relic file the user chooses (e.g. on a USB stick), saved automatically after every change.
//              Uses the File System Access API: Chrome, Edge, Brave, Opera. Leaves nothing in the browser.
//   memory   - opened from a .relic file in ANY browser, kept only in memory; changes are saved by clicking
//              "Save vault file" (a download). Leaves nothing in the browser.
//
// This is the only file in RELIC allowed to touch IndexedDB (enforced by tools/hardening.js).
(function (root) {
  'use strict';
  var DB_NAME = 'relic', STORE = 'vault', KEY = 'current';
  var FILE_TYPES = [{ description: 'RELIC vault', accept: { 'application/octet-stream': ['.relic'] } }];

  function friendly(e, where) {
    var m = (e && e.message) || String(e);
    if (/NotFound|not found|could not be found/i.test(m) || (e && e.name === 'NotFoundError')) {
      return new Error('Couldn\'t save to ' + where + '. Is the USB stick or folder still connected? Your latest changes are still open in RELIC; reconnect it and press "Save now".');
    }
    if (e && e.name === 'NotAllowedError') return new Error('RELIC wasn\'t given permission to save to ' + where + '. Press "Save now" and allow it.');
    if (/quota/i.test(m)) return new Error('Not enough storage space to save the vault. Free some disk space, then press "Save now".');
    return new Error('Couldn\'t save the vault (' + m + '). Your changes are still open; press "Save now" to try again.');
  }

  // ---- in this browser (IndexedDB) ----
  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = root.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(new Error('This browser blocked local storage. Try running RELIC with `npm start`, keeping the vault in a file, or a different browser.')); };
    });
  }
  function op(mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode), r = fn(t.objectStore(STORE));
        t.oncomplete = function () { db.close(); resolve(r && r.result); };
        t.onerror = t.onabort = function () { db.close(); reject(t.error || new Error('Storage failed')); };
      });
    });
  }
  var browser = {
    kind: 'browser',
    label: 'this browser',
    available: function () { return !!root.indexedDB; },
    load: function () { return op('readonly', function (s) { return s.get(KEY); }).then(function (v) { return v ? new Uint8Array(v) : null; }); },
    save: function (bytes) {
      return op('readwrite', function (s) { return s.put(bytes.slice().buffer, KEY); }).then(function () {}, function (e) { throw friendly(e, 'this browser'); });
    },
    requestPersistence: function () {
      try { if (navigator.storage && navigator.storage.persist) return navigator.storage.persist(); } catch (e) { /* ignore */ }
      return Promise.resolve(false);
    }
  };

  // ---- a file the user chose (File System Access API) ----
  function fileSupported() { return typeof root.showSaveFilePicker === 'function' && typeof root.showOpenFilePicker === 'function'; }
  function pickNewFile() {
    return root.showSaveFilePicker({ suggestedName: 'my-relic-vault.relic', types: FILE_TYPES, excludeAcceptAllOption: false });
  }
  function pickExistingFile() {
    return root.showOpenFilePicker({ types: FILE_TYPES, multiple: false }).then(function (hs) { return hs[0]; });
  }
  function fileAdapter(handle) {
    return {
      kind: 'file',
      label: handle.name,
      // Must be called from a click (browsers require a user gesture to grant write access).
      ensureWritable: function () {
        var o = { mode: 'readwrite' };
        return Promise.resolve(handle.queryPermission ? handle.queryPermission(o) : 'granted').then(function (st) {
          if (st === 'granted') return;
          return handle.requestPermission(o).then(function (st2) { if (st2 !== 'granted') throw new Error('RELIC needs permission to save to ' + handle.name + '.'); });
        });
      },
      load: function () { return handle.getFile().then(function (f) { return f.arrayBuffer(); }).then(function (b) { return b.byteLength ? new Uint8Array(b) : null; }); },
      // createWritable() writes to a temporary copy and swaps it in on close(), so a failed save
      // (e.g. USB pulled mid-write) leaves the previous version of the file intact.
      save: function (bytes) {
        return handle.createWritable().then(function (w) {
          return w.write(bytes).then(function () { return w.close(); }, function (e) { try { w.abort(); } catch (x) { /* ignore */ } throw e; });
        }).catch(function (e) { throw friendly(e, handle.name); });
      }
    };
  }

  // ---- memory only (any browser): opened from a file, saved by download ----
  function memoryAdapter(name) {
    var a = {
      kind: 'memory',
      label: name,
      dirty: false,
      latest: null,
      onchange: null,
      save: function (bytes) { a.latest = bytes; a.dirty = true; if (a.onchange) a.onchange(); return Promise.resolve(); },
      markClean: function () { a.dirty = false; if (a.onchange) a.onchange(); }
    };
    return a;
  }

  root.RELIC = root.RELIC || {};
  root.RELIC.storage = {
    browser: browser,
    available: browser.available,
    fileSupported: fileSupported,
    pickNewFile: pickNewFile,
    pickExistingFile: pickExistingFile,
    fileAdapter: fileAdapter,
    memoryAdapter: memoryAdapter
  };
})(globalThis);
