export type ColorMode = "light" | "dark";

export interface GlobalThemePreset {
  id: string;
  name: string;
  accent: string;
  sidebarBg: string;
  light: {
    surfaceBg: string;
    panelBg: string;
    trayBg: string;
  };
  dark: {
    surfaceBg: string;
    panelBg: string;
    trayBg: string;
  };
  previewSwatches: [string, string, string];
}

export interface PaneThemePreset {
  id: string;
  name: string;
  isDark: boolean;
  bgColor: string;
  headerBg: string;
  accent: string;
  userBubbleBg: string;
}

export interface WallpaperPreset {
  id: string;
  name: string;
  cssImage: string;
  cssSize?: string;
  previewBg: string;
}

export interface PaneAppearance {
  presetId: string; // "inherit" or PaneThemePreset.id
  customAccent?: string;
  customBgColor?: string;
  wallpaperPresetId: string; // "none" | WallpaperPreset.id | "custom"
  customWallpaperUrl?: string;
  wallpaperOpacity: number; // 0.08 .. 1.0
  wallpaperBlur?: number; // 0 .. 24 px
}

export interface UserThemeConfig {
  colorMode: ColorMode;
  globalPresetId: string;
  customAccent?: string;
  wallpaperPresetId: string; // "none" | WallpaperPreset.id | "custom"
  customWallpaperUrl?: string;
  wallpaperOpacity: number; // 0.08 .. 1.0
  wallpaperBlur?: number; // 0 .. 24 px
  panes: Record<string, PaneAppearance>;
  projects?: Record<string, PaneAppearance>;
}

export const GLOBAL_THEME_PRESETS: GlobalThemePreset[] = [
  {
    id: "warm-potato",
    name: "Potato Ấm Áp",
    accent: "#B45309",
    sidebarBg: "#1C1917",
    light: { surfaceBg: "#FAF8F5", panelBg: "#F5F1EB", trayBg: "#E4DDD2" },
    dark: { surfaceBg: "#151413", panelBg: "#1E1C1A", trayBg: "#0D0C0B" },
    previewSwatches: ["#1C1917", "#FAF8F5", "#B45309"],
  },
  {
    id: "minimal-slate",
    name: "Tối Giản Xanh",
    accent: "#1D4ED8",
    sidebarBg: "#0F172A",
    light: { surfaceBg: "#F8FAFC", panelBg: "#F1F5F9", trayBg: "#DCE4EE" },
    dark: { surfaceBg: "#0F141D", panelBg: "#161E2B", trayBg: "#090D14" },
    previewSwatches: ["#0F172A", "#F8FAFC", "#1D4ED8"],
  },
  {
    id: "forest-nomad",
    name: "Rừng Xanh",
    accent: "#047857",
    sidebarBg: "#07261C",
    light: { surfaceBg: "#F4F8F6", panelBg: "#EAF2EE", trayBg: "#D4E3DC" },
    dark: { surfaceBg: "#0D1714", panelBg: "#13221D", trayBg: "#070E0C" },
    previewSwatches: ["#07261C", "#F4F8F6", "#047857"],
  },
  {
    id: "terracotta-rose",
    name: "Hồng Đất",
    accent: "#BE185D",
    sidebarBg: "#24131B",
    light: { surfaceBg: "#FDF7F9", panelBg: "#F8ECF0", trayBg: "#E8D4DC" },
    dark: { surfaceBg: "#181115", panelBg: "#23191F", trayBg: "#100B0E" },
    previewSwatches: ["#24131B", "#FDF7F9", "#BE185D"],
  },
  {
    id: "ocean-indigo",
    name: "Chàm Sáng",
    accent: "#4338CA",
    sidebarBg: "#131426",
    light: { surfaceBg: "#F6F7FC", panelBg: "#ECEEF8", trayBg: "#D7DBEE" },
    dark: { surfaceBg: "#11121E", panelBg: "#191B2C", trayBg: "#0A0B14" },
    previewSwatches: ["#131426", "#F6F7FC", "#4338CA"],
  },
];

