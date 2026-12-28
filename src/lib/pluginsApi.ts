import { apiUrl } from "./api";

export type UiPluginRuntime = "official-worker" | "community-sandbox";
export type UiPluginDomain =
  | "source"
  | "stream-resolver"
  | "lyrics"
  | "scraper"
  | "http-integration"
  | "ui-theme";
export type UiPluginLifecycleState =
  | "installed"
  | "active"
  | "disabled"
  | "revoked"
  | "failed";

export type UiPluginConfigField = {
  key: string;
  type: "string" | "boolean" | "number" | "select";
  label: string;
  description?: string;
  default?: string | boolean | number;
  required?: boolean;
  options?: Array<{ label: string; value: string }>;
};

export type UiPluginPermissions = {
  network: string[];
  secrets: boolean;
  storageQuotaMb: number;
  playbackEvents: boolean;
  webviewLogin: boolean;
};

export type UiPluginManifest = {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  engines: { aria: string };
  runtime: UiPluginRuntime;
  domains: UiPluginDomain[];
  entry: string;
  sourceMeta?: {
    sourceId: string;
    shortLabel: string;
    accentColor?: string;
    iconSvg?: string;
  };
  traits?: string[];
  permissions: UiPluginPermissions;
  configSchema?: UiPluginConfigField[];
};

export type UiPluginSummary = {
  id: string;
  manifest: UiPluginManifest;
  enabled: boolean;
  state: UiPluginLifecycleState;
  currentVersion: string;
  previousVersion: string | null;
  installedAt: number;
  updatedAt: number;
  activatedAt: number | null;
  lastError: string | null;
  crashTimestamps: number[];
  config: Record<string, unknown>;
  unsignedDev?: boolean;
  canRollback: boolean;
  installPath: string;
};

export type UiKillSwitchState = {
  revision: number;
  issuedAt: string | null;
  updatedAt: number | null;
  revoked: Array<{
    pluginId: string;
    versions?: string[];
    reason: string;
  }>;
};

export type UiPluginHealth = {
  ok: boolean;
  latencyMs: number;
  workerActive: boolean;
  version: string;
  state: UiPluginLifecycleState;
  reason?: string;
};

export type PluginInstallResult =
  | { ok: true; plugin: UiPluginSummary }
  | {
      ok: false;
      kind: "permission_expansion";
      message: string;
      addedPermissions: string[];
    };

export type UiCommunityScriptOrigin = "local" | "subscription" | "example";

export type UiCommunityScript = {
  capabilities?: import("../../packages/plugin-sdk/community").CommunityCapability[];
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  protocol: "lx" | "musicfree";
  origin?: UiCommunityScriptOrigin;
  sourceId: string | null;
  enabled: boolean;
  allowedHosts: string[];
  detectedHosts: string[];
  filename: string;
  installedAt: number;
  updatedAt: number;
};

export type UiResolvedStreamMatch = {
  pluginId: string;
  streamUrl: string;
  mimeType: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  currentLevel: string | null;
};

