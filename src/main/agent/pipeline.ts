import type { AgentRole, ChatMessage, Session, SkillInfo } from "../../shared/types";
import { roleKindOf } from "../../shared/roles";
import {
  runAgent,
  runWithLimit,
  type RotationPolicy,
  type RunOptions,
  type RunProvider,
} from "./loop";

/** Resolves the provider pool (and rotation policy) to use for a given role. */
export type ProviderResolver = (
  role: AgentRole,
  workerIndex?: number,
) => { provider: RunProvider; rotation?: RotationPolicy };

/** Resolves the skills available to a role (undefined = inherit the global set). */
export type SkillResolver = (role: AgentRole) => {
  skills?: SkillInfo[];
  skillsPrompt?: string;
};

/**
 * Hard cap on reviewer → executor bounces: when the reviewer answers with a
 * `[FAIL]` marker the task is sent back for a fix, but no more than this many
 * times. Afterward the result is accepted as-is.
 */
export const MAX_REVIEWER_RETRIES = 3;

/** Marker the reviewer emits to reject the current result. */
const FAIL_MARKER = /\[fail\]/i;

function isReviewer(role: AgentRole): boolean {
  return roleKindOf(role) === "reviewer";
}

/** Prefer a coding/executor stage to fix a failed review. */
function isExecutor(role: AgentRole): boolean {
  return roleKindOf(role) === "executor";
}

/** Text the model produced between two message counts. */
function producedText(messages: ChatMessage[], from: number): string {
  return messages
    .slice(from)
    .filter((message) => message.role === "assistant" && message.content)
    .map((message) => message.content)
    .join("\n");
}

/**
 * Runs the role pipeline: each enabled role (planner, executor, reviewer, …)
 * works on the task in order, sharing one conversation. Each role may use its
 * own provider(s) and model, and can rotate keys by tokens/time. Emits a `stage`
 * event before each role so the UI can show who is speaking.
 *
 * A role can also run in parallel (`parallel` + `workers`): several isolated
 * workers handle the same stage at once, each in its own conversation seeded
 * with the current transcript, and their answers are merged back in order.
 *
 * If a reviewer answers with `[FAIL]`, the previous working role is asked to fix
 * the result and the reviewer runs again — at most `MAX_REVIEWER_RETRIES` times.
 */
export async function runPipeline(
  o: RunOptions,
  roles: AgentRole[],
  resolveProvider: ProviderResolver,
  resolveSkills?: SkillResolver,
): Promise<void> {
  const active = roles.filter((role) => role.enabled);
  if (active.length === 0) {
    await runAgent(o);
    return;
  }

  const total = active.length;

  // Runs one stage (single agent, or a parallel fan-out for the role).
  const runRole = async (role: AgentRole, index: number, stagePrompt?: string): Promise<void> => {
    o.emit({ type: "stage", sessionId: o.session.id, name: role.name, index, total });
    const skills = resolveSkills?.(role) ?? {};
    // In planning mode a parallel role fans out over the plan: one worker per
    // plan step unless an explicit worker count is set.
    const plan = (o.session.plan ?? []).map((item) => item.step);
    const autoFanout = role.parallel && (!role.workers || role.workers <= 0) && plan.length > 1;
    const workers = role.parallel
      ? autoFanout
        ? plan.length
        : Math.max(2, role.workers ?? 2)
      : 1;
    if (workers <= 1) {
      const resolved = resolveProvider(role);
      await runAgent({
        ...o,
        ...skills,
        provider: resolved.provider,
        rotation: resolved.rotation,
        stageName: role.name,
        stagePrompt: stagePrompt ?? role.prompt,
        toolsEnabled: role.tools,
        toolAllowlist: role.toolList,
      });
    } else {
      await runParallelRole(o, role, workers, resolveProvider, skills, autoFanout ? plan : null);
    }
  };

  let reviewerRetries = 0;

  for (let index = 0; index < total; index++) {
    const role = active[index];
    const before = o.session.messages.length;
    await runRole(role, index);
    if (o.signal.aborted) return;

    // Review gate: only the reviewer can reject the result via `[FAIL]`.
    if (!isReviewer(role)) continue;

    let output = producedText(o.session.messages, before);
    while (FAIL_MARKER.test(output) && reviewerRetries < MAX_REVIEWER_RETRIES) {
      // Fixer: the nearest earlier executor, else just the previous role.
      const fixer =
        active
          .slice(0, index)
          .reverse()
          .find((candidate) => candidate.tools && isExecutor(candidate)) ?? active[index - 1];
      if (!fixer || fixer === role) break;

      reviewerRetries++;
      const attempt = `${reviewerRetries}/${MAX_REVIEWER_RETRIES}`;
      const feedback =
        `Ревьюер вернул [FAIL]. Возврат на доработку ${attempt}. ` +
        `Прочитай замечания ревьюера в истории выше и исправь их, затем обнови план ` +
        `через update_plan и кратко отчитайся.`;
      o.emit({
        type: "notice",
        sessionId: o.session.id,
        text: `↩ Ревьюер вернул [FAIL] — возврат на «${fixer.name}» (${attempt})`,
      });
      o.session.messages.push({ role: "user", content: feedback });
      o.onPersist();

      await runRole(fixer, index, `${fixer.prompt}\n\n${feedback}`);
      if (o.signal.aborted) return;

      const reviewBefore = o.session.messages.length;
      await runRole(role, index);
      if (o.signal.aborted) return;
      output = producedText(o.session.messages, reviewBefore);
    }

    if (FAIL_MARKER.test(output)) {
      o.emit({
        type: "notice",
        sessionId: o.session.id,
        text:
          `Ревьюер всё ещё видит [FAIL] после ${MAX_REVIEWER_RETRIES} возвратов — ` +
          `принимаю текущий результат.`,
      });
    }
  }
}

