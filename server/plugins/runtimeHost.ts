import {
  isBuiltinSourceId,
  isPluginSourceId,
  SourceError,
  type BuiltinSourceId,
  type MusicSource,
  type SourceId,
  type SourceManifest,
  type SourceTrait,
} from "../sources/contract";
import {
  clearOfficialSourceOverride,
  readSourceEnabledMap,
  registerDynamicSource,
  registerOfficialSourceOverride,
  setSourceEnabled,
  unregisterDynamicSource,
} from "../sources/registry";
import { HttpError } from "../utils/httpError";
import {
  getDefaultPluginManager,
  type InstallPluginOptions,
  type PluginManager,
  type PluginSummary,
} from "./manager";
import { compareSemver, resolvePluginRelativePath, type AriaPluginManifest } from "./manifest";
import { OfficialRuntime, type OfficialRuntimeOptions, type WorkerTarget } from "./officialRuntime";
import { CommunityScriptManager } from "./communityRuntime";
import { PluginCatalogService, type PluginCatalogServiceOptions } from "./catalog";
import type { KillSwitchState } from "./security";

const MAX_THEME_CSS_BYTES = 64 * 1024;

/** Zero-trust CSS sanitizer blocking external imports, url() exfiltration, and legacy script expressions. */
export function sanitizePluginThemeCss(rawCss: string): string {
  if (typeof rawCss !== "string" || !rawCss.trim()) return "";
  let css = rawCss.slice(0, MAX_THEME_CSS_BYTES);
  css = css
    .replace(/@import\b[^;]*(?:;|\n|$)/gi, "/* blocked @import */")
    .replace(/url\s*\([^)]*\)/gi, "none")
    .replace(/expression\s*\([^)]*\)/gi, "none")
    .replace(/-moz-binding\s*:[^;]*(;|$)/gi, "")
    .replace(/behavior\s*:[^;]*(;|$)/gi, "")
    .replace(/javascript\s*:/gi, "");
  return css;
}

export type AriaPluginUiLayout = {
  navPosition?: "top" | "floating-top";
  playerLayout?: "classic" | "mirrored" | "vinyl" | "theater" | "compact";
  sidePanelPosition?: "right" | "left" | "hidden";
  cornerStyle?: "round" | "soft" | "sharp";
  density?: "comfortable" | "compact";
  lyricsAlign?: "left" | "center";
};

const LAYOUT_ALLOWLISTS = {
  navPosition: new Set(["top", "left", "floating-top"]),
  playerLayout: new Set(["classic", "mirrored", "vinyl", "theater", "compact"]),
  sidePanelPosition: new Set(["right", "left", "hidden"]),
  cornerStyle: new Set(["round", "soft", "sharp"]),
  density: new Set(["comfortable", "compact"]),
  lyricsAlign: new Set(["left", "center"]),
} as const;

/** Strictly validates plugin-supplied declarative layout tokens against fixed host allowlists. */
export function sanitizePluginUiLayout(raw: unknown): AriaPluginUiLayout {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const input = raw as Record<string, unknown>;
  const out: AriaPluginUiLayout = {};
  if (typeof input.navPosition === "string" && LAYOUT_ALLOWLISTS.navPosition.has(input.navPosition)) {
    out.navPosition = input.navPosition === "floating-top" ? "floating-top" : "top";
  }
  if (typeof input.playerLayout === "string" && LAYOUT_ALLOWLISTS.playerLayout.has(input.playerLayout)) {
    out.playerLayout = input.playerLayout as AriaPluginUiLayout["playerLayout"];
  }
  if (typeof input.sidePanelPosition === "string" && LAYOUT_ALLOWLISTS.sidePanelPosition.has(input.sidePanelPosition)) {
    out.sidePanelPosition = input.sidePanelPosition as AriaPluginUiLayout["sidePanelPosition"];
  }
  if (typeof input.cornerStyle === "string" && LAYOUT_ALLOWLISTS.cornerStyle.has(input.cornerStyle)) {
    out.cornerStyle = input.cornerStyle as AriaPluginUiLayout["cornerStyle"];
  }
  if (typeof input.density === "string" && LAYOUT_ALLOWLISTS.density.has(input.density)) {
    out.density = input.density as AriaPluginUiLayout["density"];
  }
  if (typeof input.lyricsAlign === "string" && LAYOUT_ALLOWLISTS.lyricsAlign.has(input.lyricsAlign)) {
    out.lyricsAlign = input.lyricsAlign as AriaPluginUiLayout["lyricsAlign"];
  }
  return out;
}

