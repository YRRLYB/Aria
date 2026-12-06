import { defineAriaPlugin, type AriaPluginUiLayout } from "../../plugin-sdk/index";

type ThemePresetKey = "aurora" | "sakura" | "ocean" | "amber" | "obsidian" | "vinyl-noir";
type IntensityKey = "soft" | "medium" | "vivid";

type AuroraThemeConfig = {
  preset?: ThemePresetKey;
  navPosition?: AriaPluginUiLayout["navPosition"];
  playerLayout?: AriaPluginUiLayout["playerLayout"];
  sidePanelPosition?: AriaPluginUiLayout["sidePanelPosition"];
  cornerStyle?: AriaPluginUiLayout["cornerStyle"];
  density?: AriaPluginUiLayout["density"];
  lyricsAlign?: AriaPluginUiLayout["lyricsAlign"];
  ambientIntensity?: IntensityKey;
  glassBorderGlow?: boolean;
  vinylCoverGlow?: boolean;
  floatingPlayerBlur?: boolean;
};

type PaletteSpec = {
  accentLight: string;
  accentSoftLight: string;
  accentSecondaryLight: string;
  accentDark: string;
  accentSoftDark: string;
  orbA: string;
  orbB: string;
  orbC: string;
  orbDarkA: string;
  orbDarkB: string;
  orbDarkC: string;
  glowRgb: string;
  navActiveTextLight: string;
  navActivePillLight: string;
};

const PRESETS: Record<ThemePresetKey, PaletteSpec> = {
  aurora: {
    accentLight: "#0d9488",
    accentSoftLight: "#e6fbf7",
    accentSecondaryLight: "#67e8f9",
    accentDark: "#5eead4",
    accentSoftDark: "#133538",
    orbA: "rgba(20, 184, 166, 0.24)",
    orbB: "rgba(56, 189, 248, 0.22)",
    orbC: "rgba(167, 243, 208, 0.26)",
    orbDarkA: "rgba(20, 184, 166, 0.24)",
    orbDarkB: "rgba(56, 189, 248, 0.2)",
    orbDarkC: "rgba(139, 92, 246, 0.16)",
    glowRgb: "20, 184, 166",
    navActiveTextLight: "#0f766e",
    navActivePillLight: "rgba(20, 184, 166, 0.13)",
  },
  sakura: {
    accentLight: "#e11d48",
    accentSoftLight: "#ffeef3",
    accentSecondaryLight: "#fda4af",
    accentDark: "#fda4af",
    accentSoftDark: "#3c1926",
    orbA: "rgba(244, 114, 182, 0.24)",
    orbB: "rgba(251, 146, 60, 0.18)",
    orbC: "rgba(253, 164, 175, 0.28)",
    orbDarkA: "rgba(244, 63, 94, 0.22)",
    orbDarkB: "rgba(232, 121, 249, 0.18)",
    orbDarkC: "rgba(251, 146, 60, 0.14)",
    glowRgb: "244, 63, 94",
    navActiveTextLight: "#be123c",
    navActivePillLight: "rgba(244, 63, 94, 0.12)",
  },
  ocean: {
    accentLight: "#2563eb",
    accentSoftLight: "#ebf3ff",
    accentSecondaryLight: "#7dd3fc",
    accentDark: "#7dd3fc",
    accentSoftDark: "#162a45",
    orbA: "rgba(59, 130, 246, 0.24)",
    orbB: "rgba(14, 165, 233, 0.22)",
    orbC: "rgba(186, 230, 253, 0.3)",
    orbDarkA: "rgba(37, 99, 235, 0.26)",
    orbDarkB: "rgba(6, 182, 212, 0.2)",
    orbDarkC: "rgba(99, 102, 241, 0.18)",
    glowRgb: "59, 130, 246",
    navActiveTextLight: "#1d4ed8",
    navActivePillLight: "rgba(37, 99, 235, 0.12)",
  },
  amber: {
    accentLight: "#d97706",
    accentSoftLight: "#fff6e5",
    accentSecondaryLight: "#fcd34d",
    accentDark: "#fbbf24",
    accentSoftDark: "#3b2912",
    orbA: "rgba(245, 158, 11, 0.22)",
    orbB: "rgba(249, 115, 22, 0.2)",
    orbC: "rgba(254, 240, 138, 0.28)",
    orbDarkA: "rgba(245, 158, 11, 0.22)",
    orbDarkB: "rgba(234, 88, 12, 0.18)",
    orbDarkC: "rgba(244, 63, 94, 0.14)",
    glowRgb: "245, 158, 11",
    navActiveTextLight: "#b45309",
    navActivePillLight: "rgba(217, 119, 6, 0.13)",
  },
  obsidian: {
    accentLight: "#7c3aed",
    accentSoftLight: "#f1ebff",
    accentSecondaryLight: "#c4b5fd",
    accentDark: "#c4b5fd",
    accentSoftDark: "#2a2042",
    orbA: "rgba(139, 92, 246, 0.24)",
    orbB: "rgba(168, 85, 247, 0.18)",
    orbC: "rgba(99, 102, 241, 0.22)",
    orbDarkA: "rgba(139, 92, 246, 0.24)",
    orbDarkB: "rgba(236, 72, 153, 0.14)",
    orbDarkC: "rgba(56, 189, 248, 0.16)",
    glowRgb: "124, 58, 237",
    navActiveTextLight: "#6d28d9",
    navActivePillLight: "rgba(124, 58, 237, 0.12)",
  },
  "vinyl-noir": {
    accentLight: "#b45309",
    accentSoftLight: "#fdf4e7",
    accentSecondaryLight: "#f59e0b",
    accentDark: "#f5c451",
    accentSoftDark: "#2c2212",
    orbA: "rgba(217, 119, 6, 0.2)",
    orbB: "rgba(161, 98, 7, 0.16)",
    orbC: "rgba(245, 158, 11, 0.2)",
    orbDarkA: "rgba(245, 196, 81, 0.22)",
    orbDarkB: "rgba(180, 83, 9, 0.18)",
    orbDarkC: "rgba(251, 146, 60, 0.12)",
    glowRgb: "217, 119, 6",
    navActiveTextLight: "#92400e",
    navActivePillLight: "rgba(180, 83, 9, 0.14)",
  },
};

