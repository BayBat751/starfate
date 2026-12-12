import type { ChatMessage, ContextSettings } from "../../shared/types";
import { expandMessages } from "./attachments";

/** Conservative defaults: keep recent context intact, trim only stale bulk. */
export const DEFAULT_CONTEXT: ContextSettings = {
  prune: true,
  keepToolResults: 4,
  prunedToolChars: 600,
  keepAttachmentMessages: 2,
  autoCompact: true,
};

function trim(text: string, chars: number): string {
  if (text.length <= chars) return text;
  return `${text.slice(0, chars)}\n… [старый вывод инструмента сокращён: ${text.length} симв., показаны первые ${chars}]`;
}

/**
 * Keeps only tool results that directly follow their assistant tool call and
 * strips assistant calls that have no result. Compaction/pruning can leave
 * orphans; providers reject such sequences.
 */
function sanitizeToolSequence(messages: ChatMessage[]): ChatMessage[] {
  const keepTool = new Set<number>();
  const fulfilled = new Map<number, Set<string>>();
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.role !== "assistant" || !message.tool_calls?.length) continue;
    const ids = new Set(message.tool_calls.map((call) => call.id));
    const seen = new Set<string>();
    let j = i + 1;
    while (j < messages.length && messages[j].role === "tool") {
      const id = messages[j].tool_call_id ?? "";
      if (ids.has(id)) {
        keepTool.add(j);
        seen.add(id);
      }
      j++;
    }
    fulfilled.set(i, seen);
  }

  const out: ChatMessage[] = [];
  messages.forEach((message, index) => {
    if (message.role === "tool") {
      if (keepTool.has(index)) out.push(message);
      return;
    }
    if (message.role === "assistant" && message.tool_calls?.length) {
      const done = fulfilled.get(index) ?? new Set<string>();
      const calls = message.tool_calls.filter((call) => done.has(call.id));
      if (calls.length === 0) {
        const rest: ChatMessage = { ...message };
        delete rest.tool_calls;
        out.push(rest);
      } else {
        out.push({ ...message, tool_calls: calls });
      }
      return;
    }
    out.push(message);
  });
  return out;
}

/**
 * Builds the message list actually sent to the model. Two savings, both
 * request-only (the stored session is untouched):
 *  - attachments are inlined in full only for the first and last N messages;
 *  - tool results are kept in full only for the newest `keepToolResults`.
 * Host-only fields (usage, reasoning, agent, attachment metadata) are dropped
 * so the payload carries exactly what the API expects.
 */
export function prepareRequest(
  messages: ChatMessage[],
  settings: ContextSettings,
): ChatMessage[] {
  const source = settings.prune
    ? expandMessages(messages, { keepLast: settings.keepAttachmentMessages })
    : expandMessages(messages);

  // Indexes of tool messages; keep the newest `keepToolResults` in full.
  const toolIndexes: number[] = [];
  source.forEach((message, index) => {
    if (message.role === "tool") toolIndexes.push(index);
  });
  const keep = Math.max(0, settings.keepToolResults);
  const trimmed = new Set(toolIndexes.slice(0, Math.max(0, toolIndexes.length - keep)));

  return sanitizeToolSequence(
    source.map((message, index) => {
      let content = message.content ?? null;
      if (
        settings.prune &&
        trimmed.has(index) &&
        content &&
        content.length > settings.prunedToolChars
      ) {
        content = trim(content, settings.prunedToolChars);
      }
      const out: ChatMessage = { role: message.role, content };
      if (message.tool_calls?.length) out.tool_calls = message.tool_calls;
      if (message.tool_call_id) out.tool_call_id = message.tool_call_id;
      if (message.name) out.name = message.name;
      return out;
    }),
  );
}
