import { execFileSync, spawn } from "node:child_process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { BashExecutionOptions, BashExecutionResult, truncateOutput } from "../executor/bash.js";

export type PrivilegeMethod = "sudo" | "pkexec";

export function isSudoCached(): boolean {
  try {
    execFileSync("sudo", ["-n", "true"], { stdio: "ignore", timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

async function promptPasswordMasked(promptText: string): Promise<string> {
  if (!input.isTTY) {
    throw new Error("Cannot prompt for sudo password in non-interactive mode.");
  }
  const rl = readline.createInterface({ input, output });
  try {
    // Mute output echo while reading password
    const mutableOut = output as NodeJS.WriteStream & { muted?: boolean };
    output.write(promptText);
    mutableOut.muted = true;
    const origWrite = output.write.bind(output);
    const maskedRl = rl as unknown as { _writeToOutput?: (s: string) => void };
    maskedRl._writeToOutput = () => {
      // Do not echo password characters
    };
    const pw = await rl.question("");
    origWrite("\n");
    return pw;
  } finally {
    rl.close();
  }
}

/**
 * Executes a privileged command using the OS's sudo or pkexec infrastructure.
 * Passwords are never stored in files, keyring, logs, or LLM context.
 */
export async function executePrivilegedBash(
  command: string,
  method: PrivilegeMethod = "sudo",
  options: BashExecutionOptions = {}
): Promise<BashExecutionResult> {
  const cwd = options.cwd ?? process.cwd();
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxLines = options.maxOutputLines ?? 120;
  const maxBytes = options.maxOutputBytes ?? 12_288;
  const start = Date.now();

  const stripped = command.replace(/^\s*(?:sudo|pkexec)\s+/, "");

  if (method === "pkexec") {
    return spawnPrivileged("pkexec", ["bash", "-c", stripped], undefined, cwd, timeoutMs, maxLines, maxBytes, start, options.signal);
  }

  if (isSudoCached()) {
    return spawnPrivileged("sudo", ["-n", "bash", "-c", stripped], undefined, cwd, timeoutMs, maxLines, maxBytes, start, options.signal);
  }

  const password = await promptPasswordMasked("[sudo] password for authorized command: ");
  return spawnPrivileged("sudo", ["-S", "-p", "", "bash", "-c", stripped], password + "\n", cwd, timeoutMs, maxLines, maxBytes, start, options.signal);
}

function spawnPrivileged(
  bin: string,
  args: string[],
  stdinPayload: string | undefined,
  cwd: string,
  timeoutMs: number,
  maxLines: number,
  maxBytes: number,
  start: number,
  signal?: AbortSignal
): Promise<BashExecutionResult> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd,
      env: process.env,
      stdio: [stdinPayload !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    });

    if (stdinPayload !== undefined && child.stdin) {
      child.stdin.write(stdinPayload);
      child.stdin.end();
    }

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({
        command: `${bin} ${args.join(" ")}`,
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
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);

    child.stdout?.on("data", (d: Buffer) => {
      if (stdout.length < 262_144) stdout += d.toString("utf8");
    });
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < 262_144) stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      stderr += err.message;
      finish(1);
    });
    child.on("close", finish);
  });
}
