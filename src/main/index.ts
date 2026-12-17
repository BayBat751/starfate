import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  AgentEvent,
  AppConfig,
  ApprovalDecision,
  AttachmentMeta,
  ChatMessage,
  EffortLevel,
  ProviderConfig,
  RoleRotationStatus,
  Session,
  SessionStats,
} from "../shared/types";
import { activeProvider, loadConfig, saveConfig } from "./config";
import * as store from "./session";
import { runAgent, type RunOptions, type RunProvider } from "./agent/loop";
import { resetMinutesFor, type RotationState } from "../shared/rotation";
import { runPipeline } from "./agent/pipeline";
import { findModelConfig, listAllModels, listModels, streamChat } from "./agent/provider";
import { buildSkillsPrompt, listSkills, skillsInfo } from "./skills";
import { clearPluginsCache, loadPlugins, pluginsInfo } from "./plugins";
import { toolSpecs } from "./agent/tools";
import { verifyToolCall, type VerifierProvider } from "./agent/verifier";
import { McpManager } from "./mcp/manager";
import { installPackage, listStore, uninstallPackage } from "./store";
import { reconcileRotationState } from "./rotation";
import { checkTools } from "./env";

let win: BrowserWindow | null = null;
const controllers = new Map<string, AbortController>();
const mcp = new McpManager();
let lastMcpJson = "";

/** Reloads MCP servers when their config actually changed. */
async function syncMcp(config: AppConfig): Promise<void> {
  const json = JSON.stringify(config.mcpServers ?? []);
  if (json !== lastMcpJson) {
    lastMcpJson = json;
    await mcp.reload(config.mcpServers ?? []);
  }
}

interface PendingApproval {
  sessionId: string;
  resolve: (decision: ApprovalDecision) => void;
}
const pendingApprovals = new Map<string, PendingApproval>();
/** Tools the user allowed "for this session" without persisting to config. */
const sessionGrants = new Map<string, Set<string>>();

function createWindow(): void {
  // Custom frameless title bar is rendered by the renderer (see #titlebar).
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    backgroundColor: "#0B0D10",
    title: "Starfate",
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, "../renderer/index.html"));

  // Keep the renderer's maximize/restore button in sync with OS actions
  // (double-click, Win+Up, snapping, etc.).
  const notifyMaximized = () => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send("window:maximized", win.isMaximized());
  };
  win.on("maximize", notifyMaximized);
  win.on("unmaximize", notifyMaximized);
  win.on("closed", () => {
    win = null;
  });
}

function emit(event: AgentEvent): void {
  win?.webContents.send("agent:event", event);
}

/**
 * Applies the per-tool permission policy. With auto-approval on, "ask" tools
 * are allowed automatically; with the LLM verifier on, each call is vetted and
 * suspicious ones are still escalated to the renderer.
 */
function verifierProvider(config: AppConfig): VerifierProvider | null {
  const settings = config.verifier;
  const provider = settings?.providerId
    ? config.providers.find((p) => p.id === settings.providerId)
    : config.providers.find((p) => p.id === config.activeProviderId);
  if (!provider?.baseURL) return null;
  const model = settings?.model?.trim() || provider.model;
  if (!model) return null;
  return {
    baseURL: provider.baseURL,
    apiKey: provider.apiKey,
    apiFormat: provider.apiFormat,
    model,
  };
}

/** Pauses the agent and waits for the renderer to answer with a decision. */
async function requestApproval(
  sessionId: string,
  config: AppConfig,
  name: string,
  args: string,
  reason?: string,
): Promise<boolean> {
  const id = randomUUID();
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    pendingApprovals.set(id, { sessionId, resolve });
    emit({ type: "approval_request", sessionId, id, name, args, ...(reason ? { reason } : {}) });
  });
  pendingApprovals.delete(id);

  if (decision === "deny") return false;
  if (decision === "session") {
    const grants = sessionGrants.get(sessionId) ?? new Set<string>();
    grants.add(name);
    sessionGrants.set(sessionId, grants);
  } else if (decision === "always") {
    config.permissions[name] = "allow";
    saveConfig(config);
  }
  return true;
}

