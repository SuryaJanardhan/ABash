import { ConversationEventRecord } from "../memory/store.js";

export interface WorkingReferents {
  lastCommands: Array<{ command: string; exitCode: number | null; cwd: string }>;
  lastListedItems: string[];
  lastAffectedPaths: string[];
  lastUndoHint: string | null;
  lastDecisions: string[];
  lastObjective: string | null;
}

export function createEmptyReferents(): WorkingReferents {
  return {
    lastCommands: [],
    lastListedItems: [],
    lastAffectedPaths: [],
    lastUndoHint: null,
    lastDecisions: [],
    lastObjective: null,
  };
}

export function extractListedItemsFromStdout(command: string, stdout: string): string[] {
  if (!stdout.trim()) return [];
  if (!/^(?:ls|find|du|tree|stat|git\s+status|lsblk)\b/i.test(command.trim())) {
    return [];
  }
  const lines = stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("total ") && !l.startsWith("..."));

  // Extract last whitespace-delimited token for `ls -l` / `du` style rows, or full line for `find`
  const items: string[] = [];
  for (const l of lines.slice(0, 25)) {
    if (/^[d-][rwx-]{9}/.test(l)) {
      const parts = l.split(/\s+/);
      const name = parts[parts.length - 1];
      if (name && name !== "." && name !== "..") items.push(name);
    } else {
      items.push(l);
    }
  }
  return items.slice(0, 20);
}

export function computeUndoHint(command: string, exitCode: number | null): string | null {
  if (exitCode !== 0) return null;
  const trimmed = command.trim();
  const mkdirMatch = trimmed.match(/^mkdir\s+(?:-p\s+)?([^\s;&|]+)$/);
  if (mkdirMatch) return `rmdir ${mkdirMatch[1]} (if empty)`;

  const mvMatch = trimmed.match(/^mv\s+(?:-[a-zA-Z]+\s+)*([^\s;&|]+)\s+([^\s;&|]+)$/);
  if (mvMatch) return `mv ${mvMatch[2]} ${mvMatch[1]}`;

  const cpMatch = trimmed.match(/^cp\s+(?:-[a-zA-Z]+\s+)*([^\s;&|]+)\s+([^\s;&|]+)$/);
  if (cpMatch) return `rm -i ${cpMatch[2]} (remove copied target)`;

  const touchMatch = trimmed.match(/^touch\s+([^\s;&|]+)$/);
  if (touchMatch) return `rm -i ${touchMatch[1]}`;

  return null;
}

export function detectUserCorrection(input: string): { isCorrection: boolean; correctedValue?: string } {
  const m = input.match(
    /^(?:no,?\s*i\s+meant|actually(?:\s+use)?|not\s+that,?\s*(?:use|i\s+meant)|correction:)\s+(.+)$/i
  );
  if (m) {
    return { isCorrection: true, correctedValue: m[1].trim() };
  }
  return { isCorrection: false };
}

export function updateReferentsFromBash(
  ref: WorkingReferents,
  command: string,
  stdout: string,
  exitCode: number | null,
  cwd: string,
  resolvedPaths: string[]
): void {
  ref.lastCommands.unshift({ command, exitCode, cwd });
  if (ref.lastCommands.length > 8) ref.lastCommands.pop();

  const items = extractListedItemsFromStdout(command, stdout);
  if (items.length > 0) {
    ref.lastListedItems = items;
  }

  if (resolvedPaths.length > 0) {
    ref.lastAffectedPaths = Array.from(new Set([...resolvedPaths, ...ref.lastAffectedPaths])).slice(0, 10);
  }

  const undo = computeUndoHint(command, exitCode);
  if (undo) {
    ref.lastUndoHint = undo;
  }
}

