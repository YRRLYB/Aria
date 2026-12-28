import { api, type ProviderArtist } from "./api";
import { providerArtistToUiArtist, type ArtistSummary } from "./artists";
import { memoryLimits, trimMapCache } from "./memoryCache";

const storageKey = "aria-artist-avatars-v1";
const hour = 3600_000;
const day = 24 * hour;
type Entry = { updated: number; artist: ProviderArtist | null };
type StorageAccess = Pick<Storage, "getItem" | "setItem">;

// Store only public provider metadata. The existing image proxy handles
// binary disk caching. Rebuild its loopback address for each desktop session.
function publicAvatar(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 1024) return null;
  try {
    const image = new URL(url);
    if (!/^https?:$/.test(image.protocol) || image.username || image.password || image.port ||
        !/(^|\.)(music\.126\.net|music\.163\.com|gtimg\.cn|qpic\.y\.qq\.com)$/.test(image.hostname)) return null;
    image.search = "";
    image.hash = "";
    return image.href;
  } catch { return null; }
}

function metadata(artist: ProviderArtist | null): ProviderArtist | null {
  if (!artist || (artist.source !== "netease" && artist.source !== "qq") ||
      typeof artist.id !== "string" || !artist.id || typeof artist.name !== "string") return null;
  return { id: artist.id.slice(0, 128), name: artist.name.slice(0, 180), source: artist.source, avatarUrl: publicAvatar(artist.avatarUrl) };
}

function localCache() {
  try { return window.localStorage; } catch { return null; }
}

export function createArtistAvatarCache(storage: StorageAccess | null = localCache(), now = Date.now) {
  const entries = new Map<string, Entry>();
  const pending = new Map<string, Promise<ArtistSummary | null>>();
  const retryAfter = new Map<string, number>();
  const keyFor = (name: string) => name.trim().toLowerCase();
  let dirty = false;
  try {
    const raw = JSON.parse(storage?.getItem(storageKey) || "[]");
    if (Array.isArray(raw)) for (const row of raw.slice(-memoryLimits.artistAvatarCache)) {
      if (!Array.isArray(row) || typeof row[0] !== "string") continue;
      const [name, entry] = row;
      const age = now() - entry?.updated;
      if (!Number.isFinite(entry?.updated) || age < 0 || age >= day * 30) continue;
      const artist = metadata(entry.artist);
      if (!artist && entry.artist !== null) continue;
      entries.set(keyFor(name), { updated: entry.updated, artist });
    }
  } catch { /* Invalid or unavailable storage is a cold cache. */ }

  function current(name: string) {
    const entry = entries.get(keyFor(name));
    return entry && now() - entry.updated < (entry.artist?.avatarUrl ? 7 * day : 2 * hour) ? entry : null;
  }

  function lookup(name: string): Promise<ArtistSummary | null> {
    const key = keyFor(name);
    const hit = current(key);
    if (hit) return Promise.resolve(hit.artist && providerArtistToUiArtist(hit.artist));
    const task = pending.get(key);
    if (task) return task;
    const request = api.lookupArtist(name).then(({ artist }) => {
      const clean = metadata(artist);
      const previous = entries.get(key)?.artist;
      // A temporarily empty artwork field shouldn't replace a working portrait.
      if (clean && !clean.avatarUrl && previous?.source === clean.source && previous.id === clean.id) {
        clean.avatarUrl = previous.avatarUrl;
      }
      entries.delete(key);
      entries.set(key, { artist: clean, updated: now() });
      trimMapCache(entries, memoryLimits.artistAvatarCache);
      retryAfter.delete(key);
      dirty = true;
      return artist ? providerArtistToUiArtist(clean ?? artist) : null;
    }, error => {
      retryAfter.set(key, now() + 60_000);
      trimMapCache(retryAfter, memoryLimits.artistAvatarCache);
      throw error;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  }

  return {
    lookup,
    needsLookup: (name: string) => !current(name) && (retryAfter.get(keyFor(name)) ?? 0) <= now(),
    invalidate(name: string) {
      entries.delete(keyFor(name));
      retryAfter.delete(keyFor(name));
      dirty = true;
    },
    snapshot(): Record<string, string | null> {
      return Object.fromEntries([...entries].map(([key, { artist }]) => [
        key, artist ? providerArtistToUiArtist(artist).avatarUrl ?? null : null,
      ]));
    },
    flush() {
      if (!dirty) return;
      try { storage?.setItem(storageKey, JSON.stringify([...entries])); }
      catch { /* Retain the bounded memory cache when localStorage is full. */ }
      dirty = false;
    },
  };
}