async function confirmTool(sessionId: string, name: string, args: string): Promise<boolean> {
  if (sessionGrants.get(sessionId)?.has(name)) return true;

  const config = loadConfig();
  const mode = config.permissions[name] ?? "ask";
  if (mode === "allow") return true;
  if (mode === "deny") return false;

  const settings = config.verifier;
  if (settings?.verify) {
    const provider = verifierProvider(config);
    if (!provider) {
      return requestApproval(sessionId, config, name, args, "проверщик не настроен");
    }
    const verdict = await verifyToolCall(settings, provider, name, args);
    if (verdict.allow) return true;
    return requestApproval(sessionId, config, name, args, verdict.reason);
  }
  if (settings?.autoApprove) return true;
  return requestApproval(sessionId, config, name, args);
}

/** Denies every approval still waiting for the given session (e.g. on stop). */
function denyPendingForSession(sessionId: string): void {
  for (const [id, pending] of [...pendingApprovals]) {
    if (pending.sessionId === sessionId) {
      pendingApprovals.delete(id);
      pending.resolve("deny");
    }
  }
}

function memoryPath(config: AppConfig, workspace: string): string {
  const file = config.memoryFile || "AGENTS.md";
  return path.isAbsolute(file) ? file : path.join(workspace, file);
}

/** Builds the runtime provider (wire format + model limits) for a given model. */
function runtimeProvider(
  provider: ProviderConfig,
  model: string,
  effort: EffortLevel,
): RunProvider {
  const modelConfig = findModelConfig(provider, model);
  return {
    id: provider.id,
    name: provider.name,
    baseURL: provider.baseURL,
    apiKey: provider.apiKey,
    model,
    effort,
    apiFormat: provider.apiFormat ?? "openai",
    maxTokens: modelConfig?.maxOutputTokens,
    reasoningParam: modelConfig?.reasoningParam,
  };
}

function appIconPath(): string | undefined {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "assets", "icon.png") : "",
    path.join(__dirname, "../../build/icon.png"),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore missing icon locations.
    }
  }
  return undefined;
}