export function reconstructReferentsFromEvents(events: ConversationEventRecord[]): WorkingReferents {
  const ref = createEmptyReferents();
  for (const ev of events) {
    if (ev.eventType === "user_message" && typeof ev.payload.text === "string") {
      ref.lastObjective = ev.payload.text.slice(0, 160);
    } else if (ev.eventType === "bash_result") {
      const cmd = String(ev.payload.command ?? "");
      const stdout = String(ev.payload.stdoutPreview ?? "");
      const exitCode = ev.payload.exitCode === null ? null : Number(ev.payload.exitCode ?? 0);
      const paths = Array.isArray(ev.payload.resolvedPaths) ? (ev.payload.resolvedPaths as string[]) : [];
      updateReferentsFromBash(ref, cmd, stdout, exitCode, ev.cwd, paths);
    } else if (ev.eventType === "assistant_message" && typeof ev.payload.text === "string") {
      const txt = ev.payload.text;
      if (/\b(because|chose|reason|instead of|approach)\b/i.test(txt)) {
        ref.lastDecisions.unshift(txt.slice(0, 180));
        if (ref.lastDecisions.length > 4) ref.lastDecisions.pop();
      }
    }
  }
  return ref;
}

const REFERENCE_TRIGGERS =
  /\b(that one|this one|it|them|second|first|third|last|previous command|same|other project|lowercase|uppercase|undo|continue|where we stopped|why did we|that approach)\b/i;

/**
 * Resolves conversational references deterministically into a compact (<80 token)
 * hint block, injected ONLY when the user prompt contains anaphora or continuation cues.
 */
export function resolveConversationalReferences(
  userInput: string,
  ref: WorkingReferents
): string {
  if (!REFERENCE_TRIGGERS.test(userInput)) return "";

  const lines: string[] = [];
  const lower = userInput.toLowerCase();

  if (/previous command|same|again/.test(lower) && ref.lastCommands[0]) {
    lines.push(`Previous command: \`${ref.lastCommands[0].command}\` (exit=${ref.lastCommands[0].exitCode}, cwd=${ref.lastCommands[0].cwd})`);
  }

  if (/second|first|third|last|that one|lowercase|uppercase|folder|file/.test(lower) && ref.lastListedItems.length > 0) {
    const ordinals: Array<[RegExp, number]> = [
      [/\bfirst\b/, 0],
      [/\bsecond\b/, 1],
      [/\bthird\b/, 2],
      [/\blast\b/, ref.lastListedItems.length - 1],
    ];
    let matchedOrdinal = false;
    for (const [re, idx] of ordinals) {
      if (re.test(lower) && ref.lastListedItems[idx]) {
        lines.push(`Referenced item (#${idx + 1}): ${ref.lastListedItems[idx]}`);
        matchedOrdinal = true;
      }
    }
    if (/\blowercase\b/.test(lower)) {
      const lc = ref.lastListedItems.filter((i) => i === i.toLowerCase());
      if (lc.length > 0) lines.push(`Lowercase candidates: ${lc.slice(0, 5).join(", ")}`);
    }
    if (!matchedOrdinal) {
      lines.push(`Recent items: ${ref.lastListedItems.slice(0, 6).map((x, i) => `${i + 1}:${x}`).join(", ")}`);
    }
  }

  if (/\bundo\b/.test(lower) && ref.lastUndoHint) {
    lines.push(`Undo candidate (confirm before running): ${ref.lastUndoHint}`);
  }

  if (/\b(continue|where we stopped)\b/.test(lower) && ref.lastObjective) {
    lines.push(`Prior objective: ${ref.lastObjective}`);
  }

  if (/\b(why did we|that approach)\b/.test(lower) && ref.lastDecisions.length > 0) {
    lines.push(`Prior rationale: ${ref.lastDecisions[0]}`);
  }

  if (lines.length === 0 && ref.lastAffectedPaths.length > 0) {
    lines.push(`Recent paths: ${ref.lastAffectedPaths.slice(0, 4).join(", ")}`);
  }

  return lines.join("\n");
}

/**
 * Ultra-compact (~35 tokens) rolling session anchor injected on every turn
 * so the model always retains thread continuity even after compaction.
 */
export function buildSessionAnchor(ref: WorkingReferents): string {
  const parts: string[] = [];
  if (ref.lastObjective) parts.push(`Goal: ${ref.lastObjective.slice(0, 80)}`);
  if (ref.lastCommands[0]) {
    parts.push(`LastCmd: ${ref.lastCommands[0].command.slice(0, 60)} (exit=${ref.lastCommands[0].exitCode})`);
  }
  if (ref.lastAffectedPaths.length > 0) {
    parts.push(`Paths: ${ref.lastAffectedPaths.slice(0, 3).join(", ")}`);
  }
  return parts.join(" | ");
}
