import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { classifyTaskComplexity } from "../src/agent/complexity.js";
import { assembleBudgetedContext, buildEphemeralMessages } from "../src/agent/context.js";
import { buildSessionAnchor, createEmptyReferents, updateReferentsFromBash } from "../src/agent/referents.js";
import { truncateOutput } from "../src/executor/bash.js";
import { consolidateMemory } from "../src/memory/consolidator.js";
import { MemoryStore } from "../src/memory/store.js";
import { resolveMentionedPaths } from "../src/profiler/filesystem.js";
import { ResponseCache } from "../src/provider/cache.js";

test("classifyTaskComplexity routes simple, moderate, and complex tasks", () => {
  const simple = classifyTaskComplexity("check my free ram");
  assert.equal(simple.complexity, "simple");
  assert.equal(simple.needsMemory, false);

  const moderate = classifyTaskComplexity("organize files in ~/Downloads");
  assert.equal(moderate.complexity, "moderate");

  const complex = classifyTaskComplexity("fix my bluetooth headphones audio like last month");
  assert.equal(complex.complexity, "complex");
  assert.equal(complex.needsMemory, true);
});

test("assembleBudgetedContext enforces token cap and buildEphemeralMessages keeps history clean", () => {
  const res = assembleBudgetedContext(
    [
      { name: "OS", content: "elementary OS 8", priority: 95 },
      { name: "Noise", content: "x".repeat(4000), priority: 20 },
    ],
    "simple"
  );
  assert.ok(res.totalContextTokens <= 350);
  assert.ok(res.sectionsIncluded.some((s) => s.name === "OS"));

  const history = [
    { role: "system" as const, content: "sys" },
    { role: "user" as const, content: "check ram" },
  ];
  const payload = buildEphemeralMessages(history, res.localContextBlock);
  assert.match(payload[0].content ?? "", /Environment & Context:/);
  assert.doesNotMatch(history[0].content, /Environment & Context:/);
});

test("resolveMentionedPaths finds case-insensitive nearby folders", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-fs-"));
  const trashDir = path.join(tmpDir, "Trash");
  fs.mkdirSync(trashDir);

  const matches = resolveMentionedPaths("delete folder named trash", tmpDir);
  assert.ok(matches.some((m) => m.resolvedPath === trashDir && m.matchType === "case_insensitive"));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("consolidateMemory reinforces duplicates and supersedes conflicting preferences", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-cons-"));
  const store = new MemoryStore(path.join(tmpDir, "cons.db"));

  const m1 = consolidateMemory(store, {
    layer: "semantic",
    content: "Preferred projects directory is ~/Projects",
    tags: "pref:projects_dir",
    importance: 0.7,
  });
  assert.equal(m1.action, "inserted");

  const m2 = consolidateMemory(store, {
    layer: "semantic",
    content: "Preferred projects directory is ~/Projects",
    tags: "pref:projects_dir",
    importance: 0.7,
  });
  assert.equal(m2.action, "reinforced");

  const m3 = consolidateMemory(store, {
    layer: "semantic",
    content: "Preferred projects directory is ~/Workspace",
    tags: "pref:projects_dir",
    importance: 0.8,
  });
  assert.equal(m3.action, "superseded");

  const active = store.listMemories("semantic", 10, false);
  assert.equal(active.length, 1);
  assert.match(active[0].content, /Workspace/);

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("MemoryStore archives executions and filters sensitive/expired records in RRF RAG", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-rag-"));
  const store = new MemoryStore(path.join(tmpDir, "rag.db"));

  const archId = store.archiveExecution({
    sessionId: null,
    command: "ls -la",
    exitCode: 0,
    durationMs: 12,
    stdout: "a\nb\nc",
    stderr: "",
  });
  const arch = store.getExecution(archId);
  assert.ok(arch);
  assert.equal(arch.command, "ls -la");

  store.addMemory({
    layer: "semantic",
    content: "Private SSH passphrase note",
    sensitivity: "sensitive",
    importance: 0.9,
  });
  store.addMemory({
    layer: "procedural",
    content: "Restart pipewire with systemctl --user restart pipewire",
    tags: "audio,pipewire",
    importance: 0.85,
  });

  const hits = store.retrieveMemories("pipewire audio ssh passphrase");
  assert.ok(hits.some((h) => h.content.includes("pipewire")));
  assert.ok(!hits.some((h) => h.sensitivity === "sensitive"));

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("truncateOutput strips ANSI, collapses duplicates, and preserves middle errors", () => {
  const lines = [
    "\x1b[32mok line\x1b[0m",
    "repeated line",
    "repeated line",
    "repeated line",
    ...Array.from({ length: 40 }, (_, i) => `info ${i}`),
    "FATAL: disk quota exceeded in /var/log",
    ...Array.from({ length: 40 }, (_, i) => `tail ${i}`),
  ].join("\n");

  const out = truncateOutput(lines, 20, 4096);
  assert.doesNotMatch(out, /\x1b\[32m/);
  assert.match(out, /repeated 2 more times/);
  assert.match(out, /FATAL: disk quota exceeded/);
});

test("ResponseCache caches simple responses and invalidates on mutation", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-cache-"));
  const cache = new ResponseCache(path.join(tmpDir, "cache.json"), 60_000);

  cache.set("who are you", "/home/surya", "@cf/meta/llama-3.1-8b-instruct-fast", "I am ABash");
  const hit = cache.get("  who   are  you ", "/home/surya", "@cf/meta/llama-3.1-8b-instruct-fast");
  assert.ok(hit);
  assert.equal(hit.response, "I am ABash");

  cache.invalidateAll();
  assert.equal(cache.get("who are you", "/home/surya", "@cf/meta/llama-3.1-8b-instruct-fast"), null);

  // Time-sensitive / dynamic queries must never be cached
  cache.set("what time is it", "/home/surya", "@cf/meta/llama-3.1-8b-instruct-fast", "12:00");
  assert.equal(cache.get("what time is it", "/home/surya", "@cf/meta/llama-3.1-8b-instruct-fast"), null);

  const ref = createEmptyReferents();
  ref.lastObjective = "Clean downloads";
  updateReferentsFromBash(ref, "ls ~/Downloads", "a.pdf", 0, "/home/surya", ["/home/surya/Downloads"]);
  const anchor = buildSessionAnchor(ref);
  assert.match(anchor, /Goal: Clean downloads/);
  assert.match(anchor, /LastCmd: ls ~\/Downloads/);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
