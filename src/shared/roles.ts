import type { AgentRole, RolePresetId } from "./types";

/**
 * Built-in role templates. The user picks one of these instead of typing a
 * name, and may add several roles of the same kind (they get numbered).
 */
export interface RolePreset {
  id: RolePresetId;
  name: string;
  prompt: string;
  /** Whether the role may call tools by default. */
  tools: boolean;
  /** One-line hint shown in the role picker. */
  hint: string;
}

export const ROLE_PRESETS: RolePreset[] = [
  {
    id: "planner",
    name: "Планировщик",
    tools: false,
    hint: "разбивает задачу на шаги (update_plan)",
    prompt:
      "Ты планировщик. Разбей задачу пользователя на конкретные шаги и вызови update_plan. " +
      "Не пиши код и не вызывай другие инструменты. Кратко поясни план.",
  },
  {
    id: "executor",
    name: "Исполнитель / Кодер",
    tools: true,
    hint: "пишет код и выполняет план",
    prompt:
      "Ты исполнитель (кодер). Выполни план, используя инструменты: пиши и правь код, " +
      "запускай команды. Отмечай шаги выполненными через update_plan. " +
      "В конце кратко отчитайся о сделанном.",
  },
  {
    id: "designer",
    name: "Дизайнер",
    tools: true,
    hint: "визуал, UX, стили и разметка",
    prompt:
      "Ты дизайнер. Отвечай за визуал и UX: структуру экранов, сетку, типографику, " +
      "цвет, состояния и понятность интерфейса. Где уместно — правь стили и разметку " +
      "инструментами. Кратко объясняй решения.",
  },
  {
    id: "reviewer",
    name: "Ревьюер",
    tools: true,
    hint: "проверяет результат; [FAIL] — на доработку",
    prompt:
      "Ты ревьюер. Проверь работу исполнителя: корректность, полноту, очевидные ошибки. " +
      "Инструменты используй только для чтения и проверки, сам крупные правки не делай. " +
      "Если результат НЕ принят — начни ответ с метки [FAIL] и кратко перечисли, что исправить. " +
      "Если всё в порядке — дай итоговый ответ пользователю без метки.",
  },
  {
    id: "custom",
    name: "Своя роль",
    tools: true,
    hint: "свободное название и инструкции",
    prompt: "Опиши роль…",
  },
];

/** Legacy names used before roles became selectable. */
const LEGACY_NAMES: Record<string, RolePresetId> = {
  Планировщик: "planner",
  Исполнитель: "executor",
  "Исполнитель / Кодер": "executor",
  Кодер: "executor",
  Дизайнер: "designer",
  Ревьюер: "reviewer",
  Ревью: "reviewer",
};

export function rolePreset(id: RolePresetId): RolePreset {
  return ROLE_PRESETS.find((preset) => preset.id === id) ?? ROLE_PRESETS[ROLE_PRESETS.length - 1];
}

/** Which template a role belongs to (falls back to matching id/name, else "custom"). */
export function roleKindOf(role: AgentRole): RolePresetId {
  if (role.kind) return role.kind;
  const byId = ROLE_PRESETS.find((preset) => preset.id === role.id);
  if (byId) return byId.id;
  const byName = ROLE_PRESETS.find((preset) => preset.name === role.name);
  if (byName) return byName.id;
  const legacy = LEGACY_NAMES[role.name];
  if (legacy) return legacy;
  return "custom";
}

/** Build a picker-friendly unique name, numbering duplicates of a kind. */
export function uniqueRoleName(base: string, used: string[]): string {
  if (!used.includes(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`;
    if (!used.includes(candidate)) return candidate;
  }
}
