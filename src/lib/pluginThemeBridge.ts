import { pluginsApi, type UiActivePluginTheme } from "./pluginsApi";

export const PLUGIN_THEME_STYLE_ID = "aria-plugin-ui-themes";

function clearThemeDatasetAttributes(root: HTMLElement) {
  for (const attr of Array.from(root.attributes)) {
    if (attr.name.startsWith("data-aria-theme-")) {
      root.removeAttribute(attr.name);
    }
  }
  root.removeAttribute("data-aria-theme-plugin");
}

/**
 * Applies active plugin theme stylesheets into the document head and updates
 * root dataset markers, clearing them when no theme plugins are active.
 */
export function applyPluginUiThemes(themes: UiActivePluginTheme[]): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const existingStyle = document.getElementById(PLUGIN_THEME_STYLE_ID);

  const validThemes = themes.filter((item) => typeof item.css === "string" && item.css.trim().length > 0);
  if (validThemes.length === 0) {
    existingStyle?.remove();
    clearThemeDatasetAttributes(root);
    return;
  }

  let styleEl = existingStyle instanceof HTMLStyleElement ? existingStyle : null;
  if (!styleEl) {
    existingStyle?.remove();
    styleEl = document.createElement("style");
    styleEl.id = PLUGIN_THEME_STYLE_ID;
    document.head?.appendChild(styleEl);
  }

  styleEl.textContent = validThemes
    .map((theme) => `/* plugin: ${theme.pluginId} */\n${theme.css}`)
    .join("\n\n");

  clearThemeDatasetAttributes(root);
  const primary = validThemes[0];
  root.setAttribute("data-aria-theme-plugin", primary.pluginId);
  for (const [attr, value] of Object.entries(primary.attributes ?? {})) {
    if (attr.startsWith("data-aria-theme-") && typeof value === "string") {
      root.setAttribute(attr, value);
    }
  }
}

/**
 * Fetches active UI theme stylesheets from the plugin host and applies them live.
 */
export async function syncPluginUiThemes(): Promise<UiActivePluginTheme[]> {
  try {
    const res = await pluginsApi.getActiveUiThemes();
    const themes = Array.isArray(res.themes) ? res.themes : [];
    applyPluginUiThemes(themes);
    return themes;
  } catch {
    return [];
  }
}
