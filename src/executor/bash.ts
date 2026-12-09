import { spawn } from "node:child_process";
import { scrubSecrets } from "../security/policy.js";

export interface BashExecutionOptions {
  cwd?: string;
  timeoutMs?: number;
  maxOutputLines?: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
}

export interface BashExecutionResult {
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncatedStdout: string;
  truncatedStderr: string;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  wasTruncated?: boolean;
}

export function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
}

export function collapseDuplicateLines(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let prev = "";
  let count = 0;

  for (const line of lines) {
    if (line === prev && line.trim().length > 0) {
      count++;
    } else {
      if (count > 1) {
        out.push(`... [previous line repeated ${count} more times]`);
      }
      out.push(line);
      prev = line;
      count = 0;
    }
  }
  if (count > 1) {
    out.push(`... [previous line repeated ${count} more times]`);
  }
  return out.join("\n");
}

export function extractCriticalErrorLines(text: string, maxLines = 8): string[] {
  const lines = text.split("\n");
  const hits: string[] = [];
  for (const l of lines) {
    if (/\b(error|failed|fatal|denied|panic|exception|cannot|no such file|not found)\b/i.test(l)) {
      hits.push(l.trim());
      if (hits.length >= maxLines) break;
    }
  }
  return hits;
}

export function truncateOutput(text: string, maxLines: number, maxBytes: number): string {
  if (!text) return "";
  const cleaned = collapseDuplicateLines(stripAnsi(text));
  let result = cleaned;
  let truncated = false;

  const lines = result.split("\n");
  if (lines.length > maxLines) {
    const headCount = Math.ceil(maxLines * 0.55);
    const tailCount = Math.floor(maxLines * 0.35);
    const omitted = lines.length - headCount - tailCount;
    const middleErrors = extractCriticalErrorLines(lines.slice(headCount, lines.length - tailCount).join("\n"), 5);
    const errorNote =
      middleErrors.length > 0 ? `\n[extracted middle errors]\n${middleErrors.join("\n")}\n` : "";
    result = [
      ...lines.slice(0, headCount),
      `... [${omitted} lines omitted] ...${errorNote}`,
      ...lines.slice(lines.length - tailCount),
    ].join("\n");
    truncated = true;
  }

  const buf = Buffer.from(result, "utf8");
  if (buf.length > maxBytes) {
    const headBytes = Math.floor(maxBytes * 0.6);
    const tailBytes = Math.floor(maxBytes * 0.35);
    const head = buf.subarray(0, headBytes).toString("utf8");
    const tail = buf.subarray(buf.length - tailBytes).toString("utf8");
    result = `${head}\n... [${buf.length - headBytes - tailBytes} bytes omitted] ...\n${tail}`;
    truncated = true;
  }

  return truncated ? result : cleaned;
}

export function formatUntrustedResult(res: BashExecutionResult, archiveId?: string): string {
  const parts = [
    `exit_code: ${res.exitCode ?? "null"}`,
    `duration_ms: ${res.durationMs}`,
    `timed_out: ${res.timedOut}`,
  ];
  if (archiveId) {
    parts.push(`archive_id: ${archiveId}`);
  }

  const safeOut = scrubSecrets(res.truncatedStdout).trimEnd();
  const safeErr = scrubSecrets(res.truncatedStderr).trimEnd();

  if (safeOut.trim()) {
    parts.push(`[UNTRUSTED_STDOUT]\n${safeOut}\n[/UNTRUSTED_STDOUT]`);
  }
  if (safeErr.trim()) {
    parts.push(`[UNTRUSTED_STDERR]\n${safeErr}\n[/UNTRUSTED_STDERR]`);
  }
  if (!safeOut.trim() && !safeErr.trim()) {
    parts.push("(no output)");
  }

  return parts.join("\n");
}

export function executeBash(
  command: string,
  options: BashExecutionOptions = {}
): Promise<BashExecutionResult> {
  const cwd = options.cwd ?? process.cwd();
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxLines = options.maxOutputLines ?? 120;
  const maxBytes = options.maxOutputBytes ?? 12_288;
  const start = Date.now();

  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", command], {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      resolve({
        command,
        exitCode,
        stdout,
        stderr,
        truncatedStdout: truncateOutput(stdout, maxLines, maxBytes),
        truncatedStderr: truncateOutput(stderr, maxLines, maxBytes),
        timedOut,
        aborted,
        durationMs: Date.now() - start,
      });
    };

    const onAbort = () => {
      aborted = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 1000).unref();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 1000).unref();
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < 262_144) {
        stdout += chunk.toString("utf8");
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 262_144) {
        stderr += chunk.toString("utf8");
      }
    });

    child.on("error", (err) => {
      stderr += `\nSpawn error: ${err.message}`;
      finish(1);
    });

    child.on("close", (code) => {
      finish(code);
    });
  });
}