export const PANE_THEME_PRESETS: PaneThemePreset[] = [
  {
    id: "inherit",
    name: "Theo toàn trang",
    isDark: false,
    bgColor: "",
    headerBg: "",
    accent: "",
    userBubbleBg: "",
  },
  {
    id: "warm-cream",
    name: "Kem Ấm",
    isDark: false,
    bgColor: "#FAF8F5",
    headerBg: "#FFFFFF",
    accent: "#B45309",
    userBubbleBg: "#1C1917",
  },
  {
    id: "sky-calm",
    name: "Xanh Biển Dịu",
    isDark: false,
    bgColor: "#F0F6FC",
    headerBg: "#F8FBFF",
    accent: "#1D4ED8",
    userBubbleBg: "#1E3A5F",
  },
  {
    id: "mint-fresh",
    name: "Xanh Bạc Hà",
    isDark: false,
    bgColor: "#EFF8F4",
    headerBg: "#F7FCF9",
    accent: "#047857",
    userBubbleBg: "#064E3B",
  },
  {
    id: "rose-soft",
    name: "Hồng Phấn",
    isDark: false,
    bgColor: "#FDF3F6",
    headerBg: "#FFF9FB",
    accent: "#BE185D",
    userBubbleBg: "#50162E",
  },
  {
    id: "lavender-mist",
    name: "Tím Oải Hương",
    isDark: false,
    bgColor: "#F5F3FF",
    headerBg: "#FAF9FF",
    accent: "#6D28D9",
    userBubbleBg: "#2E1065",
  },
  {
    id: "obsidian-night",
    name: "Tối Sang (Dark)",
    isDark: true,
    bgColor: "#16181D",
    headerBg: "#1E2128",
    accent: "#F59E0B",
    userBubbleBg: "#B45309",
  },
];

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: "none",
    name: "Màu trơn",
    cssImage: "none",
    previewBg: "#F5F1EB",
  },
  {
    id: "warm-sunset",
    name: "Hoàng hôn ấm",
    cssImage:
      "radial-gradient(circle at 50% 45%, rgba(251, 191, 36, 0.34), transparent 55%), radial-gradient(circle at 80% 80%, rgba(244, 114, 182, 0.24), transparent 55%), linear-gradient(135deg, #FFF7ED 0%, #FEF3C7 45%, #FCE7F3 100%)",
    previewBg: "linear-gradient(135deg, #FDE68A, #FBCFE8)",
  },
  {
    id: "coastal-breeze",
    name: "Biển Việt Nam",
    cssImage:
      "radial-gradient(circle at 50% 45%, rgba(56, 189, 248, 0.32), transparent 55%), radial-gradient(circle at 80% 85%, rgba(45, 212, 191, 0.28), transparent 50%), linear-gradient(150deg, #ECFEFF 0%, #E0F2FE 50%, #CCFBF1 100%)",
    previewBg: "linear-gradient(135deg, #7DD3FC, #5EEAD4)",
  },
  {
    id: "matcha-mist",
    name: "Sương Rừng",
    cssImage:
      "radial-gradient(circle at 50% 45%, rgba(52, 211, 153, 0.28), transparent 52%), radial-gradient(circle at 18% 82%, rgba(163, 230, 53, 0.22), transparent 50%), linear-gradient(135deg, #ECFDF5 0%, #F0FDF4 55%, #ECFCCB 100%)",
    previewBg: "linear-gradient(135deg, #6EE7B7, #BEF264)",
  },
  {
    id: "dot-grid",
    name: "Giấy Chấm Bi",
    cssImage:
      "radial-gradient(rgba(120, 113, 108, 0.26) 1.2px, transparent 1.2px)",
    cssSize: "18px 18px",
    previewBg:
      "radial-gradient(#A8A29E 1.2px, #FAF8F5 1.2px) 0 0 / 10px 10px",
  },
  {
    id: "aurora-violet",
    name: "Cực Quang Nhẹ",
    cssImage:
      "radial-gradient(circle at 50% 45%, rgba(129, 140, 248, 0.32), transparent 55%), radial-gradient(circle at 88% 72%, rgba(232, 121, 249, 0.26), transparent 48%), linear-gradient(135deg, #EEF2FF 0%, #F5F3FF 50%, #FAE8FF 100%)",
    previewBg: "linear-gradient(135deg, #A5B4FC, #F0ABFC)",
  },
  {
    id: "starry-night",
    name: "Đêm Sao",
    cssImage:
      "radial-gradient(circle at 50% 45%, rgba(245, 158, 11, 0.22), transparent 50%), radial-gradient(circle at 80% 75%, rgba(56, 189, 248, 0.22), transparent 48%), radial-gradient(rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(160deg, #0F172A 0%, #1E1B4B 55%, #111827 100%)",
    cssSize: "auto, auto, 28px 28px, auto",
    previewBg: "linear-gradient(135deg, #0F172A, #312E81)",
  },
];

