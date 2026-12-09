import assert from "node:assert/strict";
import test from "node:test";
import { loadAllSkills, parseSkillMarkdown, selectRelevantSkills } from "../src/skills/loader.js";

test("loadAllSkills and selectRelevantSkills match audio and disk skills", () => {
  const skills = loadAllSkills();
  assert.ok(skills.length >= 10);

  const audio = selectRelevantSkills("My bluetooth headphones have no audio", skills);
  assert.ok(audio.some((s) => s.name === "audio-troubleshooting"));

  const disk = selectRelevantSkills("Find large files for disk cleanup", skills);
  assert.ok(disk.some((s) => s.name === "disk-cleanup"));
});

test("parseSkillMarkdown parses YAML frontmatter", () => {
  const md = `---
name: custom-backup
description: Sync dotfiles
os_requirements: [rsync, tar]
required_permissions: [fileCreate]
---
Run rsync -av ~/.config /tmp/backup`;

  const parsed = parseSkillMarkdown(md, "fallback");
  assert.ok(parsed);
  assert.equal(parsed.name, "custom-backup");
  assert.deepEqual(parsed.osRequirements, ["rsync", "tar"]);
  assert.deepEqual(parsed.requiredPermissions, ["fileCreate"]);
});
