import type { Track } from "@/data/music";

export type LosslessVerdict =
  | "true-hires"
  | "true-cd-lossless"
  | "upsampled-hires"
  | "suspected-fake-lossless"
  | "natural-rolloff"
  | "lossy";

export type LosslessAuditResult = {
  verdict: LosslessVerdict;
  label: string;
  summary: string;
  detail: string;
  sampleRate: number;
  nyquistHz: number;
  effectiveCutoffHz: number;
  shelfDropDb: number;
  highBandEnergyDb: number;
  profileDb: number[];
  declaredQuality: Track["quality"];
  analyzedSeconds: number;
  method: "offline-pcm" | "live-analyser";
  checkedAt: number;
};

const FFT_SIZE = 4096;
const HOP_SIZE = 2048;
const PROFILE_BINS = 64;
const MAX_FETCH_BYTES = 52 * 1024 * 1024;
const AUDIT_CACHE_LIMIT = 64;

const auditCache = new Map<string, LosslessAuditResult>();
const hannWindow = buildHannWindow(FFT_SIZE);

function buildHannWindow(size: number): Float32Array {
  const win = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  return win;
}

/**
 * In-place iterative Cooley-Tukey radix-2 FFT.
 * Input arrays `real` and `imag` must have power-of-two length.
 */
export function fftInPlace(real: Float32Array, imag: Float32Array): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepR = Math.cos(angle);
    const wStepI = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wR = 1;
      let wI = 0;
      for (let k = 0; k < half; k += 1) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + half;
        const tR = wR * real[oddIdx] - wI * imag[oddIdx];
        const tI = wR * imag[oddIdx] + wI * real[oddIdx];
        real[oddIdx] = real[evenIdx] - tR;
        imag[oddIdx] = imag[evenIdx] - tI;
        real[evenIdx] += tR;
        imag[evenIdx] += tI;
        const nextWR = wR * wStepR - wI * wStepI;
        wI = wR * wStepI + wI * wStepR;
        wR = nextWR;
      }
    }
  }
}

function isDeclaredLossless(quality: Track["quality"]): boolean {
  return quality === "Hi-Res" || quality === "臻品" || quality === "FLAC" || quality === "Lossless";
}

function isDeclaredHiRes(quality: Track["quality"], declaredSampleRate?: number | null): boolean {
  return quality === "Hi-Res" || quality === "臻品" || (declaredSampleRate ?? 0) > 48_000;
}

function bandEnergyDb(
  dbBins: Float32Array,
  binHz: number,
  fromHz: number,
  toHz: number,
): number {
  const start = Math.max(1, Math.floor(fromHz / binHz));
  const end = Math.min(dbBins.length - 1, Math.ceil(toHz / binHz));
  if (end < start) return -96;
  let linearSum = 0;
  let count = 0;
  for (let i = start; i <= end; i += 1) {
    linearSum += Math.pow(10, dbBins[i] / 10);
    count += 1;
  }
  if (count === 0) return -96;
  return 10 * Math.log10(Math.max(1e-12, linearSum / count));
}

function bandEnvelopeRefDb(
  dbBins: Float32Array,
  binHz: number,
  fromHz: number,
  toHz: number,
): number {
  const start = Math.max(1, Math.floor(fromHz / binHz));
  const end = Math.min(dbBins.length - 1, Math.ceil(toHz / binHz));
  if (end < start) return -20;
  const step = Math.max(1, Math.round(500 / binHz));
  const peaks: number[] = [];
  for (let i = start; i <= end; i += step) {
    let chunkMax = -96;
    for (let k = i; k < i + step && k <= end; k += 1) {
      if (dbBins[k] > chunkMax) chunkMax = dbBins[k];
    }
    peaks.push(chunkMax);
  }
  const sum = peaks.reduce((acc, v) => acc + v, 0);
  return peaks.length ? sum / peaks.length : -20;
}

function downsampleProfileDb(dbBins: Float32Array): number[] {
  const profile: number[] = [];
  const total = dbBins.length;
  for (let idx = 0; idx < PROFILE_BINS; idx += 1) {
    const start = Math.floor((idx / PROFILE_BINS) * total);
    const end = Math.max(start + 1, Math.floor(((idx + 1) / PROFILE_BINS) * total));
    let maxVal = -120;
    for (let bin = start; bin < end && bin < total; bin += 1) {
      if (dbBins[bin] > maxVal) maxVal = dbBins[bin];
    }
    profile.push(Math.round(Math.max(-96, Math.min(0, maxVal)) * 10) / 10);
  }
  return profile;
}

