import { afterEach, expect, it, vi } from "vitest";
import { loadPlaybackArtwork } from "./playbackArtwork";

afterEach(() => vi.unstubAllGlobals());

it("decodes one bounded local thumbnail for the palette and both desktop previews", async () => {
  const url = "http://127.0.0.1:3636/api/library/tracks/123/cover?v=4";
  const bitmap = { width: 320, height: 210, close: vi.fn() };
  const fetchImage = vi.fn(async () => new Response("image"));
  const decode = vi.fn(async () => bitmap);
  vi.stubGlobal("fetch", fetchImage);
  vi.stubGlobal("createImageBitmap", decode);
  const result = await loadPlaybackArtwork(url, undefined, new AbortController().signal);
  expect(fetchImage).toHaveBeenCalledWith(url + "&size=320", expect.objectContaining({ mode: "cors" }));
  expect(decode).toHaveBeenCalledTimes(1);
  expect(result).toEqual({ bitmap, source: url });
});

it("keeps the fallback palette tied to its own artwork URL", async () => {
  const url = "https://example.invalid/original.png";
  const fallback = "https://example.invalid/backup.png";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response("backup")));
  vi.stubGlobal("createImageBitmap", async () => ({ width: 160, height: 160 }));
  const result = await loadPlaybackArtwork(url, fallback, new AbortController().signal);
  expect(result?.source).toBe(fallback);
});

it("releases a late bitmap if a new track replaces it during decoding", async () => {
  const controller = new AbortController();
  const close = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("image")));
  vi.stubGlobal("createImageBitmap", async () => {
    controller.abort();
    return { close };
  });
  expect(await loadPlaybackArtwork("https://example.invalid/1", undefined, controller.signal)).toBeNull();
  expect(close).toHaveBeenCalledTimes(1);
});
