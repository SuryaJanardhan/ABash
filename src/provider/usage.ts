import fs from "node:fs";
import path from "node:path";
import { ensureDir, getDataDir } from "../config/index.js";

export interface DailyUsage {
  utcDate: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  estimatedNeurons: number;
  quotaExhausted: boolean;
}

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Conservative local Neuron estimator per 1M tokens by model size class.
 * Actual Cloudflare Neuron metering varies slightly by model architecture,
 * so this errs slightly high to protect the 10,000 Neurons/day free tier.
 */
export function estimateNeurons(
  modelId: string,
  promptTokens: number,
  completionTokens: number
): number {
  const lower = modelId.toLowerCase();
  let inputPer1k = 8;
  let outputPer1k = 30;

  if (lower.includes("70b") || lower.includes("72b") || lower.includes("120b")) {
    inputPer1k = 30;
    outputPer1k = 150;
  } else if (lower.includes("32b") || lower.includes("24b") || lower.includes("scout")) {
    inputPer1k = 15;
    outputPer1k = 60;
  } else if (lower.includes("8b") || lower.includes("7b") || lower.includes("micro") || lower.includes("mini")) {
    inputPer1k = 4;
    outputPer1k = 25;
  }

  const raw = (promptTokens / 1000) * inputPer1k + (completionTokens / 1000) * outputPer1k;
  return Math.max(1, Math.ceil(raw));
}

export class UsageTracker {
  private readonly filePath: string;
  private usage: DailyUsage;

  constructor(filePath?: string) {
    if (filePath) {
      this.filePath = filePath;
    } else {
      const dir = getDataDir();
      ensureDir(dir);
      this.filePath = path.join(dir, "usage.json");
    }
    this.usage = this.loadOrReset();
  }

  private loadOrReset(): DailyUsage {
    const today = getUtcDateKey();
    if (fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as DailyUsage;
        if (parsed.utcDate === today) {
          return parsed;
        }
      } catch {
        // Reset on corrupt file
      }
    }
    return {
      utcDate: today,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      estimatedNeurons: 0,
      quotaExhausted: false,
    };
  }

  private persist(): void {
    ensureDir(path.dirname(this.filePath));
    fs.writeFileSync(this.filePath, JSON.stringify(this.usage, null, 2) + "\n", { mode: 0o600 });
  }

  public getUsage(): DailyUsage {
    const today = getUtcDateKey();
    if (this.usage.utcDate !== today) {
      this.usage = {
        utcDate: today,
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        estimatedNeurons: 0,
        quotaExhausted: false,
      };
      this.persist();
    }
    return { ...this.usage };
  }

  public record(
    modelId: string,
    promptTokens: number,
    completionTokens: number,
    actualNeurons?: number
  ): DailyUsage {
    const current = this.getUsage();
    const neurons =
      actualNeurons !== undefined && actualNeurons > 0
        ? Math.ceil(actualNeurons)
        : estimateNeurons(modelId, promptTokens, completionTokens);
    this.usage = {
      utcDate: current.utcDate,
      requests: current.requests + 1,
      promptTokens: current.promptTokens + promptTokens,
      completionTokens: current.completionTokens + completionTokens,
      estimatedNeurons: current.estimatedNeurons + neurons,
      quotaExhausted: current.quotaExhausted,
    };
    this.persist();
    return { ...this.usage };
  }

  public markExhausted(): void {
    this.getUsage();
    this.usage.quotaExhausted = true;
    this.persist();
  }

  public isOverLimit(dailyLimit: number): boolean {
    const current = this.getUsage();
    return current.quotaExhausted || current.estimatedNeurons >= dailyLimit;
  }
}
