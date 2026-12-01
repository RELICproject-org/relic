# Vendored libraries

RELIC makes no network requests, so its two libraries are stored here in the repo rather than loaded from the internet.

| File | What it is | Version | License |
|---|---|---|---|
| `sodium.js` | libsodium.js (sumo build), the encryption library, bundled into a single file that sets `globalThis.sodium` | libsodium-wrappers-sumo 0.8.4 | ISC (`LICENSE-libsodium.txt`) |
| `sql-wasm.js` | sql.js loader, SQLite compiled for the browser | sql.js 1.13.0 | MIT (`LICENSE-sql.js.txt`) |
| `sql-wasm-binary.js` | The sql.js WebAssembly binary, base64-embedded so it loads from `file://` without a network fetch | sql.js 1.13.0 | MIT |

## How these were produced (to reproduce or upgrade)

```
npm install libsodium-wrappers-sumo@0.8.4 sql.js@1.13.0 esbuild@0.24.2   # in a scratch folder
echo "import s from 'libsodium-wrappers-sumo'; globalThis.sodium = s;" > entry.mjs
npx esbuild entry.mjs --bundle --format=iife --platform=browser --legal-comments=inline --outfile=vendor/sodium.js
cp node_modules/sql.js/dist/sql-wasm.js vendor/sql-wasm.js
# then base64-encode node_modules/sql.js/dist/sql-wasm.wasm into vendor/sql-wasm-binary.js as globalThis.RELIC_SQL_WASM_B64
```

Both libraries contain code paths that *could* download a file (used only when their binaries aren't embedded). RELIC always passes the embedded binaries, and the app's Content-Security-Policy (`connect-src 'none'`) blocks any network request regardless.
