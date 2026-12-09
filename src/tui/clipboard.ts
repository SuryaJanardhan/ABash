import { execFileSync } from "node:child_process";

/**
 * Copies text to the system clipboard using OSC 52 escape sequence
 * with xclip / xsel fallback on Linux X11.
 */
export function copyToClipboard(text: string): { ok: boolean; method: string } {
  if (!text) return { ok: false, method: "empty" };

  try {
    execFileSync("xclip", ["-selection", "clipboard"], {
      input: text,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 1000,
    });
    return { ok: true, method: "xclip" };
  } catch {
    // try xsel
  }

  try {
    execFileSync("xsel", ["--clipboard", "--input"], {
      input: text,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 1000,
    });
    return { ok: true, method: "xsel" };
  } catch {
    // fallback to OSC 52
  }

  if (process.stdout.isTTY) {
    const b64 = Buffer.from(text, "utf8").toString("base64");
    process.stdout.write(`\x1b]52;c;${b64}\x07`);
    return { ok: true, method: "osc52" };
  }

  return { ok: false, method: "none" };
}
