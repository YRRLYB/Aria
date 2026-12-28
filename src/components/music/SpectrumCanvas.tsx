import { useEffect, useMemo, useRef } from "react";
import type { AudioOutputMode, CoverPalette } from "@/lib/playerPresentation";
import { colorWithAlpha } from "@/lib/playerPresentation";
import { getSpectrumEngine, spectrumBandCount } from "@/lib/spectrumEngine";

type SpectrumInputs = {
  analyserRef: { current: AnalyserNode | null };
  fallback: number[];
  outputMode: AudioOutputMode;
  outputVolume: number;
  palette: CoverPalette;
};

export function SpectrumCanvas({
  analyserRef,
  playing,
  active,
  palette,
  fallback,
  outputMode,
  outputVolume,
  className,
}: {
  analyserRef: { current: AnalyserNode | null };
  playing: boolean;
  active: boolean;
  palette: CoverPalette;
  fallback: number[];
  outputMode: AudioOutputMode;
  outputVolume: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastPaintAtRef = useRef(0);
  const scheduleRef = useRef<(() => void) | null>(null);
  // The stored waveform is a short 12-point sketch. Repeating it every 12 bars
  // made whole sections of the visualizer rise and fall in lockstep; expand it
  // to one deterministic value per band so the idle/fallback spectrum looks
  // musical instead of like a single moving block.
  const expandedFallback = useMemo(() => {
    const source = fallback.length ? fallback : [24, 40, 66, 48, 78, 56, 36, 84, 62, 42, 70, 52];
    return Array.from({ length: spectrumBandCount }, (_, index) => {
      const base = source[index % source.length] ?? 34;
      const noise = pseudoRandom(index + 1);
      const neighbor = source[(index + 5) % source.length] ?? base;
      return Math.max(7, Math.min(96, base * (0.52 + noise * 0.86) + neighbor * 0.12));
    });
  }, [fallback]);
  // Latest inputs are kept in a ref so the animation loop keeps running across
  // palette/track changes instead of being torn down and restarted every time.
  const inputsRef = useRef<SpectrumInputs>({
    analyserRef,
    fallback: expandedFallback,
    outputMode,
    outputVolume,
    palette,
  });
  inputsRef.current = { analyserRef, fallback: expandedFallback, outputMode, outputVolume, palette };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;

    let frame = 0;
    let scheduled = false;
    let inViewport = true;
    let prepared: PreparedCanvas | null = null;
    const renderCacheRef: { current: SpectrumRenderCache | null } = { current: null };

    const schedule = () => {
      if (scheduled || document.hidden || !inViewport) return;
      scheduled = true;
      frame = window.requestAnimationFrame(() => {
        scheduled = false;
        draw();
      });
    };

    const draw = () => {
      if (document.hidden || !inViewport) return;
      const inputs = inputsRef.current;
      const now = performance.now();
      // Keep native 60fps on 60Hz panels (no skipped vsync frames) while capping
      // 120Hz/144Hz/240Hz monitors at ~60fps to save CPU/GPU budget.
      if (now - lastPaintAtRef.current < 15.2) {
        schedule();
        return;
      }
      lastPaintAtRef.current = now;
      if (!prepared) prepared = syncCanvas(canvas);
      if (!prepared) return; // ResizeObserver wakes the canvas when it has a size again.

      const engine = getSpectrumEngine(inputs.analyserRef.current);
      const snapshot = engine.read({
        analyser: inputs.analyserRef.current,
        fallback: inputs.fallback,
        now,
        outputMode: inputs.outputMode,
        outputVolume: inputs.outputVolume,
        playing,
      });

      renderSpectrum(prepared, snapshot.levels, snapshot.peaks, inputs.palette, snapshot.live, renderCacheRef);
      if (playing || snapshot.signal > 0.018) {
        schedule();
      }
    };

    scheduleRef.current = schedule;
    prepared = syncCanvas(canvas);
    const resizeObserver = new ResizeObserver(() => {
      prepared = syncCanvas(canvas);
      renderCacheRef.current = null;
      schedule();
    });
    resizeObserver.observe(canvas);
    const intersectionObserver =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              const visible = entries.some((entry) => entry.isIntersecting);
              if (visible === inViewport) return;
              inViewport = visible;
              if (!visible && (scheduled || frame)) {
                window.cancelAnimationFrame(frame);
                frame = 0;
                scheduled = false;
              } else if (visible && !document.hidden) {
                lastPaintAtRef.current = 0;
                draw();
              }
            },
            { threshold: 0.01 },
          )
        : null;
    intersectionObserver?.observe(canvas);
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (scheduled || frame) {
          window.cancelAnimationFrame(frame);
          frame = 0;
          scheduled = false;
        }
      } else if (inViewport) {
        lastPaintAtRef.current = 0;
        draw();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    draw();
    return () => {
      scheduleRef.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      resizeObserver.disconnect();
      intersectionObserver?.disconnect();
      if (scheduled || frame) window.cancelAnimationFrame(frame);
      scheduled = false;
    };
  }, [active, playing]);

  // While paused there is no animation loop to pick up a late cover color.
  useEffect(() => {
    if (!playing) scheduleRef.current?.();
  }, [playing, palette.primary, palette.secondary]);

  return (
    <canvas
      ref={canvasRef}
      className={`block w-full ${className ?? "h-32 sm:h-36 2xl:h-48"} ${active ? "opacity-100" : "opacity-0"}`}
      aria-hidden="true"
    />
  );
}

