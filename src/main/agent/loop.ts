import fs from "node:fs";
import path from "node:path";
import type {
  AgentEvent,
  ApiFormat,
  ChatMessage,
  ContextSettings,
  EffortLevel,
  PlanItem,
  ReasoningParam,
  Session,
  SkillInfo,
  ToolCall,
} from "../../shared/types";
import {
  refreshKeyLimits,
  type RotationKeyState,
  type RotationState,
} from "../../shared/rotation";
import { DEFAULT_CONTEXT, prepareRequest } from "./context";
import { streamChat, type ToolSpec } from "./provider";
import { executeTool, skillSpec, spawnAgentsSpec, toolSpecs, type ToolContext } from "./tools";

const MAX_STEPS = 25;

export interface RunProvider {
  id?: string;
  name?: string;
  baseURL: string;
  apiKey: string;
  model: string;
  effort?: EffortLevel;
  apiFormat?: ApiFormat;
  maxTokens?: number;
  reasoningParam?: ReasoningParam;
}

/**
 * Lets a role cycle through several providers (keys) by tokens or time. Keys
 * that reach `everyTokens` are taken out of rotation until their reset interval
 * has passed (per-key, then every 7 days).
 */
export interface RotationPolicy {
  providers: RunProvider[];
  /** Rotate to the next key after this many tokens (also the per-key limit). */
  everyTokens?: number;
  everyMinutes?: number;
  /** Per-key reset interval in minutes (first reset). 0/undefined = no limit. */
  resetMinutesFor?: (providerId: string) => number;
  state: RotationState;
  /** Called whenever the counters change, so the host can persist them. */
  onUpdate?: (state: RotationState) => void;
}

export interface RunOptions {
  session: Session;
  provider: RunProvider;
  /** Optional rotation across multiple providers/keys. */
  rotation?: RotationPolicy;
  systemPrompt: string;
  workspace: string;
  memoryFile: string;
  signal: AbortSignal;
  emit: (event: AgentEvent) => void;
  /** Called after every mutation so the session can be persisted. */
  onPersist: () => void;
  /** Returns true if the tool call is approved, false if the user denied it. */
  confirm: (name: string, args: string) => Promise<boolean>;
  /** Extra tools (e.g. from MCP servers) offered to the model. */
  externalTools?: ToolSpec[];
  /** Executes an external tool by name. */
  callExternal?: (name: string, args: string) => Promise<string>;
  /** Role pipeline stage name; labels produced messages. */
  stageName?: string;
  /** Extra system instructions for this stage. */
  stagePrompt?: string;
  /** When false, no tools are offered to the model. */
  toolsEnabled?: boolean;
  /** Replaces the base system prompt (used for isolated subagent runs). */
  systemOverride?: string;
  /** Tags every emitted event with this id, so the UI can route parallel streams. */
  subagentId?: string;
  /** When false, the `spawn_agents` tool is not offered (prevents nesting). */
  allowSpawn?: boolean;
  /** Settings for subagents spawned via `spawn_agents`. */
  subagentConfig?: SubagentConfig;
  /** Discovered skills, offered through the `skill` tool. */
  skills?: SkillInfo[];
  /** Skills section appended to the system prompt (list + pinned bodies). */
  skillsPrompt?: string;
  /** Hook that may mutate the outgoing request (used by plugins). */
  beforeRequest?: (request: PluginRequest) => void | Promise<void>;
  /** Hook that may mutate the model response before it enters the session. */
  afterResponse?: (response: PluginResponse) => void | Promise<void>;
  /** Called for every agent event (used by plugins for observability). */
  onEvent?: (event: AgentEvent) => void;
  /** Request-compression settings (see prepareRequest). */
  context?: ContextSettings;
  /** When set, only these tool names are offered (per-role trimming). */
  toolAllowlist?: string[];
}

/** The outgoing request, exposed to plugin `beforeRequest` hooks. */
export interface PluginRequest {
  model: string;
  effort?: EffortLevel;
  messages: ChatMessage[];
  tools: ToolSpec[];
}

/** The model response, exposed to plugin `afterResponse` hooks. */
export interface PluginResponse {
  model: string;
  text: string;
  reasoning: string;
  toolCalls: ToolCall[];
}

/** Settings needed by the loop to launch parallel subagents. */
export interface SubagentConfig {
  enabled: boolean;
  /** Provider for spawned subagents; falls back to the parent's provider. */
  provider?: RunProvider;
  /** Extra system instructions prepended for each subagent. */
  systemPrompt?: string;
  maxParallel: number;
}

