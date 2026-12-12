import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app } from "electron";
import type { AgentEvent, AppConfig, PluginInfo, PluginsInfo } from "../shared/types";
import type { ToolSpec } from "./agent/provider";
import type { PluginRequest, PluginResponse } from "./agent/loop";

/** A tool contributed by a plugin. */
export interface PluginTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: any, ctx: PluginContext) => Promise<string> | string;
}

export interface PluginContext {
  workspace: string;
  log: (message: string) => void;
}

/** The shape a plugin file must export (default export or module.exports). */
interface PluginModule {
  name?: string;
  systemPrompt?: string;
  tools?: PluginTool[];
  beforeRequest?: (request: PluginRequest) => void | Promise<void>;
  afterResponse?: (response: PluginResponse) => void | Promise<void>;
  event?: (event: AgentEvent) => void | Promise<void>;
}

export interface Plugins {
  tools: ToolSpec[];
  systemPrompt: string;
  beforeRequest?: (request: PluginRequest) => Promise<void>;
  afterResponse?: (response: PluginResponse) => Promise<void>;
  onEvent?: (event: AgentEvent) => void;
  infos: PluginInfo[];
  hasTool: (name: string) => boolean;
  call: (name: string, args: string, workspace: string) => Promise<string>;
}

/** How long a plugin tool may run before it is aborted by the host. */
const TOOL_TIMEOUT_MS = 120_000;

function log(message: string): void {
  console.log(`[plugins] ${message}`);
}

/** Reports a plugin failure without interrupting the agent. */
function warn(where: string, err: any): void {
  console.error(`[plugins] ${where}: ${err?.message ?? String(err)}`);
}

/** Runs a promise, rejecting if it takes longer than `ms` (a safety net). */
function withTimeout<T>(promise: Promise<T>, ms: number, name: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`инструмент плагина ${name} превысил таймаут ${ms / 1000}с`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function globalPluginsDir(): string {
  return path.join(app.getPath("userData"), "plugins");
}

export function projectPluginsDir(config: AppConfig): string {
  const rel = config.plugins?.projectDir || ".starfate/plugins";
  if (!config.workspace) return "";
  return path.isAbsolute(rel) ? rel : path.join(config.workspace, rel);
}

const EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

/** Finds plugin files: `<dir>/name.js` or `<dir>/name/index.js`. */
function findPluginFiles(dir: string): string[] {
  if (!dir) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      files.push(path.join(dir, entry.name));
      continue;
    }
    if (!entry.isDirectory()) continue;
    for (const name of ["index.js", "index.mjs", "index.cjs"]) {
      const candidate = path.join(dir, entry.name, name);
      if (fs.existsSync(candidate)) {
        files.push(candidate);
        break;
      }
    }
  }
  return files;
}

let cache: { key: string; plugins: Plugins } | null = null;

/** Clears the cache so the next load re-reads plugin files. */
export function clearPluginsCache(): void {
  cache = null;
}

/** Loads all plugins from the global and project folders (cached per folder set). */
export async function loadPlugins(config: AppConfig): Promise<Plugins> {
  const globalDir = globalPluginsDir();
  const projectDir = projectPluginsDir(config);
  const key = `${config.plugins?.enabled !== false}|${globalDir}|${projectDir}`;
  if (cache && cache.key === key) return cache.plugins;

  const result: Plugins = {
    tools: [],
    systemPrompt: "",
    infos: [],
    hasTool: () => false,
    call: async () => "",
  };

  if (config.plugins?.enabled !== false) {
    const tools = new Map<string, PluginTool>();
    const hooks: Array<(request: PluginRequest) => void | Promise<void>> = [];
    const after: Array<(response: PluginResponse) => void | Promise<void>> = [];
    const events: Array<(event: AgentEvent) => void | Promise<void>> = [];
    const prompts: string[] = [];
    const infos: PluginInfo[] = [];

    const scan = async (dir: string, scope: "global" | "project") => {
      for (const file of findPluginFiles(dir)) {
        const info: PluginInfo = {
          name: path.basename(file).replace(/\.(m|c)?js$/i, ""),
          scope,
          path: file,
          tools: [],
        };
        try {
          const mod: any = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
          const plugin: PluginModule = mod?.default ?? mod;
          if (!plugin || typeof plugin !== "object") {
            info.error = "плагин не экспортирует объект";
          } else {
            if (plugin.name) info.name = plugin.name;
            for (const tool of plugin.tools ?? []) {
              if (tool?.name) {
                tools.set(tool.name, tool);
                info.tools.push(tool.name);
              }
            }
            if (plugin.systemPrompt) {
              prompts.push(`## Плагин: ${info.name}\n${plugin.systemPrompt}`);
            }
            if (typeof plugin.beforeRequest === "function") hooks.push(plugin.beforeRequest);
            if (typeof plugin.afterResponse === "function") after.push(plugin.afterResponse);
            if (typeof plugin.event === "function") events.push(plugin.event);
          }
        } catch (err: any) {
          info.error = err?.message ?? String(err);
        }
        infos.push(info);
      }
    };
    await scan(globalDir, "global");
    await scan(projectDir, "project");

    result.tools = [...tools.values()].map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
    result.systemPrompt = prompts.join("\n\n");
    result.infos = infos;
    result.hasTool = (name) => tools.has(name);
    // A broken hook must never break the agent: run each one, swallow errors.
    result.beforeRequest =
      hooks.length > 0
        ? async (request) => {
            for (const hook of hooks) {
              try {
                await hook(request);
              } catch (err) {
                warn("beforeRequest", err);
              }
            }
          }
        : undefined;
    result.afterResponse =
      after.length > 0
        ? async (response) => {
            for (const hook of after) {
              try {
                await hook(response);
              } catch (err) {
                warn("afterResponse", err);
              }
            }
          }
        : undefined;
    // Events are high-frequency and fire-and-forget; skip the streaming deltas.
    result.onEvent =
      events.length > 0
        ? (event) => {
            if (event.type === "delta" || event.type === "reasoning") return;
            for (const hook of events) {
              try {
                void Promise.resolve(hook(event)).catch((err) => warn("event", err));
              } catch (err) {
                warn("event", err);
              }
            }
          }
        : undefined;
    result.call = async (name, args, workspace) => {
      const tool = tools.get(name);
      if (!tool) throw new Error(`Неизвестный инструмент плагина: ${name}`);
      let parsed: any = {};
      try {
        parsed = args ? JSON.parse(args) : {};
      } catch {
        throw new Error(`Некорректный JSON аргументов: ${args}`);
      }
      const ctx: PluginContext = {
        workspace,
        log: (message: string) => log(`${name}: ${message}`),
      };
      return await withTimeout(Promise.resolve(tool.run(parsed, ctx)), TOOL_TIMEOUT_MS, name);
    };
  }

  cache = { key, plugins: result };
  return result;
}

/** Overview for the settings UI (loads plugins to report tools/errors). */
export async function pluginsInfo(config: AppConfig): Promise<PluginsInfo> {
  const plugins = await loadPlugins(config);
  return {
    enabled: config.plugins?.enabled !== false,
    globalDir: globalPluginsDir(),
    projectDir: projectPluginsDir(config),
    plugins: plugins.infos,
  };
}
