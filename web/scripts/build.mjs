// Build step on the host (Vercel runs `npm run build`): copy the platform layer into
// public/ and write public/config.js from environment variables.
// Only public values go in config.js: the Supabase URL and its "anon" key are meant to be
// public (row-level security protects the data). Secret keys stay in the server functions.
import { copyFileSync, writeFileSync, existsSync } from "node:fs";

if (!existsSync("public/index.html")) {
  console.error("public/index.html is missing: run `python3 -m mtlre --web` in the project root first, and commit the result.");
  process.exit(1);
}
copyFileSync("src/platform.js", "public/platform.js");
const cfg = {
  supabaseUrl: process.env.SUPABASE_URL || "",
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || "",
  dataBase: process.env.PROPRI_DATA_BASE || "",
};
writeFileSync("public/config.js", "window.PROPRI_CONFIG = " + JSON.stringify(cfg) + ";\n");
console.log("Wrote public/platform.js and public/config.js", { supabase: !!cfg.supabaseUrl, dataBase: cfg.dataBase || "(same site)" });