function formatKhz(hz: number): string {
  return `${(hz / 1000).toFixed(1)} kHz`;
}

export function classifyNormalizedSpectrum(
  normalizedDb: Float32Array,
  sampleRate: number,
  declaredMeta: { quality: Track["quality"]; sampleRate?: number | null; bitrate?: number | null },
  analyzedSeconds: number,
  method: "offline-pcm" | "live-analyser",
): LosslessAuditResult {
  const nyquistHz = sampleRate / 2;
  const binHz = nyquistHz / normalizedDb.length;

  // Compute smoothed effective cutoff: highest frequency where local 500 Hz
  // window still stays above -42 dB relative to 1k-8k mid-band envelope.
  const midRefDb = bandEnvelopeRefDb(normalizedDb, binHz, 1000, Math.min(8000, nyquistHz * 0.6));
  const thresholdDb = midRefDb - 42;
  const windowBins = Math.max(1, Math.round(320 / binHz));
  let effectiveCutoffHz = 2000;
  for (let bin = Math.max(2, Math.floor(2000 / binHz)); bin < normalizedDb.length; bin += 1) {
    const lo = Math.max(1, bin - windowBins);
    const hi = Math.min(normalizedDb.length - 1, bin + windowBins);
    let localMax = -120;
    for (let k = lo; k <= hi; k += 1) {
      if (normalizedDb[k] > localMax) localMax = normalizedDb[k];
    }
    if (localMax >= thresholdDb) {
      effectiveCutoffHz = Math.round(bin * binHz);
    }
  }

  // Evaluate brickwall cliffs at known encoder signatures:
  // 1) ~16.0 kHz (128K MP3)
  // 2) ~20.0 kHz (320K MP3 / AAC)
  // 3) ~22.0 kHz (44.1kHz CD ceiling inside 88.2/96/192kHz container)
  const drop16k =
    nyquistHz > 18_500
      ? bandEnergyDb(normalizedDb, binHz, 13_500, 15_400) -
        bandEnergyDb(normalizedDb, binHz, 16_800, Math.min(nyquistHz - 200, 19_200))
      : 0;
  const drop20k =
    nyquistHz > 21_500
      ? bandEnergyDb(normalizedDb, binHz, 17_600, 19_400) -
        bandEnergyDb(normalizedDb, binHz, 20_600, Math.min(nyquistHz - 100, 22_000))
      : 0;
  const drop22k =
    nyquistHz > 26_000
      ? bandEnergyDb(normalizedDb, binHz, 18_500, 21_200) -
        bandEnergyDb(normalizedDb, binHz, 23_200, Math.min(nyquistHz - 500, 28_000))
      : 0;

  const above19kDb =
    nyquistHz > 20_500
      ? bandEnergyDb(normalizedDb, binHz, 19_200, Math.min(nyquistHz - 200, 21_600))
      : -96;
  const above24kDb =
    nyquistHz > 28_000
      ? bandEnergyDb(normalizedDb, binHz, 24_000, Math.min(nyquistHz - 500, 36_000))
      : -96;

  const declaredLossless = isDeclaredLossless(declaredMeta.quality);
  const declaredHiRes = isDeclaredHiRes(declaredMeta.quality, declaredMeta.sampleRate);
  const shelfDropDb = Math.round(Math.max(drop16k, drop20k, drop22k) * 10) / 10;
  const highBandEnergyDb = Math.round((nyquistHz > 26_000 ? above24kDb : above19kDb) * 10) / 10;
  const profileDb = downsampleProfileDb(normalizedDb);
  const checkedAt = Date.now();

  if (!declaredLossless) {
    return {
      verdict: "lossy",
      label: "有损音源",
      summary: `当前音源为有损编码，实测有效带宽约 ${formatKhz(effectiveCutoffHz)}。`,
      detail: `容器采样率 ${(sampleRate / 1000).toFixed(1)} kHz；可在播放页「跨源换源」尝试寻找无损版本。`,
      sampleRate,
      nyquistHz,
      effectiveCutoffHz,
      shelfDropDb,
      highBandEnergyDb,
      profileDb,
      declaredQuality: declaredMeta.quality,
      analyzedSeconds,
      method,
      checkedAt,
    };
  }

  // Signature A: 16kHz brickwall cutoff (128K MP3 upsampled into lossless)
  if (effectiveCutoffHz <= 17_200 && drop16k >= 20) {
    return {
      verdict: "suspected-fake-lossless",
      label: "疑似假无损 · 16k 切刀",
      summary: `高频在 ${formatKhz(effectiveCutoffHz)} 处陡降 ${Math.round(drop16k)} dB，特征接近 128K 有损转码。`,
      detail: "16.8 kHz 以上几乎只剩平坦噪声底，封装虽显示无损，实际音频带宽明显受限。",
      sampleRate,
      nyquistHz,
      effectiveCutoffHz,
      shelfDropDb,
      highBandEnergyDb,
      profileDb,
      declaredQuality: declaredMeta.quality,
      analyzedSeconds,
      method,
      checkedAt,
    };
  }

  // Signature B: 20kHz brickwall cutoff (320K MP3 / AAC upsampled into lossless).
  // Use a strict <= 19.9 kHz cutoff threshold so genuine 44.1 kHz CD anti-aliasing rolloff
  // around 20.1-20.6 kHz is never misclassified as a fake lossless transcode.
  if (effectiveCutoffHz <= 19_900 && drop20k >= 20) {
    return {
      verdict: "suspected-fake-lossless",
      label: "疑似假无损 · 20k 切刀",
      summary: `高频在 ${formatKhz(effectiveCutoffHz)} 处陡降 ${Math.round(drop20k)} dB，特征接近 320K 有损转码。`,
      detail: "19.5–19.9 kHz 出现典型有损编码悬崖截断，建议通过「跨源换源」寻找真无损母带。",
      sampleRate,
      nyquistHz,
      effectiveCutoffHz,
      shelfDropDb,
      highBandEnergyDb,
      profileDb,
      declaredQuality: declaredMeta.quality,
      analyzedSeconds,
      method,
      checkedAt,
    };
  }

  // Signature C: Hi-Res container (>48kHz) capped cleanly at CD 22kHz ceiling
  if (declaredHiRes && nyquistHz > 26_000 && effectiveCutoffHz <= 23_200 && drop22k >= 18) {
    return {
      verdict: "upsampled-hires",
      label: "疑似 CD 升频 Hi-Res",
      summary: `频响在 ${formatKhz(effectiveCutoffHz)} 处截止，24 kHz 以上无有效母带泛音。`,
      detail: "16–22 kHz 带宽完整，属于真正的 CD 级无损内容，但高采样率容器更像是 44.1/48 kHz 升频封装。",
      sampleRate,
      nyquistHz,
      effectiveCutoffHz,
      shelfDropDb,
      highBandEnergyDb,
      profileDb,
      declaredQuality: declaredMeta.quality,
      analyzedSeconds,
      method,
      checkedAt,
    };
  }

  // Signature D: True Hi-Res (>23.5 kHz harmonic extension)
  if (declaredHiRes && nyquistHz > 26_000 && effectiveCutoffHz >= 23_500) {
    return {
      verdict: "true-hires",
      label: "真 Hi-Res 母带",
      summary: `实测高频连续延展至 ${formatKhz(effectiveCutoffHz)}，具备真实超 CD 频宽。`,
      detail: "24 kHz 以上保留自然衰减的高频谐波能量，未见 16/20/22 kHz 有损编码硬切刀。",
      sampleRate,
      nyquistHz,
      effectiveCutoffHz,
      shelfDropDb,
      highBandEnergyDb,
      profileDb,
      declaredQuality: declaredMeta.quality,
      analyzedSeconds,
      method,
      checkedAt,
    };
  }

  // Signature E: True CD lossless (reaches >= 20.0 kHz smoothly)
  if (effectiveCutoffHz >= 20_000) {
    return {
      verdict: "true-cd-lossless",
      label: "真无损 · CD 级",
      summary: `实测频宽完整覆盖至 ${formatKhz(effectiveCutoffHz)}，未发现有损压缩切刀。`,
      detail: "高频自然延展至 Nyquist 边界，符合标准无损母带频谱特征。",
      sampleRate,
      nyquistHz,
      effectiveCutoffHz,
      shelfDropDb,
      highBandEnergyDb,
      profileDb,
      declaredQuality: declaredMeta.quality,
      analyzedSeconds,
      method,
      checkedAt,
    };
  }

  // Signature F: Gentle natural acoustic roll-off (e.g. solo piano / vintage tape)
  return {
    verdict: "natural-rolloff",
    label: "自然高频衰减",
    summary: `有效高频衰减至 ${formatKhz(effectiveCutoffHz)}，但呈缓坡自然滚降（非硬切刀）。`,
    detail: "常见于老录音、人声清唱或木吉他/钢琴独奏等本身高频能量较少的曲目，未检测到有损编码悬崖。",
    sampleRate,
    nyquistHz,
    effectiveCutoffHz,
    shelfDropDb,
    highBandEnergyDb,
    profileDb,
    declaredQuality: declaredMeta.quality,
    analyzedSeconds,
    method,
    checkedAt,
  };
}

