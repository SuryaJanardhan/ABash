import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MemoryStore } from "../src/memory/store.js";

test("MemoryStore supports hybrid FTS5 + vector RAG retrieval and scrubs secrets", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-mem-"));
  const store = new MemoryStore(path.join(tmpDir, "test.db"));

  store.addMemory({
    layer: "episodic",
    content: "Fixed Bluetooth headphones A2DP audio by restarting pipewire and switching profile with pactl",
    tags: "bluetooth,audio,pipewire",
    importance: 0.9,
    osContext: "elementary OS 8",
  });

  store.addMemory({
    layer: "long_term",
    content: "API_TOKEN=super_secret_token_999 stored for testing",
    tags: "config",
    importance: 0.5,
  });

  const hits = store.retrieveMemories("audio headphones bluetooth not working", {
    limit: 3,
    currentOs: "elementary OS",
  });
  assert.ok(hits.length >= 1);
  assert.match(hits[0].content, /Bluetooth headphones/);

  const all = store.listMemories();
  const secretEntry = all.find((m) => m.tags === "config");
  assert.ok(secretEntry);
  assert.doesNotMatch(secretEntry.content, /super_secret_token_999/);

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("MemoryStore session lifecycle: create, message, search, fork, delete", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-sess-"));
  const store = new MemoryStore(path.join(tmpDir, "test.db"));

  const s = store.createSession("Disk cleanup", "/home/surya");
  store.appendSessionMessage(s.id, "user", "Find large files in Downloads");
  store.appendSessionMessage(s.id, "assistant", "Found 2 ISO files.");

  const found = store.searchSessions("Downloads");
  assert.equal(found.length, 1);
  assert.equal(found[0].id, s.id);

  const forked = store.forkSession(s.id, "Disk cleanup fork");
  assert.ok(forked);
  assert.equal(store.getSessionMessages(forked.id).length, 2);

  assert.equal(store.deleteSession(s.id), true);
  assert.equal(store.getSession(s.id), null);

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
