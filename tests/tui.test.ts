import assert from "node:assert/strict";
import test from "node:test";
import { highlightBashTokens, parseMarkdownLines } from "../src/tui/highlight.js";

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
