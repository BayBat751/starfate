import type {
  ApiFormat,
  ChatMessage,
  EffortLevel,
  ModelConfig,
  ProviderConfig,
  ReasoningParam,
  ToolCall,
} from "../../shared/types";

/** OpenAI-style function/tool description. */
export interface ToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface StreamOptions {
  baseURL: string;
  apiKey: string;
  model: string;
  effort?: EffortLevel;
  /** Wire format; defaults to OpenAI-compatible chat completions. */
  apiFormat?: ApiFormat;
  /** Maximum output tokens (required by the Anthropic Messages API). */
  maxTokens?: number;
  /** How reasoning effort is sent for this model. */
  reasoningParam?: ReasoningParam;
  messages: ChatMessage[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onReasoning: (text: string) => void;
}

export interface StreamResult {
  content: string;
  tool_calls: ToolCall[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    reasoning_tokens?: number;
    cache_read?: number;
    cache_write?: number;
    total_tokens?: number;
  };
}

function dedupeModels(models: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of models) {
    const id = String(raw ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

/** Returns the configuration for a specific model id, if any. */
export function findModelConfig(
  provider: ProviderConfig,
  modelId: string,
): ModelConfig | undefined {
  return provider.modelConfigs?.find((config) => config.id === modelId);
}

/** All model ids configured manually (regardless of enabled state). */
function manualModelIds(provider: ProviderConfig): string[] {
  const configured = (provider.modelConfigs ?? []).map((config) => config.id);
  const legacy = Array.isArray(provider.models) ? provider.models : [];
  return [...configured, ...legacy];
}

function authHeaders(provider: ProviderConfig): Record<string, string> {
  if (provider.apiFormat === "anthropic") {
    return {
      "x-api-key": provider.apiKey,
      "anthropic-version": "2023-06-01",
      ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
    };
  }
  return provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {};
}

async function fetchModelIds(provider: ProviderConfig): Promise<string[]> {
  if (provider.fetchModels === false) return [];
  try {
    const url = `${provider.baseURL.replace(/\/+$/, "")}/models`;
    const res = await fetch(url, { headers: authHeaders(provider) });
    if (!res.ok) return [];
    const json: any = await res.json().catch(() => ({}));
    const data = Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.models)
        ? json.models
        : [];
    return data
      .map((entry: any) => (typeof entry === "string" ? entry : entry?.id ?? entry?.name))
      .filter((id: unknown): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

/** Every known model id for a provider (manual + current + /models), unfiltered. */
export async function listAllModels(provider: ProviderConfig): Promise<string[]> {
  const manual = manualModelIds(provider);
  const current = provider.model ? [provider.model] : [];
  const fetched = await fetchModelIds(provider);
  const all = dedupeModels([...manual, ...current, ...fetched]);
  all.sort((a, b) => a.localeCompare(b));
  return all;
}

/** Model ids shown in the picker: all models except the ones toggled off. */
export async function listModels(provider: ProviderConfig): Promise<string[]> {
  const disabled = new Set(provider.disabledModels ?? []);
  const all = await listAllModels(provider);
  return all.filter((id) => !disabled.has(id));
}

/** Streams a chat completion, dispatching on the provider's wire format. */
export async function streamChat(opts: StreamOptions): Promise<StreamResult> {
  return opts.apiFormat === "anthropic"
    ? streamAnthropic(opts)
    : streamOpenAI(opts);
}

/** Reads an SSE body line by line, invoking `handleLine` for each raw line. */
async function readSse(
  body: ReadableStream<Uint8Array>,
  handleLine: (line: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      handleLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  if (buffer) handleLine(buffer);
}

/** OpenAI-compatible `/chat/completions` streaming. */
async function streamOpenAI(opts: StreamOptions): Promise<StreamResult> {
  const {
    baseURL,
    apiKey,
    model,
    effort,
    reasoningParam,
    maxTokens,
    messages,
    tools,
    signal,
    onDelta,
    onReasoning,
  } = opts;
  const url = `${baseURL.replace(/\/+$/, "")}/chat/completions`;

  const requestBody = (includeUsage: boolean) =>
    JSON.stringify({
      model,
      messages,
      tools: tools.length > 0 ? tools : undefined,
      // Only send reasoning_effort when the user picked one and the model uses
      // that parameter; many models reject the unknown parameter.
      ...(effort && effort !== "default" && reasoningParam !== "none"
        ? { reasoning_effort: effort }
        : {}),
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      stream: true,
      // Ask OpenAI-compatible servers to report token usage in the final chunk.
      ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
    });

  const doFetch = (includeUsage: boolean) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: requestBody(includeUsage),
      signal,
    });

  let res = await doFetch(true);
  // Some servers reject `stream_options`; retry once without it so usage is
  // simply reported by providers that send it anyway.
  if (!res.ok && (res.status === 400 || res.status === 422)) {
    res = await doFetch(false);
  }

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `HTTP ${res.status} ${res.statusText}${detail ? `: ${detail.slice(0, 500)}` : ""}`,
    );
  }

  let content = "";
  let usage: StreamResult["usage"];
  const toolAcc: Record<number, { id: string; name: string; args: string }> = {};

  await readSse(res.body, (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;

    let json: any;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }

    if (json.usage && typeof json.usage === "object") {
      const u = json.usage;
      usage = {
        prompt_tokens: u.prompt_tokens,
        completion_tokens: u.completion_tokens,
        total_tokens: u.total_tokens,
        reasoning_tokens: u.completion_tokens_details?.reasoning_tokens,
        cache_read:
          u.prompt_tokens_details?.cached_tokens ??
          u.cache_read_input_tokens ??
          u.prompt_cache_hit_tokens,
        cache_write: u.cache_creation_input_tokens ?? u.prompt_cache_miss_tokens,
      };
    }

    const delta = json.choices?.[0]?.delta;
    if (!delta) return;

    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      onDelta(delta.content);
    }

    const reasoning = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoning === "string" && reasoning) onReasoning(reasoning);

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const index: number = tc.index ?? 0;
        const entry = (toolAcc[index] ??= { id: "", name: "", args: "" });
        if (tc.id) entry.id = tc.id;
        if (tc.function?.name) entry.name += tc.function.name;
        if (tc.function?.arguments) entry.args += tc.function.arguments;
      }
    }
  });

  return { content, tool_calls: assembleToolCalls(toolAcc), usage };
}

