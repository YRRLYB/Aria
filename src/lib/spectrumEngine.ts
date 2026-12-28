import { uiVolumeToSpectrumScale } from "./audioVolume";

export const spectrumBandCount = 64;

export type SpectrumSnapshot = {
  levels: Float32Array;
  peaks: Float32Array;
  rms: number;
  peak: number;
  signal: number;
  live: boolean;
};

export type SpectrumEngineOptions = {
  analyser: AnalyserNode | null;
  fallback: number[];
  playing: boolean;
  outputVolume: number;
  outputMode: "system" | "shared" | "exclusive";
  now: number;
};

const minHz = 36;
const maxVisualHz = 17500;
const perceptualCornerHz = 320;
const minRenderableLevel = 0.018;
const noiseGate = 0.008;

export function configureSpectrumAnalyser(analyser: AnalyserNode) {
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.06;
  analyser.minDecibels = -100;
  analyser.maxDecibels = -8;
}

type BandBinPlanEntry =
  | {
      interpolated: true;
      centerHz: number;
      subPositions: [number, number, number];
      subWeights: [number, number, number];
    }
  | {
      interpolated: false;
      centerHz: number;
      startBin: number;
      binWeights: Float32Array;
      weightSum: number;
    };

type BandBinPlan = {
  key: string;
  entries: BandBinPlanEntry[];
};

export class RealtimeSpectrumEngine {
  private readonly levels = new Float32Array(spectrumBandCount);
  private readonly peaks = new Float32Array(spectrumBandCount);
  private readonly noiseFloor = new Float32Array(spectrumBandCount);
  private readonly targetBands = new Float32Array(spectrumBandCount);
  // Per-band shaping depends only on the band index; precomputing it removes
  // three transcendental evaluations per band from every animation frame.
  private readonly bandVoiceLift = new Float32Array(spectrumBandCount);
  private readonly bandHighLift = new Float32Array(spectrumBandCount);
  private readonly bandLowTrim = new Float32Array(spectrumBandCount);
  private binPlan: BandBinPlan | null = null;
  private frequencyData = new Float32Array(0);
  private timeData = new Float32Array(0);
  private autoGain = 1.35;
  private lastNow = 0;
  private silentFrames = 0;
  private hasEverHadLiveSignal = false;

  constructor() {
    this.noiseFloor.fill(0.012);
    for (let index = 0; index < spectrumBandCount; index += 1) {
      const position = index / Math.max(1, spectrumBandCount - 1);
      this.bandVoiceLift[index] = 1 + Math.exp(-Math.pow((position - 0.42) / 0.22, 2)) * 0.18;
      this.bandHighLift[index] = 1 + Math.max(0, position - 0.66) * 0.48;
      this.bandLowTrim[index] = position < 0.12 ? 0.9 + (position / 0.12) * 0.1 : 1;
    }
  }

  reset() {
    this.levels.fill(0);
    this.peaks.fill(0);
    this.noiseFloor.fill(0.012);
    this.autoGain = 1.35;
    this.lastNow = 0;
    this.silentFrames = 0;
    this.hasEverHadLiveSignal = false;
  }