export type UiPlaybackBusEvent = {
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

export type UiCatalogIconKey =
  | "netease"
  | "qq"
  | "bilibili"
  | "youtube"
  | "lrclib"
  | "lastfm"
  | "aurora"
  | "itunes"
  | "radio"
  | "lx"
  | "generic";

export type UiCommunityShowcasePlugin = {
  id: string;
  kind?: "community-script" | "aria-package";
  pluginId?: string;
  name: string;
  version: string;
  author: string;
  protocol: "lx" | "musicfree" | "aria-theme";
  tagline: string;
  description: string;
  iconKey: "itunes" | "radio" | "lx" | "aurora" | "community";
  tags: string[];
  detectedHosts: string[];
  filename: string;
  code: string;
  installed: boolean;
  installedScriptId: string | null;
  installedPluginId?: string | null;
  installedEnabled: boolean;
};

export type UiCatalogCategory = "source" | "lyrics" | "integration" | "theme";

export type UiPluginLayout = {
  navPosition?: "top" | "left" | "floating-top";
  playerLayout?: "classic" | "mirrored" | "vinyl" | "theater" | "compact";
  sidePanelPosition?: "right" | "left" | "hidden";
  cornerStyle?: "round" | "soft" | "sharp";
  density?: "comfortable" | "compact";
  lyricsAlign?: "left" | "center";
};

export type UiActivePluginTheme = {
  pluginId: string;
  name: string;
  version: string;
  css: string;
  attributes: Record<string, string>;
  layout?: UiPluginLayout;
};

export type UiCatalogPlugin = {
  id: string;
  name: string;
  version: string;
  tagline: string;
  description: string;
  author: string;
  category: UiCatalogCategory;
  domains: UiPluginDomain[];
  accentColor: string;
  iconKey: UiCatalogIconKey;
  verifiedOfficial: boolean;
  builtinEquivalent?: string | null;
  minAriaVersion: string;
  changelog: string;
  tags: string[];
  permissions: {
    network: string[];
    secrets: boolean;
    playbackEvents: boolean;
  };
  installedVersion: string | null;
  installedEnabled: boolean;
  installedState: UiPluginLifecycleState | null;
  hasUpdate: boolean;
  installMode: "remote" | "bundled" | "unavailable";
  canInstall: boolean;
  sizeBytes: number | null;
  sha256: string | null;
};

export type UiCatalogResponse = {
  updatedAt: string;
  pureCoreMode?: boolean;
  remoteCatalogUrl: string | null;
  remoteError: string | null;
  plugins: UiCatalogPlugin[];
};

export type UiCommunitySubscription = {
  id: string;
  name: string;
  url: string;
  addedAt: number;
  lastSyncedAt: number | null;
  lastError: string | null;
  pluginCount: number;
};

export type UiSubscriptionPluginItem = {
  name: string;
  url: string;
  version: string;
  author: string;
  description: string;
  protocol?: "lx" | "musicfree";
  installed: boolean;
  installedScriptId: string | null;
};

export type UiCommunityScriptPreview = {
  filename: string;
  preview: {
    name: string;
    version: string;
    description: string;
    author: string;
    protocol: "lx" | "musicfree";
    detectedHosts: string[];
  };
};

async function parseInstallResponse(response: Response): Promise<PluginInstallResult> {
  if (response.status === 409) {
    let body: { code?: string; error?: string; addedPermissions?: string[] } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // fallback below
    }
    if (body.code === "PLUGIN_PERMISSION_EXPANSION") {
      return {
        ok: false,
        kind: "permission_expansion",
        message: body.error ?? "插件请求新增权限，需要确认后升级",
        addedPermissions: Array.isArray(body.addedPermissions) ? body.addedPermissions : [],
      };
    }
    throw new Error(body.error ?? "安装冲突 (409)");
  }

  if (!response.ok) {
    let message = `安装失败 (${response.status})`;
    try {
      const body = (await response.json()) as { error?: string };
      if (typeof body.error === "string" && body.error) message = body.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }

  const payload = (await response.json()) as { plugin: UiPluginSummary };
  return { ok: true, plugin: payload.plugin };
}

async function jsonRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: {
      ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { error?: string };
      if (typeof data.error === "string" && data.error) message = data.error;
    } catch {
      // keep fallback message
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export const pluginsApi = {
  list(): Promise<{ plugins: UiPluginSummary[]; killSwitch: UiKillSwitchState }> {
    return jsonRequest("/api/plugins");
  },

  async installZip(
    file: Blob | ArrayBuffer,
    options: { allowPermissionExpansion?: boolean } = {},
  ): Promise<PluginInstallResult> {
    const query = options.allowPermissionExpansion ? "?allowPermissionExpansion=true" : "";
    const response = await fetch(apiUrl(`/api/plugins/install${query}`), {
      method: "POST",
      headers: {
        "Content-Type": "application/zip",
      },
      body: file,
    });
    return parseInstallResponse(response);
  },

  getCatalog(refresh = false): Promise<UiCatalogResponse> {
    const query = refresh ? "?refresh=1" : "";
    return jsonRequest(`/api/plugins/catalog${query}`);
  },

  async installFromCatalog(
    pluginId: string,
    options: { allowPermissionExpansion?: boolean } = {},
  ): Promise<PluginInstallResult> {
    const response = await fetch(apiUrl("/api/plugins/catalog/install"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        pluginId,
        allowPermissionExpansion: Boolean(options.allowPermissionExpansion),
      }),
    });
    return parseInstallResponse(response);
  },

  listSubscriptions(): Promise<{ subscriptions: UiCommunitySubscription[] }> {
    return jsonRequest("/api/plugins/subscriptions");
  },

  addSubscription(payload: {
    url: string;
    name?: string;
  }): Promise<{
    subscription: UiCommunitySubscription;
    plugins: UiSubscriptionPluginItem[];
  }> {
    return jsonRequest("/api/plugins/subscriptions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getSubscriptionPlugins(
    subId: string,
    refresh = false,
  ): Promise<{
    subscription: UiCommunitySubscription;
    plugins: UiSubscriptionPluginItem[];
  }> {
    const query = refresh ? "?refresh=1" : "";
    return jsonRequest(`/api/plugins/subscriptions/${encodeURIComponent(subId)}/plugins${query}`);
  },

  previewCommunityScriptUrl(
    url: string,
    filename?: string,
  ): Promise<UiCommunityScriptPreview> {
    return jsonRequest("/api/plugins/subscriptions/install", {
      method: "POST",
      body: JSON.stringify({ url, filename, previewOnly: true }),
    });
  },

  installCommunityScriptFromUrl(payload: {
    url: string;
    filename?: string;
    allowedHosts?: string[];
    protocol?: "lx" | "musicfree";
  }): Promise<{ script: UiCommunityScript }> {
    return jsonRequest("/api/plugins/subscriptions/install", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  removeSubscription(subId: string): Promise<{ removed: boolean }> {
    return jsonRequest(`/api/plugins/subscriptions/${encodeURIComponent(subId)}`, {
      method: "DELETE",
    });
  },

  setEnabled(pluginId: string, enabled: boolean): Promise<{ plugin: UiPluginSummary }> {
    return jsonRequest(`/api/plugins/${encodeURIComponent(pluginId)}/enabled`, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    });
  },

  rollback(pluginId: string, reason?: string): Promise<{ plugin: UiPluginSummary }> {
    return jsonRequest(`/api/plugins/${encodeURIComponent(pluginId)}/rollback`, {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    });
  },

  reload(pluginId: string): Promise<{ plugin: UiPluginSummary; restarted: boolean }> {
    return jsonRequest(`/api/plugins/${encodeURIComponent(pluginId)}/reload`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  healthCheck(pluginId: string): Promise<UiPluginHealth> {
    return jsonRequest(`/api/plugins/${encodeURIComponent(pluginId)}/health`);
  },

  updateConfig(
    pluginId: string,
    patch: Record<string, unknown>,
  ): Promise<{ plugin: UiPluginSummary; config: Record<string, unknown> }> {
    return jsonRequest(`/api/plugins/${encodeURIComponent(pluginId)}/config`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  },

  uninstall(pluginId: string): Promise<{ removed: boolean }> {
    return jsonRequest(`/api/plugins/${encodeURIComponent(pluginId)}`, {
      method: "DELETE",
    });
  },

  listCommunityScripts(): Promise<{ scripts: UiCommunityScript[] }> {
    return jsonRequest("/api/plugins/community");
  },

  listCommunityShowcase(): Promise<{ plugins: UiCommunityShowcasePlugin[] }> {
    return jsonRequest("/api/plugins/community-showcase");
  },

  installCommunityShowcase(
    exampleId: string,
    payload: { allowedHosts?: string[] } = {},
  ): Promise<{ script?: UiCommunityScript; plugin?: UiPluginSummary }> {
    return jsonRequest(`/api/plugins/community-showcase/${encodeURIComponent(exampleId)}/install`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  previewCommunityMethod(code: string, method: import("../../packages/plugin-sdk/community").CommunityMethod,
    args: unknown[], signal?: AbortSignal): Promise<{ value: unknown; elapsedMs: number }> {
    return jsonRequest("/api/plugins/community/preview", {
      method: "POST", body: JSON.stringify({ code, method, args }), signal,
    });
  },
  installCommunityScript(payload: {
    filename: string;
    code: string;
    createOnly?: boolean;
    allowedHosts?: string[];
    protocol?: "lx" | "musicfree";
  }): Promise<{ script: UiCommunityScript }> {
    return jsonRequest("/api/plugins/community/install", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  setCommunityScriptEnabled(
    scriptId: string,
    enabled: boolean,
  ): Promise<{ script: UiCommunityScript }> {
    return jsonRequest(`/api/plugins/community/${encodeURIComponent(scriptId)}/enabled`, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    });
  },

  updateCommunityScriptHosts(
    scriptId: string,
    allowedHosts: string[],
  ): Promise<{ script: UiCommunityScript }> {
    return jsonRequest(`/api/plugins/community/${encodeURIComponent(scriptId)}/hosts`, {
      method: "PUT",
      body: JSON.stringify({ allowedHosts }),
    });
  },

  removeCommunityScript(scriptId: string): Promise<{ removed: boolean }> {
    return jsonRequest(`/api/plugins/community/${encodeURIComponent(scriptId)}`, {
      method: "DELETE",
    });
  },

  resolveStream(params: {
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    source?: string;
    externalId?: string;
    preferredQuality?: string;
  }): Promise<{ match: UiResolvedStreamMatch | null }> {
    return jsonRequest("/api/plugins/resolve-stream", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  emitPlaybackEvent(
    event: UiPlaybackBusEvent,
  ): Promise<{ delivered: string[]; failed: string[] }> {
    return jsonRequest("/api/plugins/playback-event", {
      method: "POST",
      body: JSON.stringify(event),
    });
  },

  getActiveUiThemes(): Promise<{ themes: UiActivePluginTheme[] }> {
    return jsonRequest("/api/plugins/ui-themes");
  },
};
