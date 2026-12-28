import type { UiPlaybackBusEvent } from "./pluginsApi";

export type PlaybackTrackRef = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  source?: string;
  externalId?: string;
};

/**
 * RFC-001 §4.3: Scrobble eligibility requires tracks of >= 30s played at least
 * half of total duration or at least 240s.
 */
export function isScrobbleEligible(positionSec: number, durationSec: number): boolean {
  if (!Number.isFinite(positionSec) || !Number.isFinite(durationSec)) return false;
  if (durationSec < 30 || positionSec < 0) return false;
  return positionSec >= durationSec * 0.5 || positionSec >= 240;
}

function toMeta(track: PlaybackTrackRef) {
  return {
    title: track.title,
    artist: track.artist,
    ...(track.album ? { album: track.album } : {}),
    ...(typeof track.durationSec === "number" && Number.isFinite(track.durationSec)
      ? { durationSec: track.durationSec }
      : {}),
    ...(track.source ? { source: track.source } : {}),
    ...(track.externalId ? { externalId: track.externalId } : {}),
  };
}

export class PlaybackScrobbleBus {
  private activeId: string | null = null;
  private endedTrackId: string | null = null;
  private startSent = false;
  private progressThresholdSent = false;

  constructor(private readonly emit: (event: UiPlaybackBusEvent) => Promise<unknown>) {}

  private fire(event: UiPlaybackBusEvent) {
    try {
      void this.emit(event).catch(() => undefined);
    } catch {
      // Never allow plugin dispatch errors to interrupt playback.
    }
  }

  onTrackStart(track: PlaybackTrackRef, durationSec: number) {
    if (this.activeId === track.id && this.startSent) return;
    this.activeId = track.id;
    this.endedTrackId = null;
    this.startSent = true;
    this.progressThresholdSent = false;
    this.fire({
      type: "track_start",
      track: toMeta(track),
      positionSec: 0,
      durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
      scrobbleEligible: false,
    });
  }

  onTrackProgress(track: PlaybackTrackRef, positionSec: number, durationSec: number) {
    if (this.activeId !== track.id) {
      // Ignore trailing EOF ticks that arrive immediately after onTrackEnd
      // before React commits the next track or restarts from zero.
      if (this.endedTrackId === track.id && isScrobbleEligible(positionSec, durationSec)) {
        return;
      }
      this.onTrackStart(track, durationSec);
    }
    if (this.progressThresholdSent) return;
    if (!isScrobbleEligible(positionSec, durationSec)) return;
    this.progressThresholdSent = true;
    this.fire({
      type: "track_progress",
      track: toMeta(track),
      positionSec,
      durationSec,
      scrobbleEligible: true,
    });
  }

  onTrackEnd(track: PlaybackTrackRef, positionSec: number, durationSec: number) {
    const safePos = Number.isFinite(positionSec) && positionSec >= 0 ? positionSec : 0;
    const safeDur = Number.isFinite(durationSec) && durationSec >= 0 ? durationSec : 0;
    this.fire({
      type: "track_end",
      track: toMeta(track),
      positionSec: safePos,
      durationSec: safeDur,
      scrobbleEligible: isScrobbleEligible(safePos, safeDur),
    });
    // Reset flags so repeat-one replays can scrobble on the next play.
    this.activeId = null;
    this.endedTrackId = track.id;
    this.startSent = false;
    this.progressThresholdSent = false;
  }
}