export type ActiveUiPluginTheme = {
  pluginId: string;
  name: string;
  version: string;
  css: string;
  attributes: Record<string, string>;
  layout?: AriaPluginUiLayout;
};

function resolvePluginSourceId(manifest: AriaPluginManifest): SourceId | null {
  if (!manifest.domains.includes("source")) return null;
  const candidate = manifest.sourceMeta?.sourceId ?? manifest.id.replace(/[^a-z0-9._-]/g, "-");
  if (isBuiltinSourceId(candidate)) {
    return null;
  }
  const normalized = isPluginSourceId(candidate) ? candidate : `plugin:${candidate}`;
  return isPluginSourceId(normalized) ? normalized : null;
}

function buildSourceManifestFromPlugin(
  plugin: PluginSummary,
  sourceId: SourceId,
): SourceManifest {
  const traits: SourceTrait[] = plugin.manifest.traits ?? ["source.core"];
  const domains = plugin.manifest.domains;
  const hasTrait = (t: SourceTrait) => traits.includes(t);

  return {
    id: sourceId,
    name: plugin.manifest.name,
    shortName: plugin.manifest.sourceMeta?.shortLabel ?? plugin.manifest.name,
    version: plugin.currentVersion,
    artworkHosts: [...plugin.manifest.permissions.network],
    traits,
    capabilities: {
      searchModes: ["tracks"],
      playback: true,
      lyrics: hasTrait("media.lyrics") || domains.includes("lyrics"),
      wordLyrics: false,
      account:
        hasTrait("auth.qr") ||
        hasTrait("auth.cookie") ||
        hasTrait("auth.credentials"),
      liked: hasTrait("collection.liked"),
      playlistsRead: hasTrait("collection.playlists"),
      playlistsWrite: false,
      recommendations:
        hasTrait("discovery.daily") ||
        hasTrait("discovery.explore") ||
        hasTrait("discovery.radar"),
      artistDetail: false,
      albumDetail: false,
      qualitySelection: true,
      videoPlayback: hasTrait("source.video"),
      directShareable: true,
    },
  };
}

function resolveOfficialOverrideSourceId(plugin: PluginSummary): BuiltinSourceId | null {
  if (plugin.unsignedDev) return null;
  if (plugin.manifest.runtime !== "official-worker") return null;
  if (!plugin.manifest.domains.includes("source")) return null;
  if (!plugin.manifest.id.startsWith("aria.source.")) return null;
  const candidate = plugin.manifest.sourceMeta?.sourceId;
  if (!candidate || !isBuiltinSourceId(candidate)) return null;
  return candidate;
}

export class PluginRuntimeHost {
  readonly manager: PluginManager;
  readonly runtime: OfficialRuntime;
  readonly community: CommunityScriptManager;
  readonly catalog: PluginCatalogService;
  private readonly registeredSourceIds = new Map<string, SourceId>();
  private readonly officialOverrideIds = new Map<string, BuiltinSourceId>();
  private bootPromise: Promise<void> | null = null;
  private readonly refreshAbort = new AbortController();
  private readonly refreshFetcher?: typeof fetch;

  constructor(
    manager: PluginManager = getDefaultPluginManager(),
    runtimeOptions: Omit<OfficialRuntimeOptions, "onWorkerCrash" | "beforeStart"> & {
      catalogOptions?: PluginCatalogServiceOptions;
    } = {},
  ) {
    this.manager = manager;
    this.refreshFetcher = runtimeOptions.httpFetcher;
    this.runtime = new OfficialRuntime(this.manager, {
      ...runtimeOptions,
      beforeStart: target => this.manager.verifyForActivation(target, id => this.catalog.readBundledPackage(id)),
      onWorkerCrash: async (pluginId, reason) => {
        await this.handleWorkerCrash(pluginId, reason);
      },
    });
    this.community = new CommunityScriptManager(this.manager.dataDir, {
      httpFetcher: runtimeOptions.httpFetcher,
    });
    this.catalog = new PluginCatalogService(this.manager.dataDir, {
      httpFetcher: runtimeOptions.httpFetcher,
      ...runtimeOptions.catalogOptions,
    });
  }

