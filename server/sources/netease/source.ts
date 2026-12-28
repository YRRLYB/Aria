import { z } from "zod";
import { NETEASE_NO_PLAYABLE_URL_MESSAGE, neteaseClient } from "../../clients/neteaseClient";
import { getNeteaseAccountSummary } from "../../services/neteaseService";
import { HttpError } from "../../utils/httpError";
import type { MusicSource, SourceSearchPage, SourceStreamMeta, SourceVideoMeta } from "../contract";
import {
  createListenTogetherRoom,
  endListenTogetherRoom,
  getListenTogetherInvites,
  getListenTogetherRoomState,
  getListenTogetherStatus,
  joinListenTogetherRoom,
  sendListenTogetherHeartbeat,
  sendListenTogetherInviteMessage,
  sendListenTogetherPlayCommand,
  syncListenTogetherPlaylist,
} from "./listenTogether";
import { neteaseManifest } from "./manifest";

/**
 * Thin adapter into the unified source contract. Only the shared core
 * (search / stream / lyrics / account) lives here; playlist writes, likes,
 * daily recommendations, cloud disk, encyclopedia and styles keep their
 * dedicated NetEase routes in server/index.ts.
 */
export const neteaseSource: MusicSource = {
  manifest: neteaseManifest,
  reportPlayback: (id, report) => neteaseClient.reportPlayback(id, report.playedSec, report.playlistId),
  getRecentPlays: () => neteaseClient.getRecentPlays(),

  async search({ query, mode, limit, offset }): Promise<SourceSearchPage> {
    const page: SourceSearchPage = { tracks: [], artists: [], playlists: [] };
    if (mode === "artists") {
      page.artists = await neteaseClient.searchArtists(query, limit);
    } else if (mode === "playlists") {
      page.playlists = await neteaseClient.searchPlaylists(query, limit);
    } else if (mode === "albums") {
      page.albums = (await neteaseClient.search(query, "albums", limit, offset)).albums;
    } else {
      page.tracks = (await neteaseClient.search(query, "tracks", limit, offset)).tracks;
    }
    return page;
  },

  async resolveStreamMeta(trackId, { level, refresh }): Promise<SourceStreamMeta> {
    const meta = await neteaseClient.getStreamMeta(trackId, level ?? "lossless", refresh);
    if (!meta.url) {
      throw new HttpError(404, NETEASE_NO_PLAYABLE_URL_MESSAGE, "NETEASE_URL_UNAVAILABLE");
    }
    return { ...meta, url: meta.url };
  },

  resolveVideoMeta(trackId, { qn, refresh }): Promise<SourceVideoMeta> {
    return neteaseClient.getMvMeta(trackId, { qn, refresh });
  },

  async getLyrics(trackId) {
    return neteaseClient.getLyrics(trackId);
  },

  async getAccount() {
    const account = await getNeteaseAccountSummary();
    return {
      connected: account.connected,
      nickname: account.nickname,
      userId: account.userId,
      avatarUrl: account.avatarUrl,
    };
  },

  async invokeExtension(action: string, payload?: unknown): Promise<unknown> {
    switch (action) {
      case "listenTogether.status":
        return getListenTogetherStatus();
      case "listenTogether.invites": {
        const parsed = z
          .object({ forceRefreshContacts: z.boolean().optional() })
          .parse(payload ?? {});
        return getListenTogetherInvites(parsed);
      }
      case "listenTogether.createRoom": {
        const parsed = z
          .object({
            songId: z.string().regex(/^\d+$/).optional(),
            trackIds: z.array(z.string().regex(/^\d+$/)).max(10_000).optional(),
            progressMs: z.number().min(0).optional(),
            playStatus: z.enum(["PLAY", "PAUSE"]).optional(),
          })
          .parse(payload ?? {});
        return createListenTogetherRoom(parsed);
      }
      case "listenTogether.join": {
        const parsed = z
          .object({
            input: z.string().max(1000).optional(),
            roomId: z.string().max(160).optional(),
            inviterId: z.string().max(40).optional(),
          })
          .parse(payload ?? {});
        return joinListenTogetherRoom(parsed);
      }
      case "listenTogether.roomState": {
        const parsed = z
          .object({
            roomId: z.string().min(1),
            includePlaylist: z.boolean().optional(),
          })
          .parse(payload ?? {});
        return getListenTogetherRoomState(parsed.roomId, parsed.includePlaylist);
      }
      case "listenTogether.heartbeat": {
        const parsed = z
          .object({
            roomId: z.string().min(1),
            songId: z.string().min(1),
            playStatus: z.enum(["PLAY", "PAUSE"]),
            progressMs: z.number().min(0),
          })
          .parse(payload ?? {});
        return sendListenTogetherHeartbeat(parsed);
      }
      case "listenTogether.command": {
        const parsed = z
          .object({
            roomId: z.string().min(1),
            commandType: z.enum(["PLAY", "PAUSE", "SEEK", "GOTO"]),
            progressMs: z.number().min(0),
            playStatus: z.enum(["PLAY", "PAUSE"]),
            formerSongId: z.string().optional(),
            targetSongId: z.string().min(1),
            clientSeq: z.number().int().min(0),
          })
          .parse(payload ?? {});
        return sendListenTogetherPlayCommand(parsed);
      }
      case "listenTogether.syncPlaylist": {
        const parsed = z
          .object({
            roomId: z.string().min(1),
            commandType: z.enum(["REPLACE", "PLAYMODE_CHANGE"]).optional(),
            version: z.number().int().min(1),
            displayList: z.array(z.string().regex(/^\d+$/)).max(10_000),
            randomList: z.array(z.string().regex(/^\d+$/)).max(10_000).optional(),
          })
          .parse(payload ?? {});
        return syncListenTogetherPlaylist(parsed);
      }
      case "listenTogether.sendInvite": {
        const parsed = z
          .object({
            roomId: z.string().min(1),
            targetUserId: z.string().regex(/^\d+$/),
            shareUrl: z.string().max(1000).optional(),
            songId: z.string().regex(/^\d+$/).optional(),
            songTitle: z.string().max(200).optional(),
            mode: z.enum(["song_card", "short_link"]).optional(),
          })
          .parse(payload ?? {});
        return sendListenTogetherInviteMessage(parsed);
      }
      case "listenTogether.endRoom": {
        const parsed = z.object({ roomId: z.string().min(1) }).parse(payload ?? {});
        return endListenTogetherRoom(parsed.roomId);
      }
      default:
        throw new HttpError(
          404,
          `Unsupported NetEase extension action: ${action}`,
          "EXTENSION_ACTION_NOT_FOUND",
        );
    }
  },
};
