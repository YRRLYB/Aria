import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LocalPlaylistSurface } from "@/components/music/LocalPlaylistSurfaces";
import { tracks, type Track } from "@/data/music";
import type { LocalPlaylist } from "./localPlaylists";
import { parseSourceFromTrackId } from "./localPlaylists";
import {
  batchRescueTracks,
  findUnavailableTracks,
  isTrackSourceUnavailable,
} from "./playlistRescue";

const pluginTrack: Track = {
  ...tracks[0],
  id: "plugin:lx-demo:song-99",
  providerId: "song-99",
  source: "plugin:lx-demo",
  title: "Nightfall Reverie",
  artist: "Aria Ensemble",
  album: "Snapshots Vol.1",
  duration: "03:45",
  quality: "FLAC",
};

describe("RFC §5.3 plugin:* TrackKey parsing, unavailable snapshot markers & batch rescue", () => {
  it("parses 3-segment plugin:* TrackKeys accurately without truncating shortId", () => {
    expect(parseSourceFromTrackId("plugin:lx-demo:song:99")).toBe("plugin:lx-demo");
    expect(parseSourceFromTrackId("netease:123456")).toBe("netease");
    expect(parseSourceFromTrackId("local-file-1")).toBe("local");
  });

  it("identifies unavailable online/plugin snapshots unless rescued or local", () => {
    const enabled = new Set<string>(["netease", "qq"]);
    expect(isTrackSourceUnavailable(pluginTrack, enabled)).toBe(true);
    expect(
      isTrackSourceUnavailable(pluginTrack, enabled, new Set([pluginTrack.id])),
    ).toBe(false);
    expect(isTrackSourceUnavailable({ id: "local-1", source: "local" }, enabled)).toBe(false);
    expect(isTrackSourceUnavailable({ id: "netease:1", source: "netease" }, enabled)).toBe(false);
    expect(isTrackSourceUnavailable(pluginTrack, null)).toBe(false);

    const unavailable = findUnavailableTracks(
      [tracks[0], pluginTrack],
      enabled,
      new Set(),
    );
    expect(unavailable.map((t) => t.id)).toEqual([pluginTrack.id]);
  });

  it("rescues unavailable snapshot tracks via metadata search and renders badge + batch action in UI", async () => {
    const candidateTrack: Track = {
      ...tracks[0],
      id: "qq:mid-777",
      providerId: "mid-777",
      source: "qq",
      title: pluginTrack.title,
      artist: pluginTrack.artist,
      album: pluginTrack.album,
      duration: "03:45",
      quality: "FLAC",
    };

    const searchFn = vi.fn().mockResolvedValueOnce([
      {
        track: candidateTrack,
        score: 96,
        confidence: "high",
        durationDiffSec: 0,
        tags: ["时长一致"],
      },
    ]);

    const res = await batchRescueTracks([pluginTrack], {
      localTracks: [],
      privateCloudTracks: [],
      searchFn,
    });

    expect(res.rescued).toHaveLength(1);
    expect(res.rescued[0]?.target.id).toBe("qq:mid-777");
    expect(res.failed).toEqual([]);

    const playlist: LocalPlaylist = {
      id: "local-playlist:test",
      name: "老歌单快照",
      trackIds: [pluginTrack.id],
      trackSnapshots: { [pluginTrack.id]: pluginTrack },
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    };

    const markup = renderToStaticMarkup(
      <LocalPlaylistSurface
        playlists={[playlist]}
        allTracks={[pluginTrack]}
        selectedPlaylist={playlist}
        selectedTracks={[pluginTrack]}
        storageError={false}
        enabledOnlineSources={new Set(["netease", "qq"])}
        rescuedTrackIds={new Set()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onCreate={vi.fn(() => playlist)}
        onRename={vi.fn()}
        onDelete={vi.fn()}
        onAdd={vi.fn()}
        onRemove={vi.fn()}
        onSyncReference={vi.fn()}
        onPickTrack={vi.fn()}
        onRescueTrack={vi.fn()}
        onBatchRescueTracks={vi.fn()}
      />,
    );

    expect(markup).toContain("一键批量换源 (1)");
    expect(markup).toContain("来源插件未启用");
    expect(markup).toContain("Nightfall Reverie");
    expect(markup).toContain("插件·lx-demo");
  });
});
