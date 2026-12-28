import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { createArtistAvatarCache } from "./artistAvatarCache";

afterEach(() => vi.restoreAllMocks());

function storage() {
  let value = "";
  return { getItem: () => value, setItem: (_: string, data: string) => { value = data; } };
}

const artist = { source: "netease", name: "Ivy", id: "8", avatarUrl: "https://p1.music.126.net/image.jpg?param=80y80" };
const hour = 3600_000;

describe("artist portrait cache", () => {
  it("shares a lookup across cards and detail pages and reloads without a cold request", async () => {
    const store = storage();
    const lookup = vi.spyOn(api, "lookupArtist").mockResolvedValue({ artist });
    const cache = createArtistAvatarCache(store);
    await Promise.all([cache.lookup("Ivy"), cache.lookup("ivy")]);
    cache.flush();
    expect(store.getItem()).not.toMatch(/127\.0\.0\.1|param=|data:image/);
    const restored = createArtistAvatarCache(store);
    expect(restored.needsLookup("Ivy")).toBe(false);
    expect(restored.snapshot().ivy).toContain("/api/providers/netease/cover");
    expect((await restored.lookup("Ivy"))?.providerId).toBe("8");
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("shows a stale portrait during revalidation and retries failures after a cooldown", async () => {
    let now = 0;
    const cache = createArtistAvatarCache(storage(), () => now);
    const request = vi.spyOn(api, "lookupArtist").mockResolvedValue({ artist });
    await cache.lookup("Ivy");
    now += 170 * hour;
    expect(cache.needsLookup("Ivy")).toBe(true);
    request.mockRejectedValueOnce(new Error("offline"));
    await expect(cache.lookup("Ivy")).rejects.toThrow("offline");
    expect(cache.needsLookup("Ivy")).toBe(false);
    expect(cache.snapshot().ivy).toContain("image.jpg");
    now += 61_000;
    expect(cache.needsLookup("Ivy")).toBe(true);
  });

  it("expires negative matches earlier and never saves untrusted URLs", async () => {
    let now = 0;
    const store = storage();
    const cache = createArtistAvatarCache(store, () => now);
    const request = vi.spyOn(api, "lookupArtist").mockResolvedValue({ artist: null });
    await cache.lookup("None");
    request.mockResolvedValue({ artist: { ...artist, avatarUrl: "https://other.example/key" } });
    await cache.lookup("Ivy");
    cache.flush();
    expect(store.getItem()).not.toContain("other.example");
    expect(cache.needsLookup("None")).toBe(false);
    now += 3 * hour;
    expect(cache.needsLookup("None")).toBe(true);
    expect(createArtistAvatarCache({ getItem: () => "{broken", setItem() {} }).snapshot()).toEqual({});
  });
});
