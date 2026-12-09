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
}

export const DARK_THEME: TuiTheme = {
  name: "dark",
  primary: "cyan",
  accent: "magenta",
  success: "green",
  warning: "yellow",
  error: "red",
  command: "blueBright",
  muted: "gray",
  text: "white",
  border: "cyan",
};

export const LIGHT_THEME: TuiTheme = {
  name: "light",
  primary: "blue",
  accent: "magenta",
  success: "green",
  warning: "yellow",
  error: "red",
  command: "blue",
  muted: "gray",
  text: "black",
  border: "blue",
};

export function getTheme(name: "dark" | "light"): TuiTheme {
  return name === "light" ? LIGHT_THEME : DARK_THEME;
}
