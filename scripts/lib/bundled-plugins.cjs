const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");

function verifyBundledPlugins(dir, expected) {
  const catalog = JSON.parse(readFileSync(path.join(dir, "catalog.json"), "utf8"));
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.plugins)) {
    throw new Error("Invalid bundled plugin catalog");
  }
  for (const { id, version } of expected) {
    const item = catalog.plugins.find((entry) => entry.id === id);
    if (!item || item.filename !== `${id}.aria`) throw new Error(`Missing catalog entry for ${id}`);
    if (item.version !== version) throw new Error(`Unexpected version for ${id}: expected ${version}, got ${item.version}`);
    const bytes = readFileSync(path.join(dir, item.filename));
    if (bytes.length !== item.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== item.sha256) {
      throw new Error(`Size or SHA-256 mismatch for ${id}`);
    }
  }
  if (!expected.length || catalog.plugins.length !== expected.length) throw new Error("Unexpected bundled plugin count");
  return expected.length;
}

async function verifyDesktopPlugins(dir) {
  const { OFFICIAL_PLUGIN_PACKAGES } = await import("../build-official-plugins.mjs");
  const expected = Object.values(OFFICIAL_PLUGIN_PACKAGES).map((pkg) =>
    JSON.parse(readFileSync(path.resolve(__dirname, "../../packages", pkg.dir, "aria-plugin.json"), "utf8")),
  );
  const count = verifyBundledPlugins(dir, expected);
  console.log(`Verified ${count} bundled plugin packages in ${dir}`);
}

module.exports = { verifyBundledPlugins, verifyDesktopPlugins };