type PreparedCanvas = {
  context: CanvasRenderingContext2D;
  dpr: number;
  height: number;
  width: number;
};

// Colors and gradients are expensive to rebuild every frame, so they are
// precomputed per palette/live/width combination and reused to draw all 64
// bars in 3 total canvas fill/stroke passes.
type SpectrumRenderCache = {
  key: string;
  baselineGradient: CanvasGradient;
  barGradient: CanvasGradient;
  highlightGradient: CanvasGradient;
  peakStyle: string;
};

function buildRenderCache(
  context: CanvasRenderingContext2D,
  width: number,
  palette: CoverPalette,
  live: boolean,
): SpectrumRenderCache {
  const startTone = live ? palette.primary : blendHex(palette.primary, "#cfd6df", 0.15);
  const midTone = blendHex(startTone, live ? palette.secondary : blendHex(palette.secondary, "#cfd6df", 0.15), 0.5);
  const endTone = live ? palette.secondary : blendHex(palette.secondary, "#cfd6df", 0.15);

  const barGradient = context.createLinearGradient(0, 0, width, 0);
  barGradient.addColorStop(0, colorWithAlpha(startTone, live ? 0.84 : 0.58));
  barGradient.addColorStop(0.55, colorWithAlpha(midTone, live ? 0.86 : 0.58));
  barGradient.addColorStop(1, colorWithAlpha(endTone, live ? 0.88 : 0.58));

  const highlightGradient = context.createLinearGradient(0, 0, width, 0);
  highlightGradient.addColorStop(
    0,
    colorWithAlpha(blendHex(startTone, "#ffffff", live ? 0.18 : 0.08), live ? 0.38 : 0.22),
  );
  highlightGradient.addColorStop(
    1,
    colorWithAlpha(blendHex(endTone, "#ffffff", live ? 0.2 : 0.08), live ? 0.42 : 0.22),
  );

  const baselineGradient = context.createLinearGradient(0, 0, width, 0);
  baselineGradient.addColorStop(0, "rgba(255,255,255,0)");
  baselineGradient.addColorStop(0.16, colorWithAlpha(palette.primary, live ? 0.16 : 0.06));
  baselineGradient.addColorStop(0.5, colorWithAlpha(palette.secondary, live ? 0.18 : 0.07));
  baselineGradient.addColorStop(0.84, colorWithAlpha(palette.primary, live ? 0.16 : 0.06));
  baselineGradient.addColorStop(1, "rgba(255,255,255,0)");

  return {
    key: `${width}|${palette.primary}|${palette.secondary}|${live ? 1 : 0}`,
    baselineGradient,
    barGradient,
    highlightGradient,
    peakStyle: colorWithAlpha(palette.secondary, live ? 0.85 : 0.34),
  };
}