  private async resolveWorkerTarget(pluginId: string): Promise<WorkerTarget> {
    const plugin = await this.manager.getPlugin(pluginId);
    if (!plugin) {
      throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
    }
    if (!plugin.enabled || plugin.state === "revoked" || plugin.state === "failed") {
      throw new SourceError("UNAVAILABLE", `插件 ${pluginId} 当前不可用 (${plugin.state})`, {
        source: this.registeredSourceIds.get(pluginId),
      });
    }
    const entryPath = resolvePluginRelativePath(plugin.installPath, plugin.manifest.entry);
    return {
      pluginId: plugin.id,
      version: plugin.currentVersion,
      entryPath,
      manifest: plugin.manifest,
    };
  }

  private createWorkerMusicSourceAdapter(
    pluginId: string,
    sourceManifest: SourceManifest,
  ): MusicSource {
    const callSource = async <T>(
      method: string,
      args: unknown[],
      signal?: AbortSignal,
    ): Promise<T> => {
      const target = await this.resolveWorkerTarget(pluginId);
      return (await this.runtime.call(target, `source.${method}`, args, {
        signal,
        sourceId: sourceManifest.id,
      })) as T;
    };

    return {
      manifest: sourceManifest,
      healthCheck: (instanceId) =>
        callSource("healthCheck", instanceId ? [instanceId] : []),
      search: (query, signal) => callSource("search", [query], signal),
      resolveStreamMeta: async (trackId, options, signal) => {
        this.runtime.markPlaybackActive(pluginId, true);
        try {
          return await callSource("resolveStreamMeta", [trackId, options], signal);
        } finally {
          this.runtime.markPlaybackActive(pluginId, false);
        }
      },
      resolveVideoMeta: (trackId, options, signal) =>
        callSource("resolveVideoMeta", [trackId, options], signal),
      getLyrics: (trackId, signal) => callSource("getLyrics", [trackId], signal),
      getAccount: (signal) => callSource("getAccount", [], signal),
      reportPlayback: (trackId, report) => callSource("reportPlayback", [trackId, report]),
      getRecentPlays: () => callSource("getRecentPlays", []),
      getLikedTracks: () => callSource("getLikedTracks", []),
      getPlaylists: () => callSource("getPlaylists", []),
      getPlaylistTracks: (playlistId) => callSource("getPlaylistTracks", [playlistId]),
      resolveLink: (url) => callSource("resolveLink", [url]),
      setLike: (trackId, liked) => callSource("setLike", [trackId, liked]),
      getArtistDetail: (artistId) => callSource("getArtistDetail", [artistId]),
      getArtistAlbums: (artistId, limit, offset) =>
        callSource("getArtistAlbums", [artistId, limit, offset]),
      getArtistTracks: (artistId, limit, offset) =>
        callSource("getArtistTracks", [artistId, limit, offset]),
      getAlbum: (albumId) => callSource("getAlbum", [albumId]),
      getDailyRecommendTracks: (_signal, options) =>
        callSource("getDailyRecommendTracks", [options], _signal),
      getRoamTracks: (limit, excludeIds, signal) =>
        callSource("getRoamTracks", [limit, excludeIds], signal),
      getDiscovery: (signal) => callSource("getDiscovery", [], signal),
      saveCookie: (cookie) => callSource("saveCookie", [cookie]),
      clearCookie: () => callSource("clearCookie", []),
      startQrLogin: () => callSource("startQrLogin", []),
      checkQrLogin: (key) => callSource("checkQrLogin", [key]),
      invokeExtension: (action, payload) =>
        callSource("invokeExtension", [action, payload]),
    };
  }

