import fs from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { ToolSpec } from "./provider";

const execAsync = promisify(exec);

export interface ToolContext {
  /** Absolute path of the workspace; every file tool is confined to it. */
  workspace: string;
  /** Project notes file, relative to the workspace (or absolute). */
  memoryFile: string;
}

interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: any, ctx: ToolContext) => Promise<string>;
}

const MAX_READ_LINES = 2000;
const SHELL_TIMEOUT_MS = 120_000;
/** Character caps so a single tool result can't blow up the context. */
const MAX_READ_CHARS = 40_000;
const MAX_SHELL_CHARS = 24_000;
const MAX_LIST_CHARS = 8_000;

/** Keeps the head and tail of an over-long tool result, with a marker. */
function capText(text: string, limit: number, hint: string): string {
  if (text.length <= limit) return text;
  const head = text.slice(0, Math.floor(limit * 0.7));
  const tail = text.slice(text.length - Math.floor(limit * 0.3));
  return `${head}\n… [${hint}: всего ${text.length} симв., показаны начало и конец] …\n${tail}`;
}

function resolveInside(ctx: ToolContext, p: string): string {
  if (!ctx.workspace) {
    throw new Error("Рабочая папка не задана. Укажите её в настройках.");
  }
  const abs = path.resolve(ctx.workspace, p);
  const rel = path.relative(ctx.workspace, abs);
  if (rel !== "" && (rel.startsWith("..") || path.isAbsolute(rel))) {
    throw new Error(`Путь вне рабочей папки: ${p}`);
  }
  return abs;
}

const tools: ToolDef[] = [
  {
    name: "list_dir",
    description:
      "List files and folders inside the workspace. Paths are relative to the workspace root.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory to list. Defaults to '.'." },
      },
    },
    async run({ path: p = "." }, ctx) {
      const dir = resolveInside(ctx, p);
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      if (entries.length === 0) return "(папка пуста)";
      const listing = entries
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort()
        .join("\n");
      return capText(listing, MAX_LIST_CHARS, "список обрезан");
    },
  },
  {
    name: "read_file",
    description:
      "Read a UTF-8 text file from the workspace. Returns numbered lines.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to the workspace." },
        offset: { type: "integer", description: "1-based first line to read." },
        limit: { type: "integer", description: "Maximum number of lines to read." },
      },
      required: ["path"],
    },
    async run({ path: p, offset = 1, limit = MAX_READ_LINES }, ctx) {
      const file = resolveInside(ctx, p);
      const all = fs.readFileSync(file, "utf8").split("\n");
      const start = Math.max(0, offset - 1);
      const slice = all.slice(start, start + limit);
      const width = String(start + slice.length).length;
      const text = slice
        .map((line, i) => `${String(start + i + 1).padStart(width)}: ${line}`)
        .join("\n");
      return capText(text, MAX_READ_CHARS, "файл обрезан, используй offset/limit");
    },
  },
  {
    name: "write_file",
    description:
      "Create or completely overwrite a UTF-8 file in the workspace. Parent folders are created automatically.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to the workspace." },
        content: { type: "string", description: "Full new contents of the file." },
      },
      required: ["path", "content"],
    },
    async run({ path: p, content }, ctx) {
      const file = resolveInside(ctx, p);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, "utf8");
      return `Записано ${Buffer.byteLength(content, "utf8")} байт в ${p}`;
    },
  },
  {
    name: "edit_file",
    description:
      "Replace an exact string in a file. By default the string must occur exactly once; set replaceAll to replace every occurrence.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to the workspace." },
        oldString: { type: "string", description: "Exact text to find." },
        newString: { type: "string", description: "Replacement text." },
        replaceAll: { type: "boolean", description: "Replace every occurrence." },
      },
      required: ["path", "oldString", "newString"],
    },
    async run({ path: p, oldString, newString, replaceAll = false }, ctx) {
      const file = resolveInside(ctx, p);
      const text = fs.readFileSync(file, "utf8");
      const occurrences = text.split(oldString).length - 1;
      if (occurrences === 0) throw new Error("Строка для замены не найдена.");
      if (occurrences > 1 && !replaceAll) {
        throw new Error(`Строка встречается ${occurrences} раз(а); уточните контекст или включите replaceAll.`);
      }
      const next = replaceAll
        ? text.split(oldString).join(newString)
        : text.replace(oldString, newString);
      fs.writeFileSync(file, next, "utf8");
      return `Обновлён ${p} (замен: ${replaceAll ? occurrences : 1})`;
    },
  },
  {
    name: "update_plan",
    description:
      "Create or update the plan for the current task. Send the full ordered list of steps and mark each as pending, in_progress or done. Call it again whenever the plan changes.",
    parameters: {
      type: "object",
      properties: {
        items: {
          type: "array",
          description: "The full plan, in order.",
          items: {
            type: "object",
            properties: {
              step: { type: "string", description: "Step description." },
              status: {
                type: "string",
                enum: ["pending", "in_progress", "done"],
              },
            },
            required: ["step", "status"],
          },
        },
      },
      required: ["items"],
    },
    // The real work is done by the agent loop, which stores the plan in the
    // session and pushes it to the UI.
    async run() {
      return "План сохранён.";
    },
  },
  {
    name: "remember",
    description:
      "Append a durable note about this project (conventions, decisions, stable facts) to the project notes file so it is available in future sessions.",
    parameters: {
      type: "object",
      properties: {
        note: { type: "string", description: "The note to remember." },
      },
      required: ["note"],
    },
    async run({ note }, ctx) {
      if (!ctx.memoryFile) throw new Error("Файл заметок не задан.");
      const file = path.isAbsolute(ctx.memoryFile)
        ? ctx.memoryFile
        : path.join(ctx.workspace, ctx.memoryFile);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      let existing = "";
      try {
        existing = fs.readFileSync(file, "utf8");
      } catch {
        // New notes file.
      }
      if (existing && !existing.endsWith("\n")) existing += "\n";
      fs.writeFileSync(file, `${existing}- ${String(note).trim()}\n`, "utf8");
      return `Заметка сохранена в ${ctx.memoryFile}`;
    },
  },
  {
    name: "run_shell",
    description:
      "Run a shell command inside the workspace and return its combined output and exit code.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command to run." },
      },
      required: ["command"],
    },
    async run({ command }, ctx) {
      if (!ctx.workspace) throw new Error("Рабочая папка не задана.");
      try {
        const { stdout, stderr } = await execAsync(command, {
          cwd: ctx.workspace,
          timeout: SHELL_TIMEOUT_MS,
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true,
        });
        return formatShell(0, stdout, stderr);
      } catch (err: any) {
        return formatShell(err?.code ?? 1, err?.stdout ?? "", err?.stderr ?? String(err));
      }
    },
  },
];

