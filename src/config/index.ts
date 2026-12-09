import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AbashConfig, CloudflareCredentials, DEFAULT_CONFIG } from "./types.js";

export function getConfigDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  return path.join(xdg || path.join(os.homedir(), ".config"), "abash");
}

export function getDataDir(): string {
  const xdg = process.env.XDG_DATA_HOME;
  return path.join(xdg || path.join(os.homedir(), ".local", "share"), "abash");
}

export function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
}

export function loadConfig(): AbashConfig {
  const configPath = path.join(getConfigDir(), "config.json");
  if (!fs.existsSync(configPath)) {
    return structuredClone(DEFAULT_CONFIG);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf8")) as Partial<AbashConfig>;
    return {
      ...DEFAULT_CONFIG,
      ...raw,
      models: { ...DEFAULT_CONFIG.models, ...(raw.models ?? {}) },
      limits: { ...DEFAULT_CONFIG.limits, ...(raw.limits ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

export function saveConfig(config: AbashConfig): void {
  const dir = getConfigDir();
  ensureDir(dir);
  const configPath = path.join(dir, "config.json");
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
}

function readKeyringSecret(key: string): string | null {
  try {
    const out = execFileSync("secret-tool", ["lookup", "service", "abash", "key", key], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function saveKeyringSecret(key: string, value: string): boolean {
  try {
    execFileSync(
      "secret-tool",
      ["store", "--label", `ABash ${key}`, "service", "abash", "key", key],
      {
        input: value,
        encoding: "utf8",
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 3000,
      }
    );
    return true;
  } catch {
    return false;
  }
}

export function loadCredentials(): CloudflareCredentials {
  const envAccount = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const envToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (envAccount && envToken) {
    return { accountId: envAccount, apiToken: envToken, source: "env" };
  }

  const krAccount = readKeyringSecret("cloudflare_account_id");
  const krToken = readKeyringSecret("cloudflare_api_token");
  if (krAccount && krToken) {
    return { accountId: krAccount, apiToken: krToken, source: "keyring" };
  }

  const credPath = path.join(getConfigDir(), "credentials.json");
  if (fs.existsSync(credPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(credPath, "utf8")) as {
        accountId?: string;
        apiToken?: string;
      };
      if (data.accountId && data.apiToken) {
        return {
          accountId: data.accountId.trim(),
          apiToken: data.apiToken.trim(),
          source: "file",
        };
      }
    } catch {
      // Ignore malformed credentials file
    }
  }

  return { accountId: envAccount ?? "", apiToken: envToken ?? "", source: "none" };
}

export function saveCredentialsFile(accountId: string, apiToken: string): string {
  const dir = getConfigDir();
  ensureDir(dir);
  const credPath = path.join(dir, "credentials.json");
  fs.writeFileSync(
    credPath,
    JSON.stringify({ accountId: accountId.trim(), apiToken: apiToken.trim() }, null, 2) + "\n",
    { mode: 0o600 }
  );
  return credPath;
}
