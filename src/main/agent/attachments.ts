import fs from "node:fs";
import path from "node:path";
import type { AttachmentMeta } from "../../shared/types";

/** Max characters inlined per attached file. */
const MAX_CHARS = 200_000;

interface ResolvedAttachment {
  name: string;
  text: string | null;
  truncated: boolean;
  bytes: number;
}

interface ExpandOptions {
  /**
   * When set, only the first and the last N attachment-bearing user messages
   * are inlined in full; older ones are replaced with a short stub. Unset =
   * expand everything (no compression).
   */
  keepLast?: number;
}

function stub(meta: AttachmentMeta): string {
  return `--- Файл: ${meta.name} (вложен ранее; содержимое не повторяется для экономии контекста) ---`;
}

/** Reads an attached file from disk, treating it as UTF-8 text when possible. */
function resolve(meta: AttachmentMeta): ResolvedAttachment {
  const name = meta.name || path.basename(meta.path);
  try {
    const buffer = fs.readFileSync(meta.path);
    if (buffer.includes(0)) {
      return { name, text: null, truncated: false, bytes: buffer.length };
    }
    let text = buffer.toString("utf8");
    let truncated = false;
    if (text.length > MAX_CHARS) {
      text = text.slice(0, MAX_CHARS);
      truncated = true;
    }
    return { name, text, truncated, bytes: buffer.length };
  } catch {
    return { name, text: null, truncated: false, bytes: 0 };
  }
}

/** Inlines attachments into a user message's content as labelled text blocks. */
export function expandMessages(
  messages: import("../../shared/types").ChatMessage[],
  options: ExpandOptions = {},
): import("../../shared/types").ChatMessage[] {
  // Indexes of user messages that carry attachments, oldest first.
  const withFiles: number[] = [];
  messages.forEach((message, index) => {
    if (message.role === "user" && message.attachments?.length) withFiles.push(index);
  });
  const keep =
    options.keepLast === undefined
      ? new Set(withFiles)
      : new Set([
          ...(withFiles.length > 0 ? [withFiles[0]] : []), // the original ask
          ...withFiles.slice(Math.max(0, withFiles.length - Math.max(0, options.keepLast))),
        ]);

  return messages.map((message, index) => {
    if (message.role !== "user" || !message.attachments?.length) return message;

    const full = keep.has(index);
    const blocks = message.attachments.map((meta) => {
      if (!full) return stub(meta);
      const file = resolve(meta);
      const size = `${file.bytes} б`;
      if (file.text === null) {
        return `--- Файл: ${file.name} (двоичный или недоступен, ${size}) ---`;
      }
      const note = file.truncated ? ", обрезано" : "";
      return `--- Файл: ${file.name} (${size}${note}) ---\n${file.text}`;
    });

    const base = message.content ?? "";
    return { ...message, content: `${base}\n\n${blocks.join("\n\n")}`.trim() };
  });
}
