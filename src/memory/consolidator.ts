import { computeLocalEmbedding, cosineSimilarity } from "./embedder.js";
import { MemoryLayer, MemoryRecord, MemorySensitivity, MemoryStore } from "./store.js";

export interface ConsolidationResult {
  action: "inserted" | "reinforced" | "superseded";
  record: MemoryRecord;
  supersededId?: string;
}

/**
 * Deterministic memory consolidator:
 * - Detects near-duplicate memories (>0.88 cosine similarity in same layer) and reinforces them.
 * - Detects preference/fact conflicts (matching `pref:*` tag) and supersedes the older entry.
 */
export function consolidateMemory(
  store: MemoryStore,
  input: {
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
  }
): ConsolidationResult {
  const existing = store.listMemories(input.layer, 80, false);
  const newVec = computeLocalEmbedding(`${input.content} ${input.tags ?? ""}`);
  const prefTag = (input.tags ?? "")
    .split(",")
    .map((t) => t.trim())
    .find((t) => t.startsWith("pref:"));

  for (const item of existing) {
    // Conflict detection for explicit preference keys (e.g., pref:projects_dir)
    if (prefTag && item.tags.split(",").map((t) => t.trim()).includes(prefTag)) {
      if (item.content.trim().toLowerCase() === input.content.trim().toLowerCase()) {
        store.reinforceMemory(item.id, 0.05);
        return { action: "reinforced", record: item };
      }
      const created = store.addMemory(input);
      store.supersedeMemory(item.id, created.id);
      return { action: "superseded", record: created, supersededId: item.id };
    }

    const oldVec = computeLocalEmbedding(`${item.content} ${item.tags}`);
    const sim = cosineSimilarity(newVec, oldVec);
    if (sim >= 0.88) {
      store.reinforceMemory(item.id, 0.06);
      return { action: "reinforced", record: item };
    }
  }

  const created = store.addMemory(input);
  return { action: "inserted", record: created };
}
