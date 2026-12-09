#!/usr/bin/env node
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { AgentRuntime } from "./agent/runtime.js";
import {
  loadConfig,
  loadCredentials,
  saveConfig,
  saveCredentialsFile,
  saveKeyringSecret,
} from "./config/index.js";
import { CloudflareProvider, QuotaExhaustedError } from "./provider/cloudflare.js";
import { UsageTracker } from "./provider/usage.js";

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
};

function printBanner(model: string, usageText: string): void {
  console.log(`${ANSI.bold}${ANSI.cyan}ABash v0.1.0${ANSI.reset} ${ANSI.dim}(Phase 2: Bash-only agent)${ANSI.reset}`);
  console.log(`${ANSI.dim}Model: ${model} | Daily budget: ${usageText}${ANSI.reset}`);
  console.log(`${ANSI.dim}Commands: /help, /model <fast|reasoning|id>, /usage, /clear, /exit${ANSI.reset}\n`);
}

async function runDoctor(): Promise<void> {
  const config = loadConfig();
  const creds = loadCredentials();
  const tracker = new UsageTracker();
  const usage = tracker.getUsage();

  console.log(`${ANSI.bold}ABash Doctor${ANSI.reset}`);
  console.log(`- Node.js: ${process.version}`);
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

async function runInteractiveOrSingle(oneShotPrompt?: string): Promise<void> {
  const config = loadConfig();
  const creds = loadCredentials();
  const tracker = new UsageTracker();
  const provider = new CloudflareProvider(creds, tracker, config.limits.dailyNeuronLimit);
  const agent = new AgentRuntime(provider, config);

  let sessionAllowAll = false;
  const rl = readline.createInterface({ input, output });

  const confirmCommand = async (cmd: string, reason?: string): Promise<boolean> => {
    if (sessionAllowAll) return true;
    console.log(`\n${ANSI.yellow}[bash]${ANSI.reset} ${ANSI.bold}${cmd}${ANSI.reset}`);
    if (reason) console.log(`${ANSI.dim}Reason: ${reason}${ANSI.reset}`);
    const ans = (await rl.question("Run command? [y]es / [n]o / [a]llow session: ")).trim().toLowerCase();
    if (ans === "a" || ans === "all" || ans === "always") {
      sessionAllowAll = true;
      return true;
    }
    return ans === "y" || ans === "yes";
  };

  const executePrompt = async (prompt: string) => {
    const ac = new AbortController();
    const onSigint = () => ac.abort();
    process.once("SIGINT", onSigint);

    let streamedAny = false;
    try {
      const res = await agent.runTurn(
        prompt,
        {
          onToken: (chunk) => {
            if (!streamedAny) {
              process.stdout.write("\n");
              streamedAny = true;
            }
            process.stdout.write(chunk);
          },
          onCommandPlanned: (call) => confirmCommand(call.command, call.reason),
          onCommandResult: (_call, result) => {
            const color = result.exitCode === 0 ? ANSI.green : ANSI.red;
            console.log(
              `${color}exit=${result.exitCode ?? "null"} (${result.durationMs}ms)${ANSI.reset}`
            );
            if (result.truncatedStdout.trim()) {
              console.log(`${ANSI.dim}${result.truncatedStdout.trimEnd()}${ANSI.reset}`);
            }
            if (result.truncatedStderr.trim()) {
              console.log(`${ANSI.red}${result.truncatedStderr.trimEnd()}${ANSI.reset}`);
            }
          },
          onStatus: (msg) => console.log(`${ANSI.yellow}${msg}${ANSI.reset}`),
        },
        ac.signal
      );

      if (streamedAny) {
        process.stdout.write("\n\n");
      } else if (res.finalResponse) {
        console.log(`\n${res.finalResponse}\n`);
      }
    } catch (err) {
      if (err instanceof QuotaExhaustedError) {
        console.error(`\n${ANSI.red}${err.message}${ANSI.reset}\n`);
      } else if ((err as Error).name === "AbortError") {
        console.log(`\n${ANSI.yellow}Request cancelled.${ANSI.reset}\n`);
      } else {
        console.error(`\n${ANSI.red}Error: ${(err as Error).message}${ANSI.reset}\n`);
      }
    } finally {
      process.removeListener("SIGINT", onSigint);
    }
  };

  try {
    if (oneShotPrompt) {
      await executePrompt(oneShotPrompt);
      return;
    }

    const u = tracker.getUsage();
    printBanner(
      config.models[config.models.activeTier],
      `~${u.estimatedNeurons}/${config.limits.dailyNeuronLimit} Neurons`
    );

    while (true) {
      let line: string;
      try {
        line = await rl.question(`${ANSI.cyan}abash>${ANSI.reset} `);
      } catch {
        break;
      }

      const trimmed = line.trim();
      if (!trimmed) continue;

      if (trimmed === "/exit" || trimmed === "/quit") break;
      if (trimmed === "/help") {
        console.log("Slash commands: /help, /clear, /usage, /model <fast|reasoning|model-id>, /exit");
        continue;
      }
      if (trimmed === "/clear") {
        agent.reset();
        console.log(`${ANSI.dim}Conversation reset.${ANSI.reset}`);
        continue;
      }
      if (trimmed === "/usage") {
        const cur = tracker.getUsage();
        console.log(
          `UTC ${cur.utcDate}: requests=${cur.requests}, prompt_tokens=${cur.promptTokens}, completion_tokens=${cur.completionTokens}, est_neurons=${cur.estimatedNeurons}/${config.limits.dailyNeuronLimit}`
        );
        continue;
      }
      if (trimmed.startsWith("/model")) {
        const arg = trimmed.slice(6).trim();
        if (arg === "fast" || arg === "reasoning") {
          config.models.activeTier = arg;
          saveConfig(config);
          console.log(`Active model tier: ${arg} (${config.models[arg]})`);
        } else if (arg) {
          config.models[config.models.activeTier] = arg;
          saveConfig(config);
          console.log(`Updated ${config.models.activeTier} model to ${arg}`);
        } else {
          console.log(
            `Active: ${config.models.activeTier} (${config.models[config.models.activeTier]}), fast=${config.models.fast}, reasoning=${config.models.reasoning}`
          );
        }
        continue;
      }

      await executePrompt(trimmed);
    }
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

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
    await runInteractiveOrSingle(args.slice(1).join(" "));
    return;
  }
  if (cmd === "--help" || cmd === "-h") {
    console.log("Usage: abash [doctor | auth | models | -p \"<prompt>\"]");
    return;
  }

  await runInteractiveOrSingle();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
