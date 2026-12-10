import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDir, getConfigDir } from "../config/index.js";
import { analyzeBashCommand, ParsedBashAst } from "./parser.js";

export type PermissionMode = "always" | "ask" | "session" | "deny";

export type CapabilityCategory =
  | "readOnly"
  | "fileCreate"
  | "fileModify"
  | "fileDelete"
  | "network"
  | "packageInstall"
  | "processManage"
  | "systemConfig"
  | "serviceManage"
  | "privileged"
  | "sensitiveFiles";

export interface DirectoryRule {
  path: string;
  mode: PermissionMode;
}

export interface PermissionPolicy {
  categories: Record<CapabilityCategory, PermissionMode>;
  directoryRules: DirectoryRule[];
  sensitivePathPatterns: string[];
}

export interface PolicyEvaluation {
  decision: "allow" | "ask" | "deny";
  categories: CapabilityCategory[];
  destructive: boolean;
  privileged: boolean;
  bypassRisk: boolean;
  reasons: string[];
  resolvedPaths: string[];
}

export const DEFAULT_PERMISSION_POLICY: PermissionPolicy = {
  categories: {
    readOnly: "always",
    fileCreate: "ask",
    fileModify: "ask",
    fileDelete: "ask",
    network: "ask",
    packageInstall: "ask",
    processManage: "ask",
    systemConfig: "ask",
    serviceManage: "ask",
    privileged: "ask",
    sensitiveFiles: "deny",
  },
  directoryRules: [],
  sensitivePathPatterns: [
    "/etc/shadow",
    "/etc/gshadow",
    "/etc/sudoers",
    "~/.ssh",
    "~/.gnupg",
    "~/.config/abash/credentials.json",
  ],
};

const READ_ONLY_CMDS = new Set([
  "ls", "ll", "la", "cat", "head", "tail", "less", "more", "wc", "stat", "file",
  "find", "locate", "which", "whereis", "type", "pwd", "whoami", "id", "uname",
  "hostname", "uptime", "free", "df", "du", "lsblk", "lscpu", "lspci", "lsusb",
  "ps", "top", "htop", "pgrep", "ss", "ip", "ifconfig", "nmcli", "pactl", "wpctl",
  "aplay", "arecord", "bluetoothctl", "grep", "rg", "awk", "sed", "sort", "uniq",
  "cut", "tr", "echo", "printf", "date", "cal", "env", "printenv", "tree", "realpath",
  "readlink", "basename", "dirname", "md5sum", "sha256sum", "journalctl", "dmesg",
  "git", "gsettings", "dconf", "xdg-user-dir", "dpkg", "apt-cache", "flatpak", "snap",
]);

const NETWORK_CMDS = new Set(["curl", "wget", "ssh", "scp", "rsync", "nc", "ncat", "ping", "dig", "nslookup", "aria2c"]);
const PKG_CMDS = new Set(["apt", "apt-get", "dpkg", "snap", "flatpak", "pip", "pip3", "npm", "pnpm", "yarn"]);
const PROC_CMDS = new Set(["kill", "pkill", "killall", "renice", "nice"]);
const SERVICE_CMDS = new Set(["systemctl", "service", "journalctl"]);
const DELETE_CMDS = new Set(["rm", "rmdir", "unlink", "shred"]);
const DESTRUCTIVE_CMDS = new Set(["rm", "shred", "dd", "mkfs", "mkfs.ext4", "wipefs", "fdisk", "parted", "gdisk"]);

export function loadPermissionPolicy(): PermissionPolicy {
  const filePath = path.join(getConfigDir(), "permissions.json");
  if (!fs.existsSync(filePath)) {
    return structuredClone(DEFAULT_PERMISSION_POLICY);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<PermissionPolicy>;
    return {
      categories: { ...DEFAULT_PERMISSION_POLICY.categories, ...(raw.categories ?? {}) },
      directoryRules: raw.directoryRules ?? [],
      sensitivePathPatterns: raw.sensitivePathPatterns ?? DEFAULT_PERMISSION_POLICY.sensitivePathPatterns,
    };
  } catch {
    return structuredClone(DEFAULT_PERMISSION_POLICY);
  }
}

export function savePermissionPolicy(policy: PermissionPolicy): void {
  const dir = getConfigDir();
  ensureDir(dir);
  fs.writeFileSync(
    path.join(dir, "permissions.json"),
    JSON.stringify(policy, null, 2) + "\n",
    { mode: 0o600 }
  );
}

