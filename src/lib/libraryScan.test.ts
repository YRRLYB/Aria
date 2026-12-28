import { afterEach, describe, expect, it, vi } from "vitest";
import { scanLibraryFolder, type LibraryScanProgress } from "./libraryScan";

afterEach(() => vi.unstubAllGlobals());

describe("library folder scans", () => {
  it("leaves the busy state when the job cannot start or polling fails", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    for (const polling of [false, true]) {
      const updates: LibraryScanProgress[] = [];
      if (polling) request.mockResolvedValueOnce(Response.json({ jobId: "one" }));
      request.mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status: 500 }));
      await expect(scanLibraryFolder("music", (progress) => updates.push(progress))).rejects.toThrow();
      expect(updates[0].status).toBe("running");
      expect(updates.at(-1)).toMatchObject({ status: "error", error: expect.stringContaining("重试") });
    }
  });
});