/**
 * Runs async tasks with a bounded number of them in flight at the same time.
 * Results keep the order of the input tasks.
 */
export async function runWithLimit<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  const workers = Math.max(1, Math.min(Math.floor(limit) || 1, tasks.length));
  const runners = Array.from({ length: workers }, async () => {
    for (;;) {
      const index = next++;
      if (index >= tasks.length) return;
      results[index] = await tasks[index]();
    }
  });
  await Promise.all(runners);
  return results;
}

function readNotes(workspace: string, memoryFile: string): string | null {
  if (!memoryFile) return null;
  const file = path.isAbsolute(memoryFile) ? memoryFile : path.join(workspace, memoryFile);
  try {
    const text = fs.readFileSync(file, "utf8").trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

function parsePlan(raw: string): PlanItem[] {
  try {
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    return items
      .filter((item: any) => item && typeof item.step === "string")
      .map((item: any) => ({
        step: item.step,
        status: ["pending", "in_progress", "done"].includes(item.status)
          ? item.status
          : "pending",
      }));
  } catch {
    return [];
  }
}

/** Builds the message list sent to the model, adding this stage's instructions. */
function buildRequest(o: RunOptions): ChatMessage[] {
  const messages = prepareRequest(o.session.messages, o.context ?? DEFAULT_CONTEXT);
  if (!o.stageName || !o.stagePrompt) return messages;
  const suffix = `\n\n## Роль: ${o.stageName}\n${o.stagePrompt}`;
  return messages.map((message, index) =>
    index === 0 && message.role === "system"
      ? { ...message, content: `${message.content ?? ""}${suffix}` }
      : message,
  );
}

/**
 * Runs the agent loop: ask the model, execute any requested tools, feed the
 * results back and repeat until the model answers without tool calls.
 */
export async function runAgent(o: RunOptions): Promise<void> {
  const sid = o.session.id;
  const ctx: ToolContext = { workspace: o.workspace, memoryFile: o.memoryFile };
  const externalTools = o.externalTools ?? [];
  const externalNames = new Set(externalTools.map((t) => t.function.name));
  const canSpawn =
    o.toolsEnabled !== false &&
    o.allowSpawn !== false &&
    !!o.subagentConfig &&
    o.subagentConfig.enabled;
  const canSkill = o.toolsEnabled !== false && !!o.skills && o.skills.length > 0;
  const allow = o.toolAllowlist;
  const isAllowed = (name: string) => !allow || allow.includes(name);
  const specs =
    o.toolsEnabled === false
      ? []
      : [
          ...toolSpecs(),
          ...(canSpawn ? [spawnAgentsSpec()] : []),
          ...(canSkill ? [skillSpec()] : []),
          ...externalTools,
        ].filter((spec) => isAllowed(spec.function.name));

  // Tag every event with the subagent id (when running an isolated subagent) so
  // the renderer can route several parallel streams into separate cards.
  const emit: (event: AgentEvent) => void = (event) => {
    const tagged = o.subagentId
      ? ({ ...event, subagent: o.subagentId } as AgentEvent)
      : event;
    o.onEvent?.(tagged);
    o.emit(tagged);
  };

  const rotation =
    o.rotation && o.rotation.providers.length > 0 ? o.rotation : undefined;
  const providers = rotation?.providers ?? [o.provider];
  const state: RotationState = rotation?.state ?? {
    order: [],
    keys: {},
    index: 0,
    lastSwitch: Date.now(),
  };
  if (providers.length > 0) {
    state.index = ((state.index % providers.length) + providers.length) % providers.length;
  }

  const providerName = (p: RunProvider) => p.name || p.model || "API";
  const providerKey = (p: RunProvider) => p.id || p.model;
  const estimateTokens = (text: string) => Math.ceil((text?.length ?? 0) / 4);
  const promptChars = () =>
    o.session.messages.reduce((sum, message) => sum + (message.content?.length ?? 0), 0);

  const resetMinutesForKey = (p: RunProvider) =>
    rotation?.resetMinutesFor?.(providerKey(p)) ?? 0;
  const keyState = (p: RunProvider): RotationKeyState =>
    (state.keys[providerKey(p)] ??= { spent: 0, lastUsed: 0 });

  // A key is out of rotation when it hit its token limit and has a reset
  // interval configured for it.
  const isExhausted = (p: RunProvider) => {
    const limit = rotation?.everyTokens ?? 0;
    return limit > 0 && resetMinutesForKey(p) > 0 && keyState(p).spent >= limit;
  };

  // Applies the per-key reset schedule (first after N minutes, then weekly).
  const refreshLimits = () => {
    if (!rotation) return;
    const now = Date.now();
    let changed = false;
    for (const p of providers) {
      if (refreshKeyLimits(keyState(p), resetMinutesForKey(p), now)) changed = true;
    }
    if (changed) rotation.onUpdate?.(state);
  };

  const switchTo = (index: number, reason: string, limit = false) => {
    const from = providers[state.index];
    const target = providers[index];
    state.index = index;
    state.lastSwitch = Date.now();
    // A key without a reset interval is reusable right away.
    if (!((rotation?.everyTokens ?? 0) > 0 && resetMinutesForKey(target) > 0)) {
      keyState(target).spent = 0;
    }
    rotation?.onUpdate?.(state);
    emit({
      type: "rotation",
      sessionId: sid,
      from: providerName(from),
      to: providerName(target),
      reason,
      limit,
    });
  };

  const advance = (reason: string, limit = false) => {
    for (let i = 1; i <= providers.length; i++) {
      const index = (state.index + i) % providers.length;
      if (!isExhausted(providers[index])) {
        switchTo(index, reason, limit);
        return;
      }
    }
    // Every key is exhausted: wait on the one whose reset comes soonest.
    let best = state.index;
    let bestAt = Number.POSITIVE_INFINITY;
    providers.forEach((p, index) => {
      const key = keyState(p);
      const resetMinutes = resetMinutesForKey(p);
      const at = key.firstResetDone && key.nextResetAt
        ? key.nextResetAt
        : key.lastUsed > 0 && resetMinutes > 0
          ? key.lastUsed + resetMinutes * 60000
          : Number.POSITIVE_INFINITY;
      if (at < bestAt) {
        bestAt = at;
        best = index;
      }
    });
    // Already waiting on the best key: nothing to switch, do not spam notices.
    if (best === state.index) return;
    switchTo(best, "лимит, ожидание сброса", true);
  };

  const maybeRotate = () => {
    if (!rotation || providers.length <= 1) return;
    refreshLimits();
    const key = keyState(providers[state.index]);
    const byTokens = rotation.everyTokens ? key.spent >= rotation.everyTokens : false;
    const byTime = rotation.everyMinutes
      ? (Date.now() - state.lastSwitch) / 60000 >= rotation.everyMinutes
      : false;
    if (!byTokens && !byTime) return;
    advance(byTokens ? "токены" : "время", byTokens);
  };

  if (!o.session.messages.some((m) => m.role === "system")) {
    const notes = readNotes(o.workspace, o.memoryFile);
    const platform =
      process.platform === "win32"
        ? "Windows; команды идут через cmd — используй dir/type/findstr, а не Unix cat/ls/grep"
        : process.platform === "darwin"
          ? "macOS; команды идут через sh"
          : "Linux; команды идут через sh";
    const systemContent = [
      o.systemOverride ?? o.systemPrompt,
      `Среда: ${platform}. Текущая папка — рабочая папка проекта; отвечай на языке пользователя.`,
      "Веди план задачи инструментом update_plan: составь шаги и отмечай выполненные.",
      o.skillsPrompt ?? "",
      notes ? `# Заметки проекта (${o.memoryFile})\n${notes}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    o.session.messages.unshift({ role: "system", content: systemContent });
    o.onPersist();
  }

  // A request that fails because of the key/quota (or the network) is retried on
  // the next key in the rotation pool, so one exhausted key does not stop a run.
  const isKeyError = (err: any): boolean => {
    if (err?.name === "AbortError") return false;
    const match = String(err?.message ?? err).match(/HTTP (\d{3})/);
    if (!match) return true; // network / transport error
    const status = Number(match[1]);
    return (
      status === 401 ||
      status === 402 ||
      status === 403 ||
      status === 408 ||
      status === 409 ||
      status === 429 ||
      status >= 500
    );
  };
  const briefError = (err: any) =>
    String(err?.message ?? err)
      .replace(/\s+/g, " ")
      .slice(0, 90);

  for (let step = 0; step < MAX_STEPS; step++) {
    maybeRotate();
    let provider = providers[state.index];
    let reasoning = "";
    let reasoningStart = 0;
    let result: Awaited<ReturnType<typeof streamChat>> | null = null;
    let lastError: any = null;
    let request: PluginRequest | null = null;
    // One attempt per key: on a key error try the next one before giving up.
    const attempts = rotation && providers.length > 1 ? providers.length : 1;

    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) {
        const nextIndex = (state.index + 1) % providers.length;
        switchTo(nextIndex, `ошибка ключа: ${briefError(lastError)}`, true);
      }
      provider = providers[state.index];
      reasoning = "";
      reasoningStart = 0;
      request = {
        model: provider.model,
        effort: provider.effort,
        messages: buildRequest(o),
        tools: specs,
      };
      if (o.beforeRequest) await o.beforeRequest(request);

      try {
        result = await streamChat({
          ...provider,
          model: request.model,
          effort: request.effort,
          messages: request.messages,
          tools: request.tools,
          signal: o.signal,
          onDelta: (text) => emit({ type: "delta", sessionId: sid, text }),
          onReasoning: (text) => {
            if (!reasoningStart) reasoningStart = Date.now();
            reasoning += text;
            emit({ type: "reasoning", sessionId: sid, text });
          },
        });
        break;
      } catch (err) {
        if (o.signal.aborted || !rotation || providers.length <= 1 || !isKeyError(err)) {
          throw err;
        }
        lastError = err;
      }
    }
    if (!result) throw lastError ?? new Error("Нет доступных ключей для запроса");

    // Let plugins post-process the response before it enters the conversation.
    const response: PluginResponse = {
      model: request!.model,
      text: result.content,
      reasoning,
      toolCalls: result.tool_calls,
    };
    if (o.afterResponse) await o.afterResponse(response);

    const tokens =
      result.usage?.total_tokens ??
      Math.ceil(promptChars() / 4) + estimateTokens(response.text);
    const activeKey = keyState(provider);
    activeKey.spent += tokens;
    activeKey.lastUsed = Date.now();
    rotation?.onUpdate?.(state);

    const assistant: ChatMessage = {
      role: "assistant",
      content: response.text || null,
    };
    if (o.stageName) assistant.agent = o.stageName;
    if (response.reasoning) {
      assistant.reasoning = response.reasoning;
      if (reasoningStart) assistant.thinkingMs = Date.now() - reasoningStart;
    }
    if (response.toolCalls.length > 0) assistant.tool_calls = response.toolCalls;
    if (result.usage) {
      assistant.usage = {
        prompt_tokens: result.usage.prompt_tokens,
        completion_tokens: result.usage.completion_tokens,
        total_tokens: result.usage.total_tokens,
        cache_read: result.usage.cache_read,
        cache_write: result.usage.cache_write,
        reasoning_tokens:
          result.usage.reasoning_tokens ??
          (response.reasoning ? estimateTokens(response.reasoning) : undefined),
      };
    }
    o.session.messages.push(assistant);
    o.onPersist();

    if (response.toolCalls.length === 0) {
      emit({ type: "assistant_done", sessionId: sid, message: assistant });
      return;
    }

    for (const call of response.toolCalls) {
      emit({
        type: "tool_start",
        sessionId: sid,
        id: call.id,
        name: call.function.name,
        args: call.function.arguments,
      });

      let output: string;
      let isError = false;
      try {
        if (!isAllowed(call.function.name)) {
          throw new Error(`Инструмент «${call.function.name}» отключён для этой роли.`);
        }
        const approved = await o.confirm(call.function.name, call.function.arguments);
        if (!approved) {
          output = "Отклонено пользователем: вызов инструмента не разрешён.";
          isError = true;
        } else if (call.function.name === "update_plan") {
          const items = parsePlan(call.function.arguments);
          o.session.plan = items;
          // Subagents keep their own private plan; do not touch the main panel.
          if (!o.subagentId) emit({ type: "plan", sessionId: sid, items });
          output = `План обновлён (шагов: ${items.length}).`;
        } else if (call.function.name === "spawn_agents" && canSpawn) {
          output = await runSpawnedAgents(o, call.function.arguments);
        } else if (call.function.name === "skill" && canSkill) {
          output = readSkill(o, call.function.arguments);
        } else if (externalNames.has(call.function.name) && o.callExternal) {
          output = await o.callExternal(call.function.name, call.function.arguments);
        } else {
          output = await executeTool(call.function.name, call.function.arguments, ctx);
        }
      } catch (err: any) {
        output = `Error: ${err?.message ?? String(err)}`;
        isError = true;
      }

      emit({
        type: "tool_end",
        sessionId: sid,
        id: call.id,
        name: call.function.name,
        result: output,
        isError,
      });

      o.session.messages.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.function.name,
        content: output,
        ...(o.stageName ? { agent: o.stageName } : {}),
      });
      o.onPersist();
    }
  }

  emit({
    type: "error",
    sessionId: sid,
    message: `Достигнут лимит шагов (${MAX_STEPS}).`,
  });
}

/** Returns a skill's instructions by name (used by the `skill` tool). */
function readSkill(o: RunOptions, rawArgs: string): string {
  let name = "";
  try {
    name = String(JSON.parse(rawArgs || "{}").name ?? "").trim();
  } catch {
    name = "";
  }
  const skill = o.skills?.find((s) => s.name === name);
  if (!skill) {
    const names = (o.skills ?? []).map((s) => s.name).join(", ") || "—";
    throw new Error(`Скилл не найден: ${name || "(не указан)"}. Доступны: ${names}`);
  }
  try {
    return fs.readFileSync(skill.path, "utf8");
  } catch (err: any) {
    throw new Error(`Не удалось прочитать скилл ${name}: ${err?.message ?? err}`);
  }
}

interface SpawnedAgentArgs {
  name?: unknown;
  task?: unknown;
  context?: unknown;
}

/**
 * Handles the `spawn_agents` tool: launches the requested subagents in parallel
 * (bounded by `maxParallel`), each in an isolated conversation with its own
 * provider/model, and returns their combined final answers to the parent.
 */
async function runSpawnedAgents(o: RunOptions, rawArgs: string): Promise<string> {
  const cfg = o.subagentConfig;
  if (!cfg) throw new Error("Субагенты не настроены.");

  let parsed: { agents?: SpawnedAgentArgs[] };
  try {
    parsed = JSON.parse(rawArgs || "{}");
  } catch {
    throw new Error("spawn_agents: некорректный JSON аргументов.");
  }
  const requested = Array.isArray(parsed.agents) ? parsed.agents : [];
  const agents = requested
    .map((agent) => ({
      name: String(agent?.name ?? "").trim(),
      task: String(agent?.task ?? "").trim(),
      context: agent?.context ? String(agent.context) : "",
    }))
    .filter((agent) => agent.task.length > 0);

  if (agents.length === 0) {
    throw new Error("spawn_agents: пустой список задач.");
  }

  const total = agents.length;
  const provider = cfg.provider ?? o.provider;
  const systemOverride = [o.systemPrompt, cfg.systemPrompt].filter(Boolean).join("\n\n");

  const tasks = agents.map((agent, index) => async () => {
    const id = `sub-${Date.now().toString(36)}-${index}`;
    const name = agent.name || `Субагент ${index + 1}`;
    o.emit({
      type: "subagent",
      sessionId: o.session.id,
      id,
      name,
      index,
      total,
      status: "start",
    });

    const prompt = agent.context
      ? `${agent.task}\n\n## Дополнительный контекст\n${agent.context}`
      : agent.task;
    const messages: ChatMessage[] = [{ role: "user", content: prompt }];
    const sub: Session = { ...o.session, messages };

    let status: "done" | "error" = "done";
    try {
      await runAgent({
        ...o,
        session: sub,
        provider,
        rotation: undefined,
        onPersist: () => {},
        systemOverride,
        stageName: name,
        stagePrompt: undefined,
        toolsEnabled: true,
        subagentId: id,
        allowSpawn: false,
      });
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      status = "error";
      messages.push({ role: "assistant", content: `Ошибка: ${err?.message ?? err}` });
    }

    let finalText = "";
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message.role === "assistant" && message.content) {
        finalText = message.content;
        break;
      }
    }
    if (!finalText) finalText = "(субагент не вернул текстового ответа)";

    o.emit({
      type: "subagent",
      sessionId: o.session.id,
      id,
      name,
      index,
      total,
      status,
      result: finalText,
    });
    return { index, name, status, finalText };
  });

  const results = await runWithLimit(tasks, cfg.maxParallel);
  if (o.signal.aborted) {
    throw Object.assign(new Error("Прервано пользователем"), { name: "AbortError" });
  }

  return results
    .map((result) => {
      const head = `### ${result.name}${result.status === "error" ? " (ошибка)" : ""}`;
      return `${head}\n${result.finalText}`;
    })
    .join("\n\n");
}
