import { ThemeName } from "../config/types.js";

export interface DesignTokens {
  name: ThemeName;
  noColor: boolean;
  unicode: boolean;
  primary: string | undefined;
  secondary: string | undefined;
  user: string | undefined;
  success: string | undefined;
  warning: string | undefined;
  error: string | undefined;
  muted: string | undefined;
  fg: string | undefined;
  border: string | undefined;
  userBg: string | undefined;
  command: string | undefined;
}

export const THEMES: Record<ThemeName, Omit<DesignTokens, "noColor" | "unicode">> = {
  dark: {
    name: "dark",
    primary: "#a78bfa",
    secondary: "#22d3ee",
    user: "#60a5fa",
    success: "#34d399",
    warning: "#fbbf24",
    error: "#fb7185",
    muted: "#6b7280",
    fg: "#f3f4f6",
    border: "#4c1d95",
    userBg: "#1e293b",
    command: "#22d3ee",
  },
  light: {
    name: "light",
    primary: "#6d28d9",
    secondary: "#0891b2",
    user: "#2563eb",
    success: "#059669",
    warning: "#d97706",
    error: "#e11d48",
    muted: "#6b7280",
    fg: "#111827",
    border: "#c4b5fd",
    userBg: "#e2e8f0",
    command: "#0284c7",
  },
  cyberpunk: {
    name: "cyberpunk",
    primary: "#ff2a85",
    secondary: "#00f0ff",
    user: "#38bdf8",
    success: "#00ff9f",
    warning: "#facc15",
    error: "#ff3366",
    muted: "#64748b",
    fg: "#f8fafc",
    border: "#701a75",
    userBg: "#1a1033",
    command: "#00f0ff",
  },
  monochrome: {
    name: "monochrome",
    primary: "whiteBright",
    secondary: "white",
    user: "whiteBright",
    success: "white",
    warning: "gray",
    error: "whiteBright",
    muted: "gray",
    fg: "white",
    border: "gray",
    userBg: "blackBright",
    command: "whiteBright",
  },
  native: {
    name: "native",
    primary: "magenta",
    secondary: "cyan",
    user: "blue",
    success: "green",
    warning: "yellow",
    error: "red",
    muted: "gray",
    fg: undefined,
    border: "gray",
    userBg: undefined,
    command: "cyan",
  },
  tokyonight: {
    name: "tokyonight",
    primary: "#7aa2f7",
    secondary: "#7dcfff",
    user: "#bb9af7",
    success: "#9ece6a",
    warning: "#e0af68",
    error: "#f7768e",
    muted: "#565f89",
    fg: "#c0caf5",
    border: "#3b4261",
    userBg: "#24283b",
    command: "#7dcfff",
  },
  catppuccin: {
    name: "catppuccin",
    primary: "#cba6f7",
    secondary: "#94e2d5",
    user: "#89b4fa",
    success: "#a6e3a1",
    warning: "#f9e2af",
    error: "#f38ba8",
    muted: "#6c7086",
    fg: "#cdd6f4",
    border: "#45475a",
    userBg: "#313244",
    command: "#89dceb",
  },
};

export function interpolateHex(hexA: string, hexB: string, t: number): string {
  const a = hexA.replace("#", "");
  const b = hexB.replace("#", "");
  if (a.length !== 6 || b.length !== 6) return hexA;
  const r1 = parseInt(a.slice(0, 2), 16);
  const g1 = parseInt(a.slice(2, 4), 16);
  const b1 = parseInt(a.slice(4, 6), 16);
  const r2 = parseInt(b.slice(0, 2), 16);
  const g2 = parseInt(b.slice(2, 4), 16);
  const b2 = parseInt(b.slice(4, 6), 16);
  const r = Math.round(r1 + (r2 - r1) * t).toString(16).padStart(2, "0");
  const g = Math.round(g1 + (g2 - g1) * t).toString(16).padStart(2, "0");
  const bl = Math.round(b1 + (b2 - b1) * t).toString(16).padStart(2, "0");
  return `#${r}${g}${bl}`;
}

export function gradientSpans(
  text: string,
  startHex: string | undefined,
  endHex: string | undefined
): Array<{ char: string; color: string | undefined }> {
  const chars = Array.from(text);
  if (!startHex || !endHex || !startHex.startsWith("#") || !endHex.startsWith("#") || chars.length <= 1) {
    return chars.map((c) => ({ char: c, color: startHex }));
  }
  return chars.map((c, idx) => ({
    char: c,
    color: interpolateHex(startHex, endHex, idx / (chars.length - 1)),
  }));
}

export function isNoColor(): boolean {
  return Boolean(process.env.NO_COLOR) || process.env.TERM === "dumb";
}

export function supportsUnicode(): boolean {
  const lang = `${process.env.LC_ALL || ""}${process.env.LC_CTYPE || ""}${process.env.LANG || ""}`;
  return /utf-?8/i.test(lang) || process.env.TERM_PROGRAM !== undefined || process.stdout.isTTY === true;
}

export function resolveTokens(themeName: ThemeName = "dark"): DesignTokens {
  const noColor = isNoColor();
  const unicode = supportsUnicode();
  const base = THEMES[themeName] ?? THEMES.dark;

  if (noColor) {
    return {
      name: themeName,
      noColor: true,
      unicode,
      primary: undefined,
      secondary: undefined,
      user: undefined,
      success: undefined,
      warning: undefined,
      error: undefined,
      muted: undefined,
      fg: undefined,
      border: undefined,
      userBg: undefined,
      command: undefined,
    };
  }

  return {
    ...base,
    noColor: false,
    unicode,
  };
}

export const ABASH_LOGO_UNICODE = [
  "▄▀█ █▄▄ ▄▀█ █▀ █░█",
  "█▀█ █▄█ █▀█ ▄█ █▀█▌",
];

export const ABASH_LOGO_ASCII = ["[A_] Abash"];