  read(options: SpectrumEngineOptions): SpectrumSnapshot {
    const now = options.now;
    const deltaMs = this.lastNow > 0 ? Math.min(64, Math.max(4, now - this.lastNow)) : 16.7;
    this.lastNow = now;

    if (!options.playing) {
      this.decay(deltaMs, false);
      return this.snapshot(0, 0, false);
    }

    const analyser = options.analyser;
    if (!analyser) {
      this.mixWarmupFallback(options.fallback, now, deltaMs);
      return this.snapshot(0, 0, true);
    }

    this.ensureBuffers(analyser);
    analyser.getFloatFrequencyData(this.frequencyData);
    analyser.getFloatTimeDomainData(this.timeData);

    const dynamics = readDynamics(this.timeData);
    const frequencyEnergy = this.mapFrequencyBands(analyser, options);
    const live = dynamics.rms > 0.0018 || dynamics.peak > 0.006 || frequencyEnergy.signal > noiseGate;

    if (!live) {
      this.silentFrames += 1;
      this.decay(deltaMs, true);
      if (this.silentFrames < 180 || (options.outputMode !== "system" && !this.hasEverHadLiveSignal)) {
        this.mixWarmupFallback(options.fallback, now, deltaMs);
      }
      return this.snapshot(dynamics.rms, dynamics.peak, false);
    }

    this.silentFrames = 0;
    this.hasEverHadLiveSignal = true;
    const loudness = Math.max(0.012, dynamics.rms * 1.8 + frequencyEnergy.signal * 0.86 + dynamics.peak * 0.18);
    const targetGain = clamp(0.44 / loudness, 0.78, 4.2);
    this.autoGain += (targetGain - this.autoGain) * 0.06;

    const outputScale = uiVolumeToSpectrumScale(options.outputVolume);
    const modeCompensation = options.outputMode === "system" ? 0.98 : 1.04;
    const attack = 1 - Math.pow(0.06, deltaMs / 16.7);
    const release = 1 - Math.pow(0.58, deltaMs / 16.7);
    const peakRelease = 0.22 * (deltaMs / 16.7);

    for (let index = 0; index < spectrumBandCount; index += 1) {
      const voiceLift = this.bandVoiceLift[index];
      const highLift = this.bandHighLift[index];
      const lowTrim = this.bandLowTrim[index];
      const target = clamp(
        Math.pow(frequencyEnergy.bands[index] * this.autoGain * outputScale * modeCompensation * voiceLift * highLift * lowTrim, 0.78),
        0,
        0.98,
      );
      const coefficient = target > this.levels[index] ? attack : release;
      this.levels[index] += (target - this.levels[index]) * coefficient;
      if (target > this.peaks[index]) {
        this.peaks[index] = target;
      } else {
        this.peaks[index] = Math.max(this.levels[index], this.peaks[index] - peakRelease);
      }
    }

    return this.snapshot(dynamics.rms, dynamics.peak, true);
  }

  private ensureBuffers(analyser: AnalyserNode) {
    if (this.frequencyData.length !== analyser.frequencyBinCount) {
      this.frequencyData = new Float32Array(analyser.frequencyBinCount);
    }
    if (this.timeData.length !== analyser.fftSize) {
      this.timeData = new Float32Array(analyser.fftSize);
    }
  }

  private getBinPlan(sampleRate: number, fftSize: number, binCount: number): BandBinPlan {
    const key = `${sampleRate}|${fftSize}|${binCount}`;
    if (this.binPlan && this.binPlan.key === key) {
      return this.binPlan;
    }
    const binHz = sampleRate / fftSize;
    const maxHz = Math.min(maxVisualHz, sampleRate / 2);
    const pMin = hzToPerceptual(minHz);
    const pMax = hzToPerceptual(maxHz);
    const maxBinIdx = Math.max(2, binCount - 1);
    const entries: BandBinPlanEntry[] = [];

    for (let band = 0; band < spectrumBandCount; band += 1) {
      const startHz = perceptualToHz(pMin + (pMax - pMin) * (band / spectrumBandCount));
      const endHz = perceptualToHz(pMin + (pMax - pMin) * ((band + 1) / spectrumBandCount));
      const centerHz = (startHz + endHz) * 0.5;
      const binWidthCount = (endHz - startHz) / binHz;

      if (binWidthCount < 2) {
        const p0 = clamp((startHz + (endHz - startHz) * 0.22) / binHz, 1, Math.max(1, binCount - 2));
        const p1 = clamp((startHz + (endHz - startHz) * 0.5) / binHz, 1, Math.max(1, binCount - 2));
        const p2 = clamp((startHz + (endHz - startHz) * 0.78) / binHz, 1, Math.max(1, binCount - 2));
        entries.push({
          interpolated: true,
          centerHz,
          subPositions: [p0, p1, p2],
          subWeights: [
            frequencyWeight(startHz + (endHz - startHz) * 0.22),
            frequencyWeight(startHz + (endHz - startHz) * 0.5),
            frequencyWeight(startHz + (endHz - startHz) * 0.78),
          ],
        });
      } else {
        const startBin = Math.max(1, Math.floor(startHz / binHz));
        const endBin = Math.min(maxBinIdx, Math.ceil(endHz / binHz));
        const count = Math.max(1, endBin - startBin + 1);
        const binWeights = new Float32Array(count);
        let weightSum = 0;
        for (let i = 0; i < count; i += 1) {
          const w = frequencyWeight((startBin + i) * binHz);
          binWeights[i] = w;
          weightSum += w;
        }
        entries.push({
          interpolated: false,
          centerHz,
          startBin,
          binWeights,
          weightSum,
        });
      }
    }

    this.binPlan = { key, entries };
    return this.binPlan;
  }