function contextStats(session: Session, config: AppConfig): SessionStats {
  const conversation = session.messages.filter((m) => m.role !== "system");
  const provider = activeProvider(config);
  const model = provider?.model ?? "—";
  const modelConfig = provider ? findModelConfig(provider, model) : undefined;
  // Same conservative fallback as auto-compaction, so the context ring/percent
  // still work when the model config has no explicit window.
  const contextLimit = modelConfig?.contextWindow ?? 64_000;

  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let totalTokens = 0;
  let lastContext = 0;
  for (const message of session.messages) {
    if (message.role !== "assistant" || !message.usage) continue;
    const u = message.usage;
    inputTokens += u.prompt_tokens ?? 0;
    outputTokens += u.completion_tokens ?? 0;
    reasoningTokens += u.reasoning_tokens ?? 0;
    cacheRead += u.cache_read ?? 0;
    cacheWrite += u.cache_write ?? 0;
    totalTokens += u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0);
    const context = (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0);
    if (context > 0) lastContext = context;
  }

  const chars = session.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  const contextTokens = lastContext > 0 ? lastContext : Math.ceil(chars / 4);
  if (totalTokens === 0) totalTokens = contextTokens;

  return {
    title: session.title,
    messages: conversation.length,
    userMessages: conversation.filter((m) => m.role === "user").length,
    assistantMessages: conversation.filter((m) => m.role === "assistant").length,
    provider: provider?.name ?? "—",
    model,
    contextLimit,
    totalTokens,
    contextTokens,
    usagePercent: contextLimit > 0 ? Math.min(1, contextTokens / contextLimit) : 0,
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheRead,
    cacheWrite,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

/** Keeps the last `count` messages, aligned to a user-message boundary. */
function keepTail(messages: ChatMessage[], count: number): ChatMessage[] {
  if (messages.length <= count) return messages;
  let tail = messages.slice(messages.length - count);
  const firstUser = tail.findIndex((m) => m.role === "user");
  if (firstUser > 0) tail = tail.slice(firstUser);
  // Never start the retained tail with an orphaned tool result.
  while (tail.length > 0 && tail[0].role === "tool") tail = tail.slice(1);
  return tail;
}

/**
 * Compresses a session in place: keeps the opening and the recent tail verbatim
 * and replaces the middle with an LLM summary. Returns the same session.
 */
async function compactSession(session: Session, config: AppConfig): Promise<Session> {
  const provider = activeProvider(config);
  if (!provider) throw new Error("Провайдер не настроен");

  const conversation = session.messages.filter((m) => m.role !== "system");
  const tail = keepTail(conversation, 6);
  const tailStart = conversation.length - tail.length;
  // Keep the opening verbatim, but drop tool calls whose results are summarised
  // away (otherwise the sequence would be invalid).
  const headRaw = conversation.slice(0, Math.min(2, tailStart));
  const head = headRaw.map((message, index) =>
    index === headRaw.length - 1 && message.role === "assistant" && message.tool_calls?.length
      ? { ...message, tool_calls: undefined }
      : message,
  );
  const middle = conversation.slice(head.length, tailStart);
  if (middle.length < 2) return session;

  const instruction =
    "Ты сжимаешь историю рабочего диалога агента. Сначала идут первые сообщения " +
    "(их повторно пересказывать не нужно — они сохраняются отдельно), затем помеченная " +
    "часть, которую и нужно сжать. Сделай краткое, но ёмкое резюме именно этой части на " +
    "русском языке. Сохрани: ключевые решения, изменённые и созданные файлы с путями, " +
    "важные факты и текущий статус работы. Не выдумывай. Пиши по пунктам.";
  const result = await streamChat({
    ...runtimeProvider(provider, provider.model, config.effort),
    messages: [
      { role: "system", content: instruction },
      ...head,
      { role: "user", content: "— Ниже часть диалога, которую нужно сжать —" },
      ...middle,
    ],
    tools: [],
    signal: new AbortController().signal,
    onDelta: () => {},
    onReasoning: () => {},
  });
  const summary = result.content.trim();
  if (!summary) throw new Error("Модель не вернула резюме для сжатия");

  const system = session.messages.find((m) => m.role === "system");
  session.messages = [
    ...(system ? [system] : []),
    ...head,
    {
      role: "assistant",
      agent: "Сжатие",
      content: `## Резюме предыдущего диалога\n${summary}`,
    },
    ...tail,
  ];
  store.saveSession(session);
  return session;
}

/** Rough current context size: the last reported usage, else chars/4. */
function estimateContextTokens(session: Session): number {
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const message = session.messages[i];
    if (message.role === "assistant" && message.usage) {
      return (message.usage.prompt_tokens ?? 0) + (message.usage.completion_tokens ?? 0);
    }
  }
  return estimateCharsTokens(session);
}

function estimateCharsTokens(session: Session): number {
  const chars = session.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  return Math.ceil(chars / 4);
}

/** Auto-compacts a session when it fills ~75% of the model's context window. */
async function maybeAutoCompact(session: Session, config: AppConfig): Promise<void> {
  if (config.context?.autoCompact === false) return;
  const provider = activeProvider(config);
  const configured = provider
    ? findModelConfig(provider, provider.model)?.contextWindow ?? 0
    : 0;
  // Fall back to a conservative window when the model config has none, so
  // long sessions still get compacted.
  const limit = configured > 0 ? configured : 64_000;
  const before = estimateContextTokens(session);
  if (before < limit * 0.75) return;
  if (session.messages.filter((m) => m.role !== "system").length < 8) return;
  try {
    await compactSession(session, config);
    const after = estimateCharsTokens(session);
    emit({
      type: "notice",
      sessionId: session.id,
      text: `Контекст автоматически сжат: ~${Math.round(before / 1000)}k → ~${Math.round(
        after / 1000,
      )}k токенов`,
    });
  } catch (err: any) {
    console.error(`[compact] ${err?.message ?? err}`);
  }
}