function renderSpectrum(
  { context, dpr, height, width }: PreparedCanvas,
  levels: Float32Array,
  peaks: Float32Array,
  palette: CoverPalette,
  live: boolean,
  renderCacheRef: { current: SpectrumRenderCache | null },
) {
  context.clearRect(0, 0, width, height);
  context.globalCompositeOperation = "source-over";

  const cacheKey = `${width}|${palette.primary}|${palette.secondary}|${live ? 1 : 0}`;
  if (!renderCacheRef.current || renderCacheRef.current.key !== cacheKey) {
    renderCacheRef.current = buildRenderCache(context, width, palette, live);
  }
  const cache = renderCacheRef.current;

  const bandCount = levels.length;
  const step = width / Math.max(1, bandCount);
  const gap = Math.min(5.5 * dpr, Math.max(1 * dpr, step * 0.34));
  const barWidth = Math.max(1.2 * dpr, (width - gap * (bandCount - 1)) / Math.max(1, bandCount));
  const baseline = height * 0.84;
  const maxBarHeight = height * 0.72;
  const radius = Math.min(barWidth / 2, 6 * dpr);

  context.strokeStyle = cache.baselineGradient;
  context.lineWidth = 1 * dpr;
  context.beginPath();
  context.moveTo(0, baseline + 1.5 * dpr);
  context.lineTo(width, baseline + 1.5 * dpr);
  context.stroke();

  const barPath = new Path2D();
  const highlightPath = new Path2D();
  const peakPath = new Path2D();
  const minHighlightHeight = 6 * dpr;
  const peakRadius = Math.min(2.15 * dpr, barWidth / 2);
  let hasHighlight = false;
  let hasPeak = false;

  for (let index = 0; index < bandCount; index += 1) {
    const x = index * (barWidth + gap);
    const level = Math.max(0, levels[index]);
    const heightRatio = Math.pow(level, 0.84);
    const barHeight = Math.max(2.2 * dpr, heightRatio * maxBarHeight);
    barPath.roundRect(x, baseline - barHeight, barWidth, barHeight, radius);
    if (barHeight > minHighlightHeight) {
      hasHighlight = true;
      highlightPath.roundRect(
        x + barWidth * 0.12,
        baseline - barHeight * 0.76,
        barWidth * 0.76,
        barHeight * 0.76,
        radius * 0.82,
      );
    }

    const peak = peaks[index];
    if (peak >= 0.055) {
      hasPeak = true;
      const y = baseline - Math.max(3 * dpr, Math.pow(peak, 0.92) * maxBarHeight) - 4 * dpr;
      peakPath.moveTo(x + barWidth / 2 + peakRadius, y);
      peakPath.arc(x + barWidth / 2, y, peakRadius, 0, Math.PI * 2);
    }
  }

  context.fillStyle = cache.barGradient;
  context.fill(barPath);
  if (hasHighlight) {
    context.fillStyle = cache.highlightGradient;
    context.fill(highlightPath);
  }
  if (hasPeak) {
    context.fillStyle = cache.peakStyle;
    context.fill(peakPath);
  }
}

function syncCanvas(canvas: HTMLCanvasElement): PreparedCanvas | null {
  const context = canvas.getContext("2d", { alpha: true });
  if (!context) return null;

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { context, dpr, height, width };
}

function blendHex(left: string, right: string, ratio: number) {
  const leftRgb = hexToRgb(left);
  const rightRgb = hexToRgb(right);
  const weight = clamp(ratio, 0, 1);
  const red = Math.round(leftRgb.r + (rightRgb.r - leftRgb.r) * weight);
  const green = Math.round(leftRgb.g + (rightRgb.g - leftRgb.g) * weight);
  const blue = Math.round(leftRgb.b + (rightRgb.b - leftRgb.b) * weight);
  return rgbToHex(red, green, blue);
}

function hexToRgb(hex: string) {
  const normalized = hex.replace("#", "");
  if (normalized.length === 3) {
    const [r, g, b] = normalized.split("");
    return {
      r: Number.parseInt(r + r, 16),
      g: Number.parseInt(g + g, 16),
      b: Number.parseInt(b + b, 16),
    };
  }
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  };
}

function rgbToHex(red: number, green: number, blue: number) {
  return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function pseudoRandom(seed: number) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
