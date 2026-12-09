import { spawn } from "node:child_process";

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
}

export function truncateOutput(text: string, maxLines: number, maxBytes: number): string {
  if (!text) return "";
  let result = text;
  let truncated = false;

  const lines = result.split("\n");
  if (lines.length > maxLines) {
    const headCount = Math.ceil(maxLines * 0.6);
    const tailCount = Math.floor(maxLines * 0.4);
    const omitted = lines.length - headCount - tailCount;
    result = [
      ...lines.slice(0, headCount),
      `... [${omitted} lines omitted] ...`,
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

  return truncated ? result : text;
}

export function formatUntrustedResult(res: BashExecutionResult): string {
  const parts = [
    `exit_code: ${res.exitCode ?? "null"}`,
    `duration_ms: ${res.durationMs}`,
    `timed_out: ${res.timedOut}`,
  ];

  if (res.truncatedStdout.trim()) {
    parts.push(`[UNTRUSTED_STDOUT]\n${res.truncatedStdout.trimEnd()}\n[/UNTRUSTED_STDOUT]`);
  }
  if (res.truncatedStderr.trim()) {
    parts.push(`[UNTRUSTED_STDERR]\n${res.truncatedStderr.trimEnd()}\n[/UNTRUSTED_STDERR]`);
  }
  if (!res.truncatedStdout.trim() && !res.truncatedStderr.trim()) {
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