  private syncPluginSummary(plugin: PluginSummary | null, pluginId: string): void {
    const prevSourceId = this.registeredSourceIds.get(pluginId);
    const prevOverrideId = this.officialOverrideIds.get(pluginId);

    const canServeSource =
      plugin !== null &&
      plugin.enabled &&
      plugin.state !== "revoked" &&
      plugin.state !== "failed" &&
      plugin.manifest.runtime === "official-worker";

    const nextOverrideId =
      canServeSource && plugin ? resolveOfficialOverrideSourceId(plugin) : null;
    const nextSourceId =
      canServeSource && !nextOverrideId && plugin
        ? resolvePluginSourceId(plugin.manifest)
        : null;

    if (prevOverrideId && prevOverrideId !== nextOverrideId) {
      clearOfficialSourceOverride(prevOverrideId);
      this.officialOverrideIds.delete(pluginId);
    }

    if (prevSourceId && prevSourceId !== nextSourceId) {
      unregisterDynamicSource(prevSourceId);
      this.registeredSourceIds.delete(pluginId);
    }

    if (!canServeSource || !plugin) {
      return;
    }

    if (nextOverrideId) {
      const sourceManifest = buildSourceManifestFromPlugin(plugin, nextOverrideId);
      registerOfficialSourceOverride(
        nextOverrideId,
        sourceManifest,
        async () => this.createWorkerMusicSourceAdapter(plugin.id, sourceManifest),
      );
      this.officialOverrideIds.set(plugin.id, nextOverrideId);
      return;
    }

    if (!nextSourceId) {
      return;
    }

    const sourceManifest = buildSourceManifestFromPlugin(plugin, nextSourceId);
    registerDynamicSource(
      sourceManifest,
      async () => this.createWorkerMusicSourceAdapter(plugin.id, sourceManifest),
      { replace: true },
    );
    this.registeredSourceIds.set(plugin.id, nextSourceId);
  }

  async syncPlugin(pluginId: string): Promise<void> {
    const plugin = await this.manager.getPlugin(pluginId);
    if (!plugin || !plugin.enabled || plugin.state === "revoked" || plugin.state === "failed") {
      await this.runtime.terminateWorker(pluginId);
    }
    this.syncPluginSummary(plugin, pluginId);
  }

  private async handleWorkerCrash(pluginId: string, reason: string): Promise<void> {
    await this.manager.reportRuntimeCrash(pluginId, reason);
    await this.syncPlugin(pluginId);
  }

  private async syncBundledOfficialUpgrades(plugins: PluginSummary[]): Promise<void> {
    if (process.env.VITEST) return;
    for (const plugin of plugins) {
      if (
        plugin.unsignedDev ||
        plugin.manifest.runtime !== "official-worker" ||
        !plugin.id.startsWith("aria.")
      ) {
        continue;
      }
      try {
        const bundled = await this.catalog.readBundledPackage(plugin.id);
        if (!bundled || compareSemver(bundled.version, plugin.currentVersion) <= 0) {
          continue;
        }
        const wasEnabled = plugin.enabled;
        const upgraded = await this.manager.installFromZip(bundled.zipBuffer, {
          expected: { id: plugin.id, version: bundled.version },
          // A silent upgrade has no user approval. Leave the current version
          // active so the marketplace can display the permission changes.
          allowPermissionExpansion: false,
          allowUnsignedDev: false,
          trustedBundledOfficial: bundled.trustedBundledOfficial,
        });
        await this.runtime.terminateWorker(upgraded.id);
        const finalSummary = wasEnabled
          ? upgraded
          : await this.manager.setEnabled(upgraded.id, false);
        this.syncPluginSummary(finalSummary, upgraded.id);
        if (wasEnabled) {
          await this.ensureOfficialSourceSwitchEnabled(finalSummary);
        }
      } catch (error) {
        console.warn(`[plugins] bundled upgrade skipped for ${plugin.id}:`, error);
      }
    }
  }

  async bootAll(): Promise<void> {
    if (!this.bootPromise) {
      this.bootPromise = (async () => {
        await this.manager.init();
        const plugins = await this.manager.listPlugins();
        for (const plugin of plugins) {
          this.syncPluginSummary(plugin, plugin.id);
        }
        await this.syncBundledOfficialUpgrades(plugins);
        await this.community.init();
        const url = process.env.ARIA_PLUGIN_KILLSWITCH_URL?.trim();
        if (url) {
          // Fetch outside the manager queue so slow or offline startup cannot
          // block playback. All signature checks and registry writes still
          // run in the same queue as manual updates, installs and rollbacks.
          void this.manager.killSwitch.refreshFromRemote(url, {
            signal: this.refreshAbort.signal,
            fetcher: this.refreshFetcher,
            apply: payload => this.applyKillSwitch(payload),
          });
        }
      })();
    }
    return this.bootPromise;
  }

