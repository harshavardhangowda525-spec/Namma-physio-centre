// Bundles the Express server into one ESM file for the Vercel function (api/index.js).
import { build } from "esbuild";
await build({
  entryPoints: ["server/app.ts"],
  outfile: "dist-api/app.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: false,
  // PGlite is only used locally; pg-native is an optional pg add-on.
  external: ["@electric-sql/pglite", "pg-native"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});
