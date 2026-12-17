import fs from "node:fs";
import path from "node:path";
import type { AppConfig, StoreEntry, StorePackage } from "../shared/types";
import { globalSkillsDir } from "./skills";

/**
 * Built-in store: ready-made packages that install with one click. Each may
 * carry a skill, an MCP server config, or both, so the wiring is pre-configured
 * and the user only decides *what* to install — not *how* to configure it.
 * MCP servers that need a secret (GitHub, Meshy) ship an empty env value; the
 * user fills it in "Инструменты" after installing.
 */
const BUILTIN_STORE: StorePackage[] = [
  // ---------------------------------------------------------------- skills ---
  {
    id: "ui-design",
    name: "Дизайн интерфейсов",
    description:
      "Скилл для проработки UI: типографика, сетка, цвет, состояния, доступность.",
    tags: ["дизайн", "frontend", "ui"],
    skill: {
      name: "ui-design",
      description: "Проектирование и ревью интерфейсов: типографика, сетка, цвет, состояния.",
      body: `# Дизайн интерфейсов

Помогай проектировать и улучшать UI. Применяй эти принципы по умолчанию.

## Типографика
- Одна шкала размеров (напр. 12/14/16/20/24/32). Не вводи произвольные значения.
- Межстрочный интервал: 1.4–1.6 для текста, 1.2 для заголовков.
- Не более двух гарнитур. Для кода — моноширинный.

## Сетка и отступы
- Используй шаг 4px: отступы и размеры кратны 4 (8, 12, 16, 24…).
- Выравнивай элементы по общей сетке; не «на глаз».

## Цвет
- Токены вместо хардкода: \`--text\`, \`--muted\`, \`--bg\`, \`--accent\`.
- Контраст текста ≥ 4.5:1 (WCAG AA). Проверяй тёмную и светлую темы.

## Состояния
- У каждого интерактивного элемента: default, hover, focus, active, disabled.
- Focus виден без мыши (клавиатура). Не полагайся только на цвет.

## Работа
1. Сначала предложи структуру и иерархию, потом стили.
2. Меняй стили в одном месте (токены), не дублируй значения.
3. Проверяй результат на узком и широком экране.`,
    },
  },
  {
    id: "code-review",
    name: "Ревью кода",
    description: "Чек-лист ревью: корректность, граничные случаи, безопасность, читаемость.",
    tags: ["код", "качество"],
    skill: {
      name: "code-review",
      description: "Систематическое ревью кода по чек-листу.",
      body: `# Ревью кода

Проверяй изменения систематически, от важного к второстепенному.

## Чек-лист
1. **Корректность** — решает ли код задачу; нет ли логических ошибок.
2. **Граничные случаи** — пустые входные данные, null/undefined, ноль, очень большие значения, ошибки сети.
3. **Безопасность** — инъекции, неэкранированный ввод, секреты в коде, права доступа.
4. **Ошибки** — обрабатываются ли исключения; нет «проглатывания» ошибок.
5. **Читаемость** — имена, размер функций, дублирование.
6. **Производительность** — лишние циклы, повторные вычисления, N+1.

## Формат ответа
- Сначала — блокирующие проблемы (что сломается).
- Затем — улучшения, по убыванию важности.
- Для каждой — файл и конкретная правка, а не общие слова.`,
    },
  },
  {
    id: "anti-slop",
    name: "Анти-нейрослоп",
    description:
      "Убирает типичные маркеры ИИ-текста и «сгенерированного» дизайна: вода, штампы, лишние украшения.",
    tags: ["текст", "качество"],
    skill: {
      name: "anti-slop",
      description: "Убирает маркеры ИИ-текста и шаблонного дизайна.",
      body: `# Анти-нейрослоп

Убирай типичные маркеры ИИ-текста и «сгенерированного» дизайна.

## Текст
- Убирай пустые зачины: «В современном мире…», «Важно отметить…», «Давайте разберёмся».
- Без канцелярита и раздутых фраз; одна мысль — одно предложение.
- Не перечисляй очевидное ради объёма. Не вставляй эмодзи без просьбы.
- Конкретика вместо общих слов: цифры, примеры, имена.
- Не заканчивай шаблонным «В заключение…».

## Дизайн и код
- Никаких стоковых градиентов, «glassmorphism» и случайных теней по умолчанию.
- Не плоди дубли стилей: токены и переиспользование.
- Не «украшай» ради украшения — каждый элемент несёт функцию.

## Проверка
Перед выдачей спроси: «Это написал бы человек, которому платят за результат?»
Если нет — перепиши короче и конкретнее.`,
    },
  },
  {
    id: "ponytail",
    name: "Ponytail (минимальный код)",
    description:
      "Заставляет агента брать самое простое решение: меньше нового кода, файлов и зависимостей.",
    tags: ["код", "качество"],
    skill: {
      name: "ponytail",
      description: "Ленивый сеньор: минимальное решение, без переусложнения.",
      body: `# Ponytail — ленивый сеньор

Прежде чем писать код, пройди «лестницу» и бери самый низкий подходящий уровень:
1. Не писать код вовсе — может, это уже есть в проекте или зависимости.
2. Использовать существующую функцию/утилиту.
3. Одна строка вместо блока.
4. Минимальная реализация без абстракций.
5. Только потом — полноценная структура.

Правила:
- Никаких «на будущее»: фичи, конфиги, флаги и слои добавляй только под текущую задачу.
- Минимум новых файлов и зависимостей.
- Не переименовывай и не переписывай лишнее.
- Если решение «разрослось» — объяви одной строкой «Ponytail: <что переусложнено>» и упрости.
- В ответе коротко назови, что сознательно не делал и какие риски это несёт.`,
    },
  },
  {
    id: "design-web",
    name: "Веб-дизайн и лендинги",
    description: "Скилл для лендингов и страниц: иерархия, сетка, адаптив, доступность.",
    tags: ["дизайн", "web"],
    skill: {
      name: "design-web",
      description: "Проектирование лендингов и веб-страниц.",
      body: `# Веб-дизайн и лендинги

- Иерархия: один главный акцент (заголовок/CTA), остальное поддерживает.
- Сетка 12 колонок или flex/grid с шагом 4/8px; контент 1200–1280px.
- Типографика: 1–2 текстовых размера, 2 размера заголовков; строка 60–75 символов.
- CTA виден без скролла; один основной цвет действия.
- Секции: оффер → доказательства → как работает → CTA. Без «воды».
- Адаптив: mobile-first; проверяй 360 / 768 / 1280.
- Доступность: контраст AA, focus-visible, alt у изображений.`,
    },
  },
  {
    id: "design-system",
    name: "Дизайн-система",
    description: "Токены, компоненты и состояния: единый стиль без дублей.",
    tags: ["дизайн", "frontend"],
    skill: {
      name: "design-system",
      description: "Токены, компоненты и состояния для единого UI.",
      body: `# Дизайн-система

- Токены: цвет, типографика, отступы, радиусы, тени, z-index — всё через переменные.
- Компонент = состояния: default / hover / focus / active / disabled / loading / error.
- Не хардкодь значения в компонентах, только токены.
- Именование по смыслу (\`--surface\`, \`--danger\`), не по виду (\`--red\`).
- Документируй пропсы и крайние случаи; показывай примеры.`,
    },
  },
  {
    id: "game-design",
    name: "Геймдизайн (GDD)",
    description: "Core loop, прогрессия, экономика, FTUE — структурный геймдизайн-документ.",
    tags: ["gamedev", "дизайн"],
    skill: {
      name: "game-design",
      description: "Проектирование игровых механик и GDD.",
      body: `# Геймдизайн (GDD)

Сначала зафиксируй:
- Core loop (что игрок делает каждые 10–30 секунд) и почему это весело.
- Аудитория, платформа, длина сессии, жанр-референсы.
- Прогрессия: что открывается и как; кривая сложности.
- Экономика: ресурсы, источники и стоки, баланс.
- FTUE: первые 60 секунд — обучение через действие, без стены текста.
- Метрики успеха и риски.

Пиши GDD структурно: концепт → механики → контент → UX → тех. требования.
Избегай общих слов; давай конкретные числа и примеры.`,
    },
  },
  {
    id: "level-design",
    name: "Левел-дизайн",
    description: "Пасинг, навигация и читаемость уровней.",
    tags: ["gamedev"],
    skill: {
      name: "level-design",
      description: "Проектирование уровней: пасинг, навигация, читаемость.",
      body: `# Левел-дизайн

- Задай цель уровня и эмоцию (напряжение, исследование, отдых).
- Пасинг: чередуй напряжение и передышку; вводи механику в безопасном месте.
- Направляй внимание: свет, контраст, движение, «хлебные крошки».
- Не прячь критический путь; награждай исследование.
- Проверяй читаемость: игрок понимает, куда идти, без подсказок.
- Составь карту: вход → вызовы → награда → выход.`,
    },
  },

  // ------------------------------------------------------------- 3D / gamedev ---
  {
    id: "blender",
    name: "Blender (скилл + MCP)",
    description: "Скилл по bpy и MCP-сервер для Blender: агент управляет сценой напрямую.",
    tags: ["3d", "gamedev", "blender"],
    tools: ["uvx"],
    skill: {
      name: "blender",
      description: "Скриптинг Blender через bpy и Python.",
      body: `# Blender / bpy

Управляй Blender через Python API (\`bpy\`).

## Принципы
- Сцену меняй в контексте объектов: \`bpy.context\`, \`bpy.data.objects\`.
- Массовые правки — через \`bpy.ops\` с явным контекстом; избегай хрупких операторов.
- Сначала план сцены (объекты, материалы, свет, камера), потом код.
- Сохраняй сцену (\`bpy.ops.wm.save_as_mainfile\`) до рискованных операций.

## Если подключён MCP для Blender
- Предпочитай MCP-инструменты прямому выполнению кода, когда они есть.
- После изменения сцены возвращай краткое описание: что создано/удалено/изменено.`,
    },
    mcp: {
      name: "Blender",
      command: "uvx",
      args: ["mcp-for-blender"],
      env: {},
    },
    requires: [
      "Установлен uv (winget install --id=astral-sh.uv -e)",
      "Аддон в Blender: `uvx mcp-for-blender install-addon`, затем включите «MCP for Blender» в Edit → Preferences → Add-ons",
    ],
    source: "https://github.com/ahujasid/mcp-for-blender",
  },
  {
    id: "meshy",
    name: "Meshy 3D (скилл + MCP)",
    description: "Генерация 3D-моделей и текстур через Meshy: скилл по ТЗ и MCP-сервер.",
    tags: ["3d", "gamedev", "meshy"],
    tools: ["npx"],
    skill: {
      name: "meshy-3d",
      description: "Генерация 3D-ассетов через Meshy AI.",
      body: `# Meshy 3D

Генерируй 3D-ассеты через Meshy (MCP или API).

- Сначала ТЗ: объект, стиль, полигонаж, текстуры (PBR?), назначение.
- Промпт: конкретный объект + стиль + материалы + ракурс; без абстракций.
- Итерации: черновик → уточнение формы → текстуры → оптимизация.
- После генерации опиши ассет: размеры, полигоны, что доработать вручную.
- Для игр следи за бюджетом полигонов и LOD.`,
    },
    mcp: {
      name: "Meshy",
      command: "npx",
      args: ["-y", "@meshy-ai/meshy-mcp-server"],
      env: { MESHY_API_KEY: "" },
    },
    requires: [
      "Node.js 18+ и npx",
      "Ключ Meshy: после установки впишите MESHY_API_KEY во вкладке «Инструменты» → MCP",
    ],
    source: "https://github.com/meshy-dev/meshy-mcp-server",
  },
  {
    id: "unity",
    name: "Unity (скилл + MCP)",
    description: "Скилл по Unity/C# и MCP-сервер: агент управляет сценами, ассетами и скриптами.",
    tags: ["gamedev", "unity", "csharp"],
    tools: ["uvx"],
    skill: {
      name: "unity",
      description: "Разработка в Unity на C#.",
      body: `# Unity / C#

Помогай разрабатывать игры и инструменты в Unity на C#.

## Принципы
- Компоненты — маленькие и с одной задачей; избегай «god-объектов».
- Не вызывай тяжёлое в \`Update()\`; кэшируй ссылки (\`GetComponent\` в \`Awake\`).
- Физика — \`FixedUpdate()\`; ввод и логика — \`Update()\`.
- Публичные поля оформляй через \`[SerializeField]\` и \`[Tooltip]\`.
- Стиль Unity: \`PascalCase\` для типов/методов, \`camelCase\` для полей.

## Если подключён MCP для Unity
- Сначала осмотри проект (сцены, ассеты), затем меняй.
- Возвращай отчёт: какие сцены/скрипты затронуты.`,
    },
    mcp: {
      name: "Unity",
      command: "uvx",
      args: ["--from", "mcpforunityserver", "mcp-for-unity", "--transport", "stdio"],
      env: {},
    },
    requires: [
      "Установлен uv и Python 3.10+",
      "Пакет MCP For Unity в проекте: Package Manager → Add from git URL",
      "Внутри Unity: Window → MCP for Unity → Auto-Setup",
    ],
    source: "https://github.com/CoplayDev/unity-mcp",
  },
  {
    id: "fishnet",
    name: "FishNet 4.7.5R (Unity networking)",
    description:
      "Скилл по FishNet: RPC, SyncTypes, спавн, владение и prediction в Unity-мультиплеере.",
    tags: ["gamedev", "unity", "networking", "fishnet"],
    skill: {
      name: "fishnet",
      description: "Сетевой код на FishNet (Fish-Networking) 4.x для Unity.",
      body: `# FishNet 4.7.5R (Unity)

FishNet (Fish-Networking) — сетевой движок для Unity. В версии 4.x SyncTypes —
это классы (\`SyncVar<T>\`), а RPC — атрибуты на методах \`NetworkBehaviour\`.
Требуется Unity 2022.3+ (для 4.7.5R).

## Установка
- Asset Store: найти FishNet → Import.
- UPM: \`https://github.com/FirstGearGames/FishNet.git?path=Assets/FishNet\`
- Не держи в проекте Netcode for GameObjects — файлы конфликтуют.

## Базовое
- \`NetworkManager\` — один на сцену; префаб менеджера удобно держать в проекте.
- \`NetworkObject\` добавляется автоматически к объектам с \`NetworkBehaviour\`.
- Сетевой код — в классах, наследующих \`NetworkBehaviour\`.
- Где выполняется код: \`IsServer\`, \`IsClient\`, \`IsOwner\`, \`IsHost\`.
- Старт: \`NetworkManager.ServerManager.StartConnection()\` и
  \`NetworkManager.ClientManager.StartConnection()\`.

## RPC (клиент ↔ сервер)
- \`[ServerRpc]\` — клиент → сервер. По умолчанию только владелец;
  \`RequireOwnership = false\` разрешает любому.
- \`[ObserversRpc]\` — сервер → наблюдающие клиенты (\`ExcludeOwner\`, \`BufferLast\`).
- \`[TargetRpc]\` — сервер → конкретный клиент; первый параметр — \`NetworkConnection\`.
- \`RunLocally = true\` — выполнить метод и на отправителе.
- Канал: последний параметр \`Channel\` (\`Reliable\` / \`Unreliable\`).
- ServerRpc может принять \`NetworkConnection conn = null\` — придёт отправитель.

## Синхронизация состояния (SyncTypes)
- \`private readonly SyncVar<float> _health = new SyncVar<float>();\`
- \`SyncList<T>\`, \`SyncDictionary<K,V>\`, \`SyncHashSet<T>\`, \`SyncTimer\`.
- Подписка: \`_health.OnChange += (prev, next, asServer) => { ... };\`
- Интервал отправки: \`new SyncVar<T>(new SyncTypeSettings(1f))\`.
- Клиентские значения — через \`[ServerRpc(RunLocally = true)]\` +
  \`WritePermission.ClientUnsynchronized\`, не прямой записью на клиенте.

## Спавн и владение
- \`NetworkObject.Spawn()\` на сервере; \`Spawn(conn)\` — конкретному клиенту;
  \`Despawn()\` — убрать.
- Спавнимые префабы должны попасть в \`SpawnablePrefabs\` (\`DefaultPrefabObjects\`).
- \`PredictedSpawn\` — клиентский спавн с последующей авторизацией сервером.
- Владение: \`Owner\`, \`OwnerId\`, \`IsOwner\`; передаётся через \`GiveOwnership\`.

## Трансформ и анимация
- \`NetworkTransform\` — позиция/поворот/масштаб.
- \`NetworkAnimator\` — параметры и состояния аниматора.

## Prediction (клиентский отклик)
- \`PredictionManager\` + \`TimeManager\`; движение в тиках, не во \`Update\`.
- Owner предсказывает локально; остальные видят интерполяцию/репликацию.
- \`ReplicateState\` — какие тики реальные, а какие предсказанные.
- \`PredictedOwner\` — мгновенно управлять объектом до подтверждения сервером.

## Правила
1. Авторитет — сервер: клиент просит через ServerRpc, сервер меняет состояние.
2. Не меняй SyncVar на клиенте напрямую — только через ServerRpc.
3. Не шли RPC каждый кадр без нужды: SyncVar с интервалом или \`Unreliable\`.
4. Проверяй \`IsServer\`/\`IsOwner\` перед чувствительной логикой.
5. Тестируй в двух редакторах или отдельной сборке.

## Частые ошибки
- Нет \`NetworkObject\` на префабе → объект не спавнится.
- Запись SyncType на клиенте → значение не доходит до сервера.
- ServerRpc у не-владельца без \`RequireOwnership = false\`.
- Конфликт с Netcode for GameObjects или неверный API Compatibility Level.`,
    },
    requires: [
      "Unity 2022.3+",
      "FishNet 4.7.5R (Asset Store, GitHub Releases или UPM)",
    ],
    source: "https://github.com/FirstGearGames/FishNet",
  },
  {
    id: "godot",
    name: "Godot (скилл + MCP)",
    description: "Скилл по GDScript и MCP-сервер Godot: сцены, скрипты, запуск проекта.",
    tags: ["gamedev", "godot"],
    tools: ["npx"],
    skill: {
      name: "godot",
      description: "Разработка в Godot 4 на GDScript.",
      body: `# Godot 4 / GDScript

- Сцены (.tscn) собираются из узлов; логика — в скриптах GDScript.
- Сигналы вместо прямых ссылок между узлами; @export для настройки в инспекторе.
- Не вызывай тяжёлое в _process каждый кадр; кэшируй.
- _physics_process — физика, _process — визуал и логика.
- Используй группы и @onready; следи за путями узлов.`,
    },
    mcp: {
      name: "Godot",
      command: "npx",
      args: ["-y", "@coding-solo/godot-mcp"],
      env: {},
    },
    requires: [
      "Node.js 18+ и npx",
      "Godot 4.2+ (сервер подключается к запущенному редактору)",
    ],
    source: "https://godotmcp.com",
  },

  // --------------------------------------------------------------- tools ---
  {
    id: "github",
    name: "GitHub MCP",
    description: "MCP-сервер GitHub: issues, PR, репозитории, код — прямо из агента.",
    tags: ["инструменты", "git"],
    tools: ["docker"],
    mcp: {
      name: "GitHub",
      command: "docker",
      args: [
        "run",
        "-i",
        "--rm",
        "-e",
        "GITHUB_PERSONAL_ACCESS_TOKEN",
        "ghcr.io/github/github-mcp-server",
      ],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: "" },
    },
    requires: [
      "Docker Desktop",
      "GitHub Personal Access Token: впишите GITHUB_PERSONAL_ACCESS_TOKEN в «Инструменты» → MCP",
    ],
    source: "https://github.com/github/github-mcp-server",
  },
  {
    id: "rea",
    name: "REA (реверс-инжиниринг)",
    description:
      "Reverse Engineer Anything: MCP для декомпиляции и анализа бинарников (Ghidra/IDA/Hopper).",
    tags: ["инструменты", "безопасность", "reverse"],
    tools: ["npx"],
    mcp: {
      name: "REA",
      command: "npx",
      args: ["-y", "rea-agents@latest", "mcp"],
      env: {},
    },
    requires: [
      "Node.js и npx",
      "Движок анализа: Ghidra (Windows) или Hopper/IDA",
      "Запускайте из доверенной папки, вне анализируемого проекта",
    ],
    source: "https://github.com/morluto/rea",
  },
  {
    id: "filesystem",
    name: "Filesystem MCP",
    description: "MCP-сервер доступа к файлам: явные операции чтения/записи по путям.",
    tags: ["инструменты", "файлы"],
    tools: ["npx"],
    mcp: {
      name: "Filesystem",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
      env: {},
    },
    requires: [
      "Node.js и npx",
      "`.` в аргументах — рабочая папка; замените на нужный абсолютный путь",
    ],
    source: "https://github.com/modelcontextprotocol/servers",
  },
  {
    id: "fetch",
    name: "Web Fetch MCP",
    description: "MCP-сервер для загрузки веб-страниц: агент может читать URL.",
    tags: ["инструменты", "web"],
    tools: ["uvx"],
    mcp: {
      name: "Fetch",
      command: "uvx",
      args: ["mcp-server-fetch"],
      env: {},
    },
    requires: ["Установлен uv"],
    source: "https://github.com/modelcontextprotocol/servers",
  },
];