export const DEFAULT_PANE_APPEARANCE: PaneAppearance = {
  presetId: "inherit",
  wallpaperPresetId: "none",
  wallpaperOpacity: 0.42,
  wallpaperBlur: 0,
};

export const DEFAULT_THEME_CONFIG: UserThemeConfig = {
  colorMode: "light",
  globalPresetId: "warm-potato",
  wallpaperPresetId: "none",
  wallpaperOpacity: 0.34,
  wallpaperBlur: 0,
  panes: {},
  projects: {},
};

export function resolveGlobalSurface(theme: UserThemeConfig): {
  preset: GlobalThemePreset;
  isDark: boolean;
  accent: string;
  sidebarBg: string;
  surfaceBg: string;
  panelBg: string;
  trayBg: string;
} {
  // Backward compatibility if previous saved theme used globalPresetId === "midnight-dark"
  const isLegacyDark = theme.globalPresetId === "midnight-dark";
  const isDark = theme.colorMode === "dark" || (isLegacyDark && theme.colorMode !== "light");
  const preset =
    GLOBAL_THEME_PRESETS.find((p) => p.id === theme.globalPresetId) ||
    GLOBAL_THEME_PRESETS[0];
  const palette = isDark ? preset.dark : preset.light;
  return {
    preset,
    isDark,
    accent: theme.customAccent || (isDark && preset.id === "warm-potato" ? "#D97706" : preset.accent),
    sidebarBg: isDark ? "#0D0E11" : preset.sidebarBg,
    surfaceBg: palette.surfaceBg,
    panelBg: palette.panelBg,
    trayBg: palette.trayBg,
  };
}

export function getPanePreset(id?: string): PaneThemePreset {
  return PANE_THEME_PRESETS.find((p) => p.id === id) || PANE_THEME_PRESETS[0];
}

export function getWallpaperPreset(id?: string): WallpaperPreset {
  return WALLPAPER_PRESETS.find((w) => w.id === id) || WALLPAPER_PRESETS[0];
}

export function resolveWallpaperRender(
  wallpaperPresetId: string,
  customWallpaperUrl?: string
): {
  kind: "none" | "image" | "css";
  imageUrl?: string;
  cssStyle?: {
    backgroundImage: string;
    backgroundSize: string;
    backgroundPosition: string;
    backgroundRepeat: string;
  };
} {
  if (wallpaperPresetId === "custom" && customWallpaperUrl?.trim()) {
    return {
      kind: "image",
      imageUrl: customWallpaperUrl.trim(),
    };
  }
  const preset = getWallpaperPreset(wallpaperPresetId);
  if (!preset || preset.id === "none" || preset.cssImage === "none") {
    return { kind: "none" };
  }
  return {
    kind: "css",
    cssStyle: {
      backgroundImage: preset.cssImage,
      backgroundSize: preset.cssSize || "cover",
      backgroundPosition: "center center",
      backgroundRepeat: preset.cssSize ? "repeat" : "no-repeat",
    },
  };
}
