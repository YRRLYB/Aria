import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { verifyBundledPlugins } from "./bundled-plugins.cjs";

let dir;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

it("rejects an incomplete plugin catalog, missing packages and stale bytes before distribution", async () => {
  dir = await mkdtemp(join(tmpdir(), "aria-bundled-"));
  const contents = Buffer.from("archive contents");
  const entry = {
    id: "aria.source.example", filename: "aria.source.example.aria", version: "1.0.0",
    sha256: createHash("sha256").update(contents).digest("hex"), sizeBytes: contents.length,
  };
  const expected = [{ id: entry.id, version: entry.version }];
  const catalog = (plugins) => writeFile(join(dir, "catalog.json"), JSON.stringify({ schemaVersion: 1, plugins }));
  await catalog([]);
  expect(() => verifyBundledPlugins(dir, expected)).toThrow(/aria.source.example/);
  await catalog([entry]);
  expect(() => verifyBundledPlugins(dir, expected)).toThrow(/aria.source.example/);
  await writeFile(join(dir, entry.filename), Buffer.alloc(contents.length));
  expect(() => verifyBundledPlugins(dir, expected)).toThrow(/SHA-256/);
  await writeFile(join(dir, entry.filename), contents);
  expect(verifyBundledPlugins(dir, expected)).toBe(1);
  expect(() => verifyBundledPlugins(dir, [{ id: entry.id, version: "1.1.0" }])).toThrow(/version/);
});