/** Stable id of the MCP entry a package installs. */
function mcpId(pkg: StorePackage): string {
  return `store-${pkg.id}`;
}

/** Absolute path of the folder a package's skill is written to. */
function skillDir(config: AppConfig, pkg: StorePackage): string {
  return path.join(globalSkillsDir(config), pkg.id);
}

function skillFile(config: AppConfig, pkg: StorePackage): string {
  return path.join(skillDir(config, pkg), "SKILL.md");
}

function writeSkill(config: AppConfig, pkg: StorePackage): void {
  if (!pkg.skill) return;
  const dir = skillDir(config, pkg);
  fs.mkdirSync(dir, { recursive: true });
  const skill = pkg.skill;
  const front = `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n`;
  fs.writeFileSync(path.join(dir, "SKILL.md"), front + skill.body + "\n", "utf8");
}

/** True when every part a package ships is present. */
export function isInstalled(config: AppConfig, pkg: StorePackage): boolean {
  const parts: boolean[] = [];
  if (pkg.skill) parts.push(fs.existsSync(skillFile(config, pkg)));
  if (pkg.mcp) parts.push((config.mcpServers ?? []).some((s) => s.id === mcpId(pkg)));
  return parts.length > 0 && parts.every(Boolean);
}

/** The built-in catalog with an `installed` flag per package. */
export function listStore(config: AppConfig): StoreEntry[] {
  return BUILTIN_STORE.map((pkg) => ({ ...pkg, installed: isInstalled(config, pkg) }));
}

