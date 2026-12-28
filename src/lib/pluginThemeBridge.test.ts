import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPluginUiThemes, getActivePluginUiLayout, subscribePluginUiLayout, syncPluginUiThemes } from "./pluginThemeBridge";

afterEach(() => {
  vi.unstubAllGlobals();
  applyPluginUiThemes([]);
});

describe("live plugin themes", () => {
  it("keeps a disabled layout off when an older refresh finishes last", async () => {
    let resolveOld!: (response: Response) => void;
    const old = new Promise<Response>((resolve) => { resolveOld = resolve; });
    vi.stubGlobal("fetch", vi.fn()
      .mockReturnValueOnce(old)
      .mockResolvedValueOnce(Response.json({ themes: [] })));
    const pending = syncPluginUiThemes();
    await syncPluginUiThemes();
    resolveOld(Response.json({ themes: [{ pluginId: "aria.theme.aurora", layout: { navPosition: "left" } }] }));
    await pending;
    expect(getActivePluginUiLayout()).toEqual({});
  });

  it("does not re-render layout subscribers for unchanged navigation", () => {
    const changed = vi.fn();
    const unsubscribe = subscribePluginUiLayout(changed);
    try {
      const theme = {
        pluginId: "aria.theme.aurora", version: "1.0.0", name: "Aurora", css: "", attributes: {},
        layout: { navPosition: "left" as const },
      };
      applyPluginUiThemes([theme]);
      const snapshot = getActivePluginUiLayout();
      expect(snapshot.navPosition).toBe("top");
      applyPluginUiThemes([{ ...theme, css: "body { color: blue }" }]);
      expect(getActivePluginUiLayout()).toBe(snapshot);
      expect(changed).toHaveBeenCalledTimes(1);
      applyPluginUiThemes([]);
      expect(changed).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });
});
