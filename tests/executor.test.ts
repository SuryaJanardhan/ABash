import assert from "node:assert/strict";
import test from "node:test";
import { executeBash, formatUntrustedResult, truncateOutput } from "../src/executor/bash.js";

test("executeBash captures stdout, stderr, and exitCode", async () => {
  const res = await executeBash("echo hello && echo err >&2 && exit 0");
  assert.equal(res.exitCode, 0);
  assert.equal(res.stdout.trim(), "hello");
  assert.equal(res.stderr.trim(), "err");
  assert.equal(res.timedOut, false);
});

test("executeBash enforces timeout", async () => {
  const res = await executeBash("sleep 2", { timeoutMs: 100 });
  assert.equal(res.timedOut, true);
});

test("truncateOutput trims excessive lines and formats untrusted delimiters", () => {
  const manyLines = Array.from({ length: 50 }, (_, i) => `line-${i}`).join("\n");
  const truncated = truncateOutput(manyLines, 10, 10_000);
  assert.match(truncated, /lines omitted/);

  const formatted = formatUntrustedResult({
    command: "echo test",
    exitCode: 0,
    stdout: "ok",
    stderr: "",
    truncatedStdout: "ok",
    truncatedStderr: "",
    timedOut: false,
    aborted: false,
    durationMs: 5,
  });
  assert.match(formatted, /\[UNTRUSTED_STDOUT\]/);
});
