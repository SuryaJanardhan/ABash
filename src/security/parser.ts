export interface ParsedSegment {
  raw: string;
  executable: string;
  args: string[];
  redirections: string[];
  hasSubshell: boolean;
  hasCommandSubstitution: boolean;
  hasVariableExpansion: boolean;
  hasIndirectExecution: boolean;
}

export interface ParsedBashAst {
  raw: string;
  segments: ParsedSegment[];
  hasPipeToShell: boolean;
  hasDynamicConstruct: boolean;
}

const INDIRECT_EXECUTORS = new Set([
  "eval",
  "exec",
  "source",
  ".",
  "xargs",
  "env",
  "nohup",
]);

const SHELL_BINARIES = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish"]);

export function analyzeBashCommand(command: string): ParsedBashAst {
  const segments: ParsedSegment[] = [];
  const rawSegments = splitTopLevelCommands(command);

  let hasPipeToShell = false;
  let hasDynamicConstruct = false;

  for (let idx = 0; idx < rawSegments.length; idx++) {
    const segText = rawSegments[idx].trim();
    if (!segText) continue;

    const hasCommandSubstitution = detectUnquotedSubstitution(segText);
    const hasSubshell = /^\(/.test(segText) || /(?:^|[\s;|&])\([^)]*\)/.test(segText);
    const hasVariableExpansion = detectUnquotedVariable(segText);

    const tokens = tokenizeShellWords(segText);
    const redirections: string[] = [];
    const cleanWords: string[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (/^(?:\d?>{1,2}|&>|<{1,2})$/.test(tok) && i + 1 < tokens.length) {
        redirections.push(tokens[i + 1]);
        i++;
        continue;
      }
      const inlineRedir = tok.match(/^(?:\d?>{1,2}|&>)(.+)$/);
      if (inlineRedir) {
        redirections.push(inlineRedir[1]);
        continue;
      }
      cleanWords.push(tok);
    }

    const executable = cleanWords[0] ? pathBasename(cleanWords[0]) : "";
    const args = cleanWords.slice(1);

    const isShellInline =
      SHELL_BINARIES.has(executable) && args.some((a) => a === "-c" || a === "-lc");
    const isInterpreterInline =
      (executable === "python" || executable === "python3" || executable === "node" || executable === "perl") &&
      args.some((a) => a === "-c" || a === "-e");

    const hasIndirectExecution =
      INDIRECT_EXECUTORS.has(executable) || isShellInline || isInterpreterInline;

    if (idx > 0 && SHELL_BINARIES.has(executable)) {
      hasPipeToShell = true;
    }
    if (hasCommandSubstitution || hasSubshell || hasIndirectExecution) {
      hasDynamicConstruct = true;
    }

    segments.push({
      raw: segText,
      executable,
      args,
      redirections,
      hasSubshell,
      hasCommandSubstitution,
      hasVariableExpansion,
      hasIndirectExecution,
    });
  }

  return {
    raw: command,
    segments,
    hasPipeToShell,
    hasDynamicConstruct,
  };
}

function pathBasename(cmd: string): string {
  const parts = cmd.split("/");
  return parts[parts.length - 1] || cmd;
}

function splitTopLevelCommands(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let escape = false;
  let parenDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1] ?? "";

    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      cur += ch;
      escape = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      cur += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === "(") parenDepth++;
      if (ch === ")" && parenDepth > 0) parenDepth--;

      if (parenDepth === 0) {
        if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
          out.push(cur);
          cur = "";
          i++;
          continue;
        }
        if (ch === ";" || ch === "|" || ch === "\n") {
          out.push(cur);
          cur = "";
          continue;
        }
      }
    }
    cur += ch;
  }

  if (cur.trim()) out.push(cur);
  return out;
}

function tokenizeShellWords(input: string): string[] {
  const words: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let escape = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escape = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && /\s/.test(ch)) {
      if (cur.length > 0) {
        words.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) words.push(cur);
  return words;
}

function detectUnquotedSubstitution(input: string): boolean {
  let inSingle = false;
  let escape = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escape = true;
      continue;
    }
    if (ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle) {
      if (ch === "`") return true;
      if (ch === "$" && input[i + 1] === "(") return true;
    }
  }
  return false;
}

function detectUnquotedVariable(input: string): boolean {
  let inSingle = false;
  let escape = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escape = true;
      continue;
    }
    if (ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === "$" && /[A-Za-z_{]/.test(input[i + 1] ?? "")) {
      return true;
    }
  }
  return false;
}
