# Abash Memory, Compaction and Conversation Intelligence

## Upstream Source-Level Reference Mapping

| Upstream Repo | Studied Pattern / Module | Applied in Abash |
| :--- | :--- | :--- |
| `letta-ai/letta` | Core working memory vs out-of-context archival store | `WorkingReferents` + SQLite `memories` / `executions` |
| `mem0ai/mem0` | Atomic fact/preference extraction, scopes, CRUD + multi-signal search | [consolidator.ts](file:///home/surya/Desktop/ABash/src/memory/consolidator.ts) (`pref:*` supersession, duplicate reinforcement) |
| `getzep/graphiti` | Episode-based events + temporal validity (`valid_at`, `invalid_at`) | `conversation_events` + `superseded_by` / `expires_at` |
| `anomalyco/opencode` | Compaction threshold + never splitting tool calls from results | [compactor.ts](file:///home/surya/Desktop/ABash/src/compaction/compactor.ts) boundary-safe sliding window |
| `openai/codex` | `codex-rs/core/src/compact.rs` rolling window + initial context | Ephemeral `<local_context>` + `TaskState` preservation |
| `badlogic/pi-mono` | Append-only session event boundaries | Monotonic `seq` in `conversation_events` |
| `Aider-AI/aider` | `aider/history.py` token-bounded history compression | `estimateContextTokens` + `ContextBudgetManager` |
| `asg017/sqlite-vec` | Local-first SQLite vector + keyword storage | Built-in `node:sqlite` + FTS5 + 256-dim Float32 BLOBs |
| `xiaowu0162/LongMemEval` | Multi-session temporal/update/abstention evaluation | [memory_intelligence.test.ts](file:///home/surya/Desktop/ABash/tests/memory_intelligence.test.ts) |
| `microsoft/LLMLingua` | Token-budget pruning without extra LLM calls | [context.ts](file:///home/surya/Desktop/ABash/src/agent/context.ts) + [bash.ts](file:///home/surya/Desktop/ABash/src/executor/bash.ts) |
