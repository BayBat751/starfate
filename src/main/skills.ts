import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { AppConfig, SkillInfo, SkillsInfo } from "../shared/types";

/** A skill with its loaded body text. */
export interface LoadedSkill extends SkillInfo {
  body: string;
}

/** Global skills folder (all chats). */
export function globalSkillsDir(config: AppConfig): string {
  return config.skills?.globalDir || path.join(app.getPath("userData"), "skills");
}

/** Project skills folder, relative to the chat workspace. */
export function projectSkillsDir(config: AppConfig): string {
  const rel = config.skills?.projectDir || ".starfate/skills";
  if (!config.workspace) return "";
  return path.isAbsolute(rel) ? rel : path.join(config.workspace, rel);
}

/** Splits optional YAML frontmatter (name/description) from the skill body. */
function parseFrontmatter(text: string, fallbackName: string) {
  let name = fallbackName;
  let description = "";
  let body = text;
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (match) {
    body = text.slice(match[0].length);
    for (const line of match[1].split(/\r?\n/)) {
      const sep = line.indexOf(":");
      if (sep === -1) continue;
      const key = line.slice(0, sep).trim().toLowerCase();
      const value = line
        .slice(sep + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (key === "name") name = value || name;
      else if (key === "description") description = value;
    }
  }
  return { name, description, body: body.trim() };
}

function scanDir(dir: string, scope: "global" | "project", out: Map<string, LoadedSkill>): void {
  if (!dir) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = path.join(dir, entry.name, "SKILL.md");
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const parsed = parseFrontmatter(text, entry.name);
    if (!parsed.name) continue;
    // Project skills override global ones with the same name.
    out.set(parsed.name, {
      name: parsed.name,
      description: parsed.description,
      scope,
      path: file,
      body: parsed.body,
    });
  }
}

/** Loads every skill from the global and project folders. */
export function collectSkills(config: AppConfig): Map<string, LoadedSkill> {
  const map = new Map<string, LoadedSkill>();
  scanDir(globalSkillsDir(config), "global", map);
  scanDir(projectSkillsDir(config), "project", map);
  return map;
}

export function listSkills(config: AppConfig): SkillInfo[] {
  return [...collectSkills(config).values()]
    .map(({ name, description, scope, path: file }) => ({ name, description, scope, path: file }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Bundles skill settings and the discovered skills for the settings UI. */
export function skillsInfo(config: AppConfig): SkillsInfo {
  return {
    enabled: config.skills?.enabled !== false,
    globalDir: globalSkillsDir(config),
    projectDir: projectSkillsDir(config),
    skills: listSkills(config),
  };
}

/**
 * Builds the skills section of the system prompt: pinned skills are inlined in
 * full, the rest are listed so the agent can load them with the `skill` tool.
 * When `names` is given, only those skills are included (per-role skills).
 */
export function buildSkillsPrompt(config: AppConfig, names?: string[]): string {
  if (config.skills?.enabled === false) return "";
  let skills = [...collectSkills(config).values()];
  if (names) {
    const allowed = new Set(names);
    skills = skills.filter((skill) => allowed.has(skill.name));
  }
  if (skills.length === 0) return "";

  const pinned = new Set(config.skills?.pinned ?? []);
  const pinnedSkills = skills.filter((skill) => pinned.has(skill.name));
  const available = skills.filter((skill) => !pinned.has(skill.name));

  const parts: string[] = [];
  if (pinnedSkills.length > 0) {
    parts.push(
      "# Активные скиллы (всегда включены)\n" +
        pinnedSkills.map((skill) => `## ${skill.name}\n${skill.body}`).join("\n\n"),
    );
  }
  if (available.length > 0) {
    parts.push(
      "# Доступные скиллы\n" +
        "Когда скилл подходит к задаче, подгрузи его инструкции инструментом `skill` по имени.\n" +
        available
          .map((skill) => `- ${skill.name}: ${skill.description || "(без описания)"}`)
          .join("\n"),
    );
  }
  return parts.join("\n\n");
}
