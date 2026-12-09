import assert from "node:assert/strict";
import test from "node:test";
import { compactMessages } from "../src/compaction/compactor.js";
import { ChatMessage } from "../src/provider/cloudflare.js";

test("compactMessages summarizes older turns and preserves system + recent messages", () => {
  const msgs: ChatMessage[] = [
    { role: "system", content: "You are ABash." },
    { role: "user", content: "Organize /home/surya/Downloads" },
    { role: "assistant", content: "Checking files..." },
    { role: "tool", tool_call_id: "1", name: "bash", content: "exit_code: 0\nfile1.pdf" },
    { role: "user", content: "Move PDFs to Documents" },
    { role: "assistant", content: "Moved 1 file." },
    { role: "user", content: "Verify Documents folder" },
    { role: "assistant", content: "Verified /home/surya/Documents/file1.pdf exists." },
    { role: "user", content: "Now check disk space" },
    { role: "assistant", content: "Running df -h" },
  ];

  const res = compactMessages(msgs, undefined, 4);
  assert.ok(res.compactedCount > 0);
  assert.equal(res.messages[0].role, "system");
  assert.match(res.messages[1].content ?? "", /\[COMPACTED_CONTEXT\]/);
  assert.equal(res.messages.length, 6);
  assert.match(res.taskState.objective, /Organize/);
  assert.ok(res.taskState.importantPaths.includes("/home/surya/Downloads"));
});
