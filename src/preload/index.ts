import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  AgentEvent,
  AppConfig,
  ApprovalDecision,
  AttachmentMeta,
  McpServerStatus,
  RoleRotationStatus,
  Session,
  SessionMeta,
  SessionStats,
  SkillsInfo,
  PluginsInfo,
  StoreEntry,
  ToolInfo,
} from "../shared/types";

/** Typed surface exposed to the renderer as `window.harness`. */
const api = {
  getConfig: (): Promise<AppConfig> => ipcRenderer.invoke("config:get"),
  setConfig: (config: AppConfig): Promise<boolean> =>
    ipcRenderer.invoke("config:set", config),

  listSessions: (): Promise<SessionMeta[]> => ipcRenderer.invoke("session:list"),
  createSession: (): Promise<Session> => ipcRenderer.invoke("session:create"),
  loadSession: (id: string): Promise<Session | null> =>
    ipcRenderer.invoke("session:load", id),
  deleteSession: (id: string): Promise<boolean> =>
    ipcRenderer.invoke("session:delete", id),
  setSessionFolder: (id: string, folderId: string | null): Promise<Session> =>
    ipcRenderer.invoke("session:setFolder", id, folderId),
  setSessionWorkspace: (id: string, workspace: string | null): Promise<Session> =>
    ipcRenderer.invoke("session:setWorkspace", id, workspace),
  sessionStats: (id: string): Promise<SessionStats> =>
    ipcRenderer.invoke("session:stats", id),
  sessionCompact: (id: string): Promise<Session> =>
    ipcRenderer.invoke("session:compact", id),

  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("dialog:pickFolder"),
  pickFiles: (): Promise<AttachmentMeta[]> => ipcRenderer.invoke("files:pick"),
  pickWallpaper: (): Promise<string | null> => ipcRenderer.invoke("wallpaper:pick"),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),

  minimizeWindow: (): Promise<boolean> => ipcRenderer.invoke("window:minimize"),
  toggleMaximizeWindow: (): Promise<boolean> => ipcRenderer.invoke("window:toggleMaximize"),
  closeWindow: (): Promise<boolean> => ipcRenderer.invoke("window:close"),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke("window:isMaximized"),
  onWindowMaximized: (cb: (maximized: boolean) => void): (() => void) => {
    const handler = (_e: unknown, maximized: boolean) => cb(maximized);
    ipcRenderer.on("window:maximized", handler);
    return () => ipcRenderer.removeListener("window:maximized", handler);
  },

  memoryRead: (workspace?: string): Promise<string> =>
    ipcRenderer.invoke("memory:read", workspace),
  memoryWrite: (workspace: string | null, text: string): Promise<boolean> =>
    ipcRenderer.invoke("memory:write", workspace, text),

  send: (
    sessionId: string,
    text: string,
    attachments: AttachmentMeta[] = [],
  ): Promise<void> => ipcRenderer.invoke("session:send", sessionId, text, attachments),
  stop: (sessionId: string): Promise<boolean> =>
    ipcRenderer.invoke("session:stop", sessionId),

  listTools: (): Promise<ToolInfo[]> => ipcRenderer.invoke("tools:list"),
  listModels: (providerId?: string): Promise<string[]> =>
    ipcRenderer.invoke("models:list", providerId),
  listAllModels: (providerId?: string): Promise<string[]> =>
    ipcRenderer.invoke("models:all", providerId),
  respondApproval: (id: string, decision: ApprovalDecision): Promise<boolean> =>
    ipcRenderer.invoke("approval:respond", id, decision),

  mcpStatus: (): Promise<McpServerStatus[]> => ipcRenderer.invoke("mcp:status"),
  mcpReload: (): Promise<McpServerStatus[]> => ipcRenderer.invoke("mcp:reload"),
  rotationStatus: (): Promise<RoleRotationStatus[]> => ipcRenderer.invoke("rotation:status"),
  skillsList: (): Promise<SkillsInfo> => ipcRenderer.invoke("skills:list"),
  storeList: (): Promise<StoreEntry[]> => ipcRenderer.invoke("store:list"),
  checkTools: (names: string[]): Promise<Record<string, boolean>> =>
    ipcRenderer.invoke("env:check", names),
  storeInstall: (id: string): Promise<{ config: AppConfig; skills: SkillsInfo }> =>
    ipcRenderer.invoke("store:install", id),
  storeUninstall: (id: string): Promise<{ config: AppConfig; skills: SkillsInfo }> =>
    ipcRenderer.invoke("store:uninstall", id),
  pluginsList: (): Promise<PluginsInfo> => ipcRenderer.invoke("plugins:list"),
  pluginsReload: (): Promise<PluginsInfo> => ipcRenderer.invoke("plugins:reload"),

  onEvent: (cb: (event: AgentEvent) => void): (() => void) => {
    const handler = (_e: unknown, event: AgentEvent) => cb(event);
    ipcRenderer.on("agent:event", handler);
    return () => ipcRenderer.removeListener("agent:event", handler);
  },
};

export type HarnessApi = typeof api;

contextBridge.exposeInMainWorld("harness", api);
