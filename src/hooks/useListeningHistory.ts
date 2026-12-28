import { useEffect, useRef, useState } from "react";
import type { Track } from "@/data/music";
import { api, ApiError } from "@/lib/api";
import { getPlaybackTime, subscribePlaybackTime } from "@/lib/playbackClock";
import { parseDuration } from "@/lib/playerPresentation";
import {
  changedHistoryAccounts, confirmsRecentPlay, historyTarget, ListeningSession,
  type HistoryAccounts, type HistorySource, type RecentPlayCheck,
} from "@/lib/listeningHistory";

type SyncState = "sending" | "submitted" | "failed" | "sign-in" | "waiting" | "verified";
const preferenceKey = "aria-playback-history-sync-v1";
type Recent = Awaited<ReturnType<typeof api.getRecentNeteasePlays>>["entries"];

export function useListeningHistory(track: Track, iteration: number, playing: boolean, duration: number,
  speed: number, accounts: HistoryAccounts, playlistId?: string) {
  const [enabled, setEnabled] = useState(() => {
    try { return window.localStorage.getItem(preferenceKey) !== "off"; } catch { return false; }
  });
  const [states, setStates] = useState<Partial<Record<HistorySource, SyncState>>>({});
  const [recent, setRecent] = useState<Recent | null>(null);
  const [recentStatus, setRecentStatus] = useState<"idle" | "loading" | "error">("idle");
  const lastNetease = useRef<RecentPlayCheck | null>(null);
  const recentEntries = useRef<Recent>([]);
  const scopes = useRef(enabled ? accounts : null);
  const verifyTimer = useRef<number | undefined>(undefined);
  const reading = useRef<AbortController | null>(null);
  const requests = useRef(new Map<HistorySource, AbortController>());
  const retry = useRef(new Map<HistorySource, () => void>());
  const current = useRef<{ key: string; session: ListeningSession } | null>(null);
  const target = historyTarget(track);
  const source = target?.source;
  const id = target?.id;
  const account = enabled && source ? accounts[source] : null;
  const active = Boolean(account && playing);
  const catalogSeconds = parseDuration(track.duration);

  async function checkRecent() {
    if (!scopes.current?.netease) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setRecentStatus("loading");
    try {
      const response = await api.getRecentNeteasePlays(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
      if (controller.signal.aborted) return;
      if (!Array.isArray(response.entries)) throw new Error("Missing recent plays");
      recentEntries.current = response.entries;
      setRecent(response.entries);
      setRecentStatus("idle");
      const last = lastNetease.current;
      if (last && confirmsRecentPlay(last, response.entries)) {
        window.clearTimeout(verifyTimer.current);
        lastNetease.current = null;
        setStates(previous => ({ ...previous, netease: "verified" }));
      }
    } catch {
      if (!controller.signal.aborted) setRecentStatus("error");
    }
  }

  useEffect(() => {
    const next = enabled ? accounts : null;
    const changed = changedHistoryAccounts(scopes.current, next);
    scopes.current = next;
    if (!changed.length) return;
    for (const key of changed) {
      requests.current.get(key)?.abort();
      requests.current.delete(key);
      retry.current.delete(key);
    }
    setStates(previous => {
      const updated = { ...previous };
      for (const key of changed) delete updated[key];
      return updated;
    });
    if (changed.includes("netease")) {
      window.clearTimeout(verifyTimer.current);
      reading.current?.abort();
      lastNetease.current = null;
      recentEntries.current = [];
      setRecent(null);
      setRecentStatus("idle");
    }
  }, [enabled, accounts]);

  useEffect(() => () => {
    window.clearTimeout(verifyTimer.current);
    reading.current?.abort();
    for (const controller of requests.current.values()) controller.abort();
    requests.current.clear();
    retry.current.clear();
  }, []);

  useEffect(() => {
    const key = JSON.stringify([track.id, source, id, iteration, account]);
    if (current.current?.key !== key) current.current = { key, session: new ListeningSession() };
    if (!active || !source || !id) return;
    const { session } = current.current;
    session.anchor(getPlaybackTime(), performance.now());
    return subscribePlaybackTime(() => {
      const report = session.advance(getPlaybackTime(), duration, performance.now(), speed, catalogSeconds);
      if (!report) return;
      const playId = crypto.randomUUID();
      if (source === "netease" && playlistId && /^\d{1,20}$/.test(playlistId)) report.playlistId = playlistId;
      // Match this submission, not a prior play of the same song. Allow
      // a small difference in wall clocks between the client and service.
      const since = Date.now() - 2000;
      const previous = recentEntries.current.find(item => item.id === id)?.playedAt ?? 0;
      const send = async () => {
        if (!account || scopes.current?.[source] !== account) return;
        retry.current.delete(source);
        requests.current.get(source)?.abort();
        if (source === "netease") {
          window.clearTimeout(verifyTimer.current);
          reading.current?.abort();
          lastNetease.current = null;
          setRecentStatus("idle");
        }
        const controller = new AbortController();
        requests.current.set(source, controller);
        const currentRequest = () => !controller.signal.aborted && requests.current.get(source) === controller;
        const update = (value: SyncState) => {
          if (currentRequest()) setStates(previous => ({ ...previous, [source]: value }));
        };
        update("sending");
        try {
          const separator = id.indexOf(":");
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]);
          const result = source === "subsonic"
            ? await api.scrobbleSubsonic(id.slice(0, separator), id.slice(separator + 1), true, signal)
            : await api.reportPlayback(source, id, report, playId, signal);
          if (!currentRequest()) return;
          if (!result.ok) throw new Error("Unconfirmed");
          if (source === "netease") {
            const pending = { id, since, previous };
            lastNetease.current = pending;
            update("waiting");
            verifyTimer.current = window.setTimeout(async () => {
              await checkRecent();
              if (currentRequest() && lastNetease.current === pending) {
                // Delayed cloud indexing only needs a second read, never a second write.
                verifyTimer.current = window.setTimeout(() => void checkRecent(), 15000);
              }
            }, 3500);
          } else update("submitted");
        } catch (error) {
          if (!currentRequest()) return;
          if (error instanceof ApiError && error.status === 401) update("sign-in");
          else {
            retry.current.set(source, send);
            update("failed");
          }
        }
      };
      void send();
    });
  }, [track.id, iteration, active, source, id, catalogSeconds, duration, speed, account, playlistId]);

  function toggle(value: boolean) {
    setEnabled(value);
    try { window.localStorage.setItem(preferenceKey, value ? "on" : "off"); } catch { /* Session only. */ }
  }

  return { enabled, toggle, states, recent, recentStatus, checkRecent,
    connections: { netease: !!accounts.netease, bilibili: !!accounts.bilibili,
      youtube: !!accounts.youtube, subsonic: !!accounts.subsonic },
    retry: (id: HistorySource) => { if (enabled && accounts[id]) retry.current.get(id)?.(); } };
}
export type HistorySync = ReturnType<typeof useListeningHistory>;
