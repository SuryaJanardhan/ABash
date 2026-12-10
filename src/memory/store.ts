import crypto from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureDir, getDataDir } from "../config/index.js";
import { extractEntities } from "../agent/complexity.js";
import { scrubSecrets } from "../security/policy.js";
import {
  bufferToEmbedding,
  computeLocalEmbedding,
  cosineSimilarity,
  embeddingToBuffer,
} from "./embedder.js";

export type MemoryLayer =
  | "working"
  | "session"
  | "long_term"
  | "episodic"
  | "semantic"
  | "procedural";

export type MemorySensitivity = "public" | "internal" | "sensitive";

export interface MemoryRecord {
  id: string;
  layer: MemoryLayer;
  content: string;
  tags: string;
  entities: string;
  importance: number;
  confidence: number;
  sensitivity: MemorySensitivity;
  osContext: string;
  sessionId: string | null;
  supersededBy: string | null;
  lastVerifiedAt: string;
  expiresAt: string | null;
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

export interface ExecutionArchiveRecord {
  id: string;
  sessionId: string | null;
  command: string;
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  createdAt: string;
}

export type ConversationEventType =
  | "user_message"
  | "assistant_message"
  | "bash_command"
  | "bash_result"
  | "permission_decision"
  | "user_correction"
  | "task_transition"
  | "file_ref"
  | "compaction"
  | "memory_retrieved";

export interface ConversationEventRecord {
  id: string;
  sessionId: string;
  turnId: string;
  taskId: string | null;
  seq: number;
  eventType: ConversationEventType;
  payload: Record<string, unknown>;
  cwd: string;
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
      PRAGMA busy_timeout = 5000;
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
        entities TEXT NOT NULL DEFAULT '',
        importance REAL NOT NULL DEFAULT 0.5,
        confidence REAL NOT NULL DEFAULT 0.7,
        sensitivity TEXT NOT NULL DEFAULT 'internal',
        os_context TEXT NOT NULL DEFAULT '',
        session_id TEXT,
        superseded_by TEXT,
        last_verified_at TEXT NOT NULL DEFAULT '',
        expires_at TEXT,
        embedding BLOB NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS executions (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        command TEXT NOT NULL,
        exit_code INTEGER,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        stdout TEXT NOT NULL DEFAULT '',
        stderr TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversation_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        task_id TEXT,
        seq INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        cwd TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_conv_events_session_seq
        ON conversation_events(session_id, seq);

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

    // Migrate older DBs safely by adding new columns if missing
    const cols = this.db.prepare(`PRAGMA table_info(memories)`).all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => c.name));
    const migrations: Array<[string, string]> = [
      ["entities", "TEXT NOT NULL DEFAULT ''"],
      ["confidence", "REAL NOT NULL DEFAULT 0.7"],
      ["sensitivity", "TEXT NOT NULL DEFAULT 'internal'"],
      ["superseded_by", "TEXT"],
      ["last_verified_at", "TEXT NOT NULL DEFAULT ''"],
      ["expires_at", "TEXT"],
    ];
    for (const [col, def] of migrations) {
      if (!existing.has(col)) {
        this.db.exec(`ALTER TABLE memories ADD COLUMN ${col} ${def}`);
      }
    }
  }

  public close(): void {
    this.db.close();
  }

  public addMemory(input: {
    layer: MemoryLayer;
    content: string;
    tags?: string;
    entities?: string[];
    importance?: number;
    confidence?: number;
    sensitivity?: MemorySensitivity;
    osContext?: string;
    sessionId?: string | null;
    expiresAt?: string | null;
  }): MemoryRecord {
    const cleanContent = scrubSecrets(input.content.trim());
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const tags = input.tags ?? "";
    const entitiesList = input.entities ?? extractEntities(`${cleanContent} ${tags}`);
    const entities = entitiesList.join(",");
    const importance = Math.max(0, Math.min(1, input.importance ?? 0.5));
    const confidence = Math.max(0, Math.min(1, input.confidence ?? 0.75));
    const sensitivity: MemorySensitivity = input.sensitivity ?? "internal";
    const osContext = input.osContext ?? "";
    const sessionId = input.sessionId ?? null;
    const expiresAt = input.expiresAt ?? null;
    const emb = embeddingToBuffer(computeLocalEmbedding(`${cleanContent} ${tags} ${entities}`));

    this.db
      .prepare(
        `INSERT INTO memories (id, layer, content, tags, entities, importance, confidence, sensitivity, os_context, session_id, superseded_by, last_verified_at, expires_at, embedding, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.layer,
        cleanContent,
        tags,
        entities,
        importance,
        confidence,
        sensitivity,
        osContext,
        sessionId,
        now,
        expiresAt,
        emb,
        now,
        now
      );

    return {
      id,
      layer: input.layer,
      content: cleanContent,
      tags,
      entities,
      importance,
      confidence,
      sensitivity,
      osContext,
      sessionId,
      supersededBy: null,
      lastVerifiedAt: now,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    };
  }

  public supersedeMemory(oldId: string, newId: string): void {
    this.db
      .prepare(`UPDATE memories SET superseded_by = ?, updated_at = ? WHERE id = ?`)
      .run(newId, new Date().toISOString(), oldId);
  }

  public reinforceMemory(id: string, boost = 0.08): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE memories SET importance = MIN(1.0, importance + ?), last_verified_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(boost, now, now, id);
  }

  public listMemories(layer?: MemoryLayer, limit = 50, includeSuperseded = false): MemoryRecord[] {
    const whereParts: string[] = [];
    const params: Array<string | number> = [];
    if (layer) {
      whereParts.push("layer = ?");
      params.push(layer);
    }
    if (!includeSuperseded) {
      whereParts.push("superseded_by IS NULL");
    }
    const where = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM memories ${where} ORDER BY updated_at DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapMemoryRow);
  }

  public updateMemory(id: string, content: string, tags?: string): boolean {
    const clean = scrubSecrets(content.trim());
    const now = new Date().toISOString();
    const entities = extractEntities(`${clean} ${tags ?? ""}`).join(",");
    const emb = embeddingToBuffer(computeLocalEmbedding(`${clean} ${tags ?? ""} ${entities}`));
    const res = this.db
      .prepare(
        `UPDATE memories SET content = ?, tags = COALESCE(?, tags), entities = ?, embedding = ?, last_verified_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(clean, tags ?? null, entities, emb, now, now, id);
    return Number(res.changes) > 0;
  }

  public deleteMemory(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM memories WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  public exportMemories(): MemoryRecord[] {
    return this.listMemories(undefined, 10_000, true);
  }

  /**
   * Hybrid RAG with Reciprocal Rank Fusion (RRF) combining:
   * 1. FTS5 BM25 keyword rank
   * 2. Vector cosine similarity rank
   * 3. Entity overlap rank
   * Excludes expired, superseded, and sensitive records by default.
   */
  public retrieveMemories(
    query: string,
    options: {
      limit?: number;
      currentOs?: string;
      layers?: MemoryLayer[];
      entities?: string[];
      includeSensitive?: boolean;
    } = {}
  ): ScoredMemory[] {
    const limit = options.limit ?? 4;
    const queryVec = computeLocalEmbedding(query);
    const queryEntities = new Set(
      (options.entities ?? extractEntities(query)).map((e) => e.toLowerCase())
    );

    const ftsRanks = new Map<string, number>();
    const tokens = query
      .toLowerCase()
      .replace(/[^a-z0-9_./-]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 8);

    if (tokens.length > 0) {
      const ftsQuery = tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR ");
      try {
        const ftsRows = this.db
          .prepare(`SELECT id FROM memories_fts WHERE memories_fts MATCH ? ORDER BY bm25(memories_fts) LIMIT 40`)
          .all(ftsQuery) as Array<{ id: string }>;
        ftsRows.forEach((r, idx) => ftsRanks.set(r.id, idx + 1));
      } catch {
        // ignore FTS syntax edge cases
      }
    }

    const nowIso = new Date().toISOString();
    const candidates = this.db
      .prepare(
        `SELECT * FROM memories
         WHERE superseded_by IS NULL
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY updated_at DESC LIMIT 400`
      )
      .all(nowIso) as Array<Record<string, unknown>>;

    const vecList: Array<{ rec: MemoryRecord; sim: number; entityHits: number }> = [];
    for (const row of candidates) {
      const rec = mapMemoryRow(row);
      if (options.layers && !options.layers.includes(rec.layer)) continue;
      if (!options.includeSensitive && rec.sensitivity === "sensitive") continue;

      const vec = bufferToEmbedding(row.embedding as Uint8Array);
      const sim = Math.max(0, cosineSimilarity(queryVec, vec));
      const recEntities = rec.entities
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
      let entityHits = 0;
      for (const qe of queryEntities) {
        if (recEntities.some((re) => re.includes(qe) || qe.includes(re))) entityHits++;
      }
      vecList.push({ rec, sim, entityHits });
    }

    vecList.sort((a, b) => b.sim - a.sim);
    const vecRanks = new Map<string, number>();
    vecList.forEach((item, idx) => {
      if (item.sim > 0.08) vecRanks.set(item.rec.id, idx + 1);
    });

    const k = 60;
    const scored: ScoredMemory[] = [];
    for (const item of vecList) {
      const rFts = ftsRanks.get(item.rec.id);
      const rVec = vecRanks.get(item.rec.id);
      if (!rFts && !rVec && item.entityHits === 0) continue;

      let rrf = 0;
      if (rFts) rrf += 1 / (k + rFts);
      if (rVec) rrf += 1 / (k + rVec);
      if (item.entityHits > 0) rrf += 0.015 * item.entityHits;

      const osMatch =
        options.currentOs &&
        item.rec.osContext &&
        item.rec.osContext.toLowerCase().includes(options.currentOs.toLowerCase())
          ? 0.005
          : 0;

      const score = rrf + item.rec.importance * 0.01 + item.rec.confidence * 0.005 + osMatch;
      scored.push({ ...item.rec, score });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  public archiveExecution(input: {
    sessionId: string | null;
    command: string;
    exitCode: number | null;
    durationMs: number;
    stdout: string;
    stderr: string;
    maxRetained?: number;
  }): string {
    const id = crypto.randomUUID().slice(0, 8);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO executions (id, session_id, command, exit_code, duration_ms, stdout, stderr, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.sessionId,
        input.command,
        input.exitCode,
        input.durationMs,
        scrubSecrets(input.stdout.slice(0, 200_000)),
        scrubSecrets(input.stderr.slice(0, 64_000)),
        now
      );

    const keep = input.maxRetained ?? 200;
    this.db
      .prepare(
        `DELETE FROM executions WHERE id NOT IN (SELECT id FROM executions ORDER BY created_at DESC LIMIT ?)`
      )
      .run(keep);

    return id;
  }

  public getExecution(id: string): ExecutionArchiveRecord | null {
    const row = this.db.prepare(`SELECT * FROM executions WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      sessionId: row.session_id ? String(row.session_id) : null,
      command: String(row.command),
      exitCode: row.exit_code === null ? null : Number(row.exit_code),
      durationMs: Number(row.duration_ms),
      stdout: String(row.stdout),
      stderr: String(row.stderr),
      createdAt: String(row.created_at),
    };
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

  public appendEvent(input: {
    sessionId: string;
    turnId: string;
    taskId?: string | null;
    eventType: ConversationEventType;
    payload: Record<string, unknown>;
    cwd?: string;
  }): ConversationEventRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const row = this.db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS max_seq FROM conversation_events WHERE session_id = ?`)
      .get(input.sessionId) as { max_seq: number };
    const seq = Number(row?.max_seq ?? 0) + 1;
    const cleanJson = scrubSecrets(JSON.stringify(input.payload));
    const cwd = input.cwd ?? process.cwd();

    this.db
      .prepare(
        `INSERT INTO conversation_events (id, session_id, turn_id, task_id, seq, event_type, payload_json, cwd, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.sessionId, input.turnId, input.taskId ?? null, seq, input.eventType, cleanJson, cwd, now);

    return {
      id,
      sessionId: input.sessionId,
      turnId: input.turnId,
      taskId: input.taskId ?? null,
      seq,
      eventType: input.eventType,
      payload: JSON.parse(cleanJson) as Record<string, unknown>,
      cwd,
      createdAt: now,
    };
  }

  public getSessionEvents(
    sessionId: string,
    limit = 200,
    eventTypes?: ConversationEventType[]
  ): ConversationEventRecord[] {
    let sql = `SELECT * FROM conversation_events WHERE session_id = ?`;
    const params: Array<string | number> = [sessionId];
    if (eventTypes && eventTypes.length > 0) {
      sql += ` AND event_type IN (${eventTypes.map(() => "?").join(",")})`;
      params.push(...eventTypes);
    }
    sql += ` ORDER BY seq DESC LIMIT ?`;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    return rows.reverse().map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      turnId: String(r.turn_id),
      taskId: r.task_id ? String(r.task_id) : null,
      seq: Number(r.seq),
      eventType: String(r.event_type) as ConversationEventType,
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      cwd: String(r.cwd),
      createdAt: String(r.created_at),
    }));
  }

  public pruneOldEvents(retainDays = 90): number {
    const cutoff = new Date(Date.now() - retainDays * 24 * 60 * 60 * 1000).toISOString();
    const res = this.db.prepare(`DELETE FROM conversation_events WHERE created_at < ?`).run(cutoff);
    return Number(res.changes);
  }
}

function mapMemoryRow(r: Record<string, unknown>): MemoryRecord {
  return {
    id: String(r.id),
    layer: String(r.layer) as MemoryLayer,
    content: String(r.content),
    tags: String(r.tags ?? ""),
    entities: String(r.entities ?? ""),
    importance: Number(r.importance ?? 0.5),
    confidence: Number(r.confidence ?? 0.7),
    sensitivity: (String(r.sensitivity ?? "internal") as MemorySensitivity),
    osContext: String(r.os_context ?? ""),
    sessionId: r.session_id ? String(r.session_id) : null,
    supersededBy: r.superseded_by ? String(r.superseded_by) : null,
    lastVerifiedAt: String(r.last_verified_at ?? r.updated_at ?? ""),
    expiresAt: r.expires_at ? String(r.expires_at) : null,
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
