import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

// Run before importing any server modules: paths.ts resolves the profile at
// module load. Never let tests use a real profile or share a store across files.
const directory = mkdtempSync(join(tmpdir(), "aria-vitest-"));
process.env.ARIA_DATA_DIR = directory;
process.env.ARIA_REMOTE_ENABLED = "0";
process.env.ARIA_PLUGIN_CATALOG_URL = "";
process.env.ARIA_PLUGIN_KILLSWITCH_URL = "";

afterAll(() => {
  rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});