function buildAuroraCss(rawConfig: Record<string, unknown>) {
  const cfg = rawConfig as AuroraThemeConfig;
  const presetKey: ThemePresetKey =
    cfg.preset && cfg.preset in PRESETS ? cfg.preset : "aurora";
  const intensityKey: IntensityKey =
    cfg.ambientIntensity === "soft" || cfg.ambientIntensity === "vivid"
      ? cfg.ambientIntensity
      : "medium";
  const layout: AriaPluginUiLayout = {
    navPosition:
      cfg.navPosition === "left" || cfg.navPosition === "floating-top" ? cfg.navPosition : "top",
    playerLayout:
      cfg.playerLayout === "vinyl" ||
      cfg.playerLayout === "mirrored" ||
      cfg.playerLayout === "theater" ||
      cfg.playerLayout === "compact"
        ? cfg.playerLayout
        : "classic",
    sidePanelPosition:
      cfg.sidePanelPosition === "left" || cfg.sidePanelPosition === "hidden"
        ? cfg.sidePanelPosition
        : "right",
    cornerStyle:
      cfg.cornerStyle === "round" || cfg.cornerStyle === "sharp" ? cfg.cornerStyle : "soft",
    density: cfg.density === "compact" ? "compact" : "comfortable",
    lyricsAlign: cfg.lyricsAlign === "center" ? "center" : "left",
  };
  const glassBorderGlow = cfg.glassBorderGlow !== false;
  const vinylCoverGlow = cfg.vinylCoverGlow !== false;
  const floatingPlayerBlur = cfg.floatingPlayerBlur !== false;

  const p = PRESETS[presetKey];
  const opacityScale =
    intensityKey === "soft" ? "0.52" : intensityKey === "vivid" ? "1" : "0.82";

  const css = `
:root {
  --accent: ${p.accentLight};
  --aria-accent: ${p.accentLight};
  --aria-accent-secondary: ${p.accentSecondaryLight};
  --accent-soft: ${p.accentSoftLight};
}

html.dark {
  --accent: ${p.accentDark};
  --aria-accent: ${p.accentDark};
  --aria-accent-secondary: ${p.accentDark};
  --accent-soft: ${p.accentSoftDark};
}

@keyframes aria-aurora-drift {
  0%, 100% {
    transform: translate3d(0, 0, 0) scale(1.04) rotate(0deg);
  }
  50% {
    transform: translate3d(1.6%, -1.4%, 0) scale(1.08) rotate(3deg);
  }
}

.aria-fruit-wash,
.home-ambient::before {
  background:
    radial-gradient(ellipse at 14% 16%, ${p.orbA} 0%, transparent 46%),
    radial-gradient(ellipse at 86% 24%, ${p.orbB} 0%, transparent 44%),
    radial-gradient(ellipse at 48% 92%, ${p.orbC} 0%, transparent 48%);
  opacity: ${opacityScale};
  animation: aria-aurora-drift 22s ease-in-out infinite;
}

html.dark .aria-fruit-wash,
html.dark .home-ambient::before {
  background:
    radial-gradient(ellipse at 16% 18%, ${p.orbDarkA} 0%, transparent 48%),
    radial-gradient(ellipse at 84% 26%, ${p.orbDarkB} 0%, transparent 46%),
    radial-gradient(ellipse at 52% 90%, ${p.orbDarkC} 0%, transparent 48%);
  opacity: ${opacityScale};
}

[data-ambient-active="false"] .aria-fruit-wash,
[data-ambient-active="false"] .home-ambient::before {
  animation-play-state: paused;
}

@media (prefers-reduced-motion: reduce) {
  .aria-fruit-wash,
  .home-ambient::before {
    animation: none !important;
  }
}

.app-nav-link.is-active {
  color: ${p.navActiveTextLight};
}
.app-nav-pill {
  background: ${p.navActivePillLight};
}
html.dark .app-nav-link.is-active {
  color: ${p.accentDark};
}
html.dark .app-nav-pill {
  background: rgba(${p.glowRgb}, 0.22);
}

.app-header-actions > .relative > button {
  background: ${p.accentSoftLight};
  color: ${p.navActiveTextLight};
}
.app-header-actions > .relative > button:hover {
  background: rgba(${p.glowRgb}, 0.19);
}
html.dark .app-header-actions > .relative > button {
  background: rgba(${p.glowRgb}, 0.16);
  color: ${p.accentDark};
}
.app-search:focus-within {
  border-color: rgba(${p.glowRgb}, 0.55);
  box-shadow: 0 0 0 3px rgba(${p.glowRgb}, 0.14);
}
${
  floatingPlayerBlur
    ? `
.app-header {
  background: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(20px) saturate(150%);
}
html.dark .app-header {
  background: rgba(16, 17, 25, 0.76);
  backdrop-filter: blur(22px) saturate(145%);
}
.aria-page-shell,
.glass {
  backdrop-filter: blur(22px) saturate(140%);
}
`
    : ""
}
${
  glassBorderGlow
    ? `
.aria-page-shell,
.glass,
.aria-plugin-card,
.settings-shell {
  border-color: rgba(${p.glowRgb}, 0.16);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.65),
    0 12px 34px -14px rgba(${p.glowRgb}, 0.2);
}
html.dark .aria-page-shell,
html.dark .glass,
html.dark .aria-plugin-card,
html.dark .settings-shell {
  border-color: rgba(${p.glowRgb}, 0.24);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 14px 36px -14px rgba(${p.glowRgb}, 0.28);
}
`
    : ""
}
${
  vinylCoverGlow
    ? `
.home-hero-cover,
.player-cover-frame,
.home-cover-art {
  box-shadow:
    0 20px 48px -12px rgba(${p.glowRgb}, 0.36),
    0 4px 16px rgba(0, 0, 0, 0.08);
}
html.dark .home-hero-cover,
html.dark .player-cover-frame,
html.dark .home-cover-art {
  box-shadow:
    0 22px 54px -10px rgba(${p.glowRgb}, 0.42),
    0 6px 22px rgba(0, 0, 0, 0.48);
}
`
    : ""
}
`.trim();

  return {
    css,
    layout,
    attributes: {
      preset: presetKey,
      intensity: intensityKey,
    },
  };
}

export default defineAriaPlugin(async () => {
  return {
    uiTheme: {
      async getStylesheet(config) {
        return buildAuroraCss(config);
      },
    },
  };
});
