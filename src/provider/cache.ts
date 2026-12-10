import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureDir, getDataDir } from "../config/index.js";

interface CacheEntry {
  key: string;
  response: string;
  model: string;
  createdAtMs: number;
}

export class ResponseCache {
  private readonly filePath: string;
  private entries: CacheEntry[] = [];
  private readonly ttlMs: number;

  constructor(filePath?: string, ttlMs = 5 * 60 * 1000) {
    this.ttlMs = ttlMs;
    if (filePath) {
      this.filePath = filePath;
    } else {
      ensureDir(getDataDir());
      this.filePath = path.join(getDataDir(), "response_cache.json");
    }
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as CacheEntry[];
        const now = Date.now();
        this.entries = raw.filter((e) => now - e.createdAtMs < this.ttlMs).slice(0, 60);
      }
    } catch {
      this.entries = [];
    }
  }

  private persist(): void {
    try {
      ensureDir(path.dirname(this.filePath));
      fs.writeFileSync(this.filePath, JSON.stringify(this.entries.slice(0, 60)), { mode: 0o600 });
    } catch {
      // ignore cache write failure
    }
  }

  public makeKey(prompt: string, cwd: string, model: string): string {
    const norm = `${model}::${cwd}::${prompt.trim().toLowerCase().replace(/\s+/g, " ")}`;
    return crypto.createHash("sha256").update(norm).digest("hex").slice(0, 20);
  }

  public isCacheable(prompt: string): boolean {
    return !/\b(time|date|now|today|uptime|pid|port|running|active|current|free|ram|disk|cpu|load)\b/i.test(
      prompt
    );
  }

  public get(prompt: string, cwd: string, model: string): CacheEntry | null {
    if (!this.isCacheable(prompt)) return null;
    const key = this.makeKey(prompt, cwd, model);
    const now = Date.now();
    const hit = this.entries.find((e) => e.key === key && now - e.createdAtMs < this.ttlMs);
    return hit ?? null;
  }

  public set(prompt: string, cwd: string, model: string, response: string): void {
    if (!response.trim() || !this.isCacheable(prompt)) return;
    const key = this.makeKey(prompt, cwd, model);
    this.entries = [
      { key, response, model, createdAtMs: Date.now() },
      ...this.entries.filter((e) => e.key !== key),
    ].slice(0, 60);
    this.persist();
  }

  public invalidateAll(): void {
    this.entries = [];
    this.persist();
  }
}
