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
};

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