export function analyzePcmLosslessSpectrum(
  samples: Float32Array,
  sampleRate: number,
  declaredMeta: { quality: Track["quality"]; sampleRate?: number | null; bitrate?: number | null },
): LosslessAuditResult {
  const safeRate = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 44100;
  const halfBins = FFT_SIZE >> 1;
  const powerAccum = new Float64Array(halfBins);
  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);

  // Sample 3 active regions across the track (25%, 50%, 70%) so quiet intros/outros don't skew FFT
  const anchors = samples.length > FFT_SIZE * 10 ? [0.22, 0.48, 0.72] : [0];
  let framesUsed = 0;

  for (const ratio of anchors) {
    const startOffset = Math.max(0, Math.min(samples.length - FFT_SIZE, Math.floor(samples.length * ratio)));
    for (let step = 0; step < 6; step += 1) {
      const frameStart = startOffset + step * HOP_SIZE;
      if (frameStart + FFT_SIZE > samples.length) break;

      let energySum = 0;
      for (let i = 0; i < FFT_SIZE; i += 1) {
        const s = samples[frameStart + i];
        energySum += s * s;
        real[i] = s * hannWindow[i];
        imag[i] = 0;
      }
      const rms = Math.sqrt(energySum / FFT_SIZE);
      if (rms < 0.0025) continue;

      fftInPlace(real, imag);
      for (let bin = 0; bin < halfBins; bin += 1) {
        const r = real[bin];
        const im = imag[bin];
        powerAccum[bin] += r * r + im * im;
      }
      framesUsed += 1;
    }
  }

  // Fallback if entire snippet was quiet
  if (framesUsed === 0 && samples.length >= FFT_SIZE) {
    for (let i = 0; i < FFT_SIZE; i += 1) {
      real[i] = samples[i] * hannWindow[i];
      imag[i] = 0;
    }
    fftInPlace(real, imag);
    for (let bin = 0; bin < halfBins; bin += 1) {
      powerAccum[bin] = real[bin] * real[bin] + imag[bin] * imag[bin];
    }
    framesUsed = 1;
  }

  const dbBins = new Float32Array(halfBins);
  let maxDb = -160;
  for (let bin = 0; bin < halfBins; bin += 1) {
    const avgPower = Math.max(1e-18, powerAccum[bin] / Math.max(1, framesUsed));
    const db = 10 * Math.log10(avgPower);
    dbBins[bin] = db;
    if (bin >= 2 && db > maxDb) maxDb = db;
  }
  for (let bin = 0; bin < halfBins; bin += 1) {
    dbBins[bin] = Math.max(-96, Math.min(0, dbBins[bin] - maxDb));
  }

  const analyzedSeconds = Math.round((samples.length / safeRate) * 10) / 10;
  // When a non-Hi-Res (44.1/48 kHz) track is decoded on a 96 kHz DAC, crop the spectrum bins
  // down to the track's declared sample rate so the chart doesn't show an empty 22-48 kHz half
  // and CD anti-aliasing rolloff isn't misjudged against a 48 kHz Nyquist axis.
  const declaredHiRes = isDeclaredHiRes(declaredMeta.quality, declaredMeta.sampleRate);
  if (!declaredHiRes && safeRate > 48_000) {
    const targetRate =
      declaredMeta.sampleRate && declaredMeta.sampleRate >= 44_100 && declaredMeta.sampleRate <= 48_000
        ? declaredMeta.sampleRate
        : 44_100;
    const croppedBinsLength = Math.max(64, Math.min(halfBins, Math.round(halfBins * (targetRate / safeRate))));
    return classifyNormalizedSpectrum(
      dbBins.subarray(0, croppedBinsLength),
      targetRate,
      declaredMeta,
      analyzedSeconds,
      "offline-pcm",
    );
  }
  return classifyNormalizedSpectrum(dbBins, safeRate, declaredMeta, analyzedSeconds, "offline-pcm");
}