/** Persistent API-rotation counters per role id (survives restarts). */
let rotationStore: Record<string, RotationState> = {};
let rotationSaveTimer: NodeJS.Timeout | null = null;

function rotationFilePath(): string {
  return path.join(app.getPath("userData"), "rotation.json");
}

function loadRotationStore(): Record<string, RotationState> {
  try {
    return JSON.parse(fs.readFileSync(rotationFilePath(), "utf8")) as Record<
      string,
      RotationState
    >;
  } catch {
    return {};
  }
}

function saveRotationStore(): void {
  try {
    fs.mkdirSync(path.dirname(rotationFilePath()), { recursive: true });
    fs.writeFileSync(rotationFilePath(), JSON.stringify(rotationStore, null, 2), "utf8");
  } catch {
    // Best effort; ignore disk errors.
  }
}

/** Debounced save so frequent token updates do not thrash the disk. */
function scheduleRotationSave(): void {
  if (rotationSaveTimer) return;
  rotationSaveTimer = setTimeout(() => {
    rotationSaveTimer = null;
    saveRotationStore();
  }, 500);
}

/**
 * Applies time-based limit resets to the persisted rotation counters, so a
 * restart never "forgets" that a key rolled over (or is about to switch).
 */
function reconcileRotation(config: AppConfig): boolean {
  return reconcileRotationState(rotationStore, config.pipeline);
}

function rotationStateFor(roleId: string, pool: RunProvider[]): RotationState {
  const ids = pool.map((p) => p.id).filter((id): id is string => !!id);
  let state = rotationStore[roleId];
  if (!state || !state.keys) {
    state = { order: ids, keys: {}, index: 0, lastSwitch: Date.now() };
  } else {
    state.order = ids;
    for (const id of ids) if (!state.keys[id]) state.keys[id] = { spent: 0, lastUsed: 0 };
    if (state.index >= ids.length) state.index = 0;
  }
  rotationStore[roleId] = state;
  return state;
}

/** Per-role rotation status for the settings UI (spent / exhausted / reset). */
function rotationStatus(config: AppConfig): RoleRotationStatus[] {
  if (reconcileRotation(config)) scheduleRotationSave();
  const now = Date.now();
  return (config.pipeline ?? []).map((role) => {
    const ids =
      role.providerIds && role.providerIds.length > 0
        ? role.providerIds
        : role.providerId
          ? [role.providerId]
          : [];
    const state = rotationStore[role.id];
    const limit = role.rotateEveryTokens ?? 0;
    return {
      roleId: role.id,
      keys: ids.map((id) => {
        const key = state?.keys[id];
        const spent = key?.spent ?? 0;
        const provider = config.providers.find((p) => p.id === id);
        const resetMinutes = resetMinutesFor(role, id);
        const resetInMs =
          key?.firstResetDone && key.nextResetAt
            ? Math.max(0, key.nextResetAt - now)
            : resetMinutes > 0 && spent > 0 && key?.lastUsed
              ? Math.max(0, resetMinutes * 60000 - (now - key.lastUsed))
              : 0;
        const exhausted = limit > 0 && resetMinutes > 0 && spent >= limit;
        return {
          providerId: id,
          providerName: provider?.name ?? id,
          spent,
          limit,
          resetMinutes,
          weekly: !!key?.firstResetDone,
          resetInMs,
          remainingTokens: limit > 0 ? Math.max(0, limit - spent) : 0,
          nearLimit: limit > 0 && !exhausted && spent >= limit * 0.8,
          exhausted,
        };
      }),
    };
  });
}

