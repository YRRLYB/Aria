import { describe, expect, it } from "vitest";
import type { Track } from "@/data/music";
import {
  analyzePcmLosslessSpectrum,
  auditTrackLossless,
  classifyNormalizedSpectrum,
  fftInPlace,
} from "./losslessAudit";

function synthesizeMultiTonePcm(
  sampleRate: number,
  durationSec: number,
  maxToneHz: number,
  rolloffSlope = 0,
): Float32Array {
  const length = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(length);
  const tones: number[] = [];
  for (let hz = 160; hz <= maxToneHz; hz += 173) {
    tones.push(hz);
  }
  const scale = 0.7 / Math.max(1, Math.sqrt(tones.length));
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    let sum = 0;
    for (let k = 0; k < tones.length; k += 1) {
      const hz = tones[k];
      const atten = rolloffSlope > 0 ? Math.max(0.02, 1 - (hz / maxToneHz) * rolloffSlope) : 1;
      sum += Math.sin(2 * Math.PI * hz * t + k * 0.71) * atten;
    }
    // Tiny -82dB dither floor
    const dither = (((i * 1103515245 + 12345) & 0xffff) / 0xffff - 0.5) * 0.00012;
    out[i] = sum * scale + dither;
  }
  return out;
}

describe("losslessAudit FFT spectral analysis", () => {
  it("computes radix-2 FFT peak bin accurately", () => {
    const n = 1024;
    const sampleRate = 44100;
    const targetBin = 50;
    const freq = (targetBin * sampleRate) / n;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      real[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate);
    }
    fftInPlace(real, imag);
    let maxBin = 0;
    let maxMag = 0;
    for (let b = 1; b < n / 2; b += 1) {
      const mag = real[b] * real[b] + imag[b] * imag[b];
      if (mag > maxMag) {
        maxMag = mag;
        maxBin = b;
      }
    }
    expect(maxBin).toBe(targetBin);
  });

  it("identifies true Hi-Res, true CD lossless, upsampled Hi-Res, and fake lossless brickwalls", () => {
    const trueHiRes = analyzePcmLosslessSpectrum(
      synthesizeMultiTonePcm(96_000, 0.4, 38_000, 0.35),
      96_000,
      { quality: "Hi-Res", sampleRate: 96_000 },
    );
    expect(trueHiRes.verdict).toBe("true-hires");
    expect(trueHiRes.effectiveCutoffHz).toBeGreaterThanOrEqual(24_000);
    expect(trueHiRes.profileDb).toHaveLength(64);

    const trueCd = analyzePcmLosslessSpectrum(
      synthesizeMultiTonePcm(44_100, 0.4, 21_500, 0.15),
      44_100,
      { quality: "FLAC", sampleRate: 44_100 },
    );
    expect(trueCd.verdict).toBe("true-cd-lossless");
    expect(trueCd.effectiveCutoffHz).toBeGreaterThanOrEqual(20_600);

    const fake128 = analyzePcmLosslessSpectrum(
      synthesizeMultiTonePcm(44_100, 0.4, 15_400),
      44_100,
      { quality: "FLAC", sampleRate: 44_100 },
    );
    expect(fake128.verdict).toBe("suspected-fake-lossless");
    expect(fake128.effectiveCutoffHz).toBeLessThanOrEqual(17_200);

    const fake320 = analyzePcmLosslessSpectrum(
      synthesizeMultiTonePcm(44_100, 0.4, 19_200),
      44_100,
      { quality: "FLAC", sampleRate: 44_100 },
    );
    expect(fake320.verdict).toBe("suspected-fake-lossless");
    expect(fake320.effectiveCutoffHz).toBeLessThanOrEqual(20_600);

    const upsampledHiRes = analyzePcmLosslessSpectrum(
      synthesizeMultiTonePcm(96_000, 0.4, 21_200),
      96_000,
      { quality: "Hi-Res", sampleRate: 96_000 },
    );
    expect(upsampledHiRes.verdict).toBe("upsampled-hires");

    const lossy = analyzePcmLosslessSpectrum(
      synthesizeMultiTonePcm(44_100, 0.3, 18_500),
      44_100,
      { quality: "320K", sampleRate: 44_100 },
    );
    expect(lossy.verdict).toBe("lossy");
  });

  it("distinguishes gentle acoustic roll-off from brickwall encoder truncation", () => {
    const bins = new Float32Array(2048);
    // Gentle linear rolloff from 0dB down to -75dB without a sudden >18dB brickwall step
    for (let i = 0; i < bins.length; i += 1) {
      const hz = (i / bins.length) * 22_050;
      bins[i] = Math.max(-90, -(hz / 22_050) * 75);
    }
    const result = classifyNormalizedSpectrum(
      bins,
      44_100,
      { quality: "FLAC", sampleRate: 44_100 },
      5,
      "offline-pcm",
    );
    expect(result.verdict).toBe("natural-rolloff");
  });

  it("does not falsely flag a 44.1 kHz FLAC decoded on a 96 kHz DAC as fake 20k lossless", () => {
    // Simulate a genuine 44.1 kHz CD FLAC (energy cleanly extending to 20.8 kHz, empty 22-48 kHz)
    // resampled inside a 96 kHz AudioContext buffer.
    const upsampledBuffer = synthesizeMultiTonePcm(96_000, 0.4, 20_800, 0.12);
    const result = analyzePcmLosslessSpectrum(upsampledBuffer, 96_000, {
      quality: "FLAC",
      sampleRate: 44_100,
    });
    expect(result.sampleRate).toBe(44_100);
    expect(result.verdict).toBe("true-cd-lossless");
  });

  it("produces deterministic lossless results across repeated runs even with silent sections", () => {
    const sampleRate = 44_100;
    const silentLead = new Float32Array(Math.floor(sampleRate * 0.4));
    const activeBody = synthesizeMultiTonePcm(sampleRate, 0.8, 21_500, 0.15);
    const silentTail = new Float32Array(Math.floor(sampleRate * 0.4));
    const full = new Float32Array(silentLead.length + activeBody.length + silentTail.length);
    full.set(activeBody, silentLead.length);

    const first = analyzePcmLosslessSpectrum(full, sampleRate, { quality: "FLAC", sampleRate });
    const second = analyzePcmLosslessSpectrum(full, sampleRate, { quality: "FLAC", sampleRate });

    expect(first.verdict).toBe("true-cd-lossless");
    expect(second.verdict).toBe(first.verdict);
    expect(second.effectiveCutoffHz).toBe(first.effectiveCutoffHz);
    expect(second.shelfDropDb).toBe(first.shelfDropDb);
    expect(second.profileDb).toEqual(first.profileDb);
  });

  it("refuses live-analyser fallback when allowLiveAnalyserFallback is false (WASAPI/CoreAudio proxy guard)", async () => {
    const fakeTrack: Track = {
      id: "netease:12345",
      title: "Hi-Res Test",
      artist: "Tester",
      album: "Album",
      duration: "03:00",
      quality: "Hi-Res",
      source: "netease",
      cover: "",
      accent: "#9a80df",
      waveform: [],
      lyrics: [],
      lyricStatus: "searchable",
    };
    const mockAnalyser = {
      frequencyBinCount: 512,
      context: { sampleRate: 44_100 },
      getFloatFrequencyData: () => undefined,
    } as unknown as AnalyserNode;

    await expect(
      auditTrackLossless({
        track: fakeTrack,
        streamUrl: null,
        analyser: mockAnalyser,
        allowLiveAnalyserFallback: false,
      }),
    ).rejects.toThrow(/当前无法解码该音频流/);
  });
});
