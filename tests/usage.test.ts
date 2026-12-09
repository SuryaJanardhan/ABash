import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { estimateNeurons, UsageTracker } from "../src/provider/usage.js";

test("UsageTracker persists and enforces daily Neuron limit", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-usage-"));
  const usageFile = path.join(tmpDir, "usage.json");

  const tracker = new UsageTracker(usageFile);
  assert.equal(tracker.getUsage().estimatedNeurons, 0);
  assert.equal(tracker.isOverLimit(10_000), false);

  tracker.record("@cf/meta/llama-3.1-8b-instruct-fast", 1000, 500);
  assert.ok(tracker.getUsage().estimatedNeurons >= 1);

  tracker.markExhausted();
  assert.equal(tracker.isOverLimit(10_000), true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("estimateNeurons scales higher for 70B models than 8B models", () => {
  const small = estimateNeurons("@cf/meta/llama-3.1-8b-instruct-fast", 2000, 500);
  const large = estimateNeurons("@cf/meta/llama-3.3-70b-instruct-fp8-fast", 2000, 500);
  assert.ok(large > small);
});
