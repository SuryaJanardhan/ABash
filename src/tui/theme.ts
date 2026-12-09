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
  userAccent: string;
}

export const DARK_THEME: TuiTheme = {
  name: "dark",
  primary: "cyanBright",
  accent: "magentaBright",
  success: "greenBright",
  warning: "yellowBright",
  error: "redBright",
  command: "blueBright",
  muted: "gray",
  text: "white",
  border: "gray",
  userAccent: "cyan",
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
  border: "gray",
  userAccent: "blue",
};

export function getTheme(name: "dark" | "light"): TuiTheme {
  return name === "light" ? LIGHT_THEME : DARK_THEME;
}
