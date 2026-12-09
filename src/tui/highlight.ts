export interface StyledSpan {
  text: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
}

const SHELL_OPERATORS = new Set(["|", "||", "&&", ";", ">", ">>", "<", "2>", "&>"]);

export function highlightBashTokens(command: string): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const regex = /('[^']*'|"[^"]*"|\|\||&&|>>|2>|&>|[|;<>]|\$[A-Za-z_][A-Za-z0-9_]*|\$\([^)]+\)|--?[A-Za-z0-9-]+|\s+|[^\s'"]+)/g;
  let match: RegExpExecArray | null;
  let isFirstWord = true;

  while ((match = regex.exec(command)) !== null) {
    const tok = match[0];
    if (/^\s+$/.test(tok)) {
      spans.push({ text: tok });
      continue;
    }

    if (SHELL_OPERATORS.has(tok)) {
      spans.push({ text: tok, color: "magenta", bold: true });
      isFirstWord = true;
      continue;
    }

    if (tok.startsWith("'") || tok.startsWith('"')) {
      spans.push({ text: tok, color: "green" });
      isFirstWord = false;
      continue;
    }

    if (tok.startsWith("$")) {
      spans.push({ text: tok, color: "yellow" });
      isFirstWord = false;
      continue;
    }

    if (tok.startsWith("-")) {
      spans.push({ text: tok, color: "cyan" });
      isFirstWord = false;
      continue;
    }

    if (isFirstWord) {
      const color = tok === "sudo" || tok === "pkexec" ? "red" : "blueBright";
      spans.push({ text: tok, color, bold: true });
      isFirstWord = false;
      continue;
    }

    if (tok.includes("/") || tok.startsWith("~")) {
      spans.push({ text: tok, color: "yellowBright" });
      continue;
    }

    spans.push({ text: tok, color: "white" });
  }

  return spans;
}

export interface MarkdownLine {
  kind: "heading" | "bullet" | "numbered" | "blockquote" | "hr" | "table" | "code" | "text" | "code_fence";
  spans: StyledSpan[];
}

export function parseMarkdownLines(markdown: string): MarkdownLine[] {
  const rawLines = markdown.split("\n");
  const out: MarkdownLine[] = [];
  let inCode = false;

  for (const line of rawLines) {
    const fence = line.match(/^```(.*)$/);
    if (fence) {
      inCode = !inCode;
      out.push({
        kind: "code_fence",
        spans: [{ text: inCode ? `┌─ ${fence[1].trim() || "code"}` : "└─", color: "gray", dim: true }],
      });
      continue;
    }

    if (inCode) {
      out.push({
        kind: "code",
        spans: [{ text: "│ ", color: "gray", dim: true }, ...highlightBashTokens(line)],
      });
      continue;
    }

    if (/^[-*_]{3,}\s*$/.test(line)) {
      out.push({
        kind: "hr",
        spans: [{ text: "────────────────────────────────────────", color: "gray", dim: true }],
      });
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      out.push({
        kind: "heading",
        spans: [{ text: heading[2], color: "cyanBright", bold: true }],
      });
      continue;
    }

    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      out.push({
        kind: "blockquote",
        spans: [{ text: "┃ ", color: "magenta" }, ...parseInlineMarkdown(quote[1])],
      });
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      out.push({
        kind: "bullet",
        spans: [{ text: "  • ", color: "cyan" }, ...parseInlineMarkdown(bullet[1])],
      });
      continue;
    }

    const numbered = line.match(/^\s*(\d+\.)\s+(.+)$/);
    if (numbered) {
      out.push({
        kind: "numbered",
        spans: [{ text: `  ${numbered[1]} `, color: "cyan", bold: true }, ...parseInlineMarkdown(numbered[2])],
      });
      continue;
    }

    if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
      out.push({
        kind: "table",
        spans: [{ text: line, color: /^\|[\s:-]+\|$/.test(line.trim()) ? "gray" : "white" }],
      });
      continue;
    }

    out.push({
      kind: "text",
      spans: parseInlineMarkdown(line),
    });
  }

  return out;
}

function parseInlineMarkdown(text: string): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      spans.push({ text: text.slice(lastIdx, match.index) });
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      spans.push({ text: token.slice(2, -2), bold: true, color: "whiteBright" });
    } else if (token.startsWith("`") && token.endsWith("`")) {
      spans.push({ text: token.slice(1, -1), color: "cyanBright" });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < text.length) {
    spans.push({ text: text.slice(lastIdx) });
  }
  return spans;
}
