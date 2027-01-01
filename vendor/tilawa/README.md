# Tilawa, hosted by us

Everything Recite needs is in this folder; the app never asks tilawa.dev for anything.

- `tilawa-web.js`: `@tilawa/core` 3.2.0 (Tilawa v6) bundled with `onnxruntime-web` 1.30.0 (its WASM-only build).
- `v6/models`, `v6/reference`: copied from https://tilawa.dev/v6/. The library checks their SHA-256 after download.
- `v6/runtime/ort/1.30.0/`: `ort-wasm-simd-threaded.wasm` from the same `onnxruntime-web` package.

To update, in an empty folder:

```bash
npm i @tilawa/core@3.2.0 onnxruntime-web@1.30.0 esbuild
npx esbuild node_modules/@tilawa/core/dist/web.js --bundle --minify --format=esm --platform=browser \
  --alias:onnxruntime-web/all=onnxruntime-web/wasm --outfile=tilawa-web.js
```

Copy the matching files from `<assetBase>` (paths in `dist/models-v6.json` and `dist/defaults.js`), put the
`.wasm` under its own version folder, and update `ORT_WASM` in `recite.js`.