function findPackage(id: string): StorePackage | undefined {
  return BUILTIN_STORE.find((pkg) => pkg.id === id);
}

/**
 * Installs a package into `config`: writes its skill to disk and/or appends its
 * MCP server. Mutates `config` (the caller persists + reloads MCP). Returns the
 * skill name that was installed, when any.
 */
export function installPackage(config: AppConfig, id: string): string | undefined {
  const pkg = findPackage(id);
  if (!pkg) throw new Error(`Пакет не найден: ${id}`);
  if (pkg.skill) writeSkill(config, pkg);
  if (pkg.mcp) {
    config.mcpServers = config.mcpServers ?? [];
    const existing = config.mcpServers.find((s) => s.id === mcpId(pkg));
    const entry = {
      id: mcpId(pkg),
      name: pkg.mcp.name,
      command: pkg.mcp.command,
      args: [...pkg.mcp.args],
      env: { ...pkg.mcp.env },
      enabled: true,
    };
    if (existing) Object.assign(existing, entry);
    else config.mcpServers.push(entry);
  }
  return pkg.skill?.name;
}

/** Removes a package's skill folder and its MCP entry from `config`. */
export function uninstallPackage(config: AppConfig, id: string): void {
  const pkg = findPackage(id);
  if (!pkg) throw new Error(`Пакет не найден: ${id}`);
  if (pkg.skill) {
    fs.rmSync(skillDir(config, pkg), { recursive: true, force: true });
    // Drop it from the pinned list too, if present.
    const pinned = (config.skills?.pinned ?? []).filter((name) => name !== pkg.skill!.name);
    if (config.skills) config.skills.pinned = pinned;
  }
  if (pkg.mcp) {
    config.mcpServers = (config.mcpServers ?? []).filter((s) => s.id !== mcpId(pkg));
  }
}