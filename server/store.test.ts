import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { dataDir } from "./utils/paths";
import { readStore, updateStore } from "./store";

describe("account storage", () => {
  it("upgrades old preferences on save and keeps secrets usable after restart", async () => {
    const file = path.join(dataDir, "store.json");
    await mkdir(dataDir, { recursive: true });
    const account = {
      youtubeCookie: "cookie-fixture-youtube",
      neteaseCookie: "cookie-fixture-netease",
      bilibiliCookie: "cookie-fixture-bilibili",
      qqCookie: "cookie-fixture-qq",
      youtubeOauth: { accessToken: "access-fixture", refreshToken: "refresh-fixture" },
      ariaRoomConfig: { directPort: 3639, turnCredential: "turn-fixture" },
    };
    await writeFile(file, JSON.stringify(account));
    expect(await readStore()).toMatchObject(account);
    await updateStore(store => ({ ...store, libraryAutoScanEnabled: false }));
    const disk = await readFile(file, "utf8");
    expect(disk.includes("fixture")).toBe(false);
    vi.resetModules();
    const restarted = await import("./store");
    expect(await restarted.readStore()).toMatchObject({ ...account, libraryAutoScanEnabled: false });
    await restarted.updateStore(store => ({ ...store, youtubeCookie: null }));
    vi.resetModules();
    expect((await (await import("./store")).readStore()).youtubeCookie).toBeNull();
  });
});