/** Fan-out: runs `count` workers for one stage at the same time, then merges. */
async function runParallelRole(
  o: RunOptions,
  role: AgentRole,
  count: number,
  resolveProvider: ProviderResolver,
  skills: { skills?: SkillInfo[]; skillsPrompt?: string },
  steps: string[] | null,
): Promise<void> {
  const snapshot = o.session.messages.map((message) => ({ ...message }));

  const tasks = Array.from({ length: count }, (_, index) => async () => {
    const id = `${role.id}#${index}`;
    const label = `${role.name} · ${index + 1}/${count}`;
    o.emit({
      type: "subagent",
      sessionId: o.session.id,
      id,
      name: label,
      index,
      total: count,
      status: "start",
    });

    const messages: ChatMessage[] = snapshot.map((message) => ({ ...message }));
    const assignment = steps
      ? `[Шаг ${index + 1}/${count}] ${steps[index] ?? ""}`
      : `[Воркер ${index + 1}/${count}] Выполни свою часть общей задачи по инструкциям роли.`;
    messages.push({
      role: "user",
      content:
        `${assignment}\nРаботай независимо, при необходимости используй инструменты и ` +
        `кратко отчитайся о сделанном.`,
    });
    const sub: Session = { ...o.session, messages };

    const resolved = resolveProvider(role, index);
    let status: "done" | "error" = "done";
    let errorText = "";
    try {
      await runAgent({
        ...o,
        ...skills,
        session: sub,
        provider: resolved.provider,
        rotation: resolved.rotation,
        stageName: label,
        stagePrompt: role.prompt,
        toolsEnabled: role.tools,
        toolAllowlist: role.toolList,
        onPersist: () => {},
        subagentId: id,
      });
    } catch (err: any) {
      status = "error";
      errorText = String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 300);
    }

    const produced = messages.slice(snapshot.length + 1);
    o.emit({
      type: "subagent",
      sessionId: o.session.id,
      id,
      name: label,
      index,
      total: count,
      status,
      ...(errorText ? { result: errorText } : {}),
    });
    if (errorText) {
      o.emit({
        type: "notice",
        sessionId: o.session.id,
        text: `✗ Роль «${label}» завершилась с ошибкой: ${errorText}`,
      });
    }
    return produced;
  });

  const results = await runWithLimit(tasks, count);
  if (o.signal.aborted) {
    throw Object.assign(new Error("Прервано пользователем"), { name: "AbortError" });
  }

  for (const produced of results) {
    for (const message of produced) o.session.messages.push({ ...message });
  }
  o.onPersist();
}
