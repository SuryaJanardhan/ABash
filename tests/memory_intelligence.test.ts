import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createEmptyReferents,
  detectUserCorrection,
  reconstructReferentsFromEvents,
  resolveConversationalReferences,
  updateReferentsFromBash,
} from "../src/agent/referents.js";
import { compactMessages } from "../src/compaction/compactor.js";
import { MemoryStore } from "../src/memory/store.js";
import { ChatMessage } from "../src/provider/cloudflare.js";

test("Immutable conversation_events survives compaction and reconstructs referents on restart", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-events-"));
  const store = new MemoryStore(path.join(tmpDir, "events.db"));
  const sess = store.createSession("Folder cleanup", tmpDir);

  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "user_message",
    payload: { text: "List folders in current directory" },
  });
  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "bash_result",
    payload: {
      command: "ls -la",
      exitCode: 0,
      stdoutPreview: "drwxr-xr-x 2 user user 4096 Dec 9 Alpha\ndrwxr-xr-x 2 user user 4096 Dec 9 beta\ndrwxr-xr-x 2 user user 4096 Dec 9 Trash",
      resolvedPaths: [tmpDir],
    },
  });
  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "assistant_message",
    payload: { text: "I used ls -la because it shows exact permissions and case-sensitive names." },
  });
  store.appendEvent({
    sessionId: sess.id,
    turnId: "t2",
    eventType: "compaction",
    payload: { compactedCount: 4 },
  });

  // Simulate restart: reconstruct referents solely from immutable event log
  const events = store.getSessionEvents(sess.id, 100);
  assert.equal(events.length, 4);

  const ref = reconstructReferentsFromEvents(events);
  assert.deepEqual(ref.lastListedItems, ["Alpha", "beta", "Trash"]);
  assert.equal(ref.lastCommands[0].command, "ls -la");

  const r1 = resolveConversationalReferences("What about the second folder?", ref);
  assert.match(r1, /Referenced item \(#2\): beta/);

  const r2 = resolveConversationalReferences("No, I meant the lowercase one.", ref);
  assert.match(r2, /Lowercase candidates: beta/);

  const r3 = resolveConversationalReferences("Use the previous command.", ref);
  assert.match(r3, /ls -la/);

  const r4 = resolveConversationalReferences("Continue from where we stopped.", ref);
  assert.match(r4, /List folders/);

  const r5 = resolveConversationalReferences("Why did we choose that approach?", ref);
  assert.match(r5, /exact permissions/);

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("WorkingReferents computes safe undo hints and detects user corrections", () => {
  const ref = createEmptyReferents();
  updateReferentsFromBash(ref, "mv draft.txt archive.txt", "", 0, "/tmp", ["/tmp/draft.txt", "/tmp/archive.txt"]);
  const undoHint = resolveConversationalReferences("Undo what you just did.", ref);
  assert.match(undoHint, /mv archive\.txt draft\.txt/);

  const corr = detectUserCorrection("No, I meant the lowercase one");
  assert.equal(corr.isCorrection, true);
  assert.equal(corr.correctedValue, "the lowercase one");
});

test("compactMessages never splits an assistant tool_calls message from its tool result", () => {
  const msgs: ChatMessage[] = [
    { role: "system", content: "sys" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "u2" },
    {
      role: "assistant",
      content: "",
      tool_calls: [{ id: "c1", type: "function", function: { name: "bash", arguments: '{"command":"ls"}' } }],
    },
    { role: "tool", tool_call_id: "c1", name: "bash", content: "exit_code: 0\nok" },
    { role: "assistant", content: "done" },
  ];

  // keepRecent=2 would land directly on the `tool` message; boundary guard must walk back to include assistant tool_calls
  const res = compactMessages(msgs, undefined, 2);
  const roles = res.messages.map((m) => m.role);
  const toolIdx = roles.indexOf("tool");
  assert.ok(toolIdx > 0);
  assert.equal(roles[toolIdx - 1], "assistant");
});
