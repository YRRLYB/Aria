import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { Track } from "@/data/music";
import type { NativeAudioState } from "@/lib/audioTypes";
import { nativePlaybackStateChanged, syncNativePlaybackClock } from "@/lib/nativePlaybackState";
import { api } from "@/lib/api";
import { commitPlaybackTime, getPlaybackTime } from "@/lib/playbackClock";
import { createGuardedAdvance, requestMediaPlayback, resumeMediaPosition } from "@/lib/mediaPlayback";
import { configureSpectrumAnalyser } from "@/lib/spectrumEngine";
import { equalizerFrequencies, type CompiledEqualizerChain } from "@/lib/equalizer";
import { uiVolumeToLinearGain, uiVolumeToMpvVolume } from "@/lib/audioVolume";
import { parseDuration, readCachedAudioSettings, writeCachedAudioSettings, type AudioOutputMode, type QualityLevel } from "@/lib/playerPresentation";
import loudnessProcessorUrl from "@/lib/loudnessProcessor.js?url&no-inline";

// Owns the media pipeline: the HTML audio element, the mpv native bridge
// (loading/progress/pause/volume/device + exclusive mode), output device
// enumeration and the Web Audio graph that feeds the spectrum visualizer.

/**
 * Configures a StereoPannerNode without tripping W3C / Chromium channelCountMode restrictions.
 */
export function configureStereoPannerNode(
  panner: Pick<StereoPannerNode, "pan" | "channelCount" | "channelCountMode" | "channelInterpretation">,
  channelBalance: number,
  monoAudio: boolean,
  currentTime: number,
) {
  const safeBalance = Number.isFinite(channelBalance)
    ? Math.max(-1, Math.min(1, channelBalance))
    : 0;
  const safeTime = Number.isFinite(currentTime) ? currentTime : 0;
  panner.pan.setTargetAtTime(safeBalance, safeTime, 0.02);
  try {
    // W3C Web Audio API forbids `channelCountMode = "max"` on StereoPannerNode
    // (throws NotSupportedError in Chromium); only `"clamped-max"` and `"explicit"` are valid.
    panner.channelCountMode = monoAudio ? "explicit" : "clamped-max";
    panner.channelCount = monoAudio ? 1 : 2;
    panner.channelInterpretation = "speakers";
  } catch {
    // Never let exotic Web Audio channel constraints crash the React tree.
  }
}

