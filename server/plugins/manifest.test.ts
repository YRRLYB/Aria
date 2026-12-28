import { describe, expect, it } from "vitest";
import {
  compareSemver,
  detectPermissionExpansion,
  parsePluginManifest,
  resolvePluginRelativePath,
  sanitizePluginSvg,
  satisfiesAriaEngine,
} from "./manifest";

const baseManifest = {
  schemaVersion: 1 as const,
  id: "aria.source.netease",
  name: "网易云音乐",
  version: "1.0.2",
  engines: { aria: ">=0.9.2 <2.0.0" },
  runtime: "official-worker" as const,
  domains: ["source", "lyrics"] as const,
  entry: "dist/index.mjs",
  sourceMeta: {
    sourceId: "netease",
    shortLabel: "网易云",
    accentColor: "#ec4141",
    iconSvg: "assets/icon.svg",
  },
  traits: [
    "source.core",
    "auth.qr",
    "collection.liked",
    "extension.neteaseListenTogether",
  ] as const,
  permissions: {
    network: ["music.163.com", "*.music.126.net"],
    secrets: true,
    storageQuotaMb: 64,
    playbackEvents: false,
    webviewLogin: false,
  },
  configSchema: [
    { key: "realIp", type: "string" as const, label: "真实 IP" },
    { key: "preferLossless", type: "boolean" as const, label: "优先无损", default: true },
  ],
};

describe("plugin manifest schema, semver, permissions & svg sanitizer", () => {
  it("parses valid RFC-001 v1.3 manifests and fills default permissions", () => {
    const parsed = parsePluginManifest(baseManifest);
    expect(parsed.id).toBe("aria.source.netease");
    expect(parsed.permissions.secrets).toBe(true);

    const minimal = parsePluginManifest({
      schemaVersion: 1,
      id: "community.lx.demo",
      name: "LX Demo",
      version: "0.1.0",
      engines: { aria: ">=0.9.2" },
      runtime: "community-sandbox",
      domains: ["stream-resolver"],
      entry: "index.js",
    });
    expect(minimal.permissions).toEqual({
      network: [],
      secrets: false,
      storageQuotaMb: 16,
      playbackEvents: false,
      webviewLogin: false,
    });
  });

  it("rejects traversal paths and .node native entries", () => {
    expect(() => parsePluginManifest({ ...baseManifest, entry: "../secret.mjs" })).toThrowError();
    expect(() => parsePluginManifest({ ...baseManifest, entry: "native/binding.node" })).toThrowError();
    expect(() => parsePluginManifest({ ...baseManifest, entry: "/abs/index.mjs" })).toThrowError();
    expect(() => resolvePluginRelativePath("E:/plugins/demo", "../../etc/passwd")).toThrowError();
  });

  it("compares semver versions and evaluates engine comparator ranges", () => {
    expect(compareSemver("1.0.2", "1.0.1")).toBe(1);
    expect(compareSemver("1.0.0-beta.1", "1.0.0")).toBe(-1);
    expect(compareSemver("2.0.0", "2.0.0")).toBe(0);

    expect(satisfiesAriaEngine("0.9.2", ">=0.9.2 <2.0.0")).toBe(true);
    expect(satisfiesAriaEngine("0.9.1", ">=0.9.2 <2.0.0")).toBe(false);
    expect(satisfiesAriaEngine("2.0.0", ">=0.9.2 <2.0.0")).toBe(false);
    expect(satisfiesAriaEngine("0.9.5", "^0.9.2")).toBe(true);
    expect(satisfiesAriaEngine("0.10.0", "^0.9.2")).toBe(false);
    expect(satisfiesAriaEngine("1.2.3", "~1.2.0")).toBe(true);
    expect(satisfiesAriaEngine("1.3.0", "~1.2.0")).toBe(false);
  });

  it("detects permission expansion on host additions, flag grants, and storage quota increases", () => {
    const prev = baseManifest.permissions;
    const expanded = detectPermissionExpansion(prev, {
      network: ["music.163.com", "*.music.126.net", "evil.example.com"],
      secrets: true,
      storageQuotaMb: 128,
      playbackEvents: true,
      webviewLogin: false,
    });
    expect(expanded).toEqual([
      "network:evil.example.com",
      "playbackEvents",
      "storageQuotaMb:64->128",
    ]);

    expect(detectPermissionExpansion(prev, { ...prev, storageQuotaMb: 32 })).toEqual([]);
  });

  it("sanitizes safe SVGs and blocks script, foreignObject, inline handlers, and external links", () => {
    const clean = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="10"/></svg>`;
    expect(sanitizePluginSvg(clean)).toBe(clean);

    const unsafeCases = [
      `<svg><script>alert(1)</script></svg>`,
      `<svg><foreignObject><div>hi</div></foreignObject></svg>`,
      `<svg onload="alert(1)"><rect width="10" height="10"/></svg>`,
      `<svg><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>`,
      `<svg><image href="https://evil.test/x.png"/></svg>`,
      `<div>not svg</div>`,
    ];
    for (const bad of unsafeCases) {
      expect(() => sanitizePluginSvg(bad)).toThrowError();
    }
  });
});