function createDecodeAudioContext(preferredSampleRate?: number | null): AudioContext {
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error("当前环境不支持 Web Audio 解码");
  if (preferredSampleRate && Number.isFinite(preferredSampleRate) && preferredSampleRate >= 44_100) {
    try {
      return new Ctor({ sampleRate: Math.min(96_000, Math.max(44_100, Math.round(preferredSampleRate))) });
    } catch {
      return new Ctor();
    }
  }
  return new Ctor();
}

function mixDownToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  if (channels <= 1) return buffer.getChannelData(0);
  const mono = new Float32Array(length);
  for (let ch = 0; ch < channels; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      mono[i] += data[i] / channels;
    }
  }
  return mono;
}

async function captureLiveAnalyserAudit(
  analyser: AnalyserNode,
  declaredMeta: { quality: Track["quality"]; sampleRate?: number | null; bitrate?: number | null },
  signal?: AbortSignal,
): Promise<LosslessAuditResult> {
  const binCount = analyser.frequencyBinCount;
  const frameCount = 18;
  const accumLinear = new Float64Array(binCount);
  const scratch = new Float32Array(binCount);
  let captured = 0;

  for (let step = 0; step < frameCount; step += 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    analyser.getFloatFrequencyData(scratch);
    let hasSignal = false;
    for (let i = 1; i < binCount; i += 1) {
      const db = Number.isFinite(scratch[i]) ? scratch[i] : -120;
      if (db > -90) hasSignal = true;
      accumLinear[i] += Math.pow(10, db / 10);
    }
    if (hasSignal) captured += 1;
    await new Promise((resolve) => setTimeout(resolve, 65));
  }

  if (captured === 0) {
    throw new Error("当前未检测到实时音频信号，请先开始播放后再进行频谱鉴伪");
  }

  const dbBins = new Float32Array(binCount);
  let maxDb = -160;
  for (let i = 0; i < binCount; i += 1) {
    const db = 10 * Math.log10(Math.max(1e-18, accumLinear[i] / frameCount));
    dbBins[i] = db;
    if (i >= 2 && db > maxDb) maxDb = db;
  }
  for (let i = 0; i < binCount; i += 1) {
    dbBins[i] = Math.max(-96, Math.min(0, dbBins[i] - maxDb));
  }

  return classifyNormalizedSpectrum(
    dbBins,
    analyser.context.sampleRate || 44100,
    declaredMeta,
    1.2,
    "live-analyser",
  );
}

