import type { Track } from "@/data/music";
import { api } from "@/lib/api";
import { getSourceLabel } from "./trackLabels";

export type CrossSourceCandidate = {
  track: Track;
  score: number;
  confidence: "high" | "medium" | "low";
  durationDiffSec: number | null;
  tags: string[];
};

export type CrossSourceBinding = {
  originTrackId: string;
  target: Track;
  boundAt: number;
  mode: "manual" | "auto";
};

const BINDINGS_STORAGE_KEY = "aria-cross-source-bindings-v1";
const AUTO_RESCUE_STORAGE_KEY = "aria-auto-cross-source-v1";
const MAX_BINDINGS = 500;

export function parseDurationSeconds(duration?: string | null): number | null {
  if (!duration || duration === "--:--") return null;
  const parts = duration.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

export function normalizeTrackText(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .toLowerCase()
    .replace(/\([^)]*(?:live|现场|伴奏|instrumental|karaoke|off\s*vocal|remix|dj|cover|翻唱|official|mv|ver\.|version|demo|remaster|hi-?res|feat\.?|ft\.?|主题曲|片尾曲|片头曲|插曲|影视)[^)]*\)/gi, " ")
    .replace(/（[^）]*(?:live|现场|伴奏|instrumental|karaoke|off\s*vocal|remix|dj|cover|翻唱|official|mv|ver\.|version|demo|remaster|hi-?res|feat\.?|ft\.?|主题曲|片尾曲|片头曲|插曲|影视)[^）]*）/gi, " ")
    .replace(/\[[^\]]*(?:live|现场|伴奏|instrumental|remix|dj|cover|hi-?res|flac|mv)[^\]]*\]/gi, " ")
    .replace(/【[^】]*】/g, " ")
    .replace(/\b(?:feat\.?|ft\.?)\b.*$/gi, " ")
    .replace(/[\s/·・,，、.&＆_\-—–~!！?？'’"“”`()（）[\]{}]+/g, " ")
    .trim();
}

function stripPairedBrackets(value: string): string {
  let current = value;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = current
      .replace(/\([^()]*\)/g, " ")
      .replace(/（[^（）]*）/g, " ")
      .replace(/\[[^[\]]*\]/g, " ")
      .replace(/［[^［］]*］/g, " ")
      .replace(/【[^【】]*】/g, " ");
    if (next === current) break;
    current = next;
  }
  return current;
}

