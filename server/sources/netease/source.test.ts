import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../../utils/httpError";

const mocks = vi.hoisted(() => ({
  getListenTogetherStatus: vi.fn(),
  getListenTogetherRoomState: vi.fn(),
  createListenTogetherRoom: vi.fn(),
  endListenTogetherRoom: vi.fn(),
}));

vi.mock("../../clients/neteaseClient", () => ({
  NETEASE_NO_PLAYABLE_URL_MESSAGE: "unavailable",
  neteaseClient: {},
}));

vi.mock("../../services/neteaseService", () => ({
  getNeteaseAccountSummary: vi.fn(),
}));

vi.mock("./listenTogether", () => ({
  getListenTogetherStatus: mocks.getListenTogetherStatus,
  getListenTogetherInvites: vi.fn(),
  createListenTogetherRoom: mocks.createListenTogetherRoom,
  joinListenTogetherRoom: vi.fn(),
  getListenTogetherRoomState: mocks.getListenTogetherRoomState,
  sendListenTogetherHeartbeat: vi.fn(),
  sendListenTogetherPlayCommand: vi.fn(),
  syncListenTogetherPlaylist: vi.fn(),
  sendListenTogetherInviteMessage: vi.fn(),
  endListenTogetherRoom: mocks.endListenTogetherRoom,
}));

import { neteaseSource } from "./source";

describe("neteaseSource invokeExtension bridge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("routes listenTogether actions to listenTogether module functions", async () => {
    mocks.getListenTogetherStatus.mockResolvedValue({ connected: true, activeRoomId: "r1" });
    mocks.getListenTogetherRoomState.mockResolvedValue({ roomId: "r1", playStatus: "PLAY" });
    mocks.createListenTogetherRoom.mockResolvedValue({ roomInfo: { roomId: "r2" } });
    mocks.endListenTogetherRoom.mockResolvedValue({ ok: true });

    await expect(neteaseSource.invokeExtension?.("listenTogether.status")).resolves.toEqual({
      connected: true,
      activeRoomId: "r1",
    });
    await expect(
      neteaseSource.invokeExtension?.("listenTogether.roomState", {
        roomId: "r1",
        includePlaylist: true,
      }),
    ).resolves.toEqual({ roomId: "r1", playStatus: "PLAY" });
    expect(mocks.getListenTogetherRoomState).toHaveBeenCalledWith("r1", true);

    await expect(
      neteaseSource.invokeExtension?.("listenTogether.createRoom", { songId: "12345" }),
    ).resolves.toEqual({ roomInfo: { roomId: "r2" } });
    expect(mocks.createListenTogetherRoom).toHaveBeenCalledWith({ songId: "12345" });

    await expect(
      neteaseSource.invokeExtension?.("listenTogether.endRoom", { roomId: "r2" }),
    ).resolves.toEqual({ ok: true });
    expect(mocks.endListenTogetherRoom).toHaveBeenCalledWith("r2");
  });

  it("throws 404 HttpError for unsupported extension actions", async () => {
    await expect(neteaseSource.invokeExtension?.("unknown.action")).rejects.toMatchObject({
      status: 404,
      code: "EXTENSION_ACTION_NOT_FOUND",
    } satisfies Partial<HttpError>);
  });
});