export function useAudioEngine(options: {
  activeTrack: Track;
  activeTrackId: string;
  idleTrackId: string;
  effectiveQualityLevel: QualityLevel;
  playing: boolean;
  volume: number;
  hifiEnabled: boolean;
  masterQualityEnabled: boolean;
  gaplessEnabled: boolean;
  normalizationEnabled: boolean;
  equalizerEnabled: boolean;
  equalizerBands: number[];
  equalizerChain?: CompiledEqualizerChain;
  channelBalance?: number;
  monoAudio?: boolean;
  playbackSpeed?: number;
  microFadeEnabled?: boolean;
  audioOutputMode: AudioOutputMode;
  pageVisible: boolean;
  analyserEnabled: boolean;
  videoMode: boolean;
  externalAudioActive?: boolean;
  pendingSeekRef: { current: number };
  pendingSeekTrackIdRef?: { current: string | null };
  setPlaying: (updater: (playing: boolean) => boolean) => void;
  setDurationSeconds: (seconds: number) => void;
  exclusiveMode: boolean;
  durationSeconds: number;
  handleTrackEnded: () => void;
  // Called when mpv advances to an entry that was appended for gapless
  // playback. The native engine owns the transition, but React still needs
  // to adopt the new track id so the analyser and progress UI follow it.
  handleNativeTrackAdvanced: (trackId: string) => void;
  pickRelativeTrack: (direction: 1 | -1) => void;
  hasMultipleQueueTracks: boolean;
  // Resolves the next queue entry (already URL-resolved) for gapless mpv
  // preloading; null when the next track cannot be preloaded.
  getNextPreload: () => { trackId: string; url: string } | null;
  onNativeTrackLoaded?: (trackId: string, durationSec: number) => void;
  onExclusiveFallback?: (reason: string) => void;
}) {
  const activeTrack = options.activeTrack;
  const [audioOutputDevices, setAudioOutputDevices] = useState<Array<{ id: string; label: string }>>([]);
  const [nativeAudioSupported, setNativeAudioSupported] = useState(() => Boolean(window.ariaDesktop?.nativeAudio?.supported));
  const [nativeAudioState, setNativeAudioState] = useState<NativeAudioState | null>(null);
  const [selectedSinkId, setSelectedSinkId] = useState(() => readCachedAudioSettings().sinkId ?? "default");
  const [nativePlaybackFailed, setNativePlaybackFailed] = useState(false);
  const [nativeAnalyserWakeToken, setNativeAnalyserWakeToken] = useState(0);
  const [normalizationError, setNormalizationError] = useState<string | null>(null);
  const [equalizerError, setEqualizerError] = useState<string | null>(null);
  const [normalizerReady, setNormalizerReady] = useState(false);
  const [deviceChangePrompt, setDeviceChangePrompt] = useState<string | null>(null);
  // 播放失败不能静默：以前 HTMLAudio/原生加载失败只会把 playing 置 false，
  // 用户点击后看起来“没反应”。这里保留一条可展示的具体原因。
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  // WASAPI 模式下渲染器只旁路取样；标准档 URL 拿不到时改用当前请求档位，
  // 否则原生音频在放、频谱却一直是空的。
  const [analyserFallbackEnabled, setAnalyserFallbackEnabled] = useState(false);

  // Browser/System output must remain a Chromium media session. The two
  // WASAPI choices use mpv: Shared exposes Aria as an application-audio
  // source for OOPZ, while Exclusive opens the endpoint outside the system
  // mixer. Audio CD playback always requires the native engine. Video mode
  // renders a muted visual companion and leaves this audio pipeline untouched.
  const nativePlaybackRequested = Boolean(
    nativeAudioSupported &&
      (options.audioOutputMode !== "system" || activeTrack.requiresNativePlayback),
  );
  // Do not silently send a failed WASAPI request back through Chromium. That
  // made the UI say "Exclusive" while Windows was still mixing the audio.
  const nativePlaybackEnabled = nativePlaybackRequested;

  // Online sources accept a ?level= override on their stream routes.
  const isAriaRoomStream = Boolean(
    activeTrack.id.startsWith("aria-room:") || activeTrack.streamUrl?.includes("/api/aria-room/"),
  );
  const isLiveStream =
    activeTrack.duration === "00:00" || activeTrack.duration === "0:00" || activeTrack.duration === "LIVE";
  const activeStreamUrl = useMemo(() => {
    if (!activeTrack.streamUrl) return null;
    const resolvedUrl = api.resolveUrl(activeTrack.streamUrl);
    if (
      isAriaRoomStream ||
      (activeTrack.source !== "netease" &&
        activeTrack.source !== "qq" &&
        activeTrack.source !== "bilibili" &&
        activeTrack.source !== "youtube" &&
        !activeTrack.source.startsWith("plugin:"))
    ) {
      return resolvedUrl;
    }

    const url = new URL(resolvedUrl, window.location.href);
    url.searchParams.set("level", options.effectiveQualityLevel);
    return url.href;
  }, [activeTrack.streamUrl, activeTrack.source, isAriaRoomStream, options.effectiveQualityLevel]);

  const analyserLevel = useMemo(() => {
    if (!nativePlaybackEnabled || analyserFallbackEnabled) return options.effectiveQualityLevel;
    // 优先用这首歌真实存在的最低档；有些歌没有标准档，硬编码 standard
    // 会让旁路 audio 无法加载，频谱就永远没有信号。
    const levels = activeTrack.availableLevels ?? [];
    for (const level of ["standard", "higher", "exhigh", "lossless", "hires", "jymaster"] as const) {
      if (levels.includes(level)) return level;
    }
    return options.effectiveQualityLevel;
  }, [activeTrack.availableLevels, analyserFallbackEnabled, nativePlaybackEnabled, options.effectiveQualityLevel]);

  const audioElementStreamUrl = useMemo(() => {
    if (!activeTrack.streamUrl || activeTrack.requiresNativePlayback) return null;
    // Avoid opening a duplicate loopback HTTP range stream for the silent analyser
    // when native mpv already owns an AriaRoom guest/host stream.
    if (nativePlaybackEnabled && isAriaRoomStream) return null;
    const resolvedUrl = api.resolveUrl(activeTrack.streamUrl);
    if (
      isAriaRoomStream ||
      (activeTrack.source !== "netease" &&
        activeTrack.source !== "qq" &&
        activeTrack.source !== "bilibili" &&
        activeTrack.source !== "youtube" &&
        !activeTrack.source.startsWith("plugin:"))
    ) {
      return resolvedUrl;
    }

    const url = new URL(resolvedUrl, window.location.href);
    // Native mpv owns the audible stream. The renderer copy is analyser-only,
    // so use the smallest real stream to avoid doubling decoder memory.
    url.searchParams.set("level", nativePlaybackEnabled ? analyserLevel : options.effectiveQualityLevel);
    return url.href;
  }, [
    activeTrack.streamUrl,
    activeTrack.requiresNativePlayback,
    activeTrack.source,
    analyserLevel,
    isAriaRoomStream,
    nativePlaybackEnabled,
    options.effectiveQualityLevel,
  ]);
  // 系统输出模式下 `<audio>` 就是实际出声主体；切到歌手页 / 列表页时
  // `options.analyserEnabled` 会变 false，绝不能因此扰动 `<audio>` 或挂起 AudioContext。
  const effectiveAnalyserEnabled = nativePlaybackEnabled ? options.analyserEnabled : true;

  const audioRef = useRef<HTMLAudioElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const nativeSilenceGainRef = useRef<GainNode | null>(null);
  const normalizerRef = useRef<AudioWorkletNode | null>(null);
  const preampGainRef = useRef<GainNode | null>(null);
  const equalizerFiltersRef = useRef<BiquadFilterNode[]>([]);
  const equalizerChainTopologyRef = useRef<string>("");
  const stereoPannerRef = useRef<StereoPannerNode | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);
  const pauseFadeTimerRef = useRef<number | null>(null);
  const normalizerLoadRef = useRef<Promise<void> | null>(null);
  const analyserOutputModeRef = useRef<"audible" | "normalized" | "silent" | null>(null);
  const nativeLoadedUrlRef = useRef<string | null>(null);
  const nativeAnalyserDelayUntilRef = useRef(0);
  const nativeLoadSequenceRef = useRef(0);
  const nativeSeekSequenceRef = useRef(0);
  const lastNativeRenderRef = useRef<NativeAudioState | null>(null);
  const audioErrorRef = useRef({ count: 0, lastAt: 0 });
  const startupRetryTimer = useRef<number | undefined>(undefined);
  const [retriedStartup, setRetriedStartup] = useState(false);
  const receivedMetadata = useRef(false);
  const latestPlaybackRef = useRef({ trackId: options.activeTrack.id, playing: options.playing, pickRelativeTrack: options.pickRelativeTrack });
  latestPlaybackRef.current = { trackId: options.activeTrack.id, playing: options.playing, pickRelativeTrack: options.pickRelativeTrack };
  const errorAdvanceRef = useRef<ReturnType<typeof createGuardedAdvance> | null>(null);
  if (!errorAdvanceRef.current) {
    errorAdvanceRef.current = createGuardedAdvance(() => ({
      trackId: latestPlaybackRef.current.trackId,
      playing: latestPlaybackRef.current.playing,
      advance: () => latestPlaybackRef.current.pickRelativeTrack(1),
    }));
  }
  const preloadKeyRef = useRef<string | null>(null);
  const handledGaplessGenerationRef = useRef(0);
  const previousStreamRef = useRef({ trackId: activeTrack.id, url: activeStreamUrl });
  const knownDeviceIdsRef = useRef<Set<string> | null>(null);
  const selectedSinkIdRef = useRef(selectedSinkId);
  selectedSinkIdRef.current = selectedSinkId;
  const externalAudioActive = Boolean(options.externalAudioActive);
  const enginePlaying = options.playing && !externalAudioActive;
  const externalAudioActiveRef = useRef(externalAudioActive);
  externalAudioActiveRef.current = externalAudioActive;
  const prevExternalAudioRef = useRef({ active: externalAudioActive, trackId: options.activeTrack.id });
  const resolvedEqualizerChain = useMemo<CompiledEqualizerChain>(() => {
    if (options.equalizerChain) return options.equalizerChain;
    return {
      preampDb: 0,
      filters: equalizerFrequencies.map((freq, index) => ({
        type: "peaking" as const,
        freq,
        gain: Number(options.equalizerBands[index]) || 0,
        q: 1.1,
      })),
    };
  }, [options.equalizerBands, options.equalizerChain]);
  const resolvedChannelBalance = Math.max(-1, Math.min(1, Number(options.channelBalance) || 0));
  const resolvedMonoAudio = Boolean(options.monoAudio);
  const resolvedPlaybackSpeed = Number.isFinite(Number(options.playbackSpeed))
    ? Math.max(0.5, Math.min(2, Number(options.playbackSpeed)))
    : 1;
  const volumeRef = useRef(options.volume);
  volumeRef.current = options.volume;
  const mountedRef = useRef(true);
  const webMicroFadeActiveRef = useRef(false);
  const fadeInClearTimerRef = useRef<number | null>(null);
  const prevNativePlaybackRef = useRef({ enabled: nativePlaybackEnabled, trackId: options.activeTrack.id });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (fadeInClearTimerRef.current !== null) {
        window.clearTimeout(fadeInClearTimerRef.current);
        fadeInClearTimerRef.current = null;
      }
    };
  }, []);
  const equalizerRef = useRef({
    enabled: options.equalizerEnabled,
    bands: options.equalizerBands,
    chain: resolvedEqualizerChain,
    balance: resolvedChannelBalance,
    mono: resolvedMonoAudio,
  });
  equalizerRef.current = {
    enabled: options.equalizerEnabled,
    bands: options.equalizerBands,
    chain: resolvedEqualizerChain,
    balance: resolvedChannelBalance,
    mono: resolvedMonoAudio,
  };

  // The static `supported` flag only knows the platform. The engine's
  // isSupported() checks the platform mpv binary, which macOS ships without
  // until the user adds vendor/mpv/mpv — fall back to Web Audio there.
  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativeAudio?.isSupported) return;
    let cancelled = false;
    nativeAudio
      .isSupported()
      .then((supported) => {
        if (!cancelled) setNativeAudioSupported(Boolean(supported));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // A quality change replaces the stream, not the song. Capture the shared
  // clock before either decoder resets its source — but only after the active
  // track has actually started playing so pre-start level fallbacks (e.g.
  // YouTube exhigh -> standard) never inherit a stale playhead from the prior
  // track.
  useEffect(() => {
    const previous = previousStreamRef.current;
    if (previous.trackId !== activeTrack.id) {
      if (options.pendingSeekTrackIdRef?.current !== activeTrack.id) {
        options.pendingSeekRef.current = 0;
        if (options.pendingSeekTrackIdRef) options.pendingSeekTrackIdRef.current = null;
      }
    } else if (previous.url && activeStreamUrl && previous.url !== activeStreamUrl) {
      const trackStartedPlaying = nativePlaybackEnabled
        ? Boolean(nativeAudioState?.active && nativeAudioState.trackId === activeTrack.id)
        : Boolean(audioRef.current && audioRef.current.readyState >= 1 && audioRef.current.src === previous.url);
      if (trackStartedPlaying) {
        options.pendingSeekRef.current = getPlaybackTime();
      }
    }
    previousStreamRef.current = { trackId: activeTrack.id, url: activeStreamUrl };
  }, [activeTrack.id, activeStreamUrl, nativePlaybackEnabled, nativeAudioState?.active, nativeAudioState?.trackId]);

  useEffect(() => {
    // 不在这里清 playbackError：播放失败后可能自动跳下一首，错误提示需要
    // 留到用户看见（App 会在几秒后或下一次点歌时清掉）。
    setAnalyserFallbackEnabled(false);
  }, [activeTrack.id]);

  const syncNativeAudioState = useEffectEvent((state: NativeAudioState) => {
    if (state.kind === "superseded") return;
    // Position and VBR bitrate ticks do not change the App's presentation.
    // Keep the playhead in its external store and sync the analyser directly.
    if (nativePlaybackStateChanged(lastNativeRenderRef.current, state)) {
      lastNativeRenderRef.current = state;
      setNativeAudioState(state);
    }
    const currentTrackMatches = Boolean(state.trackId && state.trackId === options.activeTrackId);
    if (externalAudioActiveRef.current) return;
    const shouldSyncPlayback =
      nativePlaybackEnabled &&
      currentTrackMatches &&
      (state.active ||
        (state.kind === "loading" && (state.position ?? 0) === 0) ||
        state.kind === "loaded" ||
        state.kind === "pause" ||
        state.kind === "seek" ||
        state.kind === "ended");

    if (shouldSyncPlayback) {
      const audio = audioRef.current;
      syncNativePlaybackClock(state, audio?.getAttribute("src") ? audio : null);
      if (typeof state.duration === "number" && state.duration > 0) {
        options.setDurationSeconds(state.duration);
      }
      if (state.kind === "loaded") {
        options.onNativeTrackLoaded?.(
          options.activeTrackId,
          typeof state.duration === "number" ? state.duration : 0,
        );
        const queuedSeek = options.pendingSeekRef.current;
        if (queuedSeek > 0 && window.ariaDesktop?.nativeAudio?.seek) {
          options.pendingSeekRef.current = 0;
          if (options.pendingSeekTrackIdRef) options.pendingSeekTrackIdRef.current = null;
          void window.ariaDesktop.nativeAudio.seek(queuedSeek).catch(() => undefined);
        }
      }
      // Aria owns playback intent (including SMTC commands). An acknowledgement
      // of an older pause must not undo a newer play click during native loading.
    }
    if (state.kind === "error" && currentTrackMatches && nativePlaybackEnabled) {
      nativeLoadedUrlRef.current = null;
      const reasonText = state.reason ? `（${state.reason}）` : "";
      setPlaybackError(`${options.activeTrack.title} 播放失败${reasonText}，请检查网络或切换音源。`);
      const now = Date.now();
      const previous = audioErrorRef.current;
      const nextCount = now - previous.lastAt > 6000 ? 1 : previous.count + 1;
      audioErrorRef.current = { count: nextCount, lastAt: now };
      if (nextCount >= 3 || !options.hasMultipleQueueTracks) {
        options.setPlaying(() => false);
      } else {
        errorAdvanceRef.current?.schedule(options.activeTrack.id);
      }
    }
    if (state.kind === "ended" && currentTrackMatches && nativePlaybackEnabled) {
      options.handleTrackEnded();
    }
    if (state.kind === "exclusive-fallback" && nativePlaybackEnabled) {
      options.onExclusiveFallback?.(
        state.reason || "音频设备已被其他程序占用，已自动回退至共享模式。",
      );
    }

    // With an appended mpv playlist entry, the native engine emits a
    // `advanced` event for the next track without an intervening renderer
    // load call. Its track id therefore differs from React's current id. Do
    // not wait for an `ended` event (which is intentionally suppressed by the
    // native engine); hand the identity to App immediately.
    const gaplessGeneration = Number(state.gaplessGeneration ?? 0);
    // A native engine restart resets its generation counter. Drop the old
    // renderer-side watermark so the first seamless transition after resume
    // is still adopted.
    if (gaplessGeneration < handledGaplessGenerationRef.current) {
      handledGaplessGenerationRef.current = 0;
    }
    if (
      nativePlaybackEnabled &&
      state.kind === "advanced" &&
      state.trackId &&
      gaplessGeneration > handledGaplessGenerationRef.current
    ) {
      handledGaplessGenerationRef.current = gaplessGeneration;
      options.handleNativeTrackAdvanced(state.trackId);
    }
  });

  // Effect Events see the latest track without resubscribing. Including
  // one as a dependency makes each fresh IPC snapshot request another.
  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativeAudio?.supported) return;

    let cancelled = false;
    let receivedEvent = false;
    const dispose = nativeAudio.onEvent?.((payload) => {
      receivedEvent = true;
      if (!cancelled) syncNativeAudioState(payload as NativeAudioState);
    });
    nativeAudio
      .getState?.()
      .then((state) => {
        if (!cancelled && !receivedEvent && state) syncNativeAudioState(state as NativeAudioState);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);

  useEffect(() => {
    if (nativePlaybackEnabled) return;
    const audio = audioRef.current as (HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void> }) | null;
    const sinkId = selectedSinkId === "default" ? "" : selectedSinkId;
    const context = audioContextRef.current as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    context?.setSinkId?.(sinkId).catch(() => setSelectedSinkId("default"));
    audio?.setSinkId?.(sinkId).catch(() => {
      // Device switching is optional; keep current output if the platform rejects it.
    });
  }, [nativePlaybackEnabled, selectedSinkId]);

  const refreshAudioOutputDevices = useCallback(async (): Promise<Array<{ id: string; label: string }> | null> => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (nativeAudio?.supported && options.audioOutputMode !== "system") {
      try {
        const supported = Boolean(await nativeAudio.isSupported?.());
        setNativeAudioSupported(supported);
        if (!supported) return null;
        const devices = await nativeAudio.listDevices?.();
        if (Array.isArray(devices) && devices.length) {
          setAudioOutputDevices(devices);
          return devices;
        }
      } catch {
        setNativeAudioSupported(false);
      }
      return null;
    }

    if (!navigator.mediaDevices?.enumerateDevices) return null;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices
        .filter((device) => device.kind === "audiooutput")
        .map((device, index) => ({
          id: device.deviceId || `output-${index}`,
          label: device.label || `播放设备 ${index + 1}`,
        }));
      const normalized = [{ id: "default", label: "系统默认" }, ...outputs.filter((device) => device.id !== "default")];
      setAudioOutputDevices(normalized);
      return normalized;
    } catch {
      const fallback = [{ id: "default", label: "系统默认" }];
      setAudioOutputDevices(fallback);
      return fallback;
    }
  }, [options.audioOutputMode]);

  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    const isNativeMode = Boolean(nativeAudio?.supported && options.audioOutputMode !== "system");
    if (isNativeMode) {
      // List WASAPI/CoreAudio devices via mpv without touching Chromium's
      // navigator.mediaDevices (which otherwise spawns a ~128MB persistent
      // VideoCaptureService utility process for webcams).
      void refreshAudioOutputDevices().then((devices) => {
        if (devices) knownDeviceIdsRef.current = new Set(devices.map((device) => device.id));
      });
      return;
    }

    // In System (WebAudio) mode, default to "系统默认" and only enumerate
    // Chromium mediaDevices on demand (e.g. when the user explicitly selects
    // a custom output device or clicks Refresh in Settings), avoiding an
    // eager ~128MB VideoCaptureService utility process on every launch.
    if (selectedSinkIdRef.current === "default") {
      setAudioOutputDevices((prev) => (prev.length ? prev : [{ id: "default", label: "系统默认" }]));
      return;
    }

    void refreshAudioOutputDevices().then((devices) => {
      if (devices) knownDeviceIdsRef.current = new Set(devices.map((device) => device.id));
    });
    if (!navigator.mediaDevices?.addEventListener) return;
    const handleDeviceChange = () => {
      void refreshAudioOutputDevices().then((devices) => {
        if (!devices) return;
        const nextIds = new Set(devices.map((device) => device.id));
        const previousIds = knownDeviceIdsRef.current;
        knownDeviceIdsRef.current = nextIds;
        if (!previousIds) return;
        const listChanged =
          previousIds.size !== nextIds.size || [...nextIds].some((id) => !previousIds.has(id));
        if (!listChanged) return;
        const currentSink = selectedSinkIdRef.current;
        if (currentSink !== "default" && !nextIds.has(currentSink)) {
          setSelectedSinkId("default");
          setDeviceChangePrompt("检测到原音频设备已断开，已切回系统默认设备");
          return;
        }
        if (latestPlaybackRef.current.playing) {
          setDeviceChangePrompt("检测到音频设备变化，若无声可点击恢复输出");
        }
      });
    };
    navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", handleDeviceChange);
    };
  }, [options.audioOutputMode, refreshAudioOutputDevices]);

  const dismissDeviceChangePrompt = useCallback(() => {
    setDeviceChangePrompt(null);
  }, []);

  const recoverAudioOutput = useCallback(async () => {
    const devices = await refreshAudioOutputDevices();
    if (devices) knownDeviceIdsRef.current = new Set(devices.map((device) => device.id));
    setDeviceChangePrompt(null);
    if (nativePlaybackEnabled) {
      await window.ariaDesktop?.nativeAudio?.recoverOutput?.("device-change").catch(() => undefined);
      return;
    }
    const context = audioContextRef.current;
    if (context && context.state !== "running") {
      await context.resume().catch(() => undefined);
    }
    if (latestPlaybackRef.current.playing && !externalAudioActiveRef.current) {
      await audioRef.current?.play().catch(() => undefined);
    }
  }, [nativePlaybackEnabled, refreshAudioOutputDevices]);

  useEffect(() => {
    const existing = readCachedAudioSettings();
    writeCachedAudioSettings({
      ...existing,
      sinkId: selectedSinkId,
      hifiEnabled: options.hifiEnabled,
      masterQualityEnabled: options.masterQualityEnabled,
      gaplessEnabled: options.gaplessEnabled,
      normalizationEnabled: options.normalizationEnabled,
      exclusiveMode: options.exclusiveMode,
      outputMode: options.audioOutputMode,
    });
  }, [options.audioOutputMode, options.exclusiveMode, options.gaplessEnabled, options.hifiEnabled, options.masterQualityEnabled, options.normalizationEnabled, selectedSinkId]);

  useEffect(() => {
    setNativePlaybackFailed(false);
    nativeSeekSequenceRef.current += 1;
    nativeLoadedUrlRef.current = null;
    if (!nativePlaybackRequested) {
      nativeAnalyserDelayUntilRef.current = 0;
      return;
    }

    const startupDelay = options.activeTrack.source === "local" ? 30 : 60;
    nativeAnalyserDelayUntilRef.current = performance.now() + startupDelay;
    const timer = window.setTimeout(() => {
      setNativeAnalyserWakeToken((value) => value + 1);
    }, startupDelay + 10);
    return () => window.clearTimeout(timer);
  }, [options.activeTrack.id, options.activeTrack.source, activeStreamUrl, options.audioOutputMode, nativePlaybackRequested, selectedSinkId]);

  useEffect(() => {
    if (!audioOutputDevices.length) return;
    if (audioOutputDevices.some((device) => device.id === selectedSinkId)) return;
    setSelectedSinkId("default");
  }, [audioOutputDevices, selectedSinkId]);

  // Capture playhead BEFORE WebAudio and Native load effects run when exiting
  // Standalone MV or switching between Native (mpv) and System (WebAudio) mode.
  useEffect(() => {
    const previous = prevExternalAudioRef.current;
    prevExternalAudioRef.current = { active: externalAudioActive, trackId: options.activeTrack.id };
    if (
      !previous.active ||
      externalAudioActive ||
      previous.trackId !== options.activeTrack.id ||
      options.activeTrack.id === options.idleTrackId
    ) {
      return;
    }
    const audioDuration = nativePlaybackEnabled
      ? nativeAudioState?.trackId === options.activeTrack.id ? nativeAudioState.duration : 0
      : audioRef.current?.duration;
    // mpv releases its device and clears duration on stop. A paused song may
    // also have no HTML source yet, so use its catalog duration in either case.
    const validDuration = audioDuration && Number.isFinite(audioDuration) && audioDuration > 0
      ? audioDuration : parseDuration(options.activeTrack.duration);
    options.setDurationSeconds(validDuration);
    const resumePos = resumeMediaPosition(getPlaybackTime(), validDuration);
    commitPlaybackTime(resumePos, true);
    options.pendingSeekRef.current = 0;
    if (nativePlaybackEnabled) {
      if (nativeAudioState?.active && nativeAudioState.trackId === options.activeTrack.id) {
        void window.ariaDesktop?.nativeAudio?.seek?.(resumePos).catch(() => undefined);
      } else {
        options.pendingSeekRef.current = resumePos;
      }
      return;
    }
    const audio = audioRef.current;
    if (!audio) {
      options.pendingSeekRef.current = resumePos;
      return;
    }
    if (audio.readyState >= 1) {
      try {
        audio.currentTime = resumePos;
      } catch {
        options.pendingSeekRef.current = resumePos;
      }
    } else {
      options.pendingSeekRef.current = resumePos;
    }
  }, [externalAudioActive, nativeAudioState?.active, nativeAudioState?.trackId, nativePlaybackEnabled, options.activeTrack.id, options.activeTrack.duration, options.idleTrackId]);

  useEffect(() => {
    const prev = prevNativePlaybackRef.current;
    prevNativePlaybackRef.current = { enabled: nativePlaybackEnabled, trackId: options.activeTrack.id };
    if (
      prev.enabled !== nativePlaybackEnabled &&
      prev.trackId === options.activeTrack.id &&
      options.activeTrack.id !== options.idleTrackId
    ) {
      const currentPos = getPlaybackTime();
      if (currentPos > 0) options.pendingSeekRef.current = currentPos;
    }
  }, [nativePlaybackEnabled, options.activeTrack.id, options.idleTrackId]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (externalAudioActive) {
      audio.pause();
      return;
    }
    const nativeAnalyserBridgeReady = Boolean(
      nativePlaybackEnabled &&
        audioSourceRef.current &&
        nativeSilenceGainRef.current &&
        analyserOutputModeRef.current === "silent",
    );
    const nativeAnalyserReady =
      !nativePlaybackEnabled ||
      Boolean(
        nativeAudioState?.trackId === options.activeTrack.id &&
          nativeAudioState.active &&
          performance.now() >= nativeAnalyserDelayUntilRef.current,
      );
    audio.muted = nativePlaybackEnabled && !nativeAnalyserBridgeReady;
    const initialGain = uiVolumeToLinearGain(volumeRef.current);
    audio.volume = nativePlaybackEnabled ? (nativeAnalyserBridgeReady ? 1 : 0) : outputGainRef.current ? 1 : initialGain;
    if (outputGainRef.current && audioContextRef.current) {
      outputGainRef.current.gain.setTargetAtTime(initialGain, audioContextRef.current.currentTime, 0.02);
    }
    // The mpv path owns audible lossless playback. Chromium only needs a
    // lightweight analyser source, so avoid pre-buffering the whole stream,
    // except live radio streams without Content-Length which require "auto"
    // so Chromium starts decoding frames immediately for SpectrumCanvas.
    audio.preload = nativePlaybackEnabled
      ? nativeAnalyserReady
        ? isLiveStream
          ? "auto"
          : "metadata"
        : "none"
      : options.activeTrack.id.startsWith("aria-room:") || isLiveStream
        ? "auto"
        : "metadata";

    if (!audioElementStreamUrl || !nativeAnalyserReady || (nativePlaybackEnabled && (!effectiveAnalyserEnabled || !options.pageVisible))) {
      audio.pause();
      if (nativePlaybackEnabled && audio.src) {
        audio.removeAttribute("src");
        audio.load();
      }
      return;
    }

    const alignNativeAnalyser = () => {
      if (!nativePlaybackEnabled || audio.readyState < 1 || isLiveStream || !Number.isFinite(audio.duration) || audio.duration <= 0) {
        return;
      }
      const target = Math.max(0, getPlaybackTime() + (enginePlaying ? 0.04 : 0));
      const clampedTarget = Math.min(target, audio.duration);
      if (Math.abs(audio.currentTime - clampedTarget) >= 0.08) {
        try {
          audio.currentTime = clampedTarget;
        } catch {
          // Will sync once native metadata/ranges arrive.
        }
      }
    };

    const nextSrc = new URL(audioElementStreamUrl, window.location.href).href;
    const brokenAudioElement =
      enginePlaying &&
      (Boolean(audio.error) ||
        audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE ||
        audio.networkState === HTMLMediaElement.NETWORK_EMPTY);
    if (!enginePlaying && !audio.getAttribute("src") && !nativePlaybackEnabled) {
      return;
    }
    if (audio.src !== nextSrc || brokenAudioElement) {
      audio.pause();
      if (audio.src) {
        audio.removeAttribute("src");
        audio.load();
      }
      audio.src = nextSrc;
      audio.load();
      if (!nativePlaybackEnabled) {
        if (options.pendingSeekRef.current <= 0) {
          try {
            audio.currentTime = 0;
          } catch {
            // Will reset on metadata load.
          }
        }
        options.setDurationSeconds(0);
      }
    }

    if (nativePlaybackEnabled) {
      audio.addEventListener("loadedmetadata", alignNativeAnalyser, { once: true });
      alignNativeAnalyser();
    }

    let cancelPlayback: (() => void) | undefined;
    if (pauseFadeTimerRef.current !== null) {
      window.clearTimeout(pauseFadeTimerRef.current);
      pauseFadeTimerRef.current = null;
    }
    if (fadeInClearTimerRef.current !== null) {
      window.clearTimeout(fadeInClearTimerRef.current);
      fadeInClearTimerRef.current = null;
    }
    webMicroFadeActiveRef.current = false;
    const useWebMicroFade =
      !nativePlaybackEnabled &&
      options.microFadeEnabled !== false &&
      !options.exclusiveMode &&
      Boolean(outputGainRef.current) &&
      Boolean(audioContextRef.current);
    if (enginePlaying) {
      if (useWebMicroFade && outputGainRef.current && audioContextRef.current) {
        const ctx = audioContextRef.current;
        const targetGain = uiVolumeToLinearGain(volumeRef.current);
        webMicroFadeActiveRef.current = true;
        outputGainRef.current.gain.cancelScheduledValues(ctx.currentTime);
        outputGainRef.current.gain.setValueAtTime(0.0001, ctx.currentTime);
        outputGainRef.current.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.032);
        fadeInClearTimerRef.current = window.setTimeout(() => {
          fadeInClearTimerRef.current = null;
          webMicroFadeActiveRef.current = false;
        }, 160);
      }
      cancelPlayback = requestMediaPlayback(audio, (error) => {
        if (nativePlaybackEnabled) return;
        const isSourceError =
          Boolean(audio.error) ||
          (typeof error === "object" && error !== null && "name" in error && error.name === "NotSupportedError");
        // Let handleAudioError decide between auto-skipping to the next track
        // and pausing instead of cancelling errorAdvanceRef prematurely.
        if (isSourceError) return;
        options.setPlaying(() => false);
      });
    } else if (useWebMicroFade && !audio.paused && outputGainRef.current && audioContextRef.current) {
      const ctx = audioContextRef.current;
      webMicroFadeActiveRef.current = true;
      outputGainRef.current.gain.cancelScheduledValues(ctx.currentTime);
      outputGainRef.current.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.03);
      pauseFadeTimerRef.current = window.setTimeout(() => {
        pauseFadeTimerRef.current = null;
        webMicroFadeActiveRef.current = false;
        audio.pause();
        if (outputGainRef.current && audioContextRef.current) {
          outputGainRef.current.gain.setValueAtTime(
            uiVolumeToLinearGain(volumeRef.current),
            audioContextRef.current.currentTime,
          );
          if (audioContextRef.current.state === "running") {
            void audioContextRef.current.suspend().catch(() => undefined);
          }
        }
      }, 125);
    } else {
      audio.pause();
    }
    return () => {
      if (pauseFadeTimerRef.current !== null) {
        window.clearTimeout(pauseFadeTimerRef.current);
        pauseFadeTimerRef.current = null;
      }
      if (fadeInClearTimerRef.current !== null) {
        window.clearTimeout(fadeInClearTimerRef.current);
        fadeInClearTimerRef.current = null;
      }
      webMicroFadeActiveRef.current = false;
      audio.removeEventListener("loadedmetadata", alignNativeAnalyser);
      cancelPlayback?.();
    };
  }, [
    audioElementStreamUrl,
    options.activeTrack.id,
    nativeAudioState?.active,
    nativeAudioState?.trackId,
    nativeAnalyserWakeToken,
    nativePlaybackEnabled,
    effectiveAnalyserEnabled,
    options.pageVisible,
    externalAudioActive,
    enginePlaying,
    retriedStartup,
  ]);

  useEffect(() => () => {
    errorAdvanceRef.current?.cancel();
    window.clearTimeout(startupRetryTimer.current);
    startupRetryTimer.current = undefined;
  }, [options.activeTrack.id, activeStreamUrl, enginePlaying, nativePlaybackEnabled]);

  useEffect(() => {
    if (nativePlaybackEnabled || externalAudioActive) return;
    const audio = audioRef.current;
    if (!audio) return;
    const applyPendingSeek = () => {
      const target = options.pendingSeekRef.current;
      if (!target || target <= 0 || audio.readyState < 1 || isLiveStream || !Number.isFinite(audio.duration) || audio.duration <= 0) {
        return;
      }
      const clampedTarget = Math.min(target, Math.max(0, audio.duration - 0.1));
      try {
        audio.currentTime = clampedTarget;
      } catch {
        return;
      }
      options.pendingSeekRef.current = 0;
      if (options.pendingSeekTrackIdRef) options.pendingSeekTrackIdRef.current = null;
      commitPlaybackTime(clampedTarget, true);
    };
    applyPendingSeek();
    audio.addEventListener("loadedmetadata", applyPendingSeek);
    return () => audio.removeEventListener("loadedmetadata", applyPendingSeek);
  }, [audioElementStreamUrl, nativePlaybackEnabled, options.activeTrack.id, externalAudioActive]);

  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativeAudio?.supported) return;
    if (nativePlaybackEnabled) return;
    nativeLoadedUrlRef.current = null;
    nativeAudio.stop?.().catch(() => undefined);
  }, [nativePlaybackEnabled]);

  // Gapless preload runs on a 1-second clock tick reading the committed
  // playback clock, decoupled from state-update timing so the append always
  // lands inside the final seconds of the current track.
  const preloadInputsRef = useRef({
    enabled: false,
    playing: false,
    durationSeconds: 0,
    activeTrackId: "",
    generation: 0,
    getNextPreload: () => null as { trackId: string; url: string } | null,
  });
  preloadInputsRef.current = {
    enabled: nativePlaybackEnabled && options.gaplessEnabled && !externalAudioActive,
    playing: enginePlaying,
    durationSeconds: options.durationSeconds,
    activeTrackId: options.activeTrack.id,
    generation: nativeAudioState?.gaplessGeneration ?? 0,
    getNextPreload: options.getNextPreload,
  };

  useEffect(() => {
    if (!nativePlaybackEnabled) return;
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    const loadNext = nativeAudio?.loadNext;
    if (!loadNext) return;

    const timer = window.setInterval(() => {
      const inputs = preloadInputsRef.current;
      if (!inputs.enabled || !inputs.playing) return;
      const remaining = inputs.durationSeconds - getPlaybackTime();
      if (!Number.isFinite(remaining) || remaining > 6 || remaining <= 0.2) return;

      const next = inputs.getNextPreload();
      if (!next) {
        if (preloadKeyRef.current !== null) {
          preloadKeyRef.current = null;
          nativeAudio.clearNext?.().catch(() => undefined);
        }
        return;
      }
      const key = `${inputs.activeTrackId}\u0000${next.trackId}\u0000${next.url}\u0000${inputs.generation}`;
      if (preloadKeyRef.current === key) return;
      preloadKeyRef.current = key;
      loadNext(next).catch(() => {
        preloadKeyRef.current = null;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [nativePlaybackEnabled, options.gaplessEnabled]);

  useEffect(() => {
    if (options.gaplessEnabled) return;
    preloadKeyRef.current = null;
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativePlaybackEnabled || !nativeAudio?.supported) return;
    // Drop any previously appended mpv playlist entry cleanly without restarting playback.
    nativeAudio.clearNext?.().catch(() => undefined);
  }, [nativePlaybackEnabled, options.gaplessEnabled]);

  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativePlaybackEnabled || !nativeAudio?.supported) return;
    options.pendingSeekRef.current = getPlaybackTime();
    nativeLoadedUrlRef.current = null;
  }, [options.exclusiveMode, nativePlaybackEnabled, selectedSinkId]);

  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativePlaybackEnabled || !nativeAudio?.supported) return;

    if (externalAudioActive) {
      // A muxed MV owns the audio device as well as the clock. In particular
      // a paused exclusive mpv session may still hold the WASAPI device.
      const nativeLoadStarted = nativeLoadedUrlRef.current !== null;
      nativeLoadSequenceRef.current += 1;
      nativeLoadedUrlRef.current = null;
      if (nativeLoadStarted || nativeAudioState?.active) void nativeAudio.stop?.().catch(() => undefined);
      return;
    }
    if (!activeStreamUrl || options.activeTrack.id === options.idleTrackId) {
      nativeLoadedUrlRef.current = null;
      nativeAudio.stop?.().catch(() => undefined);
      return;
    }

    // A paused player restored after an app restart should not create an mpv
    // session. It avoids a phantom analyser and preserves the exact paused
    // state until the user explicitly presses play.
    if (!enginePlaying && !nativeAudioState?.active) {
      nativeLoadedUrlRef.current = null;
      return;
    }

    const nextUrl = activeStreamUrl;
    const nextLoadKey = [
      nextUrl,
      options.activeTrack.nativeDevice ?? "",
      options.activeTrack.nativeStart ?? "",
      options.activeTrack.nativeEnd ?? "",
      options.activeTrack.cdReadQuality ?? "high",
    ].join("\u0000");
    // A gapless advance is already loaded by mpv before React adopts the new
    // track id. Replacing that URL here would restart the song at zero and
    // can briefly disconnect the analyser from the active decoder.
    const nativeStateOwnsTrack = Boolean(
      nativeAudioState?.active &&
        nativeAudioState.trackId === options.activeTrack.id &&
        nativeAudioState.url === nextUrl &&
        nativeAudioState.exclusive === options.exclusiveMode &&
        nativeAudioState.deviceId === (selectedSinkId === "default" ? "auto" : selectedSinkId),
    );
    if (nativeStateOwnsTrack) {
      nativeLoadedUrlRef.current = nextLoadKey;
      return;
    }
    if (nativeLoadedUrlRef.current === nextLoadKey) return;

    const loadSequence = nativeLoadSequenceRef.current + 1;
    nativeLoadSequenceRef.current = loadSequence;
    nativeLoadedUrlRef.current = nextLoadKey;
    const startPosition = options.pendingSeekRef.current || 0;
    options.pendingSeekRef.current = 0;
    if (options.pendingSeekTrackIdRef) options.pendingSeekTrackIdRef.current = null;
    // Guard completion with loadSequence + mountedRef (not an effect-local
    // cancelled flag), because mpvEngine's immediate `switching`/`cd-ripping`
    // IPC events update nativeAudioState and re-run this effect mid-load.
    nativeAudio
      .load?.({
        trackId: options.activeTrack.id,
        url: nextUrl,
        position: startPosition,
        paused: !enginePlaying,
        volume: uiVolumeToMpvVolume(volumeRef.current),
        exclusive: options.exclusiveMode,
        deviceId: selectedSinkId,
        nativeDevice: options.activeTrack.nativeDevice ?? null,
        startChapter: options.activeTrack.nativeStart ?? null,
        endChapter: options.activeTrack.nativeEnd ?? null,
        cdReadQuality: options.activeTrack.cdReadQuality ?? "high",
        normalizationEnabled: options.normalizationEnabled,
        equalizerEnabled: equalizerRef.current.enabled,
        equalizerBands: equalizerRef.current.bands,
        equalizerChain: equalizerRef.current.chain,
        channelBalance: equalizerRef.current.balance,
        monoAudio: equalizerRef.current.mono,
        speed: resolvedPlaybackSpeed,
      })
      .then((state) => {
        if (!mountedRef.current || nativeLoadSequenceRef.current !== loadSequence) return;
        if (state) syncNativeAudioState(state as NativeAudioState);
      })
      .catch(() => {
        if (!mountedRef.current || nativeLoadSequenceRef.current !== loadSequence) return;
        nativeLoadedUrlRef.current = null;
        setNativePlaybackFailed(true);
        setPlaybackError(`${options.activeTrack.title} 无法加载到音频输出，请检查网络或稍后重试。`);
        options.setPlaying(() => false);
      });
  }, [
    activeStreamUrl,
    options.activeTrack.id,
    options.activeTrack.cdReadQuality,
    options.activeTrack.nativeEnd,
    options.activeTrack.nativeDevice,
    options.activeTrack.nativeStart,
    nativePlaybackEnabled,
    options.gaplessEnabled,
    externalAudioActive,
    nativeAudioState?.active,
    nativeAudioState?.trackId,
    options.exclusiveMode,
    enginePlaying,
    selectedSinkId,
  ]);

  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (
      !nativePlaybackEnabled ||
      !nativeAudio?.supported ||
      !nativeAudioState?.active ||
      nativeAudioState.trackId !== options.activeTrack.id
    ) {
      return;
    }
    if (externalAudioActive) return;
    const fadeMs = options.microFadeEnabled !== false && !options.exclusiveMode ? 105 : 0;
    nativeAudio.setPaused?.(!enginePlaying, fadeMs > 0 ? { fadeMs } : undefined).catch(() => undefined);
  }, [nativeAudioState?.active, nativeAudioState?.trackId, options.activeTrack.id, nativePlaybackEnabled, enginePlaying, externalAudioActive, options.microFadeEnabled, options.exclusiveMode]);
  useEffect(() => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativePlaybackEnabled || !nativeAudio?.supported) return;
    nativeAudio.setVolume?.(uiVolumeToMpvVolume(options.volume)).catch(() => undefined);
  }, [nativePlaybackEnabled, options.volume]);

  useEffect(() => {
    const audio = audioRef.current;
    const targetGain = uiVolumeToLinearGain(options.volume);
    if (outputGainRef.current && audioContextRef.current) {
      outputGainRef.current.gain.setTargetAtTime(targetGain, audioContextRef.current.currentTime, 0.02);
      if (audio && !nativePlaybackEnabled) {
        audio.volume = 1;
      }
      return;
    }
    if (audio && !nativePlaybackEnabled) {
      audio.volume = targetGain;
    }
  }, [nativePlaybackEnabled, options.volume]);

  useEffect(() => {
    setNormalizationError(null);
    if (!nativePlaybackEnabled || !nativeAudioState?.active) return;
    window.ariaDesktop?.nativeAudio?.configure?.({ normalizationEnabled: options.normalizationEnabled })
      .catch(() => setNormalizationError("音量标准化未能启用，请切换歌曲后重试。"));
  }, [nativePlaybackEnabled, nativeAudioState?.active, options.normalizationEnabled]);

  useEffect(() => {
    setEqualizerError(null);
    if (!nativePlaybackEnabled || !nativeAudioState?.active) return;
    // Dragging a band produces a stream of updates; mpv rebuilds its `af`
    // chain for each one, so debounce to keep the native path smooth.
    const timer = window.setTimeout(() => {
      const nativeBackend = window.ariaDesktop?.platform === "darwin" ? "CoreAudio" : "WASAPI";
      window.ariaDesktop?.nativeAudio?.configure?.({
        equalizerEnabled: options.equalizerEnabled,
        equalizerBands: options.equalizerBands,
        equalizerChain: resolvedEqualizerChain,
        channelBalance: resolvedChannelBalance,
        monoAudio: resolvedMonoAudio,
      }).catch(() => setEqualizerError(`均衡器未能应用到 ${nativeBackend} 输出，请切换歌曲后重试。`));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    nativePlaybackEnabled,
    nativeAudioState?.active,
    options.equalizerEnabled,
    options.equalizerBands,
    resolvedEqualizerChain,
    resolvedChannelBalance,
    resolvedMonoAudio,
  ]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = resolvedPlaybackSpeed;
      if ("preservesPitch" in audio) audio.preservesPitch = true;
    }
    if (nativePlaybackEnabled) {
      window.ariaDesktop?.nativeAudio?.setSpeed?.(resolvedPlaybackSpeed).catch(() => undefined);
    }
  }, [nativePlaybackEnabled, options.activeTrack.id, resolvedPlaybackSpeed]);

  const setPlaybackSpeed = useEffectEvent((rate: number) => {
    const clamped = Number.isFinite(rate)
      ? Math.max(0.5, Math.min(2.08, Math.round(rate * 1000) / 1000))
      : 1;
    const audio = audioRef.current;
    if (audio) {
      if ("preservesPitch" in audio) audio.preservesPitch = true;
      if (Math.abs(audio.playbackRate - clamped) >= 0.001) {
        audio.playbackRate = clamped;
      }
    }
    if (nativePlaybackEnabled) {
      window.ariaDesktop?.nativeAudio?.setSpeed?.(clamped).catch(() => undefined);
    }
  });

  const seekNativeTrack = useEffectEvent(async (seconds: number) => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativePlaybackEnabled || !nativeAudio?.seek || !Number.isFinite(seconds)) return false;
    const position = Math.max(0, seconds);
    const seekSequence = ++nativeSeekSequenceRef.current;
    options.pendingSeekRef.current = position;
    commitPlaybackTime(position, true);
    // Restored paused tracks may not have a decoder yet. The load effect
    // consumes this pending position when the user's seek also resumes play.
    if (!nativeAudioState?.active || nativeAudioState.trackId !== options.activeTrack.id) return true;
    try {
      const state = await nativeAudio.seek(position);
      if (nativeSeekSequenceRef.current !== seekSequence) return false;
      options.pendingSeekRef.current = 0;
      if (options.pendingSeekTrackIdRef) options.pendingSeekTrackIdRef.current = null;
      if (state) syncNativeAudioState(state as NativeAudioState);
      return true;
    } catch {
      if (nativeSeekSequenceRef.current !== seekSequence) return false;
      options.pendingSeekRef.current = 0;
      if (options.pendingSeekTrackIdRef) options.pendingSeekTrackIdRef.current = null;
      // Keep future native progress subscribed even when one seek is rejected.
      const state = await nativeAudio.getState?.().catch(() => undefined);
      if (state && nativeSeekSequenceRef.current === seekSequence) syncNativeAudioState(state as NativeAudioState);
      return false;
    }
  });

  // mpv unloads its file at EOF. A seek to zero after that point operates on
  // the idle player and cannot start a single-track repeat, so reload the
  // source through the native engine instead.
  const restartNativeTrack = useEffectEvent(async () => {
    const nativeAudio = window.ariaDesktop?.nativeAudio;
    if (!nativePlaybackEnabled || !nativeAudio?.supported || !activeStreamUrl || options.activeTrack.id === options.idleTrackId) {
      return false;
    }

    const nextLoadKey = [
      activeStreamUrl,
      options.activeTrack.nativeDevice ?? "",
      options.activeTrack.nativeStart ?? "",
      options.activeTrack.nativeEnd ?? "",
      options.activeTrack.cdReadQuality ?? "high",
    ].join("\u0000");
    nativeLoadSequenceRef.current += 1;
    nativeLoadedUrlRef.current = nextLoadKey;
    preloadKeyRef.current = null;
    options.pendingSeekRef.current = 0;
    if (options.pendingSeekTrackIdRef) options.pendingSeekTrackIdRef.current = null;
    commitPlaybackTime(0, true);

    try {
      const state = await nativeAudio.load?.({
        trackId: options.activeTrack.id,
        url: activeStreamUrl,
        position: 0,
        paused: false,
        volume: uiVolumeToMpvVolume(volumeRef.current),
        exclusive: options.audioOutputMode === "exclusive",
        deviceId: selectedSinkId,
        nativeDevice: options.activeTrack.nativeDevice ?? null,
        startChapter: options.activeTrack.nativeStart ?? null,
        endChapter: options.activeTrack.nativeEnd ?? null,
        cdReadQuality: options.activeTrack.cdReadQuality ?? "high",
        normalizationEnabled: options.normalizationEnabled,
        equalizerEnabled: options.equalizerEnabled,
        equalizerBands: options.equalizerBands,
        equalizerChain: resolvedEqualizerChain,
        channelBalance: resolvedChannelBalance,
        monoAudio: resolvedMonoAudio,
        speed: resolvedPlaybackSpeed,
      });
      if (state) syncNativeAudioState(state as NativeAudioState);
      return true;
    } catch {
      nativeLoadedUrlRef.current = null;
      setNativePlaybackFailed(true);
      setPlaybackError(`${options.activeTrack.title} 无法重新加载，请检查网络或稍后重试。`);
      return false;
    }
  });

  useEffect(() => {
    const shouldSleepGraph =
      !enginePlaying ||
      !audioElementStreamUrl ||
      (nativePlaybackEnabled && (!effectiveAnalyserEnabled || !options.pageVisible));
    if (!audioSourceRef.current && shouldSleepGraph) {
      return;
    }

    const audio = audioRef.current;
    if (!audio) return;

    const AudioContextClass =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    const context = audioContextRef.current ?? new AudioContextClass();
    audioContextRef.current = context;
    if (!nativePlaybackEnabled) {
      const outputContext = context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
      try {
        outputContext.setSinkId?.(selectedSinkId === "default" ? "" : selectedSinkId).catch(() => setSelectedSinkId("default"));
      } catch {
        setSelectedSinkId("default");
      }
    }
    if (!nativePlaybackEnabled && options.normalizationEnabled && !normalizerRef.current && !normalizerLoadRef.current) {
      if (!context.audioWorklet) {
        const nativeBackend = window.ariaDesktop?.platform === "darwin" ? "CoreAudio" : "WASAPI";
        setNormalizationError(`当前输出环境不支持音量标准化，请使用 ${nativeBackend} 输出。`);
      } else {
        const load = context.audioWorklet.addModule(loudnessProcessorUrl).then(() => {
          if (audioContextRef.current !== context) return;
          normalizerRef.current = new AudioWorkletNode(context, "aria-loudness");
          setNormalizerReady(true);
        }).catch(() => {
          if (audioContextRef.current === context) setNormalizationError("音量标准化加载失败，请重新打开播放器。" );
        });
        normalizerLoadRef.current = load;
      }
    }
    if (!audioSourceRef.current) {
      try {
        audioSourceRef.current = context.createMediaElementSource(audio);
      } catch {
        return;
      }
      analyserRef.current = context.createAnalyser();
      configureSpectrumAnalyser(analyserRef.current);
      audioSourceRef.current.connect(analyserRef.current);
    }

    const desiredEqTopology = resolvedEqualizerChain.filters.map((filter) => filter.type).join(",");
    if (!nativePlaybackEnabled && (!preampGainRef.current || !stereoPannerRef.current || equalizerChainTopologyRef.current !== desiredEqTopology)) {
      preampGainRef.current?.disconnect();
      equalizerFiltersRef.current.forEach((filter) => {
        try {
          filter.disconnect();
        } catch {
          // Ignore filter disconnect errors while rebuilding chain.
        }
      });
      stereoPannerRef.current?.disconnect();

      const preampGain = preampGainRef.current ?? context.createGain();
      preampGainRef.current = preampGain;
      const stereoPanner = stereoPannerRef.current ?? context.createStereoPanner();
      stereoPannerRef.current = stereoPanner;

      equalizerFiltersRef.current = resolvedEqualizerChain.filters.map((spec) => {
        const filter = context.createBiquadFilter();
        filter.type = spec.type;
        filter.frequency.value = spec.freq;
        filter.Q.value = spec.q;
        filter.gain.value = options.equalizerEnabled ? spec.gain : 0;
        return filter;
      });
      equalizerChainTopologyRef.current = desiredEqTopology;

      if (equalizerFiltersRef.current.length) {
        preampGain.connect(equalizerFiltersRef.current[0]);
        equalizerFiltersRef.current.forEach((filter, index, filters) => {
          if (index + 1 < filters.length) filter.connect(filters[index + 1]);
        });
        equalizerFiltersRef.current[equalizerFiltersRef.current.length - 1].connect(stereoPanner);
      } else {
        preampGain.connect(stereoPanner);
      }
      analyserOutputModeRef.current = null;
    }

    const preampGain = preampGainRef.current;
    const stereoPanner = stereoPannerRef.current;
    if (!nativePlaybackEnabled && preampGain && stereoPanner) {
      const targetPreamp = options.equalizerEnabled ? 10 ** (resolvedEqualizerChain.preampDb / 20) : 1;
      preampGain.gain.setTargetAtTime(targetPreamp, context.currentTime, 0.02);
      equalizerFiltersRef.current.forEach((filter, index) => {
        const spec = resolvedEqualizerChain.filters[index];
        if (!spec) return;
        filter.frequency.setTargetAtTime(spec.freq, context.currentTime, 0.02);
        filter.Q.setTargetAtTime(spec.q, context.currentTime, 0.02);
        filter.gain.setTargetAtTime(options.equalizerEnabled ? spec.gain : 0, context.currentTime, 0.02);
      });
      configureStereoPannerNode(stereoPanner, resolvedChannelBalance, resolvedMonoAudio, context.currentTime);
    }

    if (shouldSleepGraph) {
      // Wait for an active pause micro-fade to complete before suspending the
      // AudioContext so fade-out isn't hard-cut mid-waveform.
      if (context.state === "running" && pauseFadeTimerRef.current === null) {
        void context.suspend().catch(() => undefined);
      }
    } else if (context.state !== "running") {
      void context.resume()
        .then(() => {
          if (
            !nativePlaybackEnabled &&
            !externalAudioActiveRef.current &&
            latestPlaybackRef.current.playing &&
            audio.paused &&
            audio.src
          ) {
            void audio.play().catch(() => undefined);
          }
        })
        .catch(() => undefined);
    }
    const analyser = analyserRef.current;
    if (!analyser) return;
    configureSpectrumAnalyser(analyser);
    const hadOutputGain = Boolean(outputGainRef.current);
    const outputGain = outputGainRef.current ?? context.createGain();
    outputGainRef.current = outputGain;
    const targetGain = uiVolumeToLinearGain(volumeRef.current);
    if (!hadOutputGain) {
      // Initialize GainNode before connecting to destination so first playback at low volume never bursts at 100%.
      outputGain.gain.setValueAtTime(targetGain, context.currentTime);
    } else if (!webMicroFadeActiveRef.current) {
      outputGain.gain.setTargetAtTime(targetGain, context.currentTime, 0.02);
    }

    const desiredOutputMode = nativePlaybackEnabled ? "silent" : options.normalizationEnabled && normalizerRef.current ? "normalized" : "audible";
    if (analyserOutputModeRef.current !== desiredOutputMode) {
      try {
        analyser.disconnect();
      } catch {
        // Ignore graph cleanup errors; reconnect below.
      }
      try {
        nativeSilenceGainRef.current?.disconnect();
      } catch {
        // The silent sink may already be disconnected.
      }
      if (!nativePlaybackEnabled) {
        nativeSilenceGainRef.current = null;
      }
      try {
        stereoPanner?.disconnect();
      } catch {
        // The panner tail may already be disconnected.
      }
      try {
        normalizerRef.current?.disconnect();
      } catch {
        // Ignore disconnect errors when switching output modes.
      }
      try {
        outputGain.disconnect();
      } catch {
        // Ignore disconnect errors when switching output modes.
      }

      if (nativePlaybackEnabled) {
        // In WASAPI mode mpv owns audible playback and EQ; bypass Chromium EQ
        // filters and sink the analyser branch into a 0-gain node.
        const silentGain = nativeSilenceGainRef.current ?? context.createGain();
        silentGain.gain.value = 0;
        nativeSilenceGainRef.current = silentGain;
        analyser.connect(silentGain);
        silentGain.connect(context.destination);
      } else if (preampGain && stereoPanner) {
        analyser.connect(preampGain);
        if (desiredOutputMode === "normalized" && normalizerRef.current) {
          stereoPanner.connect(normalizerRef.current);
          normalizerRef.current.connect(outputGain);
          outputGain.connect(context.destination);
        } else {
          stereoPanner.connect(outputGain);
          outputGain.connect(context.destination);
        }
      }
      analyserOutputModeRef.current = desiredOutputMode;
    }
    if (nativePlaybackEnabled) {
      const silentSinkVerified = Boolean(
        !shouldSleepGraph &&
          audioSourceRef.current &&
          nativeSilenceGainRef.current &&
          analyserOutputModeRef.current === "silent",
      );
      if (nativeSilenceGainRef.current) {
        nativeSilenceGainRef.current.gain.value = 0;
      }
      audio.muted = !silentSinkVerified;
      audio.volume = silentSinkVerified ? 1 : 0;
    } else {
      audio.muted = false;
      audio.volume = 1;
    }
  }, [
    audioElementStreamUrl,
    options.activeTrack.id,
    nativePlaybackEnabled,
    effectiveAnalyserEnabled,
    options.pageVisible,
    enginePlaying,
    options.normalizationEnabled,
    options.equalizerEnabled,
    resolvedEqualizerChain,
    normalizerReady,
    selectedSinkId,
  ]);

  useEffect(() => {
    const context = audioContextRef.current;
    if (!context || nativePlaybackEnabled) return;
    if (preampGainRef.current) {
      const targetPreamp = options.equalizerEnabled ? 10 ** (resolvedEqualizerChain.preampDb / 20) : 1;
      preampGainRef.current.gain.setTargetAtTime(targetPreamp, context.currentTime, 0.02);
    }
    if (equalizerFiltersRef.current.length === resolvedEqualizerChain.filters.length) {
      equalizerFiltersRef.current.forEach((filter, index) => {
        const spec = resolvedEqualizerChain.filters[index];
        if (!spec) return;
        filter.frequency.setTargetAtTime(spec.freq, context.currentTime, 0.02);
        filter.Q.setTargetAtTime(spec.q, context.currentTime, 0.02);
        filter.gain.setTargetAtTime(options.equalizerEnabled ? spec.gain : 0, context.currentTime, 0.02);
      });
    }
    if (stereoPannerRef.current) {
      configureStereoPannerNode(stereoPannerRef.current, resolvedChannelBalance, resolvedMonoAudio, context.currentTime);
    }
  }, [
    nativePlaybackEnabled,
    options.equalizerEnabled,
    resolvedEqualizerChain,
    resolvedChannelBalance,
    resolvedMonoAudio,
  ]);

  useEffect(() => {
    normalizerRef.current?.port.postMessage("reset");
  }, [options.activeTrack.id, normalizerReady]);

  useEffect(() => {
    return () => {
      try {
        audioSourceRef.current?.disconnect();
      } catch {
        // Ignore audio graph shutdown errors.
      }
      try {
        analyserRef.current?.disconnect();
      } catch {
        // Ignore audio graph shutdown errors.
      }
      try {
        nativeSilenceGainRef.current?.disconnect();
      } catch {
        // Ignore audio graph shutdown errors.
      }
      try {
        preampGainRef.current?.disconnect();
      } catch {
        // Ignore audio graph shutdown errors.
      }
      try {
        stereoPannerRef.current?.disconnect();
      } catch {
        // Ignore audio graph shutdown errors.
      }
      audioSourceRef.current = null;
      analyserRef.current = null;
      nativeSilenceGainRef.current = null;
      preampGainRef.current = null;
      stereoPannerRef.current = null;
      normalizerRef.current?.disconnect();
      normalizerRef.current = null;
      normalizerLoadRef.current = null;
      equalizerFiltersRef.current.forEach((filter) => {
        try {
          filter.disconnect();
        } catch {
          // Ignore audio graph shutdown errors.
        }
      });
      equalizerFiltersRef.current = [];
      equalizerChainTopologyRef.current = "";
      outputGainRef.current?.disconnect();
      outputGainRef.current = null;
      analyserOutputModeRef.current = null;
      audioContextRef.current?.close().catch(() => undefined);
      audioContextRef.current = null;
    };
  }, []);

  function handleAudioError() {
    if (nativePlaybackEnabled) {
      const nativePlayingThisTrack =
        Boolean(nativeAudioState?.active) && nativeAudioState?.trackId === options.activeTrack.id;
      if (!nativePlayingThisTrack) {
        // 原生输出还没有真正接管时，旁路 audio 的报错不能反过来停掉播放；
        // 让 nativeAudio.load 继续走，真正的失败会由它自己的 catch 处理。
        setPlaybackError(`${options.activeTrack.title} 播放失败：音频地址加载失败，请检查网络或重新登录音源。`);
        return;
      }
      // 原生输出已经独立工作，渲染器旁路音频失败只影响频谱。先换当前
      // 档位再试一次，不要停掉真正的播放。
      if (!analyserFallbackEnabled) {
        setAnalyserFallbackEnabled(true);
        return;
      }
      setPlaybackError("频谱取样音频加载失败，歌曲本身仍在播放；切换歌曲后会重试。");
      return;
    }
    if (!activeStreamUrl || !options.playing) return;

    const audio = audioRef.current;
    const mediaError = audio?.error;
    // Chromium may surface a starting loopback service as either a network
    // error or an unsupported source. Give only the initial NetEase stream
    // one retry before the normal error banner / queue advance takes over.
    const base = window.ariaDesktop?.apiBase;
    if (!receivedMetadata.current && !retriedStartup && performance.now() < 12_000 &&
        enginePlaying && base && activeTrack.source === "netease" &&
        activeStreamUrl.startsWith(base + "/api/providers/netease/tracks/") &&
        audio?.src === activeStreamUrl && (mediaError?.code === 2 || mediaError?.code === 4)) {
      if (startupRetryTimer.current === undefined) {
        startupRetryTimer.current = window.setTimeout(() => {
          startupRetryTimer.current = undefined;
          if (latestPlaybackRef.current.playing && latestPlaybackRef.current.trackId === activeTrack.id &&
              audio.src === activeStreamUrl && audio.error) setRetriedStartup(true);
        }, 320);
      }
      return;
    }
    const reason =
      mediaError?.code === 4
        ? "音频地址无效或格式不受支持，可能受版权/会员限制"
        : mediaError?.code === 3
          ? "音频解码失败"
          : mediaError?.code === 2
            ? "音频加载失败，可能是音源限流或网络波动"
            : "音频加载失败";
    setPlaybackError(`${options.activeTrack.title} 播放失败：${reason}。`);

    const now = Date.now();
    const previous = audioErrorRef.current;
    const nextCount = now - previous.lastAt > 6000 ? 1 : previous.count + 1;
    audioErrorRef.current = { count: nextCount, lastAt: now };

    if (nextCount >= 3 || !options.hasMultipleQueueTracks) {
      options.setPlaying(() => false);
      return;
    }

    errorAdvanceRef.current?.schedule(options.activeTrack.id);
  }

  function resetAudioError() {
    receivedMetadata.current = true;
    window.clearTimeout(startupRetryTimer.current);
    startupRetryTimer.current = undefined;
    audioErrorRef.current = { count: 0, lastAt: 0 };
    errorAdvanceRef.current?.cancel();
  }

  return {
    audioRef,
    analyserRef,
    audioOutputDevices,
    refreshAudioOutputDevices,
    nativeAudioSupported,
    nativeAudioState,
    selectedSinkId,
    setSelectedSinkId,
    nativePlaybackFailed,
    nativePlaybackRequested,
    nativePlaybackEnabled,
    restartNativeTrack,
    seekNativeTrack,
    setPlaybackSpeed,
    activeStreamUrl,
    audioElementStreamUrl,
    playbackError,
    setPlaybackError,
    handleAudioError,
    resetAudioError,
    normalizationError,
    equalizerError,
    deviceChangePrompt,
    dismissDeviceChangePrompt,
    recoverAudioOutput,
  };
}
