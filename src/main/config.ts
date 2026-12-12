import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { AppConfig, ProviderConfig } from "../shared/types";

const DEFAULTS: AppConfig = {
  providers: [
    {
      id: "openai",
      name: "OpenAI",
      baseURL: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4o-mini",
      apiFormat: "openai",
      modelConfigs: [],
      models: [],
      fetchModels: true,
    },
    {
      id: "ollama",
      name: "Ollama (локально)",
      baseURL: "http://localhost:11434/v1",
      apiKey: "ollama",
      model: "llama3.1",
      apiFormat: "openai",
      modelConfigs: [],
      models: [],
      fetchModels: true,
    },
  ],
  activeProviderId: "openai",
  workspace: "",
  systemPrompt:
    "Ты — полезный агент-разработчик. Изучай рабочую папку инструментами и вноси изменения в файлы. " +
    "Двигайся маленькими проверяемыми шагами. Файлы читай перед правкой и предпочитай edit_file простой перезаписи.",
  permissions: {
    list_dir: "allow",
    read_file: "allow",
    update_plan: "allow",
    write_file: "ask",
    edit_file: "ask",
    remember: "ask",
    run_shell: "ask",
  },
  effort: "default",
  mcpServers: [],
  memoryFile: "AGENTS.md",
  pipelineEnabled: true,
  pipeline: [
    {
      id: "planner",
      name: "Планировщик",
      tools: false,
      enabled: true,
      prompt:
        "Ты планировщик. Разбей задачу пользователя на конкретные шаги и вызови update_plan. " +
        "Не пиши код и не вызывай другие инструменты. Кратко поясни план.",
    },
    {
      id: "executor",
      name: "Исполнитель",
      tools: true,
      enabled: true,
      prompt:
        "Ты исполнитель. Выполни план, используя инструменты. Отмечай шаги выполненными через update_plan. " +
        "В конце кратко отчитайся о сделанном.",
    },
    {
      id: "reviewer",
      name: "Ревьюер",
      tools: true,
      enabled: true,
      prompt:
        "Ты ревьюер. Проверь работу исполнителя: корректность, полноту, очевидные ошибки. " +
        "Если нужно — исправь инструментами. В конце дай итоговый ответ пользователю.",
    },
  ],
  theme: "ukraine",
  showReasoning: true,
  chatFolders: [],
  skills: {
    enabled: true,
    pinned: [],
    projectDir: ".starfate/skills",
  },
  plugins: {
    enabled: true,
    projectDir: ".starfate/plugins",
  },
  context: {
    prune: true,
    keepToolResults: 4,
    prunedToolChars: 600,
    keepAttachmentMessages: 2,
    autoCompact: true,
  },
  verifier: {
    autoApprove: false,
    verify: false,
    prompt: "",
    timeoutMs: 8000,
  },
  subagents: {
    enabled: true,
    systemPrompt:
      "Ты — субагент. Выполни только порученную тебе подзадачу и верни краткий, " +
      "самодостаточный результат: что сделано, что важно знать родительскому агенту. " +
      "Не вступай в диалог с пользователем.",
    maxParallel: 3,
  },
};

function configPath(): string {
  return path.join(app.getPath("userData"), "config.json");
}

/** Moves a legacy plain model list into `modelConfigs` and normalizes format. */
function normalizeProvider(provider: ProviderConfig): ProviderConfig {
  const modelConfigs = Array.isArray(provider.modelConfigs) ? [...provider.modelConfigs] : [];
  const legacy = Array.isArray(provider.models) ? provider.models : [];
  const known = new Set(modelConfigs.map((config) => config.id));
  for (const id of legacy) {
    if (id && !known.has(id)) {
      modelConfigs.push({ id });
      known.add(id);
    }
  }
  const model = provider.model || modelConfigs[0]?.id || "";
  return {
    ...provider,
    apiFormat: provider.apiFormat === "anthropic" ? "anthropic" : "openai",
    modelConfigs,
    models: [],
    model,
  };
}

export function loadConfig(): AppConfig {
  try {
    const raw = fs.readFileSync(configPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const providers =
      Array.isArray(parsed.providers) && parsed.providers.length > 0
        ? parsed.providers.map(normalizeProvider)
        : DEFAULTS.providers;
    return {
      ...DEFAULTS,
      ...parsed,
      providers,
      permissions: { ...DEFAULTS.permissions, ...(parsed.permissions ?? {}) },
      subagents: { ...DEFAULTS.subagents, ...(parsed.subagents ?? {}) },
      chatFolders: Array.isArray(parsed.chatFolders) ? parsed.chatFolders : [],
      skills: { ...DEFAULTS.skills, ...(parsed.skills ?? {}) },
      plugins: { ...DEFAULTS.plugins, ...(parsed.plugins ?? {}) },
      context: { ...DEFAULTS.context, ...(parsed.context ?? {}) },
      verifier: { ...DEFAULTS.verifier, ...(parsed.verifier ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export function saveConfig(config: AppConfig): void {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2), "utf8");
}

export function activeProvider(config: AppConfig) {
  return (
    config.providers.find((p) => p.id === config.activeProviderId) ??
    config.providers[0]
  );
}
