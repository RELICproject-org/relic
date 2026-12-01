// Browser storage for the vault: ONE opaque, encrypted blob in IndexedDB. Nothing readable is ever stored.
// This is the only file in RELIC allowed to touch IndexedDB (enforced by tools/hardening.js).
(function (root) {
  'use strict';
  var DB_NAME = 'relic', STORE = 'vault', KEY = 'current';

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = root.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(new Error('This browser blocked local storage. Try running RELIC with `npm start`, or a different browser.')); };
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

  var api = {
    available: function () { return !!root.indexedDB; },
    load: function () {
      return op('readonly', function (s) { return s.get(KEY); }).then(function (v) { return v ? new Uint8Array(v) : null; });
    },
    save: function (bytes) {
      // Store a copy as an ArrayBuffer so the caller can't mutate what was saved.
      return op('readwrite', function (s) { return s.put(bytes.slice().buffer, KEY); }).then(function () {});
    },
    // Ask the browser not to evict our data under storage pressure (best effort; no network involved).
    requestPersistence: function () {
      try { if (navigator.storage && navigator.storage.persist) return navigator.storage.persist(); } catch (e) { /* ignore */ }
      return Promise.resolve(false);
    }
  };
  root.RELIC = root.RELIC || {}; root.RELIC.storage = api;
})(globalThis);
