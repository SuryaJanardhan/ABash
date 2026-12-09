export interface TuiTheme {
  name: "dark" | "light";
  primary: string;
  accent: string;
  success: string;
  warning: string;
  error: string;
  command: string;
  muted: string;
  text: string;
  border: string;
  userBg: string;
  userText: string;
}

export const DARK_THEME: TuiTheme = {
  name: "dark",
  primary: "#38bdf8",
  accent: "#d97757",
  success: "#4ade80",
  warning: "#facc15",
  error: "#f87171",
  command: "#60a5fa",
  muted: "#6b7280",
  text: "#f3f4f6",
  border: "#374151",
  userBg: "#1f2937",
  userText: "#f9fafb",
};

export const LIGHT_THEME: TuiTheme = {
  name: "light",
  primary: "#0284c7",
  accent: "#c2410c",
  success: "#16a34a",
  warning: "#ca8a04",
  error: "#dc2626",
  command: "#2563eb",
  muted: "#6b7280",
  text: "#111827",
  border: "#d1d5db",
  userBg: "#e5e7eb",
  userText: "#111827",
};

export function getTheme(name: "dark" | "light"): TuiTheme {
  return name === "light" ? LIGHT_THEME : DARK_THEME;
}
