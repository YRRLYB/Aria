import { describe, expect, it, vi } from "vitest";
import { configureStereoPannerNode } from "./useAudioEngine";

function createSpecStrictStereoPanner() {
  let _channelCountMode: ChannelCountMode = "clamped-max";
  let _channelCount = 2;
  let _channelInterpretation: ChannelInterpretation = "speakers";
  const setTargetAtTime = vi.fn();

  return {
    pan: { setTargetAtTime } as unknown as AudioParam,
    get channelCountMode(): ChannelCountMode {
      return _channelCountMode;
    },
    set channelCountMode(mode: ChannelCountMode) {
      if (mode === "max") {
        throw new DOMException(
          "Failed to set the 'channelCountMode' property on 'AudioNode': StereoPannerNode: channelCountMode cannot be changed to 'max'.",
          "NotSupportedError",
        );
      }
      _channelCountMode = mode;
    },
    get channelCount(): number {
      return _channelCount;
    },
    set channelCount(count: number) {
      if (count < 1 || count > 2) {
        throw new DOMException(
          "StereoPannerNode: channelCount cannot be set outside [1, 2].",
          "NotSupportedError",
        );
      }
      _channelCount = count;
    },
    get channelInterpretation(): ChannelInterpretation {
      return _channelInterpretation;
    },
    set channelInterpretation(interp: ChannelInterpretation) {
      _channelInterpretation = interp;
    },
    setTargetAtTime,
  };
}

describe("configureStereoPannerNode", () => {
  it("uses clamped-max instead of max in stereo system output mode so Chromium never throws NotSupportedError", () => {
    const panner = createSpecStrictStereoPanner();
    expect(() => configureStereoPannerNode(panner, 0.25, false, 1.5)).not.toThrow();
    expect(panner.channelCountMode).toBe("clamped-max");
    expect(panner.channelCount).toBe(2);
    expect(panner.channelInterpretation).toBe("speakers");
    expect(panner.setTargetAtTime).toHaveBeenCalledWith(0.25, 1.5, 0.02);
  });

  it("uses explicit single-channel mode when mono audio is enabled and clamps non-finite balance", () => {
    const panner = createSpecStrictStereoPanner();
    expect(() => configureStereoPannerNode(panner, Number.NaN, true, 0)).not.toThrow();
    expect(panner.channelCountMode).toBe("explicit");
    expect(panner.channelCount).toBe(1);
    expect(panner.channelInterpretation).toBe("speakers");
    expect(panner.setTargetAtTime).toHaveBeenCalledWith(0, 0, 0.02);
  });
});