  private mapFrequencyBands(analyser: AnalyserNode, options: SpectrumEngineOptions) {
    const bands = this.targetBands;
    bands.fill(0);
    const sampleRate = analyser.context.sampleRate || 44100;
    const plan = this.getBinPlan(sampleRate, analyser.fftSize, this.frequencyData.length);
    const minDb = analyser.minDecibels;
    const maxDb = analyser.maxDecibels;
    const dbSpan = Math.max(1, maxDb - minDb);
    let signal = 0;

    for (let band = 0; band < spectrumBandCount; band += 1) {
      const entry = plan.entries[band];
      const centerHz = entry.centerHz;
      let raw = 0;
      let bandPeak = 0;
      if (entry.interpolated) {
        let sum = 0;
        for (let i = 0; i < 3; i += 1) {
          const normalizedDb = sampleInterpolatedBin(this.frequencyData, entry.subPositions[i], minDb, dbSpan);
          const perceptual = Math.pow(normalizedDb, 1.56) * entry.subWeights[i];
          sum += perceptual;
          bandPeak = Math.max(bandPeak, perceptual);
        }
        raw = sum / 3;
      } else {
        let weighted = 0;
        const binWeights = entry.binWeights;
        for (let i = 0; i < binWeights.length; i += 1) {
          const normalizedDb = clamp((this.frequencyData[entry.startBin + i] - minDb) / dbSpan, 0, 1);
          const perceptual = Math.pow(normalizedDb, 1.52);
          weighted += perceptual * binWeights[i];
          bandPeak = Math.max(bandPeak, perceptual);
        }
        raw = entry.weightSum > 0 ? weighted / entry.weightSum : 0;
      }

      const noise = this.noiseFloor[band];
      this.noiseFloor[band] += (Math.min(raw, noise) - noise) * 0.006;
      const cleaned = Math.max(0, raw - noise * 0.72);
      const baseEnergy = clamp(cleaned * 0.98 + bandPeak * 0.18, 0, 1);
      // Subtle harmonic shimmer proportional to actual band energy prevents sustained
      // low notes from looking artificially frozen, while staying 0 when silent.
      const microMotion = 1 + Math.sin(options.now / 95 + band * 1.47 + centerHz * 0.03) * 0.045;
      bands[band] = clamp(baseEnergy * microMotion, 0, 1);
      signal += bands[band];
    }

    // Mild local contrast emphasis keeps adjacent low/mid bars visibly separated.
    for (let band = 1; band < spectrumBandCount - 1; band += 1) {
      const prev = bands[band - 1];
      const next = bands[band + 1];
      const neighborAvg = (prev + next) * 0.5;
      if (bands[band] > 0.02) {
        bands[band] = clamp(bands[band] + (bands[band] - neighborAvg) * 0.22, 0, 1);
      }
    }

    return {
      bands,
      signal: signal / spectrumBandCount,
    };
  }

  private mixWarmupFallback(fallback: number[], now: number, deltaMs: number) {
    const attack = 1 - Math.pow(0.72, deltaMs / 16.7);
    for (let index = 0; index < spectrumBandCount; index += 1) {
      const floor = getFallbackFloor(fallback, index, now) * 1.8;
      this.levels[index] += (floor - this.levels[index]) * attack;
      this.peaks[index] = Math.max(this.peaks[index] * 0.98, this.levels[index]);
    }
  }

