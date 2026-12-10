export type TaskComplexity = "simple" | "moderate" | "complex";

export interface ComplexityAssessment {
  complexity: TaskComplexity;
  conversationalOnly: boolean;
  needsMemory: boolean;
  needsSkills: boolean;
  entities: string[];
  reason: string;
}

const CONVERSATIONAL_PATTERNS = [
  /^(?:hi(?:\s+there)?|hello(?:\s+there)?|hey(?:\s+there)?|yo|sup|good\s+(?:morning|afternoon|evening)|thanks|thank\s+you)[!?. ]*$/i,
  /^(?:yes|yeah|yep|no|nope|nah|ok|okay|sure|fine|cool|nice|lol|wtf|really|why|what|huh|i\s+didn'?t|who\s+asked)[!?. ]*$/i,
  /^(?:u|you)\s+(?:are\s+)?(?:dumb|dumg|stupid|weird|smart|good|bad|cool)[!?. ]*$/i,
  /^(?:who\s+are\s+you|what\s+(?:can\s+you\s+do|is\s+abash)|why\s+(?:are|r)\s+(?:you|u)\s+.*|how\s+(?:are|r)\s+(?:you|u)|can\s+(?:you|u)\s+edit\s+.*)[!?. ]*$/i,
];

const SIMPLE_PATTERNS = [
  /^(?:check|show|get|what(?:'s| is)?|print|display)\s+(?:my\s+)?(?:free\s+|available\s+|current\s+)?(?:ram|memory|disk|space|cpu|uptime|kernel|uname|pwd|cwd|whoami|date|ip|hostname)/i,
  /^(?:list|ls)\s+(?:files|dirs|directories)?\s*(?:in\s+)?[^\s]*$/i,
  /^(?:create|make|mkdir)\s+(?:a\s+)?(?:dir|directory|folder)\s+\S+$/i,
  /^(?:hi|hello|hey|thanks|thank you)[!.]?$/i,
];

const COMPLEX_SIGNALS = [
  /\b(fix|troubleshoot|diagnose|debug|broken|failing|failed|not working|conflict|crash|error|why is|investigate|repair|recover|restore)\b/i,
  /\b(like last time|last month|yesterday|previous|before|setup|configure|systemd|service|docker|bluetooth|audio|pipewire|driver|permission)\b/i,
];

export function extractEntities(text: string): string[] {
  const entities = new Set<string>();
  const pathMatches = text.match(/(?:~|\/[A-Za-z0-9._-]+)(?:\/[A-Za-z0-9._-]+)*/g);
  if (pathMatches) {
    for (const p of pathMatches) entities.add(p);
  }

  const techMatches = text.match(
    /\b(?:apt|flatpak|snap|docker|systemd|systemctl|pipewire|pulseaudio|bluetooth|nginx|apache|postgres|node|python3?|git|ssh|ufw|gsettings|trash|downloads|documents|desktop)\b/gi
  );
  if (techMatches) {
    for (const t of techMatches) entities.add(t.toLowerCase());
  }

  return Array.from(entities).slice(0, 12);
}

export function classifyTaskComplexity(userInput: string): ComplexityAssessment {
  const trimmed = userInput.trim();
  const entities = extractEntities(trimmed);

  if (CONVERSATIONAL_PATTERNS.some((re) => re.test(trimmed))) {
    return {
      complexity: "simple",
      conversationalOnly: true,
      needsMemory: false,
      needsSkills: false,
      entities,
      reason: "Pure greeting or meta-conversation (no Bash tool needed)",
    };
  }

  if (COMPLEX_SIGNALS.some((re) => re.test(trimmed)) || trimmed.length > 160) {
    return {
      complexity: "complex",
      conversationalOnly: false,
      needsMemory: true,
      needsSkills: true,
      entities,
      reason: "Multi-step diagnostic, historical, or troubleshooting intent",
    };
  }

  if (SIMPLE_PATTERNS.some((re) => re.test(trimmed)) && trimmed.length < 90) {
    return {
      complexity: "simple",
      conversationalOnly: false,
      needsMemory: false,
      needsSkills: false,
      entities,
      reason: "Single-step deterministic status or directory check",
    };
  }

  return {
    complexity: "moderate",
    conversationalOnly: false,
    needsMemory: /remember|prefer|project|config|last|usual|before/i.test(trimmed) || entities.length > 0,
    needsSkills: true,
    entities,
    reason: "Standard OS or file operation requiring targeted context",
  };
}
