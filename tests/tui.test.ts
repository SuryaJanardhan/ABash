import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MemoryStore } from "../src/memory/store.js";
import { buildFeedFromSession } from "../src/tui/App.js";
import { completeFilePaths, filterSlashCommands } from "../src/tui/autocomplete.js";
import { APPROVAL_OPTIONS } from "../src/tui/components/ApprovalModal.js";
import { extractStructuredViews } from "../src/tui/components/StructuredView.js";
import { highlightBashTokens, parseMarkdownLines } from "../src/tui/highlight.js";
import { gradientSpans, resolveTokens } from "../src/tui/tokens.js";

test("highlightBashTokens colors executables, flags, paths, and pipes", () => {
  const spans = highlightBashTokens("sudo apt install -y /tmp/pkg | grep ok");
  assert.ok(spans.some((s) => s.text === "sudo" && s.color === "red"));
  assert.ok(spans.some((s) => s.text === "-y" && s.color === "cyan"));
  assert.ok(spans.some((s) => s.text === "/tmp/pkg" && s.color === "yellowBright"));
  assert.ok(spans.some((s) => s.text === "|" && s.color === "magenta"));
});

test("parseMarkdownLines parses headings, bullets, inline code, and fenced blocks", () => {
  const lines = parseMarkdownLines("# Title\n- item **bold** `code`\n```bash\nls -la\n```");
  assert.equal(lines[0].kind, "heading");
  assert.equal(lines[1].kind, "bullet");
  assert.equal(lines[2].kind, "code_fence");
  assert.equal(lines[3].kind, "code");
  assert.equal(lines[4].kind, "code_fence");
});

test("resolveTokens supports all 5 themes and NO_COLOR", () => {
  const prevNoColor = process.env.NO_COLOR;
  const prevTerm = process.env.TERM;
  delete process.env.NO_COLOR;
  process.env.TERM = "xterm-256color";

  const dark = resolveTokens("dark");
  assert.equal(dark.primary, "#c4b5fd");
  assert.equal(resolveTokens("cyberpunk").secondary, "#00f0ff");
  assert.equal(resolveTokens("monochrome").primary, "whiteBright");
  assert.equal(resolveTokens("native").primary, "magenta");

  process.env.NO_COLOR = "1";
  const plain = resolveTokens("dark");
  assert.equal(plain.noColor, true);
  assert.equal(plain.primary, undefined);

  if (prevNoColor === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = prevNoColor;
  if (prevTerm === undefined) delete process.env.TERM;
  else process.env.TERM = prevTerm;
});

test("buildFeedFromSession restores full chat and bash history for resumed sessions", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-feed-"));
  const store = new MemoryStore(path.join(tmpDir, "feed.db"));
  const sess = store.createSession("Resume check", tmpDir);

  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "user_message",
    payload: { text: "Check kernel" },
  });
  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "bash_result",
    payload: { command: "uname -r", exitCode: 0, durationMs: 8, stdoutPreview: "6.17.0-19-generic" },
  });
  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "assistant_message",
    payload: { text: "Kernel is 6.17.0-19-generic, master Surya." },
  });

  const feed = buildFeedFromSession(store, sess.id);
  assert.equal(feed.length, 4);
  assert.equal(feed[0].kind, "banner");
  assert.equal(feed[1].kind, "user");
  assert.equal(feed[2].kind, "command");
  assert.equal(feed[2].text, "uname -r");
  assert.equal(feed[3].kind, "assistant");

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("extractStructuredViews parses valid <render_view> and preserves invalid fallback", () => {
  const input =
    'Disk summary:\n<render_view>{"type":"table","headers":["Mount","Use"],"rows":[["/","99%"]]}</render_view>';
  const { cleanText, views } = extractStructuredViews(input);
  assert.equal(cleanText, "Disk summary:");
  assert.equal(views.length, 1);
  assert.equal(views[0].type, "table");

  const bad = extractStructuredViews("Before <render_view>{not json}</render_view> After");
  assert.equal(bad.views.length, 0);
  assert.equal(bad.cleanText, "Before  After");
});

test("fuzzy slash search and @ file autocomplete work", () => {
  const perms = filterSlashCommands("/prm");
  assert.ok(perms.some((c) => c.cmd === "/permissions"));

  const files = completeFilePaths("@src/tui/", process.cwd());
  assert.ok(files.some((f) => f.includes("App.tsx")));
});

test("ApprovalModal defaults to Deny (Safest) at index 0", () => {
  assert.equal(APPROVAL_OPTIONS[0].choice, "deny");
});

test("gradientSpans interpolates hex colors and supports tokyonight/catppuccin themes", () => {
  const prevTerm = process.env.TERM;
  const prevNoColor = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  process.env.TERM = "xterm-256color";

  const tn = resolveTokens("tokyonight");
  assert.equal(tn.primary, "#7aa2f7");
  const cp = resolveTokens("catppuccin");
  assert.equal(cp.primary, "#cba6f7");

  const spans = gradientSpans("ABash", "#a78bfa", "#22d3ee");
  assert.equal(spans.length, 5);
  assert.equal(spans[0].color, "#a78bfa");
  assert.equal(spans[4].color, "#22d3ee");

  if (prevNoColor === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = prevNoColor;
  if (prevTerm === undefined) delete process.env.TERM;
  else process.env.TERM = prevTerm;
});

test("buildFeedFromSession restores full chat and bash history for resumed sessions", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "abash-feed-"));
  const store = new MemoryStore(path.join(tmpDir, "feed.db"));
  const sess = store.createSession("Resume check", tmpDir);

  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "user_message",
    payload: { text: "Check kernel" },
  });
  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "bash_result",
    payload: { command: "uname -r", exitCode: 0, durationMs: 8, stdoutPreview: "6.17.0-19-generic" },
  });
  store.appendEvent({
    sessionId: sess.id,
    turnId: "t1",
    eventType: "assistant_message",
    payload: { text: "Kernel is 6.17.0-19-generic, master Surya." },
  });

  const feed = buildFeedFromSession(store, sess.id);
  assert.equal(feed.length, 4);
  assert.equal(feed[0].kind, "banner");
  assert.equal(feed[1].kind, "user");
  assert.equal(feed[2].kind, "command");
  assert.equal(feed[2].text, "uname -r");
  assert.equal(feed[3].kind, "assistant");

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