  private decay(deltaMs: number, keepFloor: boolean) {
    const release = 1 - Math.pow(0.72, deltaMs / 16.7);
    const peakRelease = 0.24 * (deltaMs / 16.7);
    for (let index = 0; index < spectrumBandCount; index += 1) {
      const target = keepFloor ? minRenderableLevel : 0;
      this.levels[index] += (target - this.levels[index]) * release;
      this.peaks[index] = Math.max(this.levels[index], this.peaks[index] - peakRelease);
    }
  }

  private snapshot(rms: number, peak: number, live: boolean): SpectrumSnapshot {
    let signal = 0;
    for (let index = 0; index < this.levels.length; index += 1) {
      signal += this.levels[index];
    }
    return {
      levels: this.levels,
      peaks: this.peaks,
      rms,
      peak,
      signal: signal / this.levels.length,
      live,
    };
  }
}

function readDynamics(timeData: Float32Array) {
  if (!timeData.length) return { rms: 0, peak: 0 };
  let squareSum = 0;
  let peak = 0;
  for (let index = 0; index < timeData.length; index += 1) {
    const sample = timeData[index] || 0;
    squareSum += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  return {
    rms: Math.sqrt(squareSum / timeData.length),
    peak,
  };
}

function getFallbackFloor(fallback: number[], band: number, now: number) {
  const source = fallback.length ? fallback[band % fallback.length] ?? 34 : 34 + ((band * 17) % 38);
  const variation = pseudoRandom(band + 11);
  const slowPhase = Math.sin(now / 620 + band * 0.37 + variation * 2.4) * 0.5 + 0.5;
  const fastPhase = Math.sin(now / 190 + band * 0.91 + variation * 3.7) * 0.5 + 0.5;
  const shaped = Math.pow(clamp((source / 100) * (0.7 + variation * 0.62), 0.08, 0.95), 0.82);
  return clamp(shaped * 0.26 + slowPhase * 0.055 + fastPhase * 0.024, 0.04, 0.36);
}

function pseudoRandom(seed: number) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

// The player surface is mounted and unmounted while the audio graph keeps
// running. Reusing the engine preserves its smoothed levels across navigation
// and prevents a visible reset when the player page is opened again.
const analyserEngines = new WeakMap<AnalyserNode, RealtimeSpectrumEngine>();
const fallbackEngine = new RealtimeSpectrumEngine();

export function getSpectrumEngine(analyser: AnalyserNode | null) {
  if (!analyser) return fallbackEngine;

  const existing = analyserEngines.get(analyser);
  if (existing) return existing;

  const engine = new RealtimeSpectrumEngine();
  analyserEngines.set(analyser, engine);
  return engine;
}

function frequencyWeight(frequency: number) {
  const bass = frequency < 140 ? 0.92 : 1;
  const presence = frequency > 1400 && frequency < 5200 ? 1.15 : 1;
  const air = frequency > 9000 ? 1.24 : 1;
  return bass * presence * air;
}

function hzToPerceptual(hz: number) {
  return Math.log(1 + hz / perceptualCornerHz);
}

function perceptualToHz(value: number) {
  return perceptualCornerHz * (Math.exp(value) - 1);
}

function sampleInterpolatedBin(frequencyData: Float32Array, pos: number, minDb: number, dbSpan: number) {
  const maxIdx = frequencyData.length - 1;
  const i1 = Math.floor(pos);
  const t = pos - i1;
  const i0 = Math.max(0, i1 - 1);
  const i2 = Math.min(maxIdx, i1 + 1);
  const i3 = Math.min(maxIdx, i1 + 2);
  const v0 = clamp((frequencyData[i0] - minDb) / dbSpan, 0, 1);
  const v1 = clamp((frequencyData[i1] - minDb) / dbSpan, 0, 1);
  const v2 = clamp((frequencyData[i2] - minDb) / dbSpan, 0, 1);
  const v3 = clamp((frequencyData[i3] - minDb) / dbSpan, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  const interpolated =
    0.5 *
    (2 * v1 +
      (-v0 + v2) * t +
      (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
      (-v0 + 3 * v1 - 3 * v2 + v3) * t3);
  return clamp(interpolated, 0, 1);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
