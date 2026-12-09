import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDir, getDataDir } from "../config/index.js";

export interface SystemProfile {
  discoveredAt: string;
  distro: string;
  distroVersion: string;
  kernel: string;
  arch: string;
  desktopEnvironment: string;
  displayServer: string;
  shell: string;
  cpuModel: string;
  cpuCores: number;
  ramTotalGb: number;
  packageManagers: string[];
  devRuntimes: string[];
  audioStack: string[];
  networkTools: string[];
  userDirs: {
    home: string;
    desktop: string;
    documents: string;
    downloads: string;
  };
}

function cmdExists(bin: string): boolean {
  try {
    execFileSync("which", [bin], { stdio: "ignore", timeout: 1000 });
    return true;
  } catch {
    return false;
  }
}

function safeExec(bin: string, args: string[]): string {
  try {
    return execFileSync(bin, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    }).trim();
  } catch {
    return "";
  }
}

export function discoverSystemProfile(forceRefresh = false): SystemProfile {
  const cachePath = path.join(getDataDir(), "system_profile.json");
  if (!forceRefresh && fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf8")) as SystemProfile;
      const ageMs = Date.now() - new Date(cached.discoveredAt).getTime();
      if (ageMs < 24 * 60 * 60 * 1000) {
        return cached;
      }
    } catch {
      // Re-discover on corrupt cache
    }
  }

  let distro: string = os.platform();
  let distroVersion: string = os.release();
  if (fs.existsSync("/etc/os-release")) {
    const osRel = fs.readFileSync("/etc/os-release", "utf8");
    const nameMatch = osRel.match(/^NAME="?([^"\n]+)"?/m);
    const verMatch = osRel.match(/^VERSION_ID="?([^"\n]+)"?/m);
    if (nameMatch) distro = nameMatch[1];
    if (verMatch) distroVersion = verMatch[1];
  }

  const pkgManagers = ["apt", "flatpak", "snap", "dpkg", "pip3", "npm"].filter(cmdExists);
  const devRuntimes = ["python3", "node", "npm", "git", "docker", "rustc", "go"].filter(cmdExists);
  const audioStack = ["wpctl", "pactl", "pipewire", "pulseaudio", "bluetoothctl", "amixer"].filter(cmdExists);
  const networkTools = ["nmcli", "ip", "ss", "iw", "curl"].filter(cmdExists);

  const home = os.homedir();
  const xdgDir = (name: string, fallback: string) => {
    const out = safeExec("xdg-user-dir", [name]);
    return out || path.join(home, fallback);
  };

  const cpus = os.cpus();
  const profile: SystemProfile = {
    discoveredAt: new Date().toISOString(),
    distro,
    distroVersion,
    kernel: os.release(),
    arch: os.arch(),
    desktopEnvironment: process.env.XDG_CURRENT_DESKTOP || "unknown",
    displayServer: process.env.XDG_SESSION_TYPE || "unknown",
    shell: process.env.SHELL || "/bin/bash",
    cpuModel: cpus[0]?.model || "unknown",
    cpuCores: cpus.length,
    ramTotalGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    packageManagers: pkgManagers,
    devRuntimes,
    audioStack,
    networkTools,
    userDirs: {
      home,
      desktop: xdgDir("DESKTOP", "Desktop"),
      documents: xdgDir("DOCUMENTS", "Documents"),
      downloads: xdgDir("DOWNLOAD", "Downloads"),
    },
  };

  ensureDir(getDataDir());
  fs.writeFileSync(cachePath, JSON.stringify(profile, null, 2) + "\n", { mode: 0o600 });
  return profile;
}

/**
 * Selectively injects only the OS profile slices relevant to the user's request
 * to keep Cloudflare Neuron consumption minimal.
 */
export function selectRelevantProfileContext(query: string, profile: SystemProfile): string {
  const q = query.toLowerCase();
  const lines = [
    `OS: ${profile.distro} ${profile.distroVersion} (${profile.arch}, kernel ${profile.kernel})`,
    `User: ${os.userInfo().username}, home=${profile.userDirs.home}, cwd=${process.cwd()}`,
  ];

  if (/audio|sound|headphone|bluetooth|mic|speaker|volume|alsa|pulse|pipewire/.test(q)) {
    lines.push(`Audio/BT tools: ${profile.audioStack.join(", ") || "none"}`);
  }
  if (/desktop|theme|wallpaper|display|screen|monitor|window|panel|settings|gsettings/.test(q)) {
    lines.push(`Desktop: ${profile.desktopEnvironment} on ${profile.displayServer}`);
  }
  if (/install|remove|update|upgrade|package|app|apt|flatpak|snap/.test(q)) {
    lines.push(`Package managers: ${profile.packageManagers.join(", ")}`);
  }
  if (/net|wifi|ip|dns|port|ssh|vpn|ping|route|internet/.test(q)) {
    lines.push(`Network tools: ${profile.networkTools.join(", ")}`);
  }
  if (/download|document|desktop|pdf|file|folder|organize|project/.test(q)) {
    lines.push(
      `User dirs: Downloads=${profile.userDirs.downloads}, Documents=${profile.userDirs.documents}`
    );
  }
  if (/dev|node|python|git|docker|code|project|build/.test(q)) {
    lines.push(`Dev runtimes: ${profile.devRuntimes.join(", ")}`);
  }
  if (/ram|memory|cpu|disk|storage|slow|process|service|systemd/.test(q)) {
    const freeRamGb = Math.round((os.freemem() / 1024 ** 3) * 10) / 10;
    lines.push(`Hardware: ${profile.cpuCores} cores, RAM ${freeRamGb}/${profile.ramTotalGb} GiB free`);
  }

  return lines.join("\n");
}

export function getDynamicSystemSnapshot(): string {
  const freeRamGb = Math.round((os.freemem() / 1024 ** 3) * 10) / 10;
  return `cwd=${process.cwd()}, free_ram=${freeRamGb}GiB, load=${os.loadavg()[0].toFixed(2)}`;
}