/** Copies settings/sessions from the old "agent-harness" userData folder. */
function migrateUserData(): void {
  const newDir = app.getPath("userData");
  const oldDir = path.join(path.dirname(newDir), "agent-harness");
  try {
    if (oldDir === newDir) return;
    if (fs.existsSync(path.join(newDir, "config.json"))) return;
    if (!fs.existsSync(oldDir)) return;
    fs.mkdirSync(newDir, { recursive: true });
    fs.cpSync(oldDir, newDir, { recursive: true });
  } catch {
    // Best effort; ignore migration failures.
  }
}

function registerIpc(): void {
  ipcMain.handle("config:get", () => loadConfig());
  ipcMain.handle("config:set", async (_e, config: AppConfig) => {
    saveConfig(config);
    await syncMcp(config);
    return true;
  });

  ipcMain.handle("session:list", () => store.listSessions());
  ipcMain.handle("session:create", () => store.createSession());
  ipcMain.handle("session:load", (_e, id: string) => store.loadSession(id));
  ipcMain.handle("session:delete", (_e, id: string) => {
    store.deleteSession(id);
    return true;
  });

  ipcMain.handle("session:setFolder", (_e, id: string, folderId: string | null) => {
    const session = store.loadSession(id);
    if (!session) throw new Error("Сессия не найдена");
    if (folderId) session.folderId = folderId;
    else delete session.folderId;
    store.saveSession(session);
    return session;
  });

  ipcMain.handle("session:setWorkspace", (_e, id: string, workspace: string | null) => {
    const session = store.loadSession(id);
    if (!session) throw new Error("Сессия не найдена");
    if (workspace) session.workspace = workspace;
    else delete session.workspace;
    store.saveSession(session);
    return session;
  });

  ipcMain.handle("dialog:pickFolder", async () => {
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle("wallpaper:pick", async () => {
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
      title: "Выбрать обои",
      properties: ["openFile"],
      filters: [
        { name: "Изображения и видео", extensions: ["png", "jpg", "jpeg", "webp", "mp4", "webm"] },
        { name: "Изображения", extensions: ["png", "jpg", "jpeg", "webp"] },
        { name: "Видео", extensions: ["mp4", "webm"] },
      ],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle("window:minimize", () => {
    win?.minimize();
    return true;
  });

  ipcMain.handle("window:toggleMaximize", () => {
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });

  ipcMain.handle("window:close", () => {
    win?.close();
    return true;
  });

  ipcMain.handle("window:isMaximized", () => win?.isMaximized() ?? false);

  ipcMain.handle("files:pick", async (): Promise<AttachmentMeta[]> => {
    if (!win) return [];
    const result = await dialog.showOpenDialog(win, {
      properties: ["openFile", "multiSelections"],
    });
    if (result.canceled) return [];
    return result.filePaths.map((filePath) => ({
      name: path.basename(filePath),
      path: filePath,
    }));
  });

  ipcMain.handle("memory:read", (_e, workspace?: string): string => {
    const config = loadConfig();
    const ws = workspace || config.workspace;
    if (!ws) return "";
    try {
      return fs.readFileSync(memoryPath(config, ws), "utf8");
    } catch {
      return "";
    }
  });

  ipcMain.handle("memory:write", (_e, workspace: string | null, text: string) => {
    const config = loadConfig();
    const ws = workspace || config.workspace;
    if (!ws) throw new Error("Сначала выберите рабочую папку");
    const file = memoryPath(config, ws);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, "utf8");
    return true;
  });

  ipcMain.handle("session:stats", (_e, id: string): SessionStats => {
    const session = store.loadSession(id);
    if (!session) throw new Error("Сессия не найдена");
    return contextStats(session, loadConfig());
  });

  ipcMain.handle("session:compact", async (_e, id: string) => {
    const session = store.loadSession(id);
    if (!session) throw new Error("Сессия не найдена");
    return compactSession(session, loadConfig());
  });

  ipcMain.handle(
    "session:send",
    async (_e, sessionId: string, text: string, attachments: AttachmentMeta[] = []) => {
      const session = store.loadSession(sessionId);
      if (!session) throw new Error("Сессия не найдена");

      const config = loadConfig();
      const provider = activeProvider(config);
      if (!provider) throw new Error("Провайдер не настроен");
      const workspace = session.workspace || config.workspace;
      if (!workspace) throw new Error("Выберите рабочую папку для этого чата");

      // Long sessions are summarised automatically before they overflow.
      await maybeAutoCompact(session, config);

      const userMessage = {
        role: "user" as const,
        content: text,
        ...(attachments.length > 0 ? { attachments } : {}),
      };
      session.messages.push(userMessage);
      if (!session.title || session.title === "Новый чат") {
        session.title = store.deriveTitle(text || attachments[0]?.name || "Вложение");
      }
      store.saveSession(session);

      const controller = new AbortController();
      controllers.set(sessionId, controller);

      const parentProvider = runtimeProvider(provider, provider.model, config.effort);

      const subCfg = config.subagents;
      const subProviderCfg = subCfg?.providerId
        ? config.providers.find((p) => p.id === subCfg.providerId)
        : undefined;
      const subProvider = subProviderCfg
        ? runtimeProvider(subProviderCfg, subCfg!.model || subProviderCfg.model, config.effort)
        : subCfg?.model
          ? { ...parentProvider, model: subCfg.model }
          : undefined;

      // Skills resolve against the chat's own workspace for project skills.
      const skillsConfig = { ...config, workspace };
      const skillsList = listSkills(skillsConfig);
      const skillsPrompt = buildSkillsPrompt(skillsConfig);
      const plugins = await loadPlugins(skillsConfig);

      const runOptions: RunOptions = {
        session,
        provider: parentProvider,
        systemPrompt: [config.systemPrompt, plugins.systemPrompt].filter(Boolean).join("\n\n"),
        workspace,
        memoryFile: config.memoryFile,
        signal: controller.signal,
        emit,
        onPersist: () => store.saveSession(session),
        confirm: (name, args) => confirmTool(sessionId, name, args),
        externalTools: [...mcp.specs(), ...plugins.tools],
        callExternal: (name, args) =>
          plugins.hasTool(name) ? plugins.call(name, args, workspace) : mcp.call(name, args),
        beforeRequest: plugins.beforeRequest,
        afterResponse: plugins.afterResponse,
        onEvent: plugins.onEvent,
        context: config.context,
        subagentConfig: {
          enabled: subCfg?.enabled !== false,
          provider: subProvider,
          systemPrompt: subCfg?.systemPrompt,
          maxParallel: Math.max(1, subCfg?.maxParallel || 3),
        },
        skills: skillsList,
        skillsPrompt,
      };

      try {
        const roles = config.pipeline ?? [];
        if (config.pipelineEnabled && roles.some((role) => role.enabled)) {
          await runPipeline(runOptions, roles, (role, workerIndex) => {
            const ids =
              role.providerIds && role.providerIds.length > 0
                ? role.providerIds
                : role.providerId
                  ? [role.providerId]
                  : [];
            const chosen = ids.flatMap((id) => {
              const found = config.providers.find((p) => p.id === id);
              return found ? [found] : [];
            });
            const pool = (chosen.length > 0 ? chosen : [provider]).map((p) =>
              runtimeProvider(p, role.model || p.model, role.effort ?? config.effort),
            );
            // Each parallel worker gets its own rotation counter so they do not
            // fight over one shared index.
            const stateKey =
              workerIndex === undefined ? role.id : `${role.id}#${workerIndex}`;
            return {
              provider: pool[0],
              rotation:
                pool.length > 1
                  ? {
                      providers: pool,
                      everyTokens: role.rotateEveryTokens,
                      everyMinutes: role.rotateEveryMinutes,
                      resetMinutesFor: (id) => resetMinutesFor(role, id),
                      state: rotationStateFor(stateKey, pool),
                      onUpdate: () => scheduleRotationSave(),
                    }
                  : undefined,
            };
          },
          (role) => {
            if (role.skills === undefined) return { skills: skillsList, skillsPrompt };
            const subset = skillsList.filter((s) => role.skills!.includes(s.name));
            return { skills: subset, skillsPrompt: buildSkillsPrompt(skillsConfig, role.skills) };
          });
        } else {
          await runAgent(runOptions);
        }
        emit({ type: "done", sessionId });
      } catch (err: any) {
        if (err?.name === "AbortError") {
          emit({ type: "done", sessionId });
        } else {
          emit({
            type: "error",
            sessionId,
            message: err?.message ?? String(err),
          });
        }
      } finally {
        controllers.delete(sessionId);
      }
    },
  );

  ipcMain.handle("session:stop", (_e, sessionId: string) => {
    denyPendingForSession(sessionId);
    controllers.get(sessionId)?.abort();
    return true;
  });

  ipcMain.handle("tools:list", () => [
    ...toolSpecs().map((t) => ({
      name: t.function.name,
      description: t.function.description,
    })),
    ...mcp.meta(),
  ]);

  ipcMain.handle("rotation:status", () => rotationStatus(loadConfig()));

  ipcMain.handle("skills:list", () => skillsInfo(loadConfig()));

  ipcMain.handle("store:list", () => listStore(loadConfig()));

  ipcMain.handle("env:check", (_e, names: string[]) =>
    checkTools(Array.isArray(names) ? names : []),
  );

  ipcMain.handle("store:install", async (_e, id: string) => {
    const config = loadConfig();
    installPackage(config, id);
    saveConfig(config);
    await syncMcp(config);
    return { config, skills: skillsInfo(config) };
  });

  ipcMain.handle("store:uninstall", async (_e, id: string) => {
    const config = loadConfig();
    uninstallPackage(config, id);
    saveConfig(config);
    await syncMcp(config);
    return { config, skills: skillsInfo(config) };
  });

  ipcMain.handle("plugins:list", () => pluginsInfo(loadConfig()));

  ipcMain.handle("plugins:reload", () => {
    clearPluginsCache();
    return pluginsInfo(loadConfig());
  });

  ipcMain.handle("mcp:status", () => mcp.status());

  ipcMain.handle("mcp:reload", async () => {
    await mcp.reload(loadConfig().mcpServers ?? []);
    return mcp.status();
  });

  ipcMain.handle("models:list", async (_e, providerId?: string) => {
    const config = loadConfig();
    const provider = providerId
      ? config.providers.find((p) => p.id === providerId)
      : activeProvider(config);
    if (!provider) throw new Error("Провайдер не настроен");
    return listModels(provider);
  });

  ipcMain.handle("models:all", async (_e, providerId?: string) => {
    const config = loadConfig();
    const provider = providerId
      ? config.providers.find((p) => p.id === providerId)
      : activeProvider(config);
    if (!provider) throw new Error("Провайдер не настроен");
    return listAllModels(provider);
  });

  ipcMain.handle("approval:respond", (_e, id: string, decision: ApprovalDecision) => {
    const pending = pendingApprovals.get(id);
    if (pending) {
      pendingApprovals.delete(id);
      pending.resolve(decision);
    }
    return true;
  });
}

app.whenReady().then(async () => {
  migrateUserData();
  rotationStore = loadRotationStore();
  // Recompute time-based limit resets, so a restart does not "forget" that a
  // key rolled back into the pool (or is about to switch).
  if (reconcileRotation(loadConfig())) saveRotationStore();
  registerIpc();
  const servers = loadConfig().mcpServers ?? [];
  lastMcpJson = JSON.stringify(servers);
  await mcp.reload(servers);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  if (rotationSaveTimer) {
    clearTimeout(rotationSaveTimer);
    rotationSaveTimer = null;
  }
  saveRotationStore();
  void mcp.closeAll();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
