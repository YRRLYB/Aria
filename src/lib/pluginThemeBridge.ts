import { useSyncExternalStore } from "react";
import { pluginsApi, type UiActivePluginTheme, type UiPluginLayout } from "./pluginsApi";

export const PLUGIN_THEME_STYLE_ID = "aria-plugin-ui-themes";

let activePluginLayout: UiPluginLayout = {};
let themeRequest = 0;
const layoutListeners = new Set<() => void>();

function publishLayout(layout: UiPluginLayout) {
  const keys = Object.keys(layout) as (keyof UiPluginLayout)[];
  if (keys.length === Object.keys(activePluginLayout).length &&
      keys.every((key) => layout[key] === activePluginLayout[key])) return;
  activePluginLayout = layout;
  for (const listener of layoutListeners) {
    listener();
  }
}

export function getActivePluginUiLayout(): UiPluginLayout {
  return activePluginLayout;
}

export function subscribePluginUiLayout(listener: () => void): () => void {
  layoutListeners.add(listener);
  return () => {
    layoutListeners.delete(listener);
  };
}

export function usePluginUiLayout(): UiPluginLayout {
  return useSyncExternalStore(
    subscribePluginUiLayout,
    getActivePluginUiLayout,
    getActivePluginUiLayout,
  );
}

function clearThemeDatasetAttributes(root: HTMLElement) {
  for (const attr of Array.from(root.attributes)) {
    if (attr.name.startsWith("data-aria-theme-") || attr.name.startsWith("data-aria-layout-")) {
      root.removeAttribute(attr.name);
    }
  }
  root.removeAttribute("data-aria-theme-plugin");
}

/**
 * Applies active plugin theme stylesheets & declarative layout into the document
 * and notifies React layout subscribers live.
 */
export function applyPluginUiThemes(themes: UiActivePluginTheme[]): void {
  const validThemes = themes.filter(
    (item) =>
      (typeof item.css === "string" && item.css.trim().length > 0) ||
      Boolean(item.layout && Object.keys(item.layout).length > 0),
  );

  if (validThemes.length === 0) {
    if (typeof document !== "undefined") {
      document.getElementById(PLUGIN_THEME_STYLE_ID)?.remove();
      clearThemeDatasetAttributes(document.documentElement);
    }
    publishLayout({});
    return;
  }

  const mergedLayout: UiPluginLayout = {};
  for (const theme of validThemes) {
    if (theme.layout) {
      Object.assign(mergedLayout, theme.layout);
    }
  }

  if (mergedLayout.navPosition === "left") mergedLayout.navPosition = "top";
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    const cssChunks = validThemes
      .filter((theme) => typeof theme.css === "string" && theme.css.trim().length > 0)
      .map((theme) => `/* plugin: ${theme.pluginId} */\n${theme.css}`);

    const existingStyle = document.getElementById(PLUGIN_THEME_STYLE_ID);
    if (cssChunks.length === 0) {
      existingStyle?.remove();
    } else {
      let styleEl = existingStyle instanceof HTMLStyleElement ? existingStyle : null;
      if (!styleEl) {
        existingStyle?.remove();
        styleEl = document.createElement("style");
        styleEl.id = PLUGIN_THEME_STYLE_ID;
        document.head?.appendChild(styleEl);
      }
      const css = cssChunks.join("\n\n");
      if (styleEl.textContent !== css) styleEl.textContent = css;
    }

    clearThemeDatasetAttributes(root);
    const primary = validThemes[0];
    root.setAttribute("data-aria-theme-plugin", primary.pluginId);
    for (const [attr, value] of Object.entries(primary.attributes ?? {})) {
      if (attr === "data-aria-layout-nav") continue;
      if ((attr.startsWith("data-aria-theme-") || attr.startsWith("data-aria-layout-")) && typeof value === "string") {
        root.setAttribute(attr, value);
      }
    }
    if (mergedLayout.navPosition) root.setAttribute("data-aria-layout-nav", mergedLayout.navPosition);
    if (mergedLayout.playerLayout) root.setAttribute("data-aria-layout-player", mergedLayout.playerLayout);
    if (mergedLayout.sidePanelPosition) root.setAttribute("data-aria-layout-side", mergedLayout.sidePanelPosition);
    if (mergedLayout.cornerStyle) root.setAttribute("data-aria-layout-corners", mergedLayout.cornerStyle);
    if (mergedLayout.density) root.setAttribute("data-aria-layout-density", mergedLayout.density);
    if (mergedLayout.lyricsAlign) root.setAttribute("data-aria-layout-lyrics", mergedLayout.lyricsAlign);
  }

  publishLayout(mergedLayout);
}

/**
 * Fetches active UI theme stylesheets & layout specs from the plugin host and applies them live.
 */
export async function syncPluginUiThemes(): Promise<UiActivePluginTheme[]> {
  const request = ++themeRequest;
  try {
    const res = await pluginsApi.getActiveUiThemes();
    const themes = Array.isArray(res.themes) ? res.themes : [];
    if (request === themeRequest) applyPluginUiThemes(themes);
    return themes;
  } catch {
    return [];
  }
}
