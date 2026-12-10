import assert from "node:assert/strict";
import test from "node:test";
import {
  parseNativeToolCalls,
  parseStructuredFallback,
  stripStructuredTags,
} from "../src/provider/protocol.js";

test("parseNativeToolCalls parses valid bash tool call", () => {
  const calls = parseNativeToolCalls([
    {
      id: "call_1",
      type: "function",
      function: {
        name: "bash",
        arguments: JSON.stringify({ command: "uname -a", reason: "Check kernel" }),
      },
    },
  ]);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "uname -a");
  assert.equal(calls[0].reason, "Check kernel");
  assert.equal(calls[0].protocol, "native");
});

test("parseNativeToolCalls ignores non-bash tools and malformed JSON", () => {
  const calls = parseNativeToolCalls([
    { id: "c1", function: { name: "read_file", arguments: '{"path":"/etc/passwd"}' } },
    { id: "c2", function: { name: "bash", arguments: "{not valid json" } },
  ]);
  assert.equal(calls.length, 0);
});

test("parseStructuredFallback extracts <bash_cmd> tag", () => {
  const text = 'Let me check disk space.\n<bash_cmd>{"command":"df -h /","reason":"Check root usage"}</bash_cmd>';
  const call = parseStructuredFallback(text);
  assert.ok(call);
  assert.equal(call.command, "df -h /");
  assert.equal(call.protocol, "structured_fallback");
  assert.equal(stripStructuredTags(text), "Let me check disk space.");
});

test("parseStructuredFallback extracts fenced JSON fallback", () => {
  const text = '```json\n{"tool":"bash","command":"ls -la"}\n```';
  const call = parseStructuredFallback(text);
  assert.ok(call);
  assert.equal(call.command, "ls -la");
});

test("parseStructuredFallback extracts bare Llama 3.3 inline parameters JSON", () => {
  const text =
    'Master Surya, trying brave-browser:\n{"name": "bash", "parameters": {"command": "brave-browser https://news.ycombinator.com", "reason": "open browser"}}';
  const call = parseStructuredFallback(text);
  assert.ok(call);
  assert.equal(call.command, "brave-browser https://news.ycombinator.com");
  assert.equal(call.reason, "open browser");
});