export function resolveSafePath(rawPath: string, cwd: string): string {
  const expanded = rawPath.startsWith("~/")
    ? path.join(os.homedir(), rawPath.slice(2))
    : rawPath === "~"
      ? os.homedir()
      : rawPath;
  const abs = path.isAbsolute(expanded) ? expanded : path.resolve(cwd, expanded);
  try {
    return fs.realpathSync(abs);
  } catch {
    const parent = path.dirname(abs);
    try {
      return path.join(fs.realpathSync(parent), path.basename(abs));
    } catch {
      return abs;
    }
  }
}

export class PermissionEngine {
  private sessionGrants = new Set<CapabilityCategory>();

  constructor(private policy: PermissionPolicy = loadPermissionPolicy()) {}

  public getPolicy(): PermissionPolicy {
    return this.policy;
  }

  public updatePolicy(next: PermissionPolicy): void {
    this.policy = next;
    savePermissionPolicy(next);
  }

  public grantForSession(categories: CapabilityCategory[]): void {
    for (const c of categories) {
      if (c !== "sensitiveFiles") {
        this.sessionGrants.add(c);
      }
    }
  }

  public evaluate(command: string, cwd: string = process.cwd()): PolicyEvaluation {
    const ast: ParsedBashAst = analyzeBashCommand(command);
    const categories = new Set<CapabilityCategory>();
    const reasons: string[] = [];
    const resolvedPaths = new Set<string>();
    let destructive = false;
    let privileged = false;
    let bypassRisk = false;

    if (ast.hasPipeToShell) {
      bypassRisk = true;
      categories.add("systemConfig");
      reasons.push("Pipeline into shell detected");
    }
    if (ast.hasDynamicConstruct) {
      bypassRisk = true;
      reasons.push("Dynamic shell construct (subshell, command substitution, or indirect execution)");
    }

    for (const seg of ast.segments) {
      const exe = seg.executable;
      const args = seg.args;

      if (exe === "sudo" || exe === "pkexec" || exe === "su" || exe === "doas") {
        privileged = true;
        categories.add("privileged");
        reasons.push(`Privileged command (${exe})`);
      }

      const effectiveExe = exe === "sudo" || exe === "pkexec" ? path.basename(args[0] || "") : exe;
      const effectiveArgs = exe === "sudo" || exe === "pkexec" ? args.slice(1) : args;

      if (seg.redirections.length > 0) {
        categories.add("fileCreate");
        categories.add("fileModify");
        reasons.push(`Shell redirection to ${seg.redirections.join(", ")}`);
        for (const r of seg.redirections) {
          resolvedPaths.add(resolveSafePath(r, cwd));
        }
      }

      if (DELETE_CMDS.has(effectiveExe)) {
        categories.add("fileDelete");
        if (effectiveArgs.some((a) => a.includes("r") && a.startsWith("-")) || DESTRUCTIVE_CMDS.has(effectiveExe)) {
          destructive = true;
          reasons.push(`Destructive command (${effectiveExe})`);
        }
      } else if (DESTRUCTIVE_CMDS.has(effectiveExe)) {
        destructive = true;
        categories.add("systemConfig");
        reasons.push(`Destructive disk/system command (${effectiveExe})`);
      } else if (effectiveExe === "touch" || effectiveExe === "mkdir" || effectiveExe === "cp") {
        categories.add("fileCreate");
      } else if (effectiveExe === "mv" || effectiveExe === "chmod" || effectiveExe === "chown" || effectiveExe === "ln") {
        categories.add("fileModify");
        if (effectiveArgs.some((a) => a === "-R" || a === "--recursive")) {
          destructive = true;
          reasons.push(`Recursive permission/ownership change (${effectiveExe} -R)`);
        }
      } else if (effectiveExe === "tee") {
        categories.add("fileModify");
      } else if (effectiveExe === "sed" && effectiveArgs.some((a) => a === "-i" || a.startsWith("-i"))) {
        categories.add("fileModify");
      } else if (NETWORK_CMDS.has(effectiveExe)) {
        categories.add("network");
      } else if (PKG_CMDS.has(effectiveExe)) {
        if (effectiveArgs.some((a) => ["install", "remove", "purge", "upgrade", "dist-upgrade", "autoremove"].includes(a))) {
          categories.add("packageInstall");
          reasons.push(`Package operation (${effectiveExe})`);
        } else {
          categories.add("readOnly");
        }
      } else if (PROC_CMDS.has(effectiveExe)) {
        categories.add("processManage");
      } else if (SERVICE_CMDS.has(effectiveExe)) {
        if (effectiveArgs.some((a) => ["start", "stop", "restart", "reload", "enable", "disable", "mask"].includes(a))) {
          categories.add("serviceManage");
          reasons.push(`Service state change (${effectiveExe})`);
        } else {
          categories.add("readOnly");
        }
      } else if (effectiveExe === "gsettings" && effectiveArgs[0] === "set") {
        categories.add("systemConfig");
      } else if (effectiveExe === "docker" && effectiveArgs.some((a) => ["rm", "rmi", "prune", "system"].includes(a))) {
        categories.add("fileDelete");
        reasons.push("Docker resource cleanup");
      } else if (effectiveExe === "find") {
        if (
          effectiveArgs.some((a) =>
            ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprintf"].includes(a)
          )
        ) {
          categories.add("fileDelete");
          bypassRisk = true;
          reasons.push("find with -exec/-delete mutating action");
        } else {
          categories.add("readOnly");
        }
      } else if (effectiveExe === "git") {
        const sub = effectiveArgs.find((a) => !a.startsWith("-")) ?? "";
        if (["push", "pull", "fetch", "clone"].includes(sub)) {
          categories.add("network");
        } else if (["reset", "clean", "rm", "checkout", "rebase", "merge", "commit", "cherry-pick"].includes(sub)) {
          categories.add("fileModify");
          if (effectiveArgs.includes("--hard") || sub === "clean") {
            destructive = true;
            reasons.push(`Destructive git operation (git ${sub})`);
          }
        } else {
          categories.add("readOnly");
        }
      } else if (READ_ONLY_CMDS.has(effectiveExe)) {
        categories.add("readOnly");
      } else if (effectiveExe) {
        categories.add("systemConfig");
        reasons.push(`Unclassified command (${effectiveExe})`);
      }

      for (const arg of effectiveArgs) {
        const val = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : arg;
        if (!val.startsWith("-") && (val.includes("/") || val.startsWith("~") || val === ".")) {
          resolvedPaths.add(resolveSafePath(val, cwd));
        }
      }
    }

    const sensitivePatterns = this.policy.sensitivePathPatterns.map((p) => resolveSafePath(p, cwd));
    for (const p of resolvedPaths) {
      if (sensitivePatterns.some((sp) => p === sp || p.startsWith(sp + "/"))) {
        categories.add("sensitiveFiles");
        reasons.push(`Touches sensitive path: ${p}`);
      }
    }

    const catList = Array.from(categories);
    if (catList.length === 0) catList.push("readOnly");

    let decision: "allow" | "ask" | "deny" = "allow";

    for (const cat of catList) {
      const mode = this.policy.categories[cat];
      if (mode === "deny") {
        return {
          decision: "deny",
          categories: catList,
          destructive,
          privileged,
          bypassRisk,
          reasons,
          resolvedPaths: Array.from(resolvedPaths),
        };
      }
      if (mode === "ask" && !this.sessionGrants.has(cat)) {
        decision = "ask";
      }
      if (mode === "session" && !this.sessionGrants.has(cat)) {
        decision = "ask";
      }
    }

    for (const p of resolvedPaths) {
      for (const rule of this.policy.directoryRules) {
        const rulePath = resolveSafePath(rule.path, cwd);
        if (p === rulePath || p.startsWith(rulePath + "/")) {
          if (rule.mode === "deny") {
            return {
              decision: "deny",
              categories: catList,
              destructive,
              privileged,
              bypassRisk,
              reasons: [...reasons, `Denied by directory rule: ${rulePath}`],
              resolvedPaths: Array.from(resolvedPaths),
            };
          }
          if (rule.mode === "ask") decision = "ask";
        }
      }
    }

    if (destructive || privileged || bypassRisk) {
      decision = "ask";
    }

    return {
      decision,
      categories: catList,
      destructive,
      privileged,
      bypassRisk,
      reasons,
      resolvedPaths: Array.from(resolvedPaths),
    };
  }
}

export function scrubSecrets(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]{12,}/gi, "$1[REDACTED]")
    .replace(/((?:TOKEN|KEY|SECRET|PASSWORD|PASSWD|PWD)\s*[:=]\s*['"]?)[^\s'"]{6,}/gi, "$1[REDACTED]")
    .replace(/\bgh[opsu]_[A-Za-z0-9]{20,}\b/g, "[REDACTED_GH_TOKEN]");
}
