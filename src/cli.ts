#!/usr/bin/env -S node --no-warnings
import { render } from "ink";
import React from "react";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { AgentRuntime, ApprovalChoice } from "./agent/runtime.js";
import {
  loadConfig,
  loadCredentials,
  saveConfig,
  saveCredentialsFile,
  saveKeyringSecret,
} from "./config/index.js";
import { MemoryStore } from "./memory/store.js";
import { discoverSystemProfile } from "./profiler/system.js";
import { CloudflareProvider, QuotaExhaustedError } from "./provider/cloudflare.js";
import { UsageTracker } from "./provider/usage.js";
import { loadPermissionPolicy, savePermissionPolicy } from "./security/policy.js";
import {
  clearRuntimeState,
  readRuntimeState,
  stopActiveRuntime,
  writeRuntimeState,
} from "./sessions/runtimeState.js";
import { loadAllSkills } from "./skills/loader.js";
import { App, buildFeedFromSession } from "./tui/App.js";
import { formatTraceSummary } from "./agent/trace.js";

const useColor = !process.env.NO_COLOR && process.env.TERM !== "dumb" && Boolean(process.stdout.isTTY);
const ANSI = {
  reset: useColor ? "\x1b[0m" : "",
  bold: useColor ? "\x1b[1m" : "",
  dim: useColor ? "\x1b[2m" : "",
  cyan: useColor ? "\x1b[36m" : "",
  violet: useColor ? "\x1b[35m" : "",
  green: useColor ? "\x1b[32m" : "",
  yellow: useColor ? "\x1b[33m" : "",
  red: useColor ? "\x1b[31m" : "",
};

function printHelp(): void {
  console.log(`${ANSI.bold}${ANSI.violet}Abash${ANSI.reset} ${ANSI.dim}v0.3.0${ANSI.reset}  ${ANSI.cyan}One tool. Infinite possibilities.${ANSI.reset}

${ANSI.bold}Usage:${ANSI.reset}
  abash [command] [options]
  abash -p "<prompt>"         Run a single task in headless mode

${ANSI.bold}Interactive & Lifecycle:${ANSI.reset}
  abash                       Launch the interactive terminal UI
  abash start [--force]       Start or resume the latest session
  abash stop                  Gracefully stop an active Abash session
  abash status                Show runtime state, OS profile, and quota
  abash resume [id]           Resume a specific or latest session

${ANSI.bold}Management:${ANSI.reset}
  abash sessions [subcommand] List, search, rename, fork, delete, export
  abash memory [subcommand]   List, search, delete, or export memories
  abash permissions [reset]   Inspect or reset capability policy
  abash settings [theme <t>]  Inspect settings or set theme
  abash skills                List built-in and user skills

${ANSI.bold}Provider & Diagnostics:${ANSI.reset}
  abash auth                  Configure Cloudflare Account ID & API Token
  abash models                List available Cloudflare Workers AI models
  abash doctor                Check OS, credentials, and API connectivity

${ANSI.bold}Themes:${ANSI.reset}
  dark, tokyonight, catppuccin, light, cyberpunk, monochrome, native

${ANSI.bold}Examples:${ANSI.reset}
  abash                       Start interactive TUI
  abash -p "Check free RAM"   One-shot headless execution
  abash settings theme dark   Switch TUI color theme`);
}

async function runDoctor(): Promise<void> {
  const config = loadConfig();
  const creds = loadCredentials();
  const tracker = new UsageTracker();
  const usage = tracker.getUsage();
  const profile = discoverSystemProfile();

  console.log(`${ANSI.bold}ABash Doctor${ANSI.reset}`);
  console.log(`- Node.js: ${process.version}`);
  console.log(`- OS: ${profile.distro} ${profile.distroVersion} (${profile.desktopEnvironment} / ${profile.displayServer})`);
  console.log(`- Credentials source: ${creds.source}`);
  console.log(`- Account ID: ${creds.accountId ? creds.accountId.slice(0, 6) + "..." : "missing"}`);
  console.log(`- API Token: ${creds.apiToken ? "present" : "missing"}`);
  console.log(`- Active tier: ${config.models.activeTier} (${config.models[config.models.activeTier]})`);
  console.log(
    `- Daily Neurons (${usage.utcDate} UTC): ~${usage.estimatedNeurons} / ${config.limits.dailyNeuronLimit}`
  );

  if (!creds.accountId || !creds.apiToken) {
    console.log(
      `\n${ANSI.yellow}Run \`abash auth\` or set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.${ANSI.reset}`
    );
    return;
  }

  try {
    const provider = new CloudflareProvider(creds, tracker, config.limits.dailyNeuronLimit);
    const models = await provider.listModels();
    console.log(`${ANSI.green}- Cloudflare API: reachable (${models.length} text models listed)${ANSI.reset}`);
  } catch (err) {
    console.log(`${ANSI.red}- Cloudflare API check failed: ${(err as Error).message}${ANSI.reset}`);
  }
}

