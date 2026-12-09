import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface SlashCommandItem {
  cmd: string;
  desc: string;
  shortcut?: string;
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
  { cmd: "/settings", desc: "Open 12-category settings editor" },
  { cmd: "/permissions", desc: "Manage capability & path policies" },
  { cmd: "/sessions", desc: "Browse, search, fork, export sessions" },
  { cmd: "/memory", desc: "Search, inspect, edit, delete memories" },
  { cmd: "/model", desc: "Select & filter Cloudflare models" },
  { cmd: "/skills", desc: "Inspect loaded Linux skills" },
  { cmd: "/inspect", desc: "Inspect any Bash command output in session", shortcut: "Ctrl+O" },
  { cmd: "/details", desc: "Toggle expanded Bash output details", shortcut: "Ctrl+O" },
  { cmd: "/trace", desc: "Toggle per-turn observability trace output" },
  { cmd: "/compact", desc: "Compact older context messages" },
  { cmd: "/usage", desc: "Show Cloudflare Neuron usage" },
  { cmd: "/theme", desc: "Cycle theme (dark/light/cyberpunk/mono/native)" },
  { cmd: "/clear", desc: "Reset conversation" },
  { cmd: "/help", desc: "Show keyboard & command help" },
  { cmd: "/exit", desc: "Exit Abash", shortcut: "Ctrl+D" },
];

export function fuzzyMatch(query: string, target: string): boolean {
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t.includes(q)) return true;
  let qi = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++;
  }
  return qi === q.length;
}

export function filterSlashCommands(input: string): SlashCommandItem[] {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return [];
  const q = trimmed.slice(1);
  if (!q) return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter((item) => fuzzyMatch(q, item.cmd.slice(1)) || fuzzyMatch(q, item.desc));
}

export function completeFilePaths(fragment: string, cwd: string, limit = 6): string[] {
  try {
    const raw = fragment.startsWith("@") ? fragment.slice(1) : fragment;
    const expanded = raw.startsWith("~/")
      ? path.join(os.homedir(), raw.slice(2))
      : raw === "~"
        ? os.homedir()
        : raw;

    const dir = expanded.endsWith("/")
      ? path.resolve(cwd, expanded)
      : path.dirname(path.resolve(cwd, expanded || "."));
    const prefix = expanded.endsWith("/") ? "" : path.basename(expanded);

    if (!fs.existsSync(dir)) return [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const matches: string[] = [];

    for (const e of entries) {
      if (prefix && !e.name.toLowerCase().startsWith(prefix.toLowerCase())) continue;
      if (!prefix && e.name.startsWith(".")) continue;
      const suffix = e.isDirectory() ? "/" : "";
      const rel = path.relative(cwd, path.join(dir, e.name)) + suffix;
      matches.push(rel.startsWith("..") ? path.join(dir, e.name) + suffix : rel);
      if (matches.length >= limit) break;
    }
    return matches;
  } catch {
    return [];
  }
}
