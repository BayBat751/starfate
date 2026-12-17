// Types shared between the main process, the preload bridge and the renderer.

export type Role = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    /** Raw JSON string with the arguments, exactly as the model produced it. */
    arguments: string;
  };
}

export interface ChatMessage {
  role: Role;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
  /** Files attached to a user message; their text is inlined before sending. */
  attachments?: AttachmentMeta[];
  /** Name of the pipeline role that produced this message, if any. */
  agent?: string;
  /** Model reasoning ("thinking") that preceded this answer, if provided. */
  reasoning?: string;
  /** How long the model spent thinking (ms), when reasoning is present. */
  thinkingMs?: number;
  /** Token usage reported by the provider for this assistant turn. */
  usage?: MessageUsage;
}

/** Token usage reported by the provider for one assistant turn. */
export interface MessageUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  reasoning_tokens?: number;
  cache_read?: number;
  cache_write?: number;
  total_tokens?: number;
}

/** A file the user attached; contents are read from disk when the message is sent. */
export interface AttachmentMeta {
  name: string;
  path: string;
}

/** A single configured model endpoint (cloud or local). */
export interface ProviderConfig {
  id: string;
  name: string;
  /** OpenAI-compatible base URL, e.g. https://api.openai.com/v1 */
  baseURL: string;
  apiKey: string;
  model: string;
  /** Wire format for requests. Defaults to "openai". */
  apiFormat?: ApiFormat;
  /** Per-model configuration: context, output limit, modalities, capabilities. */
  modelConfigs?: ModelConfig[];
  /** Legacy plain model list (still read for backwards compatibility). */
  models?: string[];
  /** Model ids hidden from the picker (toggled off in the settings list). */
  disabledModels?: string[];
  /** Whether to query GET /models for the model list. Defaults to true. */
  fetchModels?: boolean;
  /** Whether this provider can be used. Defaults to true. */
  enabled?: boolean;
}

/** Wire format used to talk to a provider. */
export type ApiFormat = "openai" | "anthropic";

/** Input modalities a model accepts. */
export type ModelInputType = "text" | "image" | "video" | "pdf";

/** How our reasoning effort maps onto a provider parameter. */
export type ReasoningParam = "reasoning_effort" | "thinking" | "none";

/** Per-model configuration shown in the model list / edit dialog. */
export interface ModelConfig {
  id: string;
  /** Context window in tokens. */
  contextWindow?: number;
  /** Maximum output tokens. */
  maxOutputTokens?: number;
  /** Accepted input modalities; defaults to text when unset. */
  inputTypes?: ModelInputType[];
  /** Supports structured / JSON output. */
  structuredOutput?: boolean;
  /** Native web search. */
  webSearch?: boolean;
  /** Allows system messages in the middle of the dialogue. */
  systemInDialog?: boolean;
  /** Reasoning levels offered, ordered low → high (e.g. ["low","medium","high"]). */
  reasoningLevels?: string[];
  /** Parameter used to control reasoning for this model. */
  reasoningParam?: ReasoningParam;
  /** Whether the model appears in the picker. Defaults to true. */
  enabled?: boolean;
}

/** What to do when the agent wants to call a tool. */
export type PermissionMode = "allow" | "ask" | "deny";

/** Per-tool policy, keyed by tool name. */
export type ToolPermissions = Record<string, PermissionMode>;

/** Reasoning effort passed to models that support it (OpenAI-style). */
export type EffortLevel = "default" | "low" | "medium" | "high" | "max";

/** Built-in role templates the user can pick from (instead of typing a name). */
export type RolePresetId = "planner" | "executor" | "designer" | "reviewer" | "custom";