async function runStatus(): Promise<void> {
  const rt = readRuntimeState();
  const config = loadConfig();
  const tracker = new UsageTracker();
  const usage = tracker.getUsage();
  const profile = discoverSystemProfile();
  const memory = new MemoryStore();
  const sessions = memory.listSessions(100);
  const mems = memory.listMemories(undefined, 1000);
  memory.close();

  console.log(`${ANSI.bold}ABash Status${ANSI.reset}`);
  console.log(
    rt
      ? `${ANSI.green}- Runtime: running (PID ${rt.pid}, session ${rt.sessionId}, cwd ${rt.cwd})${ANSI.reset}`
      : `${ANSI.dim}- Runtime: stopped${ANSI.reset}`
  );
  console.log(`- OS: ${profile.distro} ${profile.distroVersion} (${profile.arch})`);
  console.log(`- Model: ${config.models.activeTier} (${config.models[config.models.activeTier]})`);
  console.log(`- Quota (${usage.utcDate} UTC): ~${usage.estimatedNeurons}/${config.limits.dailyNeuronLimit} Neurons`);
  console.log(`- Local DB: ${sessions.length} sessions, ${mems.length} memories`);
}

async function runAuth(): Promise<void> {
  const rl = readline.createInterface({ input, output });
  try {
    const accountId = (await rl.question("Cloudflare Account ID: ")).trim();
    const apiToken = (await rl.question("Cloudflare API Token: ")).trim();
    if (!accountId || !apiToken) {
      console.log(`${ANSI.red}Both Account ID and API Token are required.${ANSI.reset}`);
      return;
    }

    const storedInKeyring =
      saveKeyringSecret("cloudflare_account_id", accountId) &&
      saveKeyringSecret("cloudflare_api_token", apiToken);

    if (storedInKeyring) {
      console.log(`${ANSI.green}Credentials saved to gnome-keyring (service=abash).${ANSI.reset}`);
    } else {
      const credPath = saveCredentialsFile(accountId, apiToken);
      console.log(`${ANSI.yellow}Keyring unavailable; saved with 0600 permissions to ${credPath}.${ANSI.reset}`);
    }
  } finally {
    rl.close();
  }
}

async function runModels(): Promise<void> {
  const config = loadConfig();
  const creds = loadCredentials();
  const tracker = new UsageTracker();
  const provider = new CloudflareProvider(creds, tracker, config.limits.dailyNeuronLimit);
  const models = await provider.listModels();
  for (const m of models) {
    console.log(`${m.name || m.id}`);
  }
}

