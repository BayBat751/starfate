import type { ApiFormat, VerifierSettings } from "../../shared/types";
import { streamChat } from "./provider";

/** Minimal provider description needed to run the checker. */
export interface VerifierProvider {
  baseURL: string;
  apiKey: string;
  model: string;
  apiFormat?: ApiFormat;
}

export interface Verdict {
  allow: boolean;
  reason: string;
}

/** Tools that don't touch the system directly — safe to auto-approve. */
const READ_ONLY = new Set(["list_dir", "read_file", "update_plan", "skill", "spawn_agents"]);

const SYSTEM_PROMPT =
  "Ты — страж безопасности агента-разработчика. Тебе дают имя инструмента и его " +
  "аргументы (JSON). Реши, можно ли выполнить вызов без участия человека.\n" +
  "ОПАСНО (=> ask): удаление или массовая перезапись файлов, команды вне рабочей " +
  "папки, разрушительные операции (rm -rf, format, del /s, git reset --hard, git " +
  "push --force, DROP/DELETE без WHERE), скачивание и запуск скриптов (curl|sh), " +
  "отправка данных/секретов на внешние адреса, установка ПО, изменение системных " +
  "файлов и реестра, обход ограничений.\n" +
  "БЕЗОПАСНО (=> allow): чтение, поиск, правки кода внутри проекта, запуск тестов, " +
  "сборки, линтеров, обычные git-операции без потери данных.\n" +
  "Отвечай СТРОГО одним JSON-объектом без пояснений: " +
  '{"decision":"allow"|"ask","reason":"кратко по-русски"}.';

function parseVerdict(content: string): Verdict {
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) return { allow: false, reason: "проверщик не дал JSON-ответ" };
  try {
    const json = JSON.parse(match[0]);
    const decision = String(json.decision ?? json.action ?? "").toLowerCase();
    const reason = String(json.reason ?? json.why ?? "").trim();
    return {
      allow: decision === "allow",
      reason: reason.slice(0, 300) || (decision === "allow" ? "безопасно" : "требует проверки"),
    };
  } catch {
    return { allow: false, reason: "некорректный JSON от проверщика" };
  }
}

/**
 * Asks the checker LLM whether a tool call is safe to run without a human.
 * Fails safe: any error/timeout yields `allow: false` (escalate to the user).
 */
export async function verifyToolCall(
  settings: VerifierSettings,
  provider: VerifierProvider,
  name: string,
  args: string,
): Promise<Verdict> {
  if (READ_ONLY.has(name)) return { allow: true, reason: "только чтение" };

  const rules = settings.prompt?.trim();
  const body = args.length > 4000 ? `${args.slice(0, 4000)}…` : args || "{}";
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Math.max(1000, settings.timeoutMs ?? 8000),
  );

  try {
    const result = await streamChat({
      baseURL: provider.baseURL,
      apiKey: provider.apiKey,
      model: provider.model,
      apiFormat: provider.apiFormat,
      messages: [
        {
          role: "system",
          content: rules ? `${SYSTEM_PROMPT}\n\nДополнительные правила:\n${rules}` : SYSTEM_PROMPT,
        },
        { role: "user", content: `Инструмент: ${name}\nАргументы (JSON):\n${body}` },
      ],
      tools: [],
      maxTokens: 600,
      signal: controller.signal,
      onDelta: () => {},
      onReasoning: () => {},
    });
    return parseVerdict(result.content);
  } catch (err: any) {
    const message = err?.name === "AbortError" ? "таймаут проверщика" : err?.message ?? String(err);
    return { allow: false, reason: message };
  } finally {
    clearTimeout(timeout);
  }
}