export interface AppConfig {
  providers: ProviderConfig[];
  activeProviderId: string;
  /** Working directory the tools are sandboxed to. */
  workspace: string;
  systemPrompt: string;
  permissions: ToolPermissions;
  effort: EffortLevel;
  mcpServers: McpServerConfig[];
  /** Project notes file (relative to the workspace) injected into the system prompt. */
  memoryFile: string;
  /** Run the role pipeline instead of a single agent. */
  pipelineEnabled: boolean;
  pipeline: AgentRole[];
  /** Settings for subagents spawned by the `spawn_agents` tool. */
  subagents: SubagentConfig;
  /** Folders used to group chats in the sidebar. */
  chatFolders: ChatFolder[];
  /** Skills (SKILL.md folders) loaded into the agent. */
  skills: SkillSettings;
  /** JS plugins (extra tools + system prompt + request hooks). */
  plugins: PluginSettings;
  /** Request-compression settings (see ContextSettings). */
  context: ContextSettings;
  /** Tool-call approval / LLM verification settings. */
  verifier: VerifierSettings;
  /** UI theme. */
  theme: ThemeName;
  /** Background wallpaper + glass panel transparency/blur. */
  wallpaper: WallpaperSettings;
  /** Whether to render the model's reasoning blocks. */
  showReasoning: boolean;
}

export type ThemeName =
  | "ukraine"
  | "discord"
  | "obsidian"
  | "zone"
  | "midnight"
  | "paper"
  | "vanilla"
  | "matcha";

/** Built-in animated wallpaper presets (drawn on a canvas in the renderer). */
export type WallpaperPresetId = "vanilla-waves" | "matcha-latte" | "aurora" | "starfield";

export type WallpaperKind = "none" | "preset" | "image" | "video";

/** Wallpaper selection + glassmorphism controls. */
export interface WallpaperSettings {
  kind: WallpaperKind;
  /** Preset id when kind === "preset". */
  preset?: WallpaperPresetId;
  /** Absolute file path when kind === "image" or "video". */
  path?: string;
  /** Panel background opacity, 0.35..1 (1 = solid). */
  opacity: number;
  /** Backdrop blur in pixels, 0..40. */
  blur: number;
}

/** A folder that groups chats in the sidebar. */
export interface ChatFolder {
  id: string;
  name: string;
}

/** Settings for the skills system. */
export interface SkillSettings {
  /** When false, skills are ignored entirely. */
  enabled: boolean;
  /** Skill names always inlined into the system prompt. */
  pinned: string[];
  /** Global skills directory (absolute); defaults to <userData>/skills. */
  globalDir?: string;
  /** Project skills directory, relative to the workspace. */
  projectDir: string;
}

/** A discovered skill (SKILL.md folder). */
export interface SkillInfo {
  name: string;
  description: string;
  scope: "global" | "project";
  /** Absolute path to the skill's SKILL.md. */
  path: string;
}

/** Skills overview returned to the settings UI. */
export interface SkillsInfo {
  enabled: boolean;
  globalDir: string;
  projectDir: string;
  skills: SkillInfo[];
}

/**
 * One ready-made package in the built-in store. A package may ship a skill
 * (SKILL.md text), an MCP server config, or both at once — so a single click
 * installs a fully wired-up capability.
 */
export interface StorePackage {
  id: string;
  name: string;
  description: string;
  /** Free-form tags used for filtering (e.g. "дизайн", "3d", "gamedev"). */
  tags: string[];
  /** Skill payload written to the global skills folder. */
  skill?: { name: string; description: string; body: string };
  /** MCP server payload appended to `config.mcpServers`. */
  mcp?: { name: string; command: string; args: string[]; env: Record<string, string> };
  /** Commands this package needs on PATH (checked in the store UI). */
  tools?: string[];
  /** Manual prerequisites the user must satisfy (shown in the UI). */
  requires?: string[];
  /** Link to docs / the upstream project. */
  source?: string;
}

/** A store package plus whether it is currently installed. */
export interface StoreEntry extends StorePackage {
  installed: boolean;
}