export function getCachedLosslessAudit(trackId: string, streamUrl?: string): LosslessAuditResult | null {
  if (!streamUrl) return null;
  return auditCache.get(`${trackId}|${streamUrl}`) ?? null;
}

export async function auditTrackLossless(params: {
  track: Track;
  streamUrl?: string | null;
  analyser?: AnalyserNode | null;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<LosslessAuditResult> {
  const { track, streamUrl, analyser, forceRefresh = false, signal } = params;
  const cacheKey = `${track.id}|${streamUrl ?? ""}`;
  if (!forceRefresh && streamUrl) {
    const cached = auditCache.get(cacheKey);
    if (cached) return cached;
  }

  const declaredMeta = {
    quality: track.quality,
    sampleRate: track.sampleRate,
    bitrate: track.bitrate,
  };

  if (streamUrl) {
    try {
      const response = await fetch(streamUrl, { signal });
      if (response.ok) {
        const contentLen = Number(response.headers.get("content-length") || "0");
        if (contentLen > MAX_FETCH_BYTES) {
          throw new Error("FILE_TOO_LARGE_FOR_BROWSER_DECODE");
        }
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength > MAX_FETCH_BYTES) {
          throw new Error("FILE_TOO_LARGE_FOR_BROWSER_DECODE");
        }
        const ctx = createDecodeAudioContext(track.sampleRate);
        try {
          const decoded = await ctx.decodeAudioData(arrayBuffer);
          const mono = mixDownToMono(decoded);
          const result = analyzePcmLosslessSpectrum(mono, decoded.sampleRate, declaredMeta);
          if (auditCache.size >= AUDIT_CACHE_LIMIT) {
            const firstKey = auditCache.keys().next().value;
            if (firstKey) auditCache.delete(firstKey);
          }
          auditCache.set(cacheKey, result);
          return result;
        } finally {
          await ctx.close().catch(() => undefined);
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") throw err;
      // Fall through to live analyser if offline PCM decode fails (e.g. >52MB DSD/APE or CORS)
    }
  }

  if (analyser) {
    const liveResult = await captureLiveAnalyserAudit(analyser, declaredMeta, signal);
    if (streamUrl) {
      if (auditCache.size >= AUDIT_CACHE_LIMIT) {
        const firstKey = auditCache.keys().next().value;
        if (firstKey) auditCache.delete(firstKey);
      }
      auditCache.set(cacheKey, liveResult);
    }
    return liveResult;
  }

  throw new Error("当前无法解码该音频流，请先开始播放或确认音频格式受支持");
}
