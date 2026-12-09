import fs from "node:fs";
import path from "node:path";
import { ensureDir, getDataDir } from "../config/index.js";

export interface RuntimeStateFile {
  pid: number;
  sessionId: string;
  startedAt: string;
  cwd: string;
}

function getPidFilePath(): string {
  return path.join(getDataDir(), "runtime.json");
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function writeRuntimeState(sessionId: string): void {
  const dir = getDataDir();
  ensureDir(dir);
  const state: RuntimeStateFile = {
    pid: process.pid,
    sessionId,
    startedAt: new Date().toISOString(),
    cwd: process.cwd(),
  };
  fs.writeFileSync(getPidFilePath(), JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
}

export function readRuntimeState(): RuntimeStateFile | null {
  const p = getPidFilePath();
  if (!fs.existsSync(p)) return null;
  try {
    const state = JSON.parse(fs.readFileSync(p, "utf8")) as RuntimeStateFile;
    if (!isProcessAlive(state.pid)) {
      fs.unlinkSync(p);
      return null;
    }
    return state;
  } catch {
    return null;
  }
}

export function clearRuntimeState(): void {
  const p = getPidFilePath();
  if (fs.existsSync(p)) {
    try {
      const state = JSON.parse(fs.readFileSync(p, "utf8")) as RuntimeStateFile;
      if (state.pid === process.pid || !isProcessAlive(state.pid)) {
        fs.unlinkSync(p);
      }
    } catch {
      fs.unlinkSync(p);
    }
  }
}

export async function stopActiveRuntime(): Promise<{ stopped: boolean; pid?: number; message: string }> {
  const state = readRuntimeState();
  if (!state) {
    return { stopped: false, message: "No active ABash session is running." };
  }
  try {
    process.kill(state.pid, "SIGTERM");
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && isProcessAlive(state.pid)) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (isProcessAlive(state.pid)) {
      process.kill(state.pid, "SIGKILL");
    }
    const p = getPidFilePath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return {
      stopped: true,
      pid: state.pid,
      message: `Stopped ABash (PID ${state.pid}, session ${state.sessionId}).`,
    };
  } catch (err) {
    return {
      stopped: false,
      pid: state.pid,
      message: `Failed to stop PID ${state.pid}: ${(err as Error).message}`,
    };
  }
}