/** Settings for JS plugins. */
export interface PluginSettings {
  enabled: boolean;
  /** Project plugins directory, relative to the workspace. */
  projectDir: string;
}

/**
 * Tool-call approval: optionally auto-approve, and optionally vet each call
 * with an LLM so suspicious/destructive commands still go to a human.
 */
export interface VerifierSettings {
  /** Auto-approve tool calls that would otherwise ask (no LLM check). */
  autoApprove: boolean;
  /** Ask an LLM to vet the call; a "suspicious" verdict goes to a human. */
  verify: boolean;
  /** Provider id used as the checker (OpenAI-compatible, e.g. OpenRouter). */
  providerId?: string;
  /** Model id for the checker; empty = the provider's default model. */
  model?: string;
  /** Extra rules appended to the checker prompt. */
  prompt?: string;
  /** Per-check timeout in milliseconds (default 8000). */
  timeoutMs?: number;
}

/**
 * Token-saving knobs applied to the *outgoing request* only: the stored chat
 * history is never modified. Older tool outputs are trimmed to a fragment and
 * old attachments are not re-sent in full.
 */
export interface ContextSettings {
  /** Master switch for request compression. */
  prune: boolean;
  /** How many of the most recent tool results to keep in full. */
  keepToolResults: number;
  /** Characters kept from an older, trimmed tool result. */
  prunedToolChars: number;
  /** How many recent user messages keep their attachments inlined in full. */
  keepAttachmentMessages: number;
  /** Automatically summarise history when it fills ~75% of the context window. */
  autoCompact: boolean;
}

/** A loaded JS plugin. */
export interface PluginInfo {
  name: string;
  scope: "global" | "project";
  path: string;
  /** Names of the tools the plugin registered. */
  tools: string[];
  error?: string;
}

/** Plugins overview returned to the settings UI. */
export interface PluginsInfo {
  enabled: boolean;
  globalDir: string;
  projectDir: string;
  plugins: PluginInfo[];
}

/** Settings for parallel subagents spawned by the `spawn_agents` tool. */
export interface SubagentConfig {
  /** When false, the agent is not offered the `spawn_agents` tool. */
  enabled: boolean;
  /** Provider (endpoint + key) used by subagents; empty = inherit the parent's. */
  providerId?: string;
  /** Model override for subagents; empty = the provider's default model. */
  model?: string;
  /** Extra system instructions prepended for every subagent. */
  systemPrompt: string;
  /** Maximum number of subagents running at the same time. */
  maxParallel: number;
}

/** One stage of the role pipeline (planner, executor, reviewer, …). */
export interface AgentRole {
  id: string;
  name: string;
  /** Which built-in template this role was created from. */
  kind?: RolePresetId;
  prompt: string;
  /** Whether this role may call tools. */
  tools: boolean;
  /** Provider (API key + endpoint) used for this role; empty = active provider. */
  providerId?: string;
  /** Multiple providers/keys; the role rotates through them. */
  providerIds?: string[];
  /** Rotate to the next key after spending this many tokens (0/undefined = off). */
  rotateEveryTokens?: number;
  /** Rotate to the next key after this many minutes (0/undefined = off). */
  rotateEveryMinutes?: number;
  /** Bring an exhausted key back after this many minutes (0/undefined = off). */
  rotateResetMinutes?: number;
  /** Per-API reset interval (minutes); overrides `rotateResetMinutes` for that key. */
  resetMinutesByProvider?: Record<string, number>;
  /** Optional model override for this role. */
  model?: string;
  /** Optional reasoning-effort override for this role (default = global). */
  effort?: EffortLevel;
  /** Run several workers for this stage at the same time (fan-out). */
  parallel?: boolean;
  /** Number of parallel workers when `parallel` is set. */
  workers?: number;
  /** Skills available to this role (names); undefined = all skills. */
  skills?: string[];
  /** Tools offered to this role (names); undefined = all tools. */
  toolList?: string[];
  enabled: boolean;
}

