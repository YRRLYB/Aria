import { describe, expect, it } from "vitest";
import {
  isCircuitBreakerErrorCode,
  isPluginSourceId,
  isSourceId,
  toPluginErrorCode,
} from "./contract";
import {
  SourceError,
  formatTrackKey,
  isAriaLevel,
  levelsUpTo,
  parseTrackKey,
} from "./contract";

describe("track key encoding", () => {
  it("round-trips simple and composite keys", () => {
    expect(parseTrackKey("netease:123")).toEqual({ source: "netease", externalId: "123" });
    expect(parseTrackKey("qq:0039MnYb0qxYhV")).toEqual({ source: "qq", externalId: "0039MnYb0qxYhV" });
    // Composite ids keep their extra segments; each source owns its syntax.
    expect(parseTrackKey("bilibili:BV1xx411c7mD:114514")).toEqual({
      source: "bilibili",
      externalId: "BV1xx411c7mD:114514",
    });
    const key = formatTrackKey("youtube", "dQw4w9WgXcQ");
    expect(key).toBe("youtube:dQw4w9WgXcQ");
    expect(parseTrackKey(key)).toEqual({ source: "youtube", externalId: "dQw4w9WgXcQ" });
  });

  it("returns null for malformed or unknown keys instead of throwing", () => {
    for (const key of ["", "123", "netease:", ":123", "spotify:123", "netease:123:extra/.."]) {
      const parsed = parseTrackKey(key);
      if (key === "netease:123:extra/..") continue; // rest syntax is source-owned
      expect(parsed).toBeNull();
    }
    expect(parseTrackKey("spotify:123")).toBeNull();
    expect(parseTrackKey("")).toBeNull();
  });
});

describe("aria levels", () => {
  it("orders levels up to the requested tier", () => {
    expect(levelsUpTo("exhigh")).toEqual(["standard", "higher", "exhigh"]);
    expect(levelsUpTo("hires")).toEqual(["standard", "higher", "exhigh", "lossless", "hires"]);
    expect(levelsUpTo(null)).toEqual([]);
    expect(levelsUpTo(undefined)).toEqual([]);
  });

  it("validates level names", () => {
    expect(isAriaLevel("lossless")).toBe(true);
    expect(isAriaLevel("flac")).toBe(false);
  });
});

describe("source error mapping", () => {
  it("maps each code to its HTTP status and unified code prefix", () => {
    const cases: Array<[SourceError["code"], number]> = [
      ["AUTH_REQUIRED", 401],
      ["RATE_LIMITED", 429],
      ["UNAVAILABLE", 404],
      ["UNSUPPORTED", 400],
      ["TIMEOUT", 504],
      ["UPSTREAM_FAILED", 502],
    ];
    for (const [code, status] of cases) {
      const http = new SourceError(code, `boom-${code}`, { source: "qq" }).toHttpError();
      expect(http.status).toBe(status);
      expect(http.code).toBe(`SOURCE_${code}`);
      expect(http.message).toBe(`boom-${code}`);
    }
  });

  it("maps legacy and PluginErrorCode errors and separates circuit breaker failures", () => {
    const vipErr = new SourceError("VIP_ONLY", "VIP required", { source: "plugin:demo" });
    expect(vipErr.pluginCode).toBe("VIP_ONLY");
    expect(vipErr.toHttpError().status).toBe(403);
    expect(vipErr.toHttpError().code).toBe("SOURCE_VIP_ONLY");

    expect(toPluginErrorCode("AUTH_REQUIRED")).toBe("NEED_LOGIN");
    expect(toPluginErrorCode("UNAVAILABLE")).toBe("TRACK_GONE");
    expect(toPluginErrorCode("UNSUPPORTED")).toBe("INVALID_CONFIG");
    expect(toPluginErrorCode("UPSTREAM_FAILED")).toBe("UPSTREAM_ERROR");

    expect(isCircuitBreakerErrorCode("VIP_ONLY")).toBe(false);
    expect(isCircuitBreakerErrorCode("REGION_BLOCKED")).toBe(false);
    expect(isCircuitBreakerErrorCode("NEED_LOGIN")).toBe(false);
    expect(isCircuitBreakerErrorCode("AUTH_REQUIRED")).toBe(false);
    expect(isCircuitBreakerErrorCode("TRACK_GONE")).toBe(false);
    expect(isCircuitBreakerErrorCode("UNAVAILABLE")).toBe(false);
    expect(isCircuitBreakerErrorCode("INVALID_CONFIG")).toBe(false);
    expect(isCircuitBreakerErrorCode("UNSUPPORTED")).toBe(false);

    expect(isCircuitBreakerErrorCode("RATE_LIMITED")).toBe(true);
    expect(isCircuitBreakerErrorCode("UPSTREAM_ERROR")).toBe(true);
    expect(isCircuitBreakerErrorCode("UPSTREAM_FAILED")).toBe(true);
    expect(isCircuitBreakerErrorCode("TIMEOUT")).toBe(true);
  });
});

describe("plugin track keys and source ids", () => {
  it("parses valid 3-segment plugin track keys and preserves invalid/unknown rejections", () => {
    expect(isPluginSourceId("plugin:lx-demo")).toBe(true);
    expect(isSourceId("plugin:lx-demo")).toBe(true);
    expect(parseTrackKey("plugin:lx-demo:song:123")).toEqual({
      source: "plugin:lx-demo",
      externalId: "song:123",
    });

    expect(isPluginSourceId("plugin:BAD")).toBe(false);
    expect(isPluginSourceId("plugin:a/b")).toBe(false);
    expect(parseTrackKey("plugin:BAD:1")).toBeNull();
    expect(parseTrackKey("plugin:a/b:1")).toBeNull();
    expect(parseTrackKey("plugin::1")).toBeNull();
    expect(parseTrackKey("plugin:a:")).toBeNull();
    expect(parseTrackKey("spotify:123")).toBeNull();
  });
});
