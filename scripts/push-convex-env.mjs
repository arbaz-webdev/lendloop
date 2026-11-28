// Pushes every KEY=value in .env.convex to the current Convex deployment.
// Equivalent to running `npx convex env set KEY value` for each line.
//
//   npm run setup:convex-env
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const file = ".env.convex";
if (!existsSync(file)) {
  console.error(`${file} not found — run \`npm run setup:secrets\` first.`);
  process.exit(1);
}

const cli = join("node_modules", "convex", "bin", "main.js");
const entries = readFileSync(file, "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"))
  .map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  });

let failed = false;
for (const [key, value] of entries) {
  if (!value || value.includes("YOUR-")) {
    console.warn(`• skipping ${key} (placeholder — fill it in ${file})`);
    continue;
  }
  // No shell: the value is passed as a single argv entry, never interpolated.
  const r = spawnSync(process.execPath, [cli, "env", "set", key, value], { stdio: ["ignore", "ignore", "inherit"] });
  if (r.status === 0) console.log(`✓ ${key}`);
  else {
    failed = true;
    console.error(`✗ ${key}`);
  }
}
process.exit(failed ? 1 : 0);
