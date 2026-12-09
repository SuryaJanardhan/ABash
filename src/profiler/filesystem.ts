import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDir, getDataDir } from "../config/index.js";

export interface ResolvedPathCandidate {
  queryToken: string;
  resolvedPath: string;
  realpath: string;
  exists: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  readable: boolean;
  writable: boolean;
  matchType: "exact" | "case_insensitive" | "nearby";
}

interface FrequentPathEntry {
  path: string;
  hits: number;
  lastUsed: string;
}

const INDEX_FILE = () => path.join(getDataDir(), "frequent_paths.json");

export function recordFrequentPath(targetPath: string): void {
  try {
    if (!fs.existsSync(targetPath)) return;
    const real = fs.realpathSync(targetPath);
    ensureDir(getDataDir());
    let list: FrequentPathEntry[] = [];
    if (fs.existsSync(INDEX_FILE())) {
      list = JSON.parse(fs.readFileSync(INDEX_FILE(), "utf8")) as FrequentPathEntry[];
    }
    const existing = list.find((e) => e.path === real);
    if (existing) {
      existing.hits++;
      existing.lastUsed = new Date().toISOString();
    } else {
      list.push({ path: real, hits: 1, lastUsed: new Date().toISOString() });
    }
    list.sort((a, b) => b.hits - a.hits);
    fs.writeFileSync(INDEX_FILE(), JSON.stringify(list.slice(0, 50), null, 2) + "\n", {
      mode: 0o600,
    });
  } catch {
    // non-fatal
  }
}

export function getFrequentPaths(limit = 5): string[] {
  try {
    if (!fs.existsSync(INDEX_FILE())) return [];
    const list = JSON.parse(fs.readFileSync(INDEX_FILE(), "utf8")) as FrequentPathEntry[];
    return list.slice(0, limit).map((e) => e.path);
  } catch {
    return [];
  }
}

function inspectCandidate(
  queryToken: string,
  fullPath: string,
  matchType: ResolvedPathCandidate["matchType"]
): ResolvedPathCandidate | null {
  try {
    const lstat = fs.lstatSync(fullPath);
    const real = fs.realpathSync(fullPath);
    const stat = fs.statSync(real);
    let readable = false;
    let writable = false;
    try {
      fs.accessSync(fullPath, fs.constants.R_OK);
      readable = true;
    } catch {
      // not readable
    }
    try {
      fs.accessSync(fullPath, fs.constants.W_OK);
      writable = true;
    } catch {
      // not writable
    }
    return {
      queryToken,
      resolvedPath: fullPath,
      realpath: real,
      exists: true,
      isDirectory: stat.isDirectory(),
      isSymlink: lstat.isSymbolicLink(),
      readable,
      writable,
      matchType,
    };
  } catch {
    return null;
  }
}

/**
 * Resolves paths or named folders mentioned in user input without full-disk scans.
 * Checks exact path, case-insensitive match in parent dir, and nearby standard user dirs.
 */
export function resolveMentionedPaths(
  userInput: string,
  cwd: string = process.cwd()
): ResolvedPathCandidate[] {
  const candidates: ResolvedPathCandidate[] = [];
  const seen = new Set<string>();

  const explicitPaths =
    userInput.match(/(?:~|\/[A-Za-z0-9._-]+)(?:\/[A-Za-z0-9._-]+)*|\.\.?\/[A-Za-z0-9._/-]+/g) ?? [];

  const namedTokens =
    userInput.match(
      /\b(?:folder\s+named|directory\s+named|file\s+named|folder|directory|file|named)\s+["']?([A-Za-z0-9._-]+)["']?/gi
    ) ?? [];

  const tokens = [
    ...explicitPaths,
    ...namedTokens.map((m) =>
      m
        .replace(/^(?:folder\s+named|directory\s+named|file\s+named|folder|directory|file|named)\s+["']?/i, "")
        .replace(/["']$/, "")
    ),
  ];

  const searchRoots = Array.from(
    new Set([cwd, os.homedir(), path.join(os.homedir(), "Downloads"), path.join(os.homedir(), "Documents")])
  );

  for (const tok of tokens.slice(0, 6)) {
    const expanded = tok.startsWith("~/")
      ? path.join(os.homedir(), tok.slice(2))
      : tok === "~"
        ? os.homedir()
        : path.isAbsolute(tok)
          ? tok
          : path.resolve(cwd, tok);

    if (fs.existsSync(expanded)) {
      const info = inspectCandidate(tok, expanded, "exact");
      if (info && !seen.has(info.resolvedPath)) {
        seen.add(info.resolvedPath);
        candidates.push(info);
      }
      continue;
    }

    // Case-insensitive & nearby lookup in parent or standard user dirs
    const targetBase = path.basename(expanded).toLowerCase();
    const dirsToCheck = tok.includes("/") ? [path.dirname(expanded)] : searchRoots;

    for (const dir of dirsToCheck) {
      try {
        if (!fs.existsSync(dir)) continue;
        const entries = fs.readdirSync(dir);
        for (const entry of entries) {
          if (entry.toLowerCase() === targetBase) {
            const matchPath = path.join(dir, entry);
            const matchType = dir === path.dirname(expanded) ? "case_insensitive" : "nearby";
            const info = inspectCandidate(tok, matchPath, matchType);
            if (info && !seen.has(info.resolvedPath)) {
              seen.add(info.resolvedPath);
              candidates.push(info);
            }
          }
        }
      } catch {
        // ignore unreadable dir
      }
    }
  }

  return candidates;
}

export function formatResolvedPathsHint(candidates: ResolvedPathCandidate[]): string {
  if (candidates.length === 0) return "";
  return candidates
    .map((c) => {
      const type = c.isDirectory ? "dir" : "file";
      const perms = `${c.readable ? "r" : "-"}${c.writable ? "w" : "-"}`;
      const sym = c.isSymlink ? ` -> ${c.realpath}` : "";
      return `- "${c.queryToken}" matched (${c.matchType}): ${c.resolvedPath} [${type}, ${perms}${sym}]`;
    })
    .join("\n");
}