function formatShell(code: number, stdout: string, stderr: string): string {
  const parts = [`exit code: ${code}`];
  if (stdout) parts.push(`stdout:\n${stdout.trimEnd()}`);
  if (stderr) parts.push(`stderr:\n${stderr.trimEnd()}`);
  return capText(parts.join("\n"), MAX_SHELL_CHARS, "вывод обрезан");
}

export function toolSpecs(): ToolSpec[] {
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

/**
 * The `spawn_agents` tool is handled by the agent loop itself (it launches
 * isolated parallel subagents), so it is not part of the normal registry and
 * cannot be executed through `executeTool`.
 */export function spawnAgentsSpec(): ToolSpec {
  return {
    type: "function",
    function: {
      name: "spawn_agents",
      description:
        "Run several subagents in parallel, each in its own isolated context and conversation. " +
        "Use it for independent subtasks that can be done at the same time (research, edits in " +
        "different files, alternative solutions). Each subagent gets a task, may use tools, and " +
        "returns its final answer. You receive all answers once every subagent finishes.",
      parameters: {
        type: "object",
        properties: {
          agents: {
            type: "array",
            description: "The subagents to run in parallel.",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "Short label shown in the UI." },
                task: {
                  type: "string",
                  description: "What this subagent should do and what to return.",
                },
                context: {
                  type: "string",
                  description: "Optional extra context (files, constraints) for this subagent.",
                },
              },
              required: ["name", "task"],
            },
          },
        },
        required: ["agents"],
      },
    },
  };
}

/**
 * The `skill` tool loads a skill's instructions on demand; the loop resolves
 * the name against the discovered skills and returns the SKILL.md contents.
 */
export function skillSpec(): ToolSpec {
  return {
    type: "function",
    function: {
      name: "skill",
      description:
        "Load a skill's full instructions by name. Skills are reusable playbooks (e.g. a coding " +
        "style or a review process). Call it when a skill from the available list matches the task, " +
        "then follow its instructions.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Skill name from the available skills list." },
        },
        required: ["name"],
      },
    },
  };
}

export async function executeTool(
  name: string,
  rawArgs: string,
  ctx: ToolContext,
): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`Неизвестный инструмент: ${name}`);

  let args: any;
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {};
  } catch {
    throw new Error(`Некорректный JSON аргументов: ${rawArgs}`);
  }
  return tool.run(args, ctx);
}
