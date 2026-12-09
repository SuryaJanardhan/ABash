import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyTaskComplexity } from "../src/agent/complexity.js";
import { assembleBudgetedContext, buildEphemeralMessages, estimateTokens } from "../src/agent/context.js";
import { truncateOutput } from "../src/executor/bash.js";
import { MemoryStore } from "../src/memory/store.js";

function runBenchmarks(): void {
  // 1. Context Token Savings (5-turn simulation)
  const sampleContext = "OS: elementary OS 8\n".repeat(12) + "Memory: previous setup\n".repeat(10);
  const legacyTurns = Array.from({ length: 5 }, (_, i) => ({
    role: "user" as const,
    content: `Turn ${i}: check status\n<local_context>\n${sampleContext}\n</local_context>`,
  }));
  const legacyTokens = legacyTurns.reduce((s, m) => s + estimateTokens(m.content), 0);

  const cleanHistory = Array.from({ length: 5 }, (_, i) => ({
    role: "user" as const,
    content: `Turn ${i}: check status`,
  }));
  const simpleAssessment = classifyTaskComplexity("check my free ram");
  const budgeted = assembleBudgetedContext(
    [{ name: "OS", content: sampleContext, priority: 95 }],
    simpleAssessment.complexity
  );
  const ephemeralPayload = buildEphemeralMessages(cleanHistory, budgeted.localContextBlock);
  const upgradedTokens = ephemeralPayload.reduce((s, m) => s + estimateTokens(m.content ?? ""), 0);

  // 2. RRF RAG Latency & Precision@3
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-bench-"));
  const store = new MemoryStore(path.join(tmpDir, "bench.db"));
  for (let i = 0; i < 48; i++) {
    store.addMemory({
      layer: "episodic",
      content: `Routine task ${i}: checked logs and updated package index ${i}`,
      tags: `routine,task${i}`,
    });
  }
  store.addMemory({
    layer: "procedural",
    content: "Fix Bluetooth headphones A2DP audio: systemctl --user restart pipewire && pactl set-card-profile",
    tags: "audio,bluetooth,pipewire",
    importance: 0.9,
  });

  const t0 = performance.now();
  const hits = store.retrieveMemories("fix bluetooth headphones audio", { limit: 3 });
  const ragMs = performance.now() - t0;
  const hitTop1 = hits[0]?.content.includes("Bluetooth headphones") ?? false;

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // 3. Output Compression Ratio
  const noisyLog = [
    ...Array.from({ length: 500 }, () => "INFO: heartbeat ok"),
    "ERROR: EACCES permission denied /etc/test.conf",
    ...Array.from({ length: 500 }, () => "INFO: polling complete"),
  ].join("\n");
  const compressed = truncateOutput(noisyLog, 40, 4096);
  const ratio = Math.round((1 - compressed.length / noisyLog.length) * 100);
  const preservedError = compressed.includes("EACCES permission denied");

  console.log("ABash Harness Benchmark Results:");
  console.log(`- 5-turn context tokens: legacy=${legacyTokens} vs upgraded=${upgradedTokens} (${Math.round((1 - upgradedTokens / legacyTokens) * 100)}% reduction)`);
  console.log(`- RRF RAG (50 records): latency=${ragMs.toFixed(2)}ms, top1_hit=${hitTop1}`);
  console.log(`- Output processor (1001 lines): compression=${ratio}%, middle_error_preserved=${preservedError}`);
}

runBenchmarks();