/** Status of one API key (provider) inside a role's rotation. */
export interface RotationKeyStatus {
  providerId: string;
  providerName: string;
  /** Tokens spent on this key since the last reset. */
  spent: number;
  /** Token limit per key (0 = unlimited). */
  limit: number;
  /** Reset interval for this key in minutes (0 = no limit). */
  resetMinutes: number;
  /** True when the key is on the weekly (7-day) reset cadence. */
  weekly: boolean;
  /** Milliseconds until the limit resets (0 when not applicable). */
  resetInMs: number;
  /** Tokens left before the key rotates (0 when unlimited or exhausted). */
  remainingTokens: number;
  /** True when the key is close to its limit and a switch is coming soon. */
  nearLimit: boolean;
  /** True when the key hit its limit and is currently out of rotation. */
  exhausted: boolean;
}

/** Rotation status for one role, shown in the settings UI. */
export interface RoleRotationStatus {
  roleId: string;
  keys: RotationKeyStatus[];
}

/** A local MCP server launched over stdio. */export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
}

export interface McpServerStatus {
  id: string;
  name: string;
  toolCount: number;
  error?: string;
}

/** How the user answered a pending approval request. */
export type ApprovalDecision = "once" | "session" | "always" | "deny";

export interface ToolInfo {
  name: string;
  description: string;
}

export interface SessionMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Folder this chat belongs to, if any. */
  folderId?: string;
}

/** A single step of the agent's plan for the current task. */
export interface PlanItem {
  step: string;
  status: "pending" | "in_progress" | "done";
}

/** Aggregated usage / context statistics for a session (opencode-style). */
export interface SessionStats {
  title: string;
  messages: number;
  userMessages: number;
  assistantMessages: number;
  provider: string;
  model: string;
  contextLimit: number;
  /** Total tokens spent across the session (cumulative). */
  totalTokens: number;
  /** Current conversation size in tokens (last request + answer). */
  contextTokens: number;
  /** contextTokens / contextLimit, clamped to 0..1. */
  usagePercent: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheRead: number;
  cacheWrite: number;
  createdAt: number;
  updatedAt: number;
}

export interface Session extends SessionMeta {
  messages: ChatMessage[];
  plan?: PlanItem[];
  /** Per-chat working directory; falls back to the global workspace when unset. */
  workspace?: string;
}

/** Events pushed from the main process to the renderer while an agent runs. */
export type AgentEvent =
  | { type: "delta"; sessionId: string; text: string; subagent?: string }
  | { type: "reasoning"; sessionId: string; text: string; subagent?: string }
  | {
      type: "tool_start";
      sessionId: string;
      id: string;
      name: string;
      args: string;
      subagent?: string;
    }
  | {
      type: "tool_end";
      sessionId: string;
      id: string;
      name: string;
      result: string;
      isError?: boolean;
      subagent?: string;
    }
  | {
      type: "approval_request";
      sessionId: string;
      id: string;
      name: string;
      args: string;
      /** Why the call was escalated (from the LLM verifier), if any. */
      reason?: string;
    }
  | { type: "assistant_done"; sessionId: string; message: ChatMessage; subagent?: string }
  | { type: "plan"; sessionId: string; items: PlanItem[] }
  | { type: "stage"; sessionId: string; name: string; index: number; total: number }
  | {
      type: "rotation";
      sessionId: string;
      from: string;
      to: string;
      reason: string;
      /** True when the switch was caused by hitting a key's limit. */
      limit?: boolean;
    }
  | {
      type: "subagent";
      sessionId: string;
      id: string;
      name: string;
      index: number;
      total: number;
      status: "start" | "done" | "error";
      result?: string;
    }
  | { type: "done"; sessionId: string }
  | { type: "notice"; sessionId: string; text: string }
  | { type: "error"; sessionId: string; message: string };