/**
 * Converts our OpenAI-style message list into the Anthropic Messages format:
 * a top-level `system` string plus alternating messages with content blocks.
 */
function toAnthropicMessages(messages: ChatMessage[]): {
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: any[] }>;
} {
  const systemParts: string[] = [];
  const out: Array<{ role: "user" | "assistant"; content: any[] }> = [];
  const push = (role: "user" | "assistant", blocks: any[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };

  for (const message of messages) {
    if (message.role === "system") {
      if (message.content) systemParts.push(message.content);
      continue;
    }
    if (message.role === "user") {
      push("user", [{ type: "text", text: message.content ?? "" }]);
    } else if (message.role === "assistant") {
      const blocks: any[] = [];
      if (message.content) blocks.push({ type: "text", text: message.content });
      for (const call of message.tool_calls ?? []) {
        let input: unknown = {};
        try {
          input = JSON.parse(call.function.arguments || "{}");
        } catch {
          input = {};
        }
        blocks.push({ type: "tool_use", id: call.id, name: call.function.name, input });
      }
      if (blocks.length === 0) blocks.push({ type: "text", text: "" });
      push("assistant", blocks);
    } else if (message.role === "tool") {
      push("user", [
        {
          type: "tool_result",
          tool_use_id: message.tool_call_id,
          content: message.content ?? "",
        },
      ]);
    }
  }

  return { system: systemParts.join("\n\n"), messages: out };
}

function toAnthropicTools(tools: ToolSpec[]): any[] {
  return tools.map((tool) => ({
    name: tool.function.name,
    description: tool.function.description,
    input_schema: tool.function.parameters,
  }));
}

/** Anthropic Messages (`/v1/messages`) streaming. */
async function streamAnthropic(opts: StreamOptions): Promise<StreamResult> {
  const { baseURL, apiKey, model, maxTokens, messages, tools, signal, onDelta, onReasoning } = opts;
  const url = `${baseURL.replace(/\/+$/, "")}/messages`;
  const { system, messages: bodyMessages } = toAnthropicMessages(messages);

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      ...(apiKey ? { "x-api-key": apiKey, Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens ?? 4096,
      ...(system ? { system } : {}),
      messages: bodyMessages,
      ...(tools.length > 0 ? { tools: toAnthropicTools(tools) } : {}),
      stream: true,
    }),
    signal,
  });

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `HTTP ${res.status} ${res.statusText}${detail ? `: ${detail.slice(0, 500)}` : ""}`,
    );
  }

  let content = "";
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let cacheRead: number | undefined;
  let cacheWrite: number | undefined;
  const toolAcc: Record<number, { id: string; name: string; args: string }> = {};

  await readSse(res.body, (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;

    let json: any;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }

    switch (json.type) {
      case "message_start": {
        const u = json.message?.usage;
        if (u) {
          promptTokens = u.input_tokens ?? promptTokens;
          cacheRead = u.cache_read_input_tokens ?? cacheRead;
          cacheWrite = u.cache_creation_input_tokens ?? cacheWrite;
        }
        break;
      }
      case "content_block_start": {
        const block = json.content_block;
        if (block?.type === "tool_use") {
          const entry = (toolAcc[json.index ?? 0] ??= { id: "", name: "", args: "" });
          entry.id = block.id ?? entry.id;
          entry.name = block.name ?? entry.name;
        }
        break;
      }
      case "content_block_delta": {
        const delta = json.delta;
        if (!delta) break;
        if (delta.type === "text_delta" && delta.text) {
          content += delta.text;
          onDelta(delta.text);
        } else if (delta.type === "thinking_delta" && delta.thinking) {
          onReasoning(delta.thinking);
        } else if (delta.type === "input_json_delta") {
          const entry = (toolAcc[json.index ?? 0] ??= { id: "", name: "", args: "" });
          entry.args += delta.partial_json ?? "";
        }
        break;
      }
      case "message_delta": {
        const u = json.usage;
        completionTokens = u?.output_tokens ?? completionTokens;
        cacheRead = u?.cache_read_input_tokens ?? cacheRead;
        break;
      }
      default:
        break;
    }
  });

  const total =
    promptTokens !== undefined || completionTokens !== undefined
      ? (promptTokens ?? 0) + (completionTokens ?? 0)
      : undefined;

  return {
    content,
    tool_calls: assembleToolCalls(toolAcc),
    usage:
      promptTokens !== undefined || completionTokens !== undefined
        ? {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: total,
            cache_read: cacheRead,
            cache_write: cacheWrite,
          }
        : undefined,
  };
}

/** Turns the accumulated per-index tool calls into the shared ToolCall shape. */
function assembleToolCalls(
  acc: Record<number, { id: string; name: string; args: string }>,
): ToolCall[] {
  return Object.keys(acc)
    .map(Number)
    .sort((a, b) => a - b)
    .map((index) => {
      const t = acc[index];
      return {
        id: t.id || `call_${index}_${Math.random().toString(36).slice(2, 8)}`,
        type: "function" as const,
        function: { name: t.name, arguments: t.args || "{}" },
      };
    })
    .filter((c) => c.function.name);
}