async function runHeadlessPrompt(prompt: string, inspect = false): Promise<void> {
  const config = loadConfig();
  const creds = loadCredentials();
  const tracker = new UsageTracker();
  const provider = new CloudflareProvider(creds, tracker, config.limits.dailyNeuronLimit);
  const memory = new MemoryStore();
  const session = memory.createSession(prompt.slice(0, 50), process.cwd());
  const agent = new AgentRuntime(provider, config, undefined, memory, session.id);

  const rl = readline.createInterface({ input, output });
  let streamedAny = false;
  try {
    const res = await agent.runTurn(prompt, {
      onToken: (chunk) => {
        streamedAny = true;
        process.stdout.write(chunk);
      },
      onCommandPlanned: async (call, policy): Promise<ApprovalChoice> => {
        if (streamedAny) {
          process.stdout.write("\n");
          streamedAny = false;
        }
        console.log(`\n${ANSI.yellow}[bash]${ANSI.reset} ${ANSI.bold}${call.command}${ANSI.reset}`);
        if (policy.reasons.length > 0) {
          console.log(`${ANSI.dim}Flags: ${policy.reasons.join("; ")}${ANSI.reset}`);
        }
        if (!input.isTTY) {
          console.log(`${ANSI.red}Non-interactive mode: denied approval-required command.${ANSI.reset}`);
          return "deny";
        }
        const ans = (await rl.question("Allow? [y] once / [s] session / [a] always / [n] deny: "))
          .trim()
          .toLowerCase();
        if (ans === "s") return "session";
        if (ans === "a") return "always";
        if (ans === "y" || ans === "yes") return "once";
        return "deny";
      },
      onCommandResult: (_call, result) => {
        streamedAny = false;
        const c = result.exitCode === 0 ? ANSI.green : ANSI.red;
        console.log(`${c}exit=${result.exitCode ?? "null"} (${result.durationMs}ms)${ANSI.reset}`);
      },
      onStatus: (m) => console.log(`${ANSI.yellow}${m}${ANSI.reset}`),
    });
    if (streamedAny) {
      process.stdout.write("\n");
    } else if (res.finalResponse) {
      console.log(`\n${res.finalResponse}`);
    }
    if (inspect) {
      console.log(`\n${ANSI.dim}${formatTraceSummary(res.trace)}${ANSI.reset}`);
    }
  } catch (err) {
    if (err instanceof QuotaExhaustedError) {
      console.error(`${ANSI.red}${err.message}${ANSI.reset}`);
    } else {
      console.error(`${ANSI.red}Error: ${(err as Error).message}${ANSI.reset}`);
    }
    process.exitCode = 1;
  } finally {
    rl.close();
    memory.close();
  }
}

async function runTui(resumeSessionId?: string, force = false): Promise<void> {
  const existing = readRuntimeState();
  if (existing && !force) {
    console.log(
      `${ANSI.yellow}ABash is already running (PID ${existing.pid}, session ${existing.sessionId}).${ANSI.reset}`
    );
    console.log(`${ANSI.dim}Run \`abash stop\` first or \`abash start --force\`.${ANSI.reset}`);
    return;
  }

  const config = loadConfig();
  const creds = loadCredentials();
  const tracker = new UsageTracker();
  const provider = new CloudflareProvider(creds, tracker, config.limits.dailyNeuronLimit);
  const memory = new MemoryStore();
  const profile = discoverSystemProfile();

  let session = resumeSessionId ? memory.getSession(resumeSessionId) : null;
  if (!session && resumeSessionId === "latest") {
    session = memory.listSessions(1)[0] ?? null;
  }
  if (!session) {
    session = memory.createSession(`Session ${new Date().toISOString().slice(0, 16)}`, process.cwd());
  }

  const agent = new AgentRuntime(provider, config, undefined, memory, session.id);
  const priorMsgs = memory.getSessionMessages(session.id, 60);
  if (priorMsgs.length > 0) {
    agent.loadHistory(priorMsgs);
  }
  const initialFeed = buildFeedFromSession(memory, session.id);

  writeRuntimeState(session.id);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearRuntimeState();
    memory.close();
  };
  process.on("exit", cleanup);
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });
  process.on("SIGHUP", () => {
    cleanup();
    process.exit(0);
  });

  const instance = render(
    React.createElement(App, {
      agent,
      config,
      tracker,
      memory,
      sessionId: session.id,
      osLabel: `${profile.distro} ${profile.distroVersion}`,
      desktopEnv: `${profile.desktopEnvironment} / ${profile.displayServer}`,
      credsMissing: !creds.accountId || !creds.apiToken,
      credsSummary:
        creds.source !== "none"
          ? `${creds.source} (${creds.accountId.slice(0, 6)}... / ****)`
          : "missing",
      initialFeed,
    })
  );

  await instance.waitUntilExit();
  cleanup();
}

