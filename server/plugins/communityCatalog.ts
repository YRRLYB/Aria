import type { CommunityCapability, CommunityMethod } from "../../packages/plugin-sdk/community";
import type { ProviderAlbum, ProviderArtist, ProviderPlaylist, ProviderTrack } from "../providers/musicProvider";
import { isAriaLevel, SourceError, type AriaLevel, type MusicSource, type SourceManifest } from "../sources/contract";

type Row = Record<string, unknown>;
type Invoke = (method: CommunityMethod, ...args: unknown[]) => Promise<unknown>;

function row(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}
function list(value: unknown, limit = 500) {
  return Array.isArray(value) ? value.slice(0, limit).map(row) : [];
}
function text(value: unknown, max = 240) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function id(value: unknown) {
  const key = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : text(value, 257);
  return key.length <= 256 && key !== "." && key !== ".." && !/[\u0000-\u001f]/.test(key) ? key : "";
}
function positive(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function records(value: unknown, limit?: number) {
  return list(value, limit).filter(item => id(item.id));
}

const labels: Record<AriaLevel, ProviderTrack["quality"]> = {
  standard: "128K", higher: "128K", exhigh: "320K", lossless: "FLAC", hires: "Hi-Res", jymaster: "臻品",
};

/** Only expose declared read methods and translate their DTOs. Scripts cannot
 * choose another source, override playback routes, or inject authentication. */
export function communityCatalog(manifest: SourceManifest, features: readonly CommunityCapability[],
  invoke: Invoke, artwork: (candidate: unknown) => string | undefined): Partial<MusicSource> & Pick<MusicSource, "search"> {
  const source = manifest.id;
  const track = (item: Row): ProviderTrack => {
    const bitrate = positive(item.bitrate);
    const requested = Array.isArray(item.availableLevels)
      ? item.availableLevels.filter((value): value is AriaLevel => typeof value === "string" && isAriaLevel(value)) : [];
    const availableLevels: AriaLevel[] = requested.length ? [...new Set(requested)]
      : bitrate >= 256000 ? ["standard", "higher", "exhigh"] : bitrate >= 160000 ? ["standard", "higher"] : ["standard"];
    const currentLevel = typeof item.currentLevel === "string" && isAriaLevel(item.currentLevel)
      ? item.currentLevel : availableLevels.at(-1)!;
    return {
      source, id: id(item.id), title: text(item.title) || "未知歌曲", artist: text(item.artist) || "未知歌手",
      album: text(item.album) || manifest.name, duration: positive(item.duration),
      currentLevel, availableLevels, quality: labels[currentLevel], coverUrl: artwork(item.artwork ?? item.coverUrl),
      ...(bitrate ? { bitrate } : {}),
      ...(positive(item.sampleRate) ? { sampleRate: positive(item.sampleRate) } : {}),
      ...(id(item.albumId) ? { albumId: id(item.albumId) } : {}),
      ...(Array.isArray(item.artistIds) ? { artistIds: item.artistIds.slice(0, 32).map(id).filter(Boolean) } : {}),
    };
  };
  const artist = (item: Row): ProviderArtist => ({
    source, id: id(item.id), name: text(item.name), avatarUrl: artwork(item.avatarUrl ?? item.artwork) ?? null,
    trackCount: positive(item.trackCount), albumCount: positive(item.albumCount),
  });
  const album = (item: Row): ProviderAlbum => ({
    source, id: id(item.id), name: text(item.name), artist: text(item.artist), artistId: id(item.artistId) || null,
    coverUrl: artwork(item.artwork ?? item.coverUrl) ?? null, publishTime: positive(item.publishTime) || null,
    trackCount: positive(item.trackCount), description: text(item.description, 4096),
  });
  const playlist = (item: Row): ProviderPlaylist => ({
    source, id: id(item.id), name: text(item.name), trackCount: positive(item.trackCount), subscribed: false,
    coverColor: "#7567b7", coverUrl: artwork(item.artwork ?? item.coverUrl), description: text(item.description, 2048),
  });
  const all: Partial<MusicSource> = {};
  const caps = manifest.capabilities;
  if (features.includes("playlists")) {
    caps.playlistsRead = true;
    caps.searchModes.push("playlists");
    manifest.traits?.push("collection.playlists");
    all.getPlaylists = async () => records(await invoke("getPlaylists")).map(playlist);
    all.getPlaylistTracks = async key => {
      const result = row(await invoke("getPlaylistTracks", key));
      return { title: text(result.title), tracks: records(result.tracks, 2000).map(track) };
    };
  }
  if (features.includes("albums")) {
    caps.albumDetail = true;
    caps.searchModes.push("albums");
    all.getAlbum = async key => {
      const result = row(await invoke("getAlbum", key));
      const info = album(row(result.album));
      if (!info.id || !info.name) throw new SourceError("UNAVAILABLE", "专辑信息不完整", { source });
      return { album: info, tracks: records(result.tracks).map(track) };
    };
  }
  if (features.includes("artists")) {
    caps.artistDetail = true;
    caps.searchModes.push("artists");
    all.getArtistDetail = async key => {
      const result = row(await invoke("getArtistDetail", key));
      const info = artist(row(result.artist));
      if (!info.id || !info.name) throw new SourceError("UNAVAILABLE", "歌手信息不完整", { source });
      return { artist: info, description: text(result.description, 8192),
        sections: list(result.sections, 24).map(section => ({ title: text(section.title), text: text(section.text, 4096) })) };
    };
    all.getArtistTracks = async (key, limit, offset) => {
      const result = row(await invoke("getArtistTracks", key, limit, offset));
      return { tracks: records(result.tracks, limit).map(track), more: result.more === true };
    };
    all.getArtistAlbums = async (key, limit, offset) => {
      const result = row(await invoke("getArtistAlbums", key, limit, offset));
      return { albums: records(result.albums, limit).map(album), more: result.more === true };
    };
  }
  if (features.includes("daily")) {
    caps.recommendations = true;
    manifest.traits?.push("discovery.daily");
    all.getDailyRecommendTracks = async (_signal, options) => records(await invoke("getDailyRecommendTracks", { refresh: !!options?.refresh })).map(track);
  }
  if (features.includes("roam")) {
    caps.recommendations = true;
    manifest.traits?.push("discovery.radar");
    all.getRoamTracks = async (limit, excludeIds) =>
      records(await invoke("getRoamTracks", limit, excludeIds.slice(0, 100)), limit).map(track);
  }
  if (features.includes("discovery")) {
    manifest.traits?.push("discovery.explore");
    all.getDiscovery = async () => {
      const result = row(await invoke("getDiscovery"));
      return {
        quickPicks: records(result.quickPicks).map(track), trendingTracks: records(result.trendingTracks).map(track),
        charts: records(result.charts).map(playlist), playlists: records(result.playlists).map(playlist),
        moods: records(result.moods, 80).map(item => ({ id: id(item.id), name: text(item.name), query: text(item.query) })),
      };
    };
  }
  return {
    ...all,
    async search({ query, limit, offset, mode }) {
      if (!caps.searchModes.includes(mode)) return { tracks: [], artists: [], playlists: [], albums: [] };
      const type = { tracks: "music", playlists: "playlist", artists: "artist", albums: "album" }[mode];
      const result = row(await invoke("search", query, Math.floor(offset / Math.max(1, limit)) + 1, type, { limit, offset }));
      const items = records(result.data, limit);
      return {
        tracks: mode === "tracks" ? items.map(track) : [], artists: mode === "artists" ? items.map(artist) : [],
        playlists: mode === "playlists" ? items.map(playlist) : [], albums: mode === "albums" ? items.map(album) : [],
      };
    },
  };
}
