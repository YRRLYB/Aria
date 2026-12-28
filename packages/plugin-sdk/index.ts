/**
 * Canonical TypeScript SDK for Aria RFC-001 v1.3 plugins.
 * Official worker_threads plugins (`official-worker`) and QuickJS-WASM
 * community scripts implement these JSON-serializable contracts.
 */

export type PluginErrorCode =
  | "NEED_LOGIN"
  | "VIP_ONLY"
  | "REGION_BLOCKED"
  | "TRACK_GONE"
  | "INVALID_CONFIG"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "TIMEOUT";

export class PluginError extends Error {
  constructor(
    public readonly code: PluginErrorCode,
    message: string,
    public readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "PluginError";
  }
}

export type StreamEgress = "direct" | "system" | { proxyUrl: string };

export interface StreamMeta {
  url: string;
  headers?: Record<string, string>;
  mimeType?: string | null;
  bitrate?: number | null;
  sampleRate?: number | null;
  expiresAt?: number | null;
  /** JSON-serializable egress declaration (replaces legacy fetcher functions). */
  egress?: StreamEgress;
  /** Opt-in self-signed TLS bypass for user-configured self-hosted NAS/WebDAV. */
  allowInsecureTls?: boolean;
  /** Strips Authorization across 3xx redirects (Alist/OpenList/WebDAV). */
  stripAuthOnRedirect?: boolean;
}

export type QualityLevel =
  | "standard"
  | "higher"
  | "exhigh"
  | "lossless"
  | "hires"
  | "jymaster";

export interface TrackBasicMeta {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  source?: string;
  externalId?: string;
}

export interface PlaybackBusEvent {
  type: "track_start" | "track_progress" | "track_end";
  track: TrackBasicMeta;
  positionSec: number;
  durationSec: number;
  /** Guaranteed true only when duration >= 30s and played >= 50% or >= 240s. */
  scrobbleEligible: boolean;
}

export interface PluginContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly pluginId: string;
  readonly ariaVersion: string;
  readonly http: {
    fetch(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<Response>;
  };
  readonly secrets: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };
  readonly storage: {
    getJson<T = unknown>(key: string): Promise<T | null>;
    setJson<T = unknown>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
  };
  getConfig(): Promise<TConfig>;
  readonly host?: {
    getYoutubeProxy(): Promise<string | null>;
    resolveYoutubeProxyRelay(uri: string): Promise<string | null>;
    getSourceAuth(): Promise<Record<string, unknown>>;
    setSourceAuth(patch: Record<string, unknown>): Promise<void>;
  };
  requestWebviewAuth?(opts: {
    url: string;
    targetDomain: string;
    title: string;
  }): Promise<{ cookies: Record<string, string> }>;
  onPlaybackEvent?(handler: (event: PlaybackBusEvent) => void): () => void;
}

export interface AriaPluginUiLayout {
  navPosition?: "top" | "floating-top";
  playerLayout?: "classic" | "mirrored" | "vinyl" | "theater" | "compact";
  sidePanelPosition?: "right" | "left" | "hidden";
  cornerStyle?: "round" | "soft" | "sharp";
  density?: "comfortable" | "compact";
  lyricsAlign?: "left" | "center";
}

export interface PluginContributions<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  source?: Record<string, (...args: never[]) => Promise<unknown>>;
  streamResolver?: {
    resolve(meta: TrackBasicMeta, preferredQuality?: QualityLevel): Promise<StreamMeta | null>;
  };
  lyricsProvider?: {
    search(meta: TrackBasicMeta): Promise<unknown[]>;
    fetch(id: string): Promise<unknown>;
  };
  lyricsProcessor?: {
    transform(lines: unknown[], meta: TrackBasicMeta): Promise<unknown[]>;
  };
  metadataScraper?: {
    lookup(meta: TrackBasicMeta): Promise<Record<string, unknown> | null>;
  };
  httpIntegration?: {
    onPlaybackEvent(event: PlaybackBusEvent): Promise<void>;
  };
  uiTheme?: {
    getStylesheet(config: TConfig):
      | Promise<{ css: string; attributes?: Record<string, string>; layout?: AriaPluginUiLayout }>
      | { css: string; attributes?: Record<string, string>; layout?: AriaPluginUiLayout };
  };
  dispose?(): Promise<void>;
}

export type PluginActivateFn<TConfig extends Record<string, unknown> = Record<string, unknown>> = (
  ctx: PluginContext<TConfig>,
) => Promise<PluginContributions<TConfig>> | PluginContributions<TConfig>;

export function defineAriaPlugin<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  activate: PluginActivateFn<TConfig>,
): PluginActivateFn<TConfig> {
  return activate;
}