function handleSessionsCli(args: string[]): void {
  const memory = new MemoryStore();
  const sub = args[0];
  try {
    if (!sub || sub === "list") {
      const list = memory.listSessions(25);
      for (const s of list) {
        console.log(`${s.id}  ${s.status.padEnd(11)}  ${s.updatedAt.slice(0, 16)}  ${s.title}`);
      }
      return;
    }
    if (sub === "search" && args[1]) {
      for (const s of memory.searchSessions(args.slice(1).join(" "))) {
        console.log(`${s.id}  ${s.title}  (${s.updatedAt.slice(0, 16)})`);
      }
      return;
    }
    if (sub === "rename" && args[1] && args[2]) {
      const ok = memory.updateSession(args[1], { title: args.slice(2).join(" ") });
      console.log(ok ? "Renamed." : "Session not found.");
      return;
    }
    if (sub === "fork" && args[1]) {
      const f = memory.forkSession(args[1]);
      console.log(f ? `Forked to ${f.id}` : "Session not found.");
      return;
    }
    if (sub === "delete" && args[1]) {
      console.log(memory.deleteSession(args[1]) ? "Deleted." : "Session not found.");
      return;
    }
    if (sub === "export" && args[1]) {
      const s = memory.getSession(args[1]);
      const msgs = memory.getSessionMessages(args[1], 1000);
      console.log(JSON.stringify({ session: s, messages: msgs }, null, 2));
      return;
    }
    console.log("Usage: abash sessions [list | search <q> | rename <id> <title> | fork <id> | delete <id> | export <id>]");
  } finally {
    memory.close();
  }
}

function handleMemoryCli(args: string[]): void {
  const memory = new MemoryStore();
  const sub = args[0];
  try {
    if (!sub || sub === "list") {
      for (const m of memory.listMemories(undefined, 30)) {
        console.log(`${m.id.slice(0, 8)}  [${m.layer}]  ${m.content}`);
      }
      return;
    }
    if (sub === "search" && args[1]) {
      for (const m of memory.retrieveMemories(args.slice(1).join(" "), { limit: 10 })) {
        console.log(`${m.id.slice(0, 8)}  (${m.score.toFixed(2)}) [${m.layer}]  ${m.content}`);
      }
      return;
    }
    if (sub === "delete" && args[1]) {
      const match = memory.listMemories(undefined, 500).find((m) => m.id.startsWith(args[1]));
      console.log(match && memory.deleteMemory(match.id) ? "Deleted." : "Memory not found.");
      return;
    }
    if (sub === "export") {
      console.log(JSON.stringify(memory.exportMemories(), null, 2));
      return;
    }
    console.log("Usage: abash memory [list | search <q> | delete <id> | export]");
  } finally {
    memory.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd) {
    await runTui();
    return;
  }
  if (cmd === "start") {
    await runTui("latest", args.includes("--force"));
    return;
  }
  if (cmd === "stop") {
    const res = await stopActiveRuntime();
    console.log(res.message);
    return;
  }
  if (cmd === "status") {
    await runStatus();
    return;
  }
  if (cmd === "resume") {
    await runTui(args[1] && args[1] !== "--force" ? args[1] : "latest", args.includes("--force"));
    return;
  }
  if (cmd === "sessions") {
    handleSessionsCli(args.slice(1));
    return;
  }
  if (cmd === "memory") {
    handleMemoryCli(args.slice(1));
    return;
  }
  if (cmd === "permissions") {
    if (args[1] === "reset") {
      const def = loadPermissionPolicy();
      savePermissionPolicy(def);
      console.log("Permissions loaded/verified.");
    } else {
      console.log(JSON.stringify(loadPermissionPolicy(), null, 2));
    }
    return;
  }
  if (cmd === "settings") {
    const cfg = loadConfig();
    const validThemes = [
      "dark",
      "light",
      "cyberpunk",
      "monochrome",
      "native",
      "tokyonight",
      "catppuccin",
    ] as const;
    if (args[1] === "theme" && validThemes.includes(args[2] as (typeof validThemes)[number])) {
      cfg.theme = args[2] as (typeof validThemes)[number];
      saveConfig(cfg);
      console.log(`Theme set to ${args[2]}.`);
    } else {
      console.log(JSON.stringify(cfg, null, 2));
    }
    return;
  }
  if (cmd === "skills") {
    for (const s of loadAllSkills()) {
      console.log(`${s.name.padEnd(24)} (${s.source})  ${s.description}`);
    }
    return;
  }
  if (cmd === "doctor") {
    await runDoctor();
    return;
  }
  if (cmd === "auth") {
    await runAuth();
    return;
  }
  if (cmd === "models") {
    await runModels();
    return;
  }
  if (cmd === "-p" && args[1]) {
    const inspect = args.includes("--inspect");
    const promptParts = args.slice(1).filter((a) => a !== "--inspect");
    await runHeadlessPrompt(promptParts.join(" "), inspect);
    return;
  }
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    printHelp();
    return;
  }

  // Treat unknown bare text as a one-shot prompt for smooth CLI usage
  await runHeadlessPrompt(args.join(" "));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
