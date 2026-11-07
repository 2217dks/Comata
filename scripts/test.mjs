import { spawnSync } from "node:child_process";
import { readdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const output = mkdtempSync(join(tmpdir(), "comata-tests-"));
try {
  for (const slug of ["api-server", "comata"]) {
    const cwd = `artifacts/${slug}`;
    const files = readdirSync(`${cwd}/src`, { recursive: true }).filter(f => f.endsWith(".test.ts"));
    for (const [index, file] of files.entries()) {
      const target = join(output, `${slug}-${index}.mjs`);
      const built = spawnSync("pnpm", ["exec", "esbuild", `src/${file}`, "--bundle", "--platform=node", "--format=esm",
        '--define:import.meta.env.BASE_URL="/"',
        "--banner:js=import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
        `--outfile=${target}`], { cwd, stdio: "inherit" });
      if (built.status !== 0) process.exitCode = 1;
      else {
        const run = spawnSync(process.execPath, ["--test", target], { stdio: "inherit" });
        if (run.status !== 0) process.exitCode = 1;
      }
    }
  }
} finally { rmSync(output, { recursive: true, force: true }); }