  async ensureBooted(): Promise<void> {
    await this.bootAll();
  }

  async listPlugins(): Promise<PluginSummary[]> {
    return this.manager.listPlugins();
  }

  async getPlugin(pluginId: string): Promise<PluginSummary | null> {
    return this.manager.getPlugin(pluginId);
  }

  getKillSwitchSummary(): KillSwitchState {
    return this.manager.getKillSwitchSummary();
  }

  private async ensureOfficialSourceSwitchEnabled(summary: PluginSummary): Promise<void> {
    const overrideSourceId = resolveOfficialOverrideSourceId(summary);
    if (
      !overrideSourceId ||
      !summary.enabled ||
      summary.state === "revoked" ||
      summary.state === "failed" ||
      summary.unsignedDev
    ) {
      return;
    }
    await setSourceEnabled(overrideSourceId, true).catch(() => undefined);
  }

  async installFromZip(
    zipBuffer: Buffer,
    options: InstallPluginOptions = {},
  ): Promise<PluginSummary> {
    const summary = await this.manager.installFromZip(zipBuffer, options);
    await this.runtime.terminateWorker(summary.id);
    this.syncPluginSummary(summary, summary.id);
    await this.ensureOfficialSourceSwitchEnabled(summary);
    return summary;
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<PluginSummary> {
    const summary = await this.manager.setEnabled(pluginId, enabled);
    if (!enabled) {
      await this.runtime.terminateWorker(pluginId);
    }
    this.syncPluginSummary(summary, pluginId);
    if (enabled) {
      await this.ensureOfficialSourceSwitchEnabled(summary);
    }
    return summary;
  }

  async rollback(pluginId: string, reason?: string): Promise<PluginSummary> {
    await this.runtime.terminateWorker(pluginId);
    const summary = await this.manager.rollback(pluginId, reason);
    this.syncPluginSummary(summary, pluginId);
    return summary;
  }

  async reload(pluginId: string): Promise<{ plugin: PluginSummary; restarted: boolean }> {
    const plugin = await this.manager.getPlugin(pluginId);
    if (!plugin) {
      throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
    }
    const wasRunning = this.runtime.getActiveWorkerInfo(pluginId) !== null;
    await this.runtime.terminateWorker(pluginId);
    this.syncPluginSummary(plugin, pluginId);
    return { plugin, restarted: wasRunning };
  }

  async healthCheck(pluginId: string): Promise<{
    ok: boolean;
    latencyMs: number;
    workerActive: boolean;
    version: string;
    state: PluginSummary["state"];
    reason?: string;
  }> {
    const plugin = await this.manager.getPlugin(pluginId);
    if (!plugin) {
      throw new HttpError(404, `未找到插件: ${pluginId}`, "PLUGIN_NOT_FOUND");
    }
    if (!plugin.enabled || plugin.state === "revoked" || plugin.state === "failed") {
      return {
        ok: false,
        latencyMs: 0,
        workerActive: false,
        version: plugin.currentVersion,
        state: plugin.state,
        reason: plugin.lastError ?? `plugin state=${plugin.state}`,
      };
    }

    const started = Date.now();
    const target = await this.resolveWorkerTarget(pluginId);
    const caps = await this.runtime.ensureStarted(target);
    if (caps.sourceMethods.includes("healthCheck")) {
      const result = (await this.runtime.call(target, "source.healthCheck", [])) as {
        ok?: boolean;
        reason?: string;
      };
      return {
        ok: result?.ok !== false,
        latencyMs: Date.now() - started,
        workerActive: true,
        version: plugin.currentVersion,
        state: plugin.state,
        ...(result?.reason ? { reason: result.reason } : {}),
      };
    }

    return {
      ok: true,
      latencyMs: Date.now() - started,
      workerActive: true,
      version: plugin.currentVersion,
      state: plugin.state,
    };
  }

  async getPluginConfig(pluginId: string): Promise<Record<string, unknown>> {
    return this.manager.getPluginConfig(pluginId);
  }

  async updatePluginConfig(
    pluginId: string,
    patch: Record<string, unknown>,
  ): Promise<PluginSummary> {
    return this.manager.updatePluginConfig(pluginId, patch);
  }

  async applyKillSwitch(
    payload: unknown,
  ): Promise<{ updated: boolean; state: KillSwitchState; revokedPlugins: string[] }> {
    const res = await this.manager.applyKillSwitch(payload);
    for (const pluginId of res.revokedPlugins) {
      await this.syncPlugin(pluginId);
    }
    return res;
  }

  async uninstall(pluginId: string): Promise<{ removed: boolean }> {
    await this.runtime.terminateWorker(pluginId);
    this.syncPluginSummary(null, pluginId);
    return this.manager.uninstall(pluginId);
  }

  private async listActiveDomainTargets(
    domain: PluginSummary["manifest"]["domains"][number],
    predicate?: (plugin: PluginSummary) => boolean,
  ): Promise<Array<{ plugin: PluginSummary; target: WorkerTarget }>> {
    const plugins = await this.manager.listPlugins();
    const targets: Array<{ plugin: PluginSummary; target: WorkerTarget }> = [];
    for (const plugin of plugins) {
      if (!plugin.enabled || plugin.state === "revoked" || plugin.state === "failed") continue;
      if (plugin.manifest.runtime !== "official-worker") continue;
      if (!plugin.manifest.domains.includes(domain)) continue;
      if (predicate && !predicate(plugin)) continue;
      const entryPath = resolvePluginRelativePath(plugin.installPath, plugin.manifest.entry);
      targets.push({
        plugin,
        target: {
          pluginId: plugin.id,
          version: plugin.currentVersion,
          entryPath,
          manifest: plugin.manifest,
        },
      });
    }
    return targets;
  }

  async resolveStreamViaPlugins(
    meta: TrackBasicMetaPayload,
    preferredQuality?: string,
  ): Promise<{ pluginId: string; streamMeta: Record<string, unknown> } | null> {
    const targets = await this.listActiveDomainTargets("stream-resolver");
    for (const { plugin, target } of targets) {
      try {
        const res = (await this.runtime.call(target, "streamResolver.resolve", [
          meta,
          preferredQuality,
        ])) as Record<string, unknown> | null | undefined;
        if (res && typeof res.url === "string" && res.url.length > 0) {
          return { pluginId: plugin.id, streamMeta: res };
        }
      } catch {
        // Ignore single resolver errors and try the next enabled resolver.
      }
    }
    const lxMatch = await this.community.resolveStreamViaLxScripts(meta, preferredQuality);
    if (lxMatch) {
      return { pluginId: lxMatch.scriptId, streamMeta: lxMatch.streamMeta };
    }
    return null;
  }

  async searchLyricsViaPlugins(
    meta: TrackBasicMetaPayload,
  ): Promise<Array<{ pluginId: string; candidates: unknown[] }>> {
    const targets = await this.listActiveDomainTargets("lyrics");
    const out: Array<{ pluginId: string; candidates: unknown[] }> = [];
    for (const { plugin, target } of targets) {
      try {
        const caps = await this.runtime.ensureStarted(target);
        if (!caps.hasLyricsProvider) continue;
        const candidates = (await this.runtime.call(target, "lyricsProvider.search", [meta])) as unknown[];
        if (Array.isArray(candidates) && candidates.length > 0) {
          out.push({ pluginId: plugin.id, candidates });
        }
      } catch {
        // Isolate failing lyric provider.
      }
    }
    return out;
  }

  async fetchLyricsViaPlugin(pluginId: string, candidateId: string): Promise<unknown> {
    const target = await this.resolveWorkerTarget(pluginId);
    return this.runtime.call(target, "lyricsProvider.fetch", [candidateId]);
  }

  async transformLyricsViaPlugins(
    lines: unknown[],
    meta: TrackBasicMetaPayload,
  ): Promise<unknown[]> {
    let current = lines;
    const targets = await this.listActiveDomainTargets("lyrics");
    for (const { target } of targets) {
      try {
        const caps = await this.runtime.ensureStarted(target);
        if (!caps.hasLyricsProcessor) continue;
        const next = (await this.runtime.call(target, "lyricsProcessor.transform", [
          current,
          meta,
        ])) as unknown[];
        if (Array.isArray(next)) current = next;
      } catch {
        // Preserve previous lines on processor failure.
      }
    }
    return current;
  }

  async emitPlaybackEvent(
    event: PlaybackBusEventPayload,
  ): Promise<{ delivered: string[]; failed: string[] }> {
    const targets = await this.listActiveDomainTargets(
      "http-integration",
      (plugin) => plugin.manifest.permissions.playbackEvents,
    );
    const delivered: string[] = [];
    const failed: string[] = [];
    await Promise.all(
      targets.map(async ({ plugin, target }) => {
        try {
          const caps = await this.runtime.ensureStarted(target);
          if (!caps.hasHttpIntegration) return;
          await this.runtime.call(target, "httpIntegration.onPlaybackEvent", [event]);
          delivered.push(plugin.id);
        } catch {
          failed.push(plugin.id);
        }
      }),
    );
    return { delivered, failed };
  }

  async getActiveUiThemes(): Promise<ActiveUiPluginTheme[]> {
    const targets = await this.listActiveDomainTargets("ui-theme");
    const themes: ActiveUiPluginTheme[] = [];
    for (const { plugin, target } of targets) {
      try {
        const caps = await this.runtime.ensureStarted(target);
        if (!caps.hasUiTheme) continue;
        const result = (await this.runtime.call(target, "uiTheme.getStylesheet", [
          plugin.config ?? {},
        ])) as { css?: unknown; attributes?: unknown; layout?: unknown } | null | undefined;
        const rawCss = typeof result?.css === "string" ? result.css : "";
        const css = sanitizePluginThemeCss(rawCss);
        const layout = sanitizePluginUiLayout(result?.layout);
        const hasLayout = Object.keys(layout).length > 0;
        if (!css.trim() && !hasLayout) continue;
        const attributes: Record<string, string> = {};
        if (result?.attributes && typeof result.attributes === "object" && !Array.isArray(result.attributes)) {
          for (const [key, val] of Object.entries(result.attributes as Record<string, unknown>)) {
            if (/^[a-z0-9-]{1,40}$/.test(key) && typeof val === "string" && val.length <= 64) {
              attributes[`data-aria-theme-${key}`] = val;
            }
          }
        }
        if (layout.navPosition) attributes["data-aria-layout-nav"] = layout.navPosition;
        if (layout.playerLayout) attributes["data-aria-layout-player"] = layout.playerLayout;
        if (layout.sidePanelPosition) attributes["data-aria-layout-side"] = layout.sidePanelPosition;
        if (layout.cornerStyle) attributes["data-aria-layout-corners"] = layout.cornerStyle;
        if (layout.density) attributes["data-aria-layout-density"] = layout.density;
        if (layout.lyricsAlign) attributes["data-aria-layout-lyrics"] = layout.lyricsAlign;
        themes.push({
          pluginId: plugin.id,
          name: plugin.manifest.name,
          version: plugin.currentVersion,
          css,
          attributes,
          ...(hasLayout ? { layout } : {}),
        });
      } catch {
        // Isolate broken theme plugin without impacting host shell.
      }
    }
    return themes;
  }

  async trimIdleMemory(maxIdleMs = 15_000): Promise<string[]> {
    return this.runtime.reapIdleWorkers(Date.now(), maxIdleMs);
  }

  async disposeAll(): Promise<void> {
    this.refreshAbort.abort();
    this.community.disposeAll();
    await this.runtime.disposeAll();
    for (const overrideId of this.officialOverrideIds.values()) {
      clearOfficialSourceOverride(overrideId);
    }
    this.officialOverrideIds.clear();
    for (const sourceId of this.registeredSourceIds.values()) {
      unregisterDynamicSource(sourceId);
    }
    this.registeredSourceIds.clear();
  }
}

export type PlaybackBusEventPayload = {
  type: "track_start" | "track_progress" | "track_end";
  track: {
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    source?: string;
    externalId?: string;
  };
  positionSec: number;
  durationSec: number;
  scrobbleEligible: boolean;
};

export type TrackBasicMetaPayload = {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  source?: string;
  externalId?: string;
};

let defaultRuntimeHost: PluginRuntimeHost | null = null;

export function getDefaultPluginRuntimeHost(): PluginRuntimeHost {
  if (!defaultRuntimeHost) {
    defaultRuntimeHost = new PluginRuntimeHost(getDefaultPluginManager());
  }
  return defaultRuntimeHost;
}
