import crypto from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureDir, getDataDir } from "../config/index.js";
import { scrubSecrets } from "../security/policy.js";
import {
  bufferToEmbedding,
  computeLocalEmbedding,
  cosineSimilarity,
  embeddingToBuffer,
} from "./embedder.js";

export type MemoryLayer = "working" | "session" | "long_term" | "episodic" | "semantic";

export interface MemoryRecord {
  id: string;
  layer: MemoryLayer;
  content: string;
  tags: string;
  importance: number;
  osContext: string;
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScoredMemory extends MemoryRecord {
  score: number;
}

export interface SessionRecord {
  id: string;
  title: string;
  cwd: string;
  summary: string;
  taskStateJson: string;
  status: "active" | "paused" | "completed" | "interrupted";
  createdAt: string;
  updatedAt: string;
}

export interface SessionMessageRecord {
  id: number;
  sessionId: string;
  role: string;
  content: string;
  createdAt: string;
}

export class MemoryStore {
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath ?? path.join(getDataDir(), "abash.db");
    ensureDir(path.dirname(resolvedPath));
    this.db = new DatabaseSync(resolvedPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        cwd TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        task_state_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        layer TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '',
        importance REAL NOT NULL DEFAULT 0.5,
        os_context TEXT NOT NULL DEFAULT '',
        session_id TEXT,
        embedding BLOB NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        id UNINDEXED,
        content,
        tags,
        content='memories',
        content_rowid='rowid'
      );

      CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, id, content, tags) VALUES (new.rowid, new.id, new.content, new.tags);
      END;

      CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, id, content, tags) VALUES ('delete', old.rowid, old.id, old.content, old.tags);
      END;

      CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, id, content, tags) VALUES ('delete', old.rowid, old.id, old.content, old.tags);
        INSERT INTO memories_fts(rowid, id, content, tags) VALUES (new.rowid, new.id, new.content, new.tags);
      END;
    `);
  }

  public close(): void {
    this.db.close();
  }

  public addMemory(input: {
    layer: MemoryLayer;
    content: string;
    tags?: string;
    importance?: number;
    osContext?: string;
    sessionId?: string | null;
  }): MemoryRecord {
    const cleanContent = scrubSecrets(input.content.trim());
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const tags = input.tags ?? "";
    const importance = Math.max(0, Math.min(1, input.importance ?? 0.5));
    const osContext = input.osContext ?? "";
    const sessionId = input.sessionId ?? null;
    const emb = embeddingToBuffer(computeLocalEmbedding(`${cleanContent} ${tags}`));

    this.db
      .prepare(
        `INSERT INTO memories (id, layer, content, tags, importance, os_context, session_id, embedding, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.layer, cleanContent, tags, importance, osContext, sessionId, emb, now, now);

    return {
      id,
      layer: input.layer,
      content: cleanContent,
      tags,
      importance,
      osContext,
      sessionId,
      createdAt: now,
      updatedAt: now,
    };
  }

  public listMemories(layer?: MemoryLayer, limit = 50): MemoryRecord[] {
    const sql = layer
      ? `SELECT id, layer, content, tags, importance, os_context, session_id, created_at, updated_at FROM memories WHERE layer = ? ORDER BY updated_at DESC LIMIT ?`
      : `SELECT id, layer, content, tags, importance, os_context, session_id, created_at, updated_at FROM memories ORDER BY updated_at DESC LIMIT ?`;

    const rows = (layer
      ? this.db.prepare(sql).all(layer, limit)
      : this.db.prepare(sql).all(limit)) as Array<Record<string, unknown>>;

    return rows.map(mapMemoryRow);
  }

  public updateMemory(id: string, content: string, tags?: string): boolean {
    const clean = scrubSecrets(content.trim());
    const now = new Date().toISOString();
    const emb = embeddingToBuffer(computeLocalEmbedding(`${clean} ${tags ?? ""}`));
    const res = this.db
      .prepare(
        `UPDATE memories SET content = ?, tags = COALESCE(?, tags), embedding = ?, updated_at = ? WHERE id = ?`
      )
      .run(clean, tags ?? null, emb, now, id);
    return Number(res.changes) > 0;
  }

  public deleteMemory(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM memories WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  public exportMemories(): MemoryRecord[] {
    return this.listMemories(undefined, 10_000);
  }

  /**
   * Hybrid RAG retrieval combining FTS5 keyword matches, local vector cosine similarity,
   * recency decay, importance weighting, and OS context match.
   */
  public retrieveMemories(
    query: string,
    options: { limit?: number; currentOs?: string; layers?: MemoryLayer[] } = {}
  ): ScoredMemory[] {
    const limit = options.limit ?? 5;
    const queryVec = computeLocalEmbedding(query);

    const ftsScores = new Map<string, number>();
    const tokens = query
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 8);

    if (tokens.length > 0) {
      const ftsQuery = tokens.map((t) => `"${t}"*`).join(" OR ");
      try {
        const ftsRows = this.db
          .prepare(`SELECT id, bm25(memories_fts) AS rank FROM memories_fts WHERE memories_fts MATCH ? LIMIT 40`)
          .all(ftsQuery) as Array<{ id: string; rank: number }>;
        for (const r of ftsRows) {
          ftsScores.set(r.id, 1 / (1 + Math.abs(Number(r.rank))));
        }
      } catch {
        // Ignore FTS syntax edge cases
      }
    }

    const candidates = this.db
      .prepare(
        `SELECT id, layer, content, tags, importance, os_context, session_id, embedding, created_at, updated_at
         FROM memories ORDER BY updated_at DESC LIMIT 400`
      )
      .all() as Array<Record<string, unknown>>;

    const nowMs = Date.now();
    const scored: ScoredMemory[] = [];

    for (const row of candidates) {
      const rec = mapMemoryRow(row);
      if (options.layers && !options.layers.includes(rec.layer)) continue;

      const vec = bufferToEmbedding(row.embedding as Uint8Array);
      const sim = Math.max(0, cosineSimilarity(queryVec, vec));
      const fts = ftsScores.get(rec.id) ?? 0;

      const ageDays = Math.max(0, (nowMs - new Date(rec.updatedAt).getTime()) / (1000 * 60 * 60 * 24));
      const recency = 1 / (1 + ageDays / 30);
      const osBoost =
        options.currentOs && rec.osContext && rec.osContext.toLowerCase().includes(options.currentOs.toLowerCase())
          ? 0.08
          : 0;

      const score = sim * 0.45 + fts * 0.3 + rec.importance * 0.15 + recency * 0.1 + osBoost;
      if (score > 0.12 || fts > 0) {
        scored.push({ ...rec, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  public createSession(title: string, cwd: string): SessionRecord {
    const id = crypto.randomUUID().slice(0, 8);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO sessions (id, title, cwd, summary, task_state_json, status, created_at, updated_at)
         VALUES (?, ?, ?, '', '{}', 'active', ?, ?)`
      )
      .run(id, title, cwd, now, now);
    return {
      id,
      title,
      cwd,
      summary: "",
      taskStateJson: "{}",
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
  }

  public getSession(id: string): SessionRecord | null {
    const row = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapSessionRow(row) : null;
  }

  public listSessions(limit = 30): SessionRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM sessions ORDER BY updated_at DESC LIMIT ?`)
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map(mapSessionRow);
  }

  public searchSessions(query: string): SessionRecord[] {
    const like = `%${query}%`;
    const rows = this.db
      .prepare(
        `SELECT DISTINCT s.* FROM sessions s
         LEFT JOIN session_messages m ON m.session_id = s.id
         WHERE s.title LIKE ? OR s.summary LIKE ? OR m.content LIKE ?
         ORDER BY s.updated_at DESC LIMIT 20`
      )
      .all(like, like, like) as Array<Record<string, unknown>>;
    return rows.map(mapSessionRow);
  }

  public updateSession(
    id: string,
    patch: Partial<Pick<SessionRecord, "title" | "summary" | "taskStateJson" | "status">>
  ): boolean {
    const cur = this.getSession(id);
    if (!cur) return false;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE sessions SET title = ?, summary = ?, task_state_json = ?, status = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        patch.title ?? cur.title,
        patch.summary ?? cur.summary,
        patch.taskStateJson ?? cur.taskStateJson,
        patch.status ?? cur.status,
        now,
        id
      );
    return true;
  }

  public forkSession(id: string, newTitle?: string): SessionRecord | null {
    const src = this.getSession(id);
    if (!src) return null;
    const forked = this.createSession(newTitle ?? `${src.title} (fork)`, src.cwd);
    this.updateSession(forked.id, {
      summary: src.summary,
      taskStateJson: src.taskStateJson,
      status: "active",
    });
    const msgs = this.getSessionMessages(id, 500);
    for (const m of msgs) {
      this.appendSessionMessage(forked.id, m.role, m.content);
    }
    return this.getSession(forked.id);
  }

  public deleteSession(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  public appendSessionMessage(sessionId: string, role: string, content: string): void {
    const clean = scrubSecrets(content);
    const now = new Date().toISOString();
    this.db
      .prepare(`INSERT INTO session_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)`)
      .run(sessionId, role, clean, now);
    this.db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(now, sessionId);
  }

  public getSessionMessages(sessionId: string, limit = 100): SessionMessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, role, content, created_at FROM session_messages
         WHERE session_id = ? ORDER BY id ASC LIMIT ?`
      )
      .all(sessionId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      sessionId: String(r.session_id),
      role: String(r.role),
      content: String(r.content),
      createdAt: String(r.created_at),
    }));
  }
}

function mapMemoryRow(r: Record<string, unknown>): MemoryRecord {
  return {
    id: String(r.id),
    layer: String(r.layer) as MemoryLayer,
    content: String(r.content),
    tags: String(r.tags ?? ""),
    importance: Number(r.importance ?? 0.5),
    osContext: String(r.os_context ?? ""),
    sessionId: r.session_id ? String(r.session_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapSessionRow(r: Record<string, unknown>): SessionRecord {
  return {
    id: String(r.id),
    title: String(r.title),
    cwd: String(r.cwd),
    summary: String(r.summary ?? ""),
    taskStateJson: String(r.task_state_json ?? "{}"),
    status: String(r.status ?? "active") as SessionRecord["status"],
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}