export function buildCrossSourceSearchQuery(title?: string | null, artist?: string | null): string {
  const rawTitle = (title ?? "").trim();
  let cleanTitle = stripPairedBrackets(rawTitle)
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\b.*$/i, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—/·・]+|[\s\-–—/·・]+$/g, "")
    .trim();

  if (!cleanTitle && rawTitle) {
    cleanTitle = rawTitle
      .replace(/[()（）[\]［］【】]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const artistParts = stripPairedBrackets(artist ?? "")
    .split(/[/、,，&＆]+/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => {
      if (!part) return false;
      const lower = part.toLowerCase();
      return lower !== "未知歌手" && lower !== "unknown artist" && lower !== "unknown";
    })
    .slice(0, 2);

  const cleanArtist = artistParts.join(" ");
  if (!cleanTitle) return cleanArtist;
  if (!cleanArtist) return cleanTitle;
  if (cleanTitle.toLowerCase().includes(cleanArtist.toLowerCase())) {
    return cleanTitle;
  }
  return `${cleanTitle} ${cleanArtist}`.trim();
}

export type VersionFlags = {
  live: boolean;
  instrumental: boolean;
  remix: boolean;
  cover: boolean;
  spedUp: boolean;
};

export function detectVersionFlags(title?: string | null): VersionFlags {
  const text = (title ?? "").toLowerCase();
  return {
    live: /\b(live|concert|巡演)\b|现场/.test(text),
    instrumental: /\b(instrumental|karaoke|off\s*vocal|inst\.?)\b|伴奏|纯音乐|消音/.test(text),
    remix: /\b(remix|bootleg|mashup|dj)\b|电音版/.test(text),
    cover: /\b(cover)\b|翻唱/.test(text),
    spedUp: /\b(sped\s*up|nightcore|slowed)\b|加速版|变速版/.test(text),
  };
}

function tokenize(text: string): string[] {
  if (!text) return [];
  return text.split(/\s+/).filter(Boolean);
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const compactA = a.replace(/\s+/g, "");
  const compactB = b.replace(/\s+/g, "");
  if (compactA === compactB) return 1;
  if (compactA.length < 2 || compactB.length < 2) {
    return compactA.includes(compactB) || compactB.includes(compactA) ? 0.85 : 0;
  }
  const bigrams = new Map<string, number>();
  for (let i = 0; i < compactA.length - 1; i += 1) {
    const bg = compactA.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < compactB.length - 1; i += 1) {
    const bg = compactB.slice(i, i + 2);
    const count = bigrams.get(bg) ?? 0;
    if (count > 0) {
      overlap += 1;
      bigrams.set(bg, count - 1);
    }
  }
  return (2 * overlap) / (compactA.length - 1 + (compactB.length - 1));
}

export function resolveCandidateStreamUrl(track: Track): string | undefined {
  if (track.streamUrl) return api.resolveUrl(track.streamUrl);
  if (track.source === "local") return api.getTrackStreamUrl(track.id);
  const rawId = track.providerId ?? track.id.replace(/^[a-z]+:/, "");
  if (!rawId) return undefined;
  if (track.source === "netease" || track.source === "cloud") {
    return api.resolveUrl(`/api/providers/netease/tracks/${encodeURIComponent(rawId)}/stream`);
  }
  return api.getSourceStreamUrl(track.source, rawId);
}

export function scoreCrossSourceCandidate(origin: Track, candidate: Track): CrossSourceCandidate {
  const originTitle = normalizeTrackText(origin.title);
  const candTitle = normalizeTrackText(candidate.title);
  const originArtist = normalizeTrackText(origin.artist);
  const candArtist = normalizeTrackText(candidate.artist);

  let score = 0;
  const tags: string[] = [];

  // 1. Title similarity (0 - 45)
  const titleSim = diceSimilarity(originTitle, candTitle);
  if (originTitle && candTitle && originTitle === candTitle) {
    score += 45;
  } else if (originTitle && candTitle && (candTitle.includes(originTitle) || originTitle.includes(candTitle))) {
    score += Math.round(32 + titleSim * 10);
  } else {
    score += Math.round(titleSim * 40);
  }

  // 2. Artist similarity (0 - 30)
  const originTokens = tokenize(originArtist);
  const candTokens = tokenize(candArtist);
  const artistSim = diceSimilarity(originArtist, candArtist);
  const tokenMatched =
    originTokens.length > 0 &&
    candTokens.some((ct) => originTokens.some((ot) => ct === ot || ct.includes(ot) || ot.includes(ct)));
  if (originArtist && candArtist && originArtist === candArtist) {
    score += 30;
  } else if (tokenMatched || artistSim >= 0.72) {
    score += Math.round(22 + artistSim * 8);
  } else if (originArtist && candTitle.includes(originArtist)) {
    // Video platforms (Bilibili / YouTube) often place artist inside the title
    score += 18;
  } else {
    score += Math.round(artistSim * 14);
  }

  // 3. Duration consistency (0 - 20)
  const originDur = parseDurationSeconds(origin.duration);
  const candDur = parseDurationSeconds(candidate.duration);
  const durationDiffSec = originDur !== null && candDur !== null ? Math.abs(originDur - candDur) : null;
  if (durationDiffSec !== null) {
    if (durationDiffSec <= 3) {
      score += 20;
      tags.push("时长一致");
    } else if (durationDiffSec <= 8) {
      score += 13;
    } else if (durationDiffSec <= 18) {
      score += 5;
    } else if (durationDiffSec > 30) {
      score -= 22;
    }
  }

  // 4. Version-mismatch guard (avoid replacing studio original with Cover/伴奏/Live/DJ)
  const originFlags = detectVersionFlags(origin.title);
  const candFlags = detectVersionFlags(candidate.title);
  if (originFlags.live !== candFlags.live) score -= 18;
  if (originFlags.instrumental !== candFlags.instrumental) score -= 28;
  if (originFlags.remix !== candFlags.remix) score -= 20;
  if (originFlags.cover !== candFlags.cover) score -= 24;
  if (originFlags.spedUp !== candFlags.spedUp) score -= 24;

  // 5. Audio quality & availability bonus / VIP penalty
  if (candidate.quality === "Hi-Res" || candidate.quality === "臻品") {
    score += 6;
    tags.push("无损优先");
  } else if (candidate.quality === "FLAC" || candidate.quality === "Lossless") {
    score += 5;
    tags.push("无损优先");
  }
  if (candidate.source === "local") {
    score += 4;
    tags.push("本地曲库");
  } else if (candidate.source === "subsonic" || candidate.source === "webdav") {
    score += 3;
    tags.push("私有云");
  }
  if (candidate.vip) {
    score -= 18;
    tags.push("VIP 受限");
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
  const confidence: CrossSourceCandidate["confidence"] =
    clampedScore >= 72 ? "high" : clampedScore >= 46 ? "medium" : "low";
  if (confidence === "high") {
    tags.unshift("高度匹配");
  }

  return {
    track: candidate,
    score: clampedScore,
    confidence,
    durationDiffSec,
    tags: Array.from(new Set(tags)),
  };
}

export function applyCrossSourceBindingToTrack(origin: Track, binding: CrossSourceBinding): Track {
  const target = binding.target;
  const resolvedStream = resolveCandidateStreamUrl(target);
  return {
    ...origin,
    originTrackId: origin.id,
    providerId: target.providerId ?? target.id.replace(/^[a-z]+:/, ""),
    source: target.source,
    streamUrl: resolvedStream,
    quality: target.quality,
    bitrate: target.bitrate ?? null,
    sampleRate: target.sampleRate ?? null,
    currentLevel: target.currentLevel ?? null,
    availableLevels: target.availableLevels,
    localPath: target.localPath,
    mediaKind: target.mediaKind,
    nativeDevice: target.nativeDevice,
    nativeStart: target.nativeStart,
    nativeEnd: target.nativeEnd,
    cdReadQuality: target.cdReadQuality,
    requiresNativePlayback: target.requiresNativePlayback,
    privateCloudInstanceId: target.privateCloudInstanceId,
    vip: target.vip,
  };
}

export function readCrossSourceBindings(): Record<string, CrossSourceBinding> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BINDINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CrossSourceBinding>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, CrossSourceBinding> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && typeof entry === "object" && entry.originTrackId && entry.target?.id) {
        out[key] = entry;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCrossSourceBindings(bindings: Record<string, CrossSourceBinding>): void {
  if (typeof window === "undefined") return;
  try {
    const entries = Object.entries(bindings)
      .sort((a, b) => (b[1]?.boundAt ?? 0) - (a[1]?.boundAt ?? 0))
      .slice(0, MAX_BINDINGS);
    window.localStorage.setItem(BINDINGS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore quota errors
  }
}

export function readAutoCrossSourceEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(AUTO_RESCUE_STORAGE_KEY);
    if (raw === "0" || raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

export function writeAutoCrossSourceEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTO_RESCUE_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors
  }
}

export function crossSourceNameLabel(source: Track["source"]): string {
  switch (source) {
    case "local":
      return "本地";
    case "cloud":
      return "云盘";
    case "netease":
      return "网易云";
    case "qq":
      return "QQ 音乐";
    case "bilibili":
      return "B站";
    case "youtube":
      return "YouTube";
    case "subsonic":
      return "Navidrome";
    case "webdav":
      return "WebDAV";
    default:
      return getSourceLabel(source);
  }
}
