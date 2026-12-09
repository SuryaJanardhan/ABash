import fs from "node:fs";
import path from "node:path";
import { getConfigDir } from "../config/index.js";

export interface SkillDefinition {
  name: string;
  description: string;
  source: "builtin" | "user";
  osRequirements: string[];
  requiredPermissions: string[];
  instructions: string;
  filePath?: string;
}

const BUILTIN_SKILLS: SkillDefinition[] = [
  {
    name: "linux-troubleshooting",
    description: "Diagnose failed systemd services, journal logs, and boot/runtime errors.",
    source: "builtin",
    osRequirements: ["systemctl", "journalctl"],
    requiredPermissions: ["readOnly"],
    instructions:
      "Check `systemctl --failed`, inspect `journalctl -p 3 -xb --no-pager -n 40`, and verify unit status with `systemctl status <unit>` before suggesting fixes.",
  },
  {
    name: "package-management",
    description: "Search, install, update, and clean up apt, flatpak, and snap packages.",
    source: "builtin",
    osRequirements: ["apt", "flatpak", "snap"],
    requiredPermissions: ["packageInstall", "privileged"],
    instructions:
      "Prefer `apt-cache search` / `flatpak search` first. Confirm package name and disk space (`df -h /`) before installing.",
  },
  {
    name: "disk-cleanup",
    description: "Find large files, clean apt/user caches, and reclaim disk space safely.",
    source: "builtin",
    osRequirements: ["df", "du"],
    requiredPermissions: ["readOnly", "fileDelete"],
    instructions:
      "Start with `df -h` and `du -h --max-depth=2 ~ | sort -hr | head -n 15`. Never delete files without listing exact targets and sizes first.",
  },
  {
    name: "file-organization",
    description: "Find, group, and move files across Downloads, Documents, and project folders.",
    source: "builtin",
    osRequirements: ["find", "mv"],
    requiredPermissions: ["readOnly", "fileModify"],
    instructions:
      "Use `find` with `-mtime` / `-iname` to locate candidates. If multiple matches exist, ask the user before moving.",
  },
  {
    name: "network-troubleshooting",
    description: "Diagnose Wi-Fi, DNS, routes, open ports, and NetworkManager connections.",
    source: "builtin",
    osRequirements: ["nmcli", "ip", "ss"],
    requiredPermissions: ["readOnly", "network"],
    instructions:
      "Inspect `nmcli general status`, `ip -brief addr`, `ip route`, and `ss -tulnp` concisely.",
  },
  {
    name: "audio-troubleshooting",
    description: "Diagnose PipeWire/PulseAudio sinks, Bluetooth headphones, and volume controls.",
    source: "builtin",
    osRequirements: ["pactl", "bluetoothctl"],
    requiredPermissions: ["readOnly", "serviceManage"],
    instructions:
      "Check `pactl list short sinks`, `wpctl status` (if present), and `bluetoothctl devices Connected`. Verify profile (A2DP vs HFP) for Bluetooth audio.",
  },
  {
    name: "system-monitoring",
    description: "Inspect CPU, RAM, swap, and top resource-consuming processes.",
    source: "builtin",
    osRequirements: ["ps", "free"],
    requiredPermissions: ["readOnly"],
    instructions:
      "Use `free -h` and `ps aux --sort=-%mem | head -n 12` or `--sort=-%cpu` for instant diagnostics.",
  },
  {
    name: "dev-env-management",
    description: "Manage Node, Python, Git, and Docker projects and clean unused Docker resources.",
    source: "builtin",
    osRequirements: ["git", "node", "python3"],
    requiredPermissions: ["readOnly", "fileCreate"],
    instructions:
      "Verify project directory and runtime versions before scaffolding. For Docker cleanup, inspect `docker system df` before pruning.",
  },
  {
    name: "desktop-customization",
    description: "Inspect and adjust elementary OS Pantheon / X11 desktop settings via gsettings.",
    source: "builtin",
    osRequirements: ["gsettings"],
    requiredPermissions: ["readOnly", "systemConfig"],
    instructions:
      "Read current schema value with `gsettings get` before calling `gsettings set`.",
  },
  {
    name: "backup-recovery",
    description: "Back up and restore dotfiles or application configurations safely.",
    source: "builtin",
    osRequirements: ["tar", "cp"],
    requiredPermissions: ["fileCreate", "fileModify"],
    instructions:
      "Always create a timestamped backup copy before overwriting an existing configuration file.",
  },
];

export function loadAllSkills(): SkillDefinition[] {
  const skills = [...BUILTIN_SKILLS];
  const userSkillsDir = path.join(getConfigDir(), "skills");
  if (!fs.existsSync(userSkillsDir)) return skills;

  for (const entry of fs.readdirSync(userSkillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(userSkillsDir, entry.name, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;
    const parsed = parseSkillMarkdown(fs.readFileSync(skillFile, "utf8"), entry.name, skillFile);
    if (parsed) skills.push(parsed);
  }
  return skills;
}

export function parseSkillMarkdown(
  raw: string,
  fallbackName: string,
  filePath?: string
): SkillDefinition | null {
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!fmMatch) {
    return {
      name: fallbackName,
      description: "User-defined skill",
      source: "user",
      osRequirements: [],
      requiredPermissions: ["ask"],
      instructions: raw.trim(),
      filePath,
    };
  }

  const frontmatter = fmMatch[1];
  const body = fmMatch[2].trim();
  const getField = (key: string) => {
    const m = frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
    return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
  };

  const name = getField("name") || fallbackName;
  const description = getField("description") || "User-defined skill";
  const osReq = getField("os_requirements")
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const perms = getField("required_permissions")
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    name,
    description,
    source: "user",
    osRequirements: osReq,
    requiredPermissions: perms,
    instructions: body,
    filePath,
  };
}

export function selectRelevantSkills(query: string, skills: SkillDefinition[], max = 2): SkillDefinition[] {
  const qWords = new Set(
    query
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
  if (qWords.size === 0) return [];

  const scored = skills
    .map((s) => {
      const text = `${s.name} ${s.description}`.toLowerCase();
      let hits = 0;
      for (const w of qWords) {
        if (text.includes(w)) hits++;
      }
      return { skill: s, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  return scored.slice(0, max).map((x) => x.skill);
}
