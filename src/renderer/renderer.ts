import type {
  AgentEvent,
  AgentRole,
  ApiFormat,
  AppConfig,
  ApprovalDecision,
  AttachmentMeta,
  ChatFolder,
  EffortLevel,
  McpServerConfig,
  McpServerStatus,
  ModelConfig,
  ModelInputType,
  PermissionMode,
  PlanItem,
  PluginInfo,
  PluginSettings,
  PluginsInfo,
  ProviderConfig,
  ReasoningParam,
  RolePresetId,
  RoleRotationStatus,
  RotationKeyStatus,
  Session,
  SessionMeta,
  SessionStats,
  SkillInfo,
  SkillSettings,
  SkillsInfo,
  StoreEntry,
  ThemeName,
  ToolInfo,
  WallpaperPresetId,
  WallpaperSettings,
} from "../shared/types";
import { ROLE_PRESETS, roleKindOf, rolePreset, uniqueRoleName } from "../shared/roles";

interface HarnessApi {
  getConfig(): Promise<AppConfig>;
  setConfig(config: AppConfig): Promise<boolean>;
  listSessions(): Promise<SessionMeta[]>;
  createSession(): Promise<Session>;
  loadSession(id: string): Promise<Session | null>;
  deleteSession(id: string): Promise<boolean>;
  setSessionFolder(id: string, folderId: string | null): Promise<Session>;
  setSessionWorkspace(id: string, workspace: string | null): Promise<Session>;
  sessionStats(id: string): Promise<SessionStats>;
  sessionCompact(id: string): Promise<Session>;
  pickFolder(): Promise<string | null>;
  pickFiles(): Promise<AttachmentMeta[]>;
  pickWallpaper(): Promise<string | null>;
  getPathForFile(file: File): string;
  minimizeWindow(): Promise<boolean>;
  toggleMaximizeWindow(): Promise<boolean>;
  closeWindow(): Promise<boolean>;
  isWindowMaximized(): Promise<boolean>;
  onWindowMaximized(cb: (maximized: boolean) => void): () => void;
  memoryRead(workspace?: string): Promise<string>;
  memoryWrite(workspace: string | null, text: string): Promise<boolean>;
  send(sessionId: string, text: string, attachments?: AttachmentMeta[]): Promise<void>;
  stop(sessionId: string): Promise<boolean>;
  listTools(): Promise<ToolInfo[]>;
  listModels(providerId?: string): Promise<string[]>;
  listAllModels(providerId?: string): Promise<string[]>;
  respondApproval(id: string, decision: ApprovalDecision): Promise<boolean>;
  mcpStatus(): Promise<McpServerStatus[]>;
  mcpReload(): Promise<McpServerStatus[]>;
  rotationStatus(): Promise<RoleRotationStatus[]>;
  skillsList(): Promise<SkillsInfo>;
  storeList(): Promise<StoreEntry[]>;
  checkTools(names: string[]): Promise<Record<string, boolean>>;
  storeInstall(id: string): Promise<{ config: AppConfig; skills: SkillsInfo }>;
  storeUninstall(id: string): Promise<{ config: AppConfig; skills: SkillsInfo }>;
  pluginsList(): Promise<PluginsInfo>;
  pluginsReload(): Promise<PluginsInfo>;
  onEvent(cb: (event: AgentEvent) => void): () => void;
}

declare global {
  interface Window {
    harness: HarnessApi;
  }
}

const api = window.harness;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const sessionsEl = $<HTMLDivElement>("sessions");
const messagesEl = $<HTMLDivElement>("messages");
const chatFolderEl = $<HTMLDivElement>("chat-folder");
const chatFolderPathEl = $<HTMLSpanElement>("chat-folder-path");
const pickChatFolderBtn = $<HTMLButtonElement>("pick-chat-folder");
const inputEl = $<HTMLTextAreaElement>("input");
const composerEl = $<HTMLFormElement>("composer");
const sendBtn = $<HTMLButtonElement>("send");
const stopBtn = $<HTMLButtonElement>("stop");
const attachBtn = $<HTMLButtonElement>("attach");
const attachmentsEl = $<HTMLDivElement>("attachments");
const titleEl = $<HTMLSpanElement>("chat-title");
const modelLabel = $<HTMLDivElement>("model-label");
const providerSelect = $<HTMLSelectElement>("provider-select");
const modelSelect = $<HTMLSelectElement>("model-select");
const effortSelect = $<HTMLSelectElement>("effort-select");
const planEl = $<HTMLDivElement>("plan");
const dropOverlay = $<HTMLDivElement>("drop-overlay");
const contextUsageBtn = $<HTMLButtonElement>("context-usage");
const contextTokensEl = $<HTMLSpanElement>("context-tokens");
const contextRingEl = $<HTMLElement>("context-ring-fg");
const contextCompactBtn = $<HTMLButtonElement>("context-compact");
const themeSelect = $<HTMLSelectElement>("theme-select");
const showReasoningEl = $<HTMLInputElement>("show-reasoning");
const settingsEl = $<HTMLDialogElement>("settings");
const titlebarEl = $<HTMLDivElement>("titlebar");
const winMaxBtn = $<HTMLButtonElement>("win-max");
const wallpaperEl = $<HTMLDivElement>("wallpaper");
const wallpaperSelectEl = $<HTMLSelectElement>("wallpaper-select");
const wallpaperPathEl = $<HTMLInputElement>("wallpaper-path");
const wallpaperOpacityEl = $<HTMLInputElement>("wallpaper-opacity");
const wallpaperBlurEl = $<HTMLInputElement>("wallpaper-blur");
const wallpaperOpacityValueEl = $<HTMLOutputElement>("wallpaper-opacity-value");
const wallpaperBlurValueEl = $<HTMLOutputElement>("wallpaper-blur-value");
const subagentsEnabledEl = $<HTMLInputElement>("subagents-enabled");
const subagentsProviderEl = $<HTMLSelectElement>("subagents-provider");
const subagentsModelEl = $<HTMLInputElement>("subagents-model");
const subagentsMaxEl = $<HTMLInputElement>("subagents-max");
const subagentsPromptEl = $<HTMLTextAreaElement>("subagents-prompt");
const skillsEnabledEl = $<HTMLInputElement>("skills-enabled");
const skillsProjectDirEl = $<HTMLInputElement>("skills-project-dir");
const skillsGlobalDirEl = $<HTMLInputElement>("skills-global-dir");
const skillsListEl = $<HTMLDivElement>("skills-list");
const storeListEl = $<HTMLDivElement>("store-list");
const storeToolStatusEl = $<HTMLDivElement>("store-tool-status");
const pluginsEnabledEl = $<HTMLInputElement>("plugins-enabled");
const pluginsProjectDirEl = $<HTMLInputElement>("plugins-project-dir");
const pluginsGlobalDirEl = $<HTMLInputElement>("plugins-global-dir");
const pluginsListEl = $<HTMLDivElement>("plugins-list");

let config: AppConfig;
let sessions: SessionMeta[] = [];
let current: Session | null = null;
let streaming = false;
let live: { textEl: HTMLElement; text: string } | null = null;
const toolMap = new Map<string, HTMLDetailsElement>();

/** Per-subagent streaming state, keyed by the subagent id from events. */
interface SubagentCard {
  root: HTMLDetailsElement;
  body: HTMLElement;
  stateEl: HTMLSpanElement;
  live: { textEl: HTMLElement; text: string } | null;
  tools: Map<string, HTMLDetailsElement>;
  reasoning: HTMLDivElement | null;
}
const subagentCards = new Map<string, SubagentCard>();

// --- small helpers ---------------------------------------------------------

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderCodeBlock(body: string, lang: string): string {
  const trimmed = body.endsWith("\n") ? body.slice(0, -1) : body;
  const lines = trimmed.split("\n");
  const numbered = lines.length > 1;
  const isDiff = lang === "diff" || lang === "patch";
  const rows = lines
    .map((line, i) => {
      const num = numbered ? `<span class="ln">${i + 1}</span>` : "";
      const mark =
        isDiff && line.startsWith("+") ? " add" : isDiff && line.startsWith("-") ? " del" : "";
      return `<span class="cl${mark}">${num}${line || " "}</span>`;
    })
    .join("");
  const head = lang ? `<div class="code-lang">${lang}</div>` : "";
  return `<div class="code-block">${head}<pre class="code"><code>${rows}</code></pre></div>`;
}

function formatText(text: string): string {
  const parts = escapeHtml(text).split("```");
  return parts
    .map((part, i) => {
      if (i % 2 === 1) {
        const nl = part.indexOf("\n");
        const lang = (nl >= 0 ? part.slice(0, nl) : "").trim();
        const body = nl >= 0 ? part.slice(nl + 1) : part;
        return renderCodeBlock(body, lang);
      }
      return part
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    })
    .join("");
}

function scrollToBottom(): void {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function append(node: HTMLElement, container: HTMLElement = messagesEl): void {
  container.appendChild(node);
  if (container === messagesEl) scrollToBottom();
}

function applyTheme(): void {
  // Pass the theme straight through so adding a theme is only CSS + option + union.
  document.documentElement.dataset.theme = config.theme ?? "obsidian";
}

// --- window controls (custom frameless title bar) --------------------------

function setMaximizedUi(maximized: boolean): void {
  titlebarEl.classList.toggle("maximized", maximized);
  winMaxBtn.title = maximized ? "Восстановить" : "Развернуть";
  winMaxBtn.setAttribute("aria-label", maximized ? "Восстановить" : "Развернуть");
}

function wireWindowControls(): void {
  $<HTMLButtonElement>("win-min").onclick = () => void api.minimizeWindow();
  winMaxBtn.onclick = () => void api.toggleMaximizeWindow().then(setMaximizedUi);
  $<HTMLButtonElement>("win-close").onclick = () => void api.closeWindow();
  titlebarEl.ondblclick = (event) => {
    if ((event.target as HTMLElement).closest("button, select, input, .cselect")) return;
    void api.toggleMaximizeWindow().then(setMaximizedUi);
  };
  api.onWindowMaximized(setMaximizedUi);
  void api.isWindowMaximized().then(setMaximizedUi).catch(() => {});
}

// --- wallpaper + glassmorphism ---------------------------------------------

const WALLPAPER_DEFAULTS: WallpaperSettings = { kind: "none", opacity: 0.78, blur: 16 };
let wallpaperDraft: WallpaperSettings = { ...WALLPAPER_DEFAULTS };
let wallpaperKey = "";
let wallpaperRaf = 0;
let wallpaperResize: (() => void) | null = null;

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Turns an absolute Windows/POSIX path into a file:// URL usable by <img>/<video>. */
function fileUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return `file://${encodeURI(prefixed).replace(/#/g, "%23").replace(/\?/g, "%3F")}`;
}

function applyGlass(opacity: number, blur: number): void {
  const style = document.documentElement.style;
  style.setProperty("--panel-opacity", String(clampNumber(opacity, 0.35, 1, 0.78)));
  style.setProperty("--panel-blur", `${clampNumber(blur, 0, 40, 16)}px`);
}

function stopWallpaper(): void {
  if (wallpaperRaf) {
    cancelAnimationFrame(wallpaperRaf);
    wallpaperRaf = 0;
  }
  if (wallpaperResize) {
    wallpaperResize();
    wallpaperResize = null;
  }
  wallpaperEl.replaceChildren();
}

function fillCanvasBase(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stops: Array<[number, string]>,
  vertical = true,
): void {
  const gradient = vertical
    ? ctx.createLinearGradient(0, 0, 0, h)
    : ctx.createLinearGradient(0, 0, w, 0);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
}

function drawBlob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rgb: string,
  alpha: number,
): void {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, `rgba(${rgb}, ${alpha})`);
  gradient.addColorStop(0.55, `rgba(${rgb}, ${alpha * 0.45})`);
  gradient.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawWaveLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  base: number,
  amp: number,
  freq: number,
  speed: number,
  phase: number,
  fill: string | CanvasGradient,
): void {
  ctx.beginPath();
  ctx.moveTo(0, h);
  const step = Math.max(10, w / 90);
  for (let x = 0; x <= w + step; x += step) {
    const u = x / w;
    const y =
      h * base +
      Math.sin(u * Math.PI * 2 * freq + t * speed + phase) * h * amp +
      Math.sin(u * Math.PI * 2 * freq * 0.55 - t * speed * 0.6 + phase * 1.7) * h * amp * 0.4;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/** Deterministic pseudo-random in [0, 1) for seeded star fields. */
function seededUnit(index: number, salt: number): number {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function drawPresetWallpaper(
  ctx: CanvasRenderingContext2D,
  preset: WallpaperPresetId,
  w: number,
  h: number,
  t: number,
): void {
  if (preset === "vanilla-waves") {
    // Creamy caramel / peach waves — warm and cosy (background for «Ванильный милкшейк»).
    fillCanvasBase(ctx, w, h, [
      [0, "#FAF5EB"],
      [0.55, "#F5E6D3"],
      [1, "#EAD2AC"],
    ]);
    drawBlob(ctx, w * (0.22 + Math.sin(t * 0.11) * 0.08), h * (0.22 + Math.cos(t * 0.09) * 0.07), Math.max(w, h) * 0.52, "255, 253, 249", 0.85);
    drawBlob(ctx, w * (0.82 + Math.cos(t * 0.08) * 0.07), h * (0.3 + Math.sin(t * 0.12) * 0.06), Math.max(w, h) * 0.45, "242, 201, 160", 0.55);
    drawBlob(ctx, w * (0.5 + Math.sin(t * 0.07) * 0.1), h * (0.72 + Math.cos(t * 0.1) * 0.05), Math.max(w, h) * 0.55, "234, 210, 172", 0.5);

    const wave1 = ctx.createLinearGradient(0, h * 0.4, 0, h);
    wave1.addColorStop(0, "rgba(245, 230, 211, 0.72)");
    wave1.addColorStop(1, "rgba(234, 210, 172, 0.9)");
    drawWaveLayer(ctx, w, h, t, 0.5, 0.06, 1.1, 0.28, 0, wave1);
    const wave2 = ctx.createLinearGradient(0, h * 0.55, 0, h);
    wave2.addColorStop(0, "rgba(255, 253, 249, 0.7)");
    wave2.addColorStop(1, "rgba(242, 201, 160, 0.72)");
    drawWaveLayer(ctx, w, h, t, 0.63, 0.055, 0.85, -0.34, 1.4, wave2);
    const wave3 = ctx.createLinearGradient(0, h * 0.72, 0, h);
    wave3.addColorStop(0, "rgba(234, 210, 172, 0.65)");
    wave3.addColorStop(1, "rgba(255, 240, 220, 0.85)");
    drawWaveLayer(ctx, w, h, t, 0.76, 0.05, 1.35, 0.22, 2.7, wave3);
    drawBlob(ctx, w * (0.68 + Math.sin(t * 0.18) * 0.06), h * (0.16 + Math.cos(t * 0.15) * 0.05), Math.max(w, h) * 0.28, "255, 245, 225", 0.7);
    return;
  }

  if (preset === "matcha-latte") {
    // Milky green tea layers — calm natural palette (background for «Матча латте»).
    fillCanvasBase(ctx, w, h, [
      [0, "#F8FBF7"],
      [0.45, "#EEF3EC"],
      [1, "#DCE7D8"],
    ]);
    drawBlob(ctx, w * (0.18 + Math.cos(t * 0.1) * 0.08), h * (0.28 + Math.sin(t * 0.12) * 0.07), Math.max(w, h) * 0.5, "248, 251, 247", 0.9);
    drawBlob(ctx, w * (0.78 + Math.sin(t * 0.09) * 0.08), h * (0.24 + Math.cos(t * 0.11) * 0.06), Math.max(w, h) * 0.48, "195, 214, 189", 0.55);
    drawBlob(ctx, w * (0.55 + Math.sin(t * 0.07) * 0.1), h * (0.7 + Math.cos(t * 0.08) * 0.05), Math.max(w, h) * 0.52, "143, 181, 150", 0.35);

    const layer1 = ctx.createLinearGradient(0, h * 0.38, 0, h);
    layer1.addColorStop(0, "rgba(220, 231, 216, 0.78)");
    layer1.addColorStop(1, "rgba(195, 214, 189, 0.9)");
    drawWaveLayer(ctx, w, h, t, 0.48, 0.055, 1.05, 0.24, 0.3, layer1);
    const layer2 = ctx.createLinearGradient(0, h * 0.55, 0, h);
    layer2.addColorStop(0, "rgba(248, 251, 247, 0.82)");
    layer2.addColorStop(1, "rgba(220, 231, 216, 0.78)");
    drawWaveLayer(ctx, w, h, t, 0.62, 0.05, 0.8, -0.3, 1.7, layer2);
    const layer3 = ctx.createLinearGradient(0, h * 0.7, 0, h);
    layer3.addColorStop(0, "rgba(143, 181, 150, 0.5)");
    layer3.addColorStop(1, "rgba(195, 214, 189, 0.78)");
    drawWaveLayer(ctx, w, h, t, 0.76, 0.045, 1.25, 0.2, 2.9, layer3);
    drawBlob(ctx, w * (0.7 + Math.cos(t * 0.16) * 0.06), h * (0.18 + Math.sin(t * 0.14) * 0.05), Math.max(w, h) * 0.3, "248, 251, 247", 0.75);
    return;
  }

  if (preset === "aurora") {
    fillCanvasBase(ctx, w, h, [
      [0, "#070A18"],
      [0.5, "#0B1024"],
      [1, "#11152E"],
    ]);
    drawBlob(ctx, w * (0.3 + Math.sin(t * 0.08) * 0.1), h * 0.2, Math.max(w, h) * 0.5, "56, 189, 248", 0.28);
    drawBlob(ctx, w * (0.72 + Math.cos(t * 0.07) * 0.08), h * 0.35, Math.max(w, h) * 0.5, "192, 132, 252", 0.26);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const ribbons = [
      { base: 0.32, amp: 0.12, freq: 1.1, speed: 0.22, phase: 0, color: "52, 211, 153", width: 0.16 },
      { base: 0.44, amp: 0.1, freq: 0.8, speed: -0.18, phase: 1.6, color: "56, 189, 248", width: 0.2 },
      { base: 0.56, amp: 0.09, freq: 1.35, speed: 0.16, phase: 2.9, color: "192, 132, 252", width: 0.14 },
    ];
    for (const ribbon of ribbons) {
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        const step = Math.max(10, w / 70);
        const offset = pass === 0 ? 0 : -h * ribbon.width * 0.45;
        for (let x = 0; x <= w + step; x += step) {
          const u = x / w;
          const y =
            h * ribbon.base +
            offset +
            Math.sin(u * Math.PI * 2 * ribbon.freq + t * ribbon.speed + ribbon.phase) * h * ribbon.amp +
            Math.sin(u * Math.PI * 2 * 2.3 - t * ribbon.speed * 0.7) * h * ribbon.amp * 0.25;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(${ribbon.color}, ${pass === 0 ? 0.16 : 0.09})`;
        ctx.lineWidth = Math.max(28, h * ribbon.width);
        ctx.lineCap = "round";
        ctx.filter = "blur(18px)";
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  // starfield — deep space with twinkling stars and a soft drifting nebula.
  fillCanvasBase(ctx, w, h, [
    [0, "#05070F"],
    [0.55, "#090C19"],
    [1, "#0E1226"],
  ]);
  drawBlob(ctx, w * (0.24 + Math.sin(t * 0.06) * 0.08), h * (0.32 + Math.cos(t * 0.05) * 0.06), Math.max(w, h) * 0.5, "99, 102, 241", 0.3);
  drawBlob(ctx, w * (0.78 + Math.cos(t * 0.05) * 0.08), h * (0.68 + Math.sin(t * 0.06) * 0.06), Math.max(w, h) * 0.5, "56, 189, 248", 0.18);
  const count = 170;
  for (let i = 0; i < count; i++) {
    const depth = 0.35 + seededUnit(i, 1) * 0.65;
    const drift = (t * (0.006 + depth * 0.012)) % 1;
    let x = (seededUnit(i, 2) + drift) % 1;
    x = x * w;
    const y = seededUnit(i, 3) * h;
    const radius = (0.4 + seededUnit(i, 4) * 1.5) * depth;
    const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (0.7 + seededUnit(i, 5) * 1.8) + i));
    ctx.fillStyle = `rgba(226, 232, 255, ${0.22 + twinkle * 0.65})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function startPresetWallpaper(preset: WallpaperPresetId): void {
  const canvas = document.createElement("canvas");
  canvas.className = "wallpaper-canvas";
  wallpaperEl.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let width = 0;
  let height = 0;
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize);
  wallpaperResize = () => window.removeEventListener("resize", resize);

  const started = performance.now();
  let last = 0;
  const frame = (now: number) => {
    wallpaperRaf = requestAnimationFrame(frame);
    // ~30 fps is plenty for slow ambient motion and keeps the CPU cool.
    if (now - last < 1000 / 30) return;
    last = now;
    drawPresetWallpaper(ctx, preset, width, height, (now - started) / 1000);
  };
  wallpaperRaf = requestAnimationFrame(frame);
}

function applyWallpaper(settings?: WallpaperSettings): void {
  const next: WallpaperSettings = { ...WALLPAPER_DEFAULTS, ...(settings ?? {}) };
  applyGlass(next.opacity, next.blur);

  const key = `${next.kind}|${next.preset ?? ""}|${next.path ?? ""}`;
  if (key === wallpaperKey) return;
  wallpaperKey = key;

  stopWallpaper();
  document.body.classList.toggle("has-wallpaper", next.kind !== "none");

  if (next.kind === "preset" && next.preset) {
    startPresetWallpaper(next.preset);
    return;
  }
  if ((next.kind === "image" || next.kind === "video") && next.path) {
    const src = fileUrl(next.path);
    if (next.kind === "image") {
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.addEventListener("error", () => img.remove());
      img.src = src;
      wallpaperEl.appendChild(img);
    } else {
      const video = document.createElement("video");
      video.autoplay = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("muted", "");
      video.addEventListener("error", () => video.remove());
      video.src = src;
      wallpaperEl.appendChild(video);
      void video.play().catch(() => {});
    }
  }
}

function updateRangeFill(input: HTMLInputElement): void {
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const value = Number(input.value) || 0;
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  input.style.setProperty("--range-pct", `${Math.min(100, Math.max(0, pct))}%`);
}

function syncWallpaperSliders(): void {
  const opacity = clampNumber(Number(wallpaperOpacityEl.value), 0.35, 1, 0.78);
  const blur = clampNumber(Number(wallpaperBlurEl.value), 0, 40, 16);
  wallpaperOpacityValueEl.textContent = `${Math.round(opacity * 100)}%`;
  wallpaperBlurValueEl.textContent = `${Math.round(blur)} px`;
  updateRangeFill(wallpaperOpacityEl);
  updateRangeFill(wallpaperBlurEl);
}

function syncWallpaperUi(): void {
  const draft = wallpaperDraft;
  const value =
    draft.kind === "preset" && draft.preset
      ? `preset:${draft.preset}`
      : draft.kind === "image" || draft.kind === "video"
        ? "local"
        : "none";
  wallpaperSelectEl.value = value;
  const filePath = draft.kind === "image" || draft.kind === "video" ? draft.path ?? "" : "";
  wallpaperPathEl.value = filePath;
  wallpaperPathEl.title = filePath;
  wallpaperOpacityEl.value = String(clampNumber(draft.opacity, 0.35, 1, 0.78));
  wallpaperBlurEl.value = String(clampNumber(draft.blur, 0, 40, 16));
  syncWallpaperSliders();
}

async function pickWallpaperDraft(): Promise<void> {
  const picked = await api.pickWallpaper();
  if (!picked) {
    syncWallpaperUi();
    return;
  }
  const ext = picked.toLowerCase().split(".").pop() ?? "";
  const kind = ext === "mp4" || ext === "webm" ? "video" : "image";
  wallpaperDraft = { ...wallpaperDraft, kind, path: picked };
  delete wallpaperDraft.preset;
  syncWallpaperUi();
  applyWallpaper(wallpaperDraft);
}

function formatCount(value: number): string {
  if (!value || value <= 0) return "0";
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${m >= 10 ? Math.round(m) : m.toFixed(1)} млн`;
  }
  if (value >= 1000) return `${Math.round(value / 1000)} тыс.`;
  return String(value);
}

function setContextRing(percent: number): void {
  const p = Math.max(0, Math.min(1, percent || 0));
  contextRingEl.setAttribute("stroke-dasharray", `${p * 100} 100`);
  contextUsageBtn.classList.toggle("warn", p >= 0.75);
}

let lastStats: SessionStats | null = null;

async function refreshContext(): Promise<void> {
  if (!current) {
    contextTokensEl.textContent = "—";
    setContextRing(0);
    return;
  }
  try {
    const stats = await api.sessionStats(current.id);
    lastStats = stats;
    contextTokensEl.textContent = formatCount(stats.contextTokens);
    setContextRing(stats.usagePercent);
    contextUsageBtn.title = stats.contextLimit
      ? `Контекст: ${Math.round(stats.usagePercent * 100)}% из ${stats.contextLimit.toLocaleString("ru-RU")}`
      : "Статистика сессии";
  } catch {
    contextTokensEl.textContent = "—";
    setContextRing(0);
  }
}

function makeBubble(
  role: "user" | "assistant" | "tool" | "error",
  html: string,
  container: HTMLElement = messagesEl,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.innerHTML = html;
  wrap.appendChild(bubble);
  append(wrap, container);
  return bubble;
}

function makeUserBubble(text: string, attachments: AttachmentMeta[] = []): void {
  const bubble = makeBubble("user", formatText(text));
  if (attachments.length > 0) {
    const chips = document.createElement("div");
    chips.className = "bubble-attachments";
    for (const file of attachments) {
      const chip = document.createElement("span");
      chip.className = "attach-chip";
      chip.textContent = `📎 ${file.name}`;
      chip.title = file.path;
      chips.appendChild(chip);
    }
    bubble.appendChild(chips);
  }
}

/** Short, human-readable summary of a tool call (shown in the collapsed line). */
function toolArgPreview(name: string, raw: string): string {
  if (name === "update_plan") {
    try {
      const items = JSON.parse(raw || "{}").items;
      if (Array.isArray(items)) return `${items.length} шагов`;
    } catch {
      return "";
    }
  }
  try {
    const args = JSON.parse(raw || "{}");
    if (typeof args.command === "string") return args.command;
    if (typeof args.path === "string") return args.path;
    if (typeof args.url === "string") return args.url;
    if (typeof args.note === "string") return args.note;
  } catch {
    // ignore
  }
  return "";
}

function addToolBlock(
  name: string,
  args: string,
  container: HTMLElement = messagesEl,
): HTMLDetailsElement {
  const details = document.createElement("details");
  details.className = "tool";
  // Collapsed by default (opencode-style): a single informative line; the full
  // args/result are shown only when the user expands it.
  details.open = false;
  const summary = document.createElement("summary");
  const preview = toolArgPreview(name, args);
  summary.innerHTML =
    `<span class="tool-name">🔧 ${escapeHtml(name)}</span>` +
    (preview ? `<span class="tool-preview">${escapeHtml(preview)}</span>` : "") +
    `<span class="tool-state">…</span>`;
  const argsEl = document.createElement("pre");
  argsEl.className = "tool-args";
  argsEl.textContent = prettyArgs(args);
  const resultEl = document.createElement("pre");
  resultEl.className = "tool-result";
  details.append(summary, argsEl, resultEl);
  append(details, container);
  return details;
}

function prettyArgs(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function fillToolBlock(details: HTMLDetailsElement, result: string, isError: boolean): void {
  const resultEl = details.querySelector<HTMLPreElement>(".tool-result");
  const stateEl = details.querySelector<HTMLSpanElement>(".tool-state");
  if (resultEl) resultEl.textContent = result;
  if (stateEl) {
    stateEl.textContent = isError ? "✗ ошибка" : "✓";
    stateEl.classList.toggle("err", isError);
  }
  details.classList.toggle("err", isError);
}

function finalizeLive(): void {
  if (live) {
    live.textEl.classList.remove("streaming");
    live = null;
  }
}

let runStartedAt = 0;
let firstTokenAt = 0;
let liveReasoning: HTMLDivElement | null = null;

function setStreaming(value: boolean): void {
  if (value && !streaming) {
    runStartedAt = performance.now();
    firstTokenAt = 0;
    liveReasoning = null;
  }
  streaming = value;
  stopBtn.hidden = !value;
  sendBtn.hidden = value;
  inputEl.placeholder = value
    ? "Агент работает… нажмите «Остановить», чтобы прервать"
    : "Сообщение…  (Enter — отправить, Shift+Enter — новая строка)";
}

function formatSeconds(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} с`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}

/** Appends a small "response time" note at the end of the current run. */
function addTimingNote(totalMs: number, firstMs: number): void {
  if (totalMs <= 0) return;
  const note = document.createElement("div");
  note.className = "timing-note";
  note.textContent =
    firstMs > 0
      ? `⏱ ${formatSeconds(totalMs)} · первый токен ${formatSeconds(firstMs)}`
      : `⏱ ${formatSeconds(totalMs)}`;
  messagesEl.appendChild(note);
  scrollToBottom();
}

// --- parallel subagents ----------------------------------------------------

function createSubagentCard(id: string, name: string, index: number, total: number): SubagentCard {
  const root = document.createElement("details");
  root.className = "subagent";
  root.open = true;

  const summary = document.createElement("summary");
  const dot = document.createElement("span");
  dot.className = "sub-dot";
  const nameEl = document.createElement("span");
  nameEl.className = "sub-name";
  nameEl.textContent = name;
  const stateEl = document.createElement("span");
  stateEl.className = "sub-state";
  stateEl.textContent = `работает… ${index + 1}/${total}`;
  summary.append(dot, nameEl, stateEl);

  const body = document.createElement("div");
  body.className = "sub-body";

  root.append(summary, body);
  append(root);

  const card: SubagentCard = {
    root,
    body,
    stateEl,
    live: null,
    tools: new Map(),
    reasoning: null,
  };
  subagentCards.set(id, card);
  return card;
}

function subDelta(card: SubagentCard, text: string): void {
  if (!card.live) {
    const bubble = makeBubble("assistant", "", card.body);
    bubble.classList.add("streaming");
    card.live = { textEl: bubble, text: "" };
  }
  card.live.text += text;
  card.live.textEl.innerHTML = formatText(card.live.text);
  scrollToBottom();
}

function subReasoning(card: SubagentCard, text: string): void {
  if (!card.reasoning) card.reasoning = addReasoningBlock("", card.body);
  appendReasoning(card.reasoning, text);
  scrollToBottom();
}

function finalizeSubLive(card: SubagentCard): void {
  if (card.live) {
    card.live.textEl.classList.remove("streaming");
    card.live = null;
  }
}

function finishSubagentCards(): void {
  for (const card of subagentCards.values()) finalizeSubLive(card);
}

// --- approval requests -----------------------------------------------------

const approvalsEl = $<HTMLDivElement>("approvals");
interface PendingApprovalView {
  id: string;
  name: string;
  args: string;
  reason?: string;
}
const approvalQueue: PendingApprovalView[] = [];

function enqueueApproval(request: PendingApprovalView): void {
  approvalQueue.push(request);
  renderApprovals();
}

function renderApprovals(): void {
  approvalsEl.innerHTML = "";
  const head = approvalQueue[0];
  if (!head) {
    approvalsEl.classList.remove("active");
    return;
  }
  approvalsEl.classList.add("active");

  const card = document.createElement("div");
  card.className = "approval-card";

  const title = document.createElement("div");
  title.className = "approval-title";
  const queued = approvalQueue.length > 1 ? ` · +${approvalQueue.length - 1} в очереди` : "";
  title.innerHTML = `Агент запрашивает вызов <code>${escapeHtml(head.name)}</code>${queued}`;

  const argsEl = document.createElement("pre");
  argsEl.className = "approval-args";
  argsEl.textContent = prettyArgs(head.args);

  const actions = document.createElement("div");
  actions.className = "approval-actions";
  const action = (label: string, decision: ApprovalDecision, cls = "ghost") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = cls;
    button.textContent = label;
    button.onclick = () => void respondApproval(head.id, decision);
    return button;
  };
  actions.append(
    action("Разрешить", "once", "primary"),
    action("В этой сессии", "session"),
    action("Всегда", "always"),
    action("Отклонить", "deny", "danger"),
  );

  card.append(title);
  if (head.reason) {
    const reason = document.createElement("div");
    reason.className = "approval-reason";
    reason.textContent = `⚠ ${head.reason}`;
    card.append(reason);
  }
  card.append(argsEl, actions);
  approvalsEl.appendChild(card);
}

async function respondApproval(id: string, decision: ApprovalDecision): Promise<void> {
  const index = approvalQueue.findIndex((a) => a.id === id);
  if (index >= 0) approvalQueue.splice(index, 1);
  renderApprovals();
  await api.respondApproval(id, decision);
}

function clearApprovals(): void {
  for (const pending of approvalQueue) void api.respondApproval(pending.id, "deny");
  approvalQueue.length = 0;
  renderApprovals();
}

// --- rendering -------------------------------------------------------------

function renderHistory(session: Session): void {
  messagesEl.innerHTML = "";
  toolMap.clear();
  subagentCards.clear();
  const pending: HTMLDetailsElement[] = [];
  let lastAgent = "";
  for (const message of session.messages) {
    if (message.role === "system") continue;
    if (message.role === "user") {
      makeUserBubble(message.content ?? "", message.attachments ?? []);
    } else if (message.role === "assistant") {
      if (message.agent && message.agent !== lastAgent) {
        addStageDivider(message.agent);
        lastAgent = message.agent;
      }
      if (config.showReasoning && message.reasoning) {
        addReasoningBlock(message.reasoning, messagesEl, message.thinkingMs);
      }
      if (message.content) makeBubble("assistant", formatText(message.content));
      for (const call of message.tool_calls ?? []) {
        pending.push(addToolBlock(call.function.name, call.function.arguments));
      }
    } else if (message.role === "tool") {
      const block = pending.shift();
      if (block) {
        fillToolBlock(block, message.content ?? "", (message.content ?? "").startsWith("Error:"));
      }
    }
  }
}

function addStageDivider(name: string, index?: number, total?: number): void {
  const divider = document.createElement("div");
  divider.className = "stage-divider";
  divider.textContent =
    index !== undefined && total !== undefined ? `${name} · шаг ${index + 1}/${total}` : name;
  append(divider);
}

function addRotationNotice(from: string, to: string, reason: string, limit = false): void {
  const notice = document.createElement("div");
  notice.className = "rotation-notice" + (limit ? " limit" : "");
  if (limit) {
    const badge = document.createElement("span");
    badge.className = "rotation-badge";
    badge.textContent = "лимиты";
    notice.appendChild(badge);
  }
  const text = document.createElement("span");
  text.textContent = `↻ Ключ переключён: ${from} → ${to} · ${reason}`;
  notice.appendChild(text);
  append(notice);
}

function addNotice(text: string): void {
  const note = document.createElement("div");
  note.className = "stage-divider";
  note.textContent = text;
  append(note);
}

/** Raw markdown of a reasoning block, keyed by its body element. */
const reasoningRaw = new WeakMap<HTMLElement, string>();

function formatThought(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  if (total < 60) return `${total} с`;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function addReasoningBlock(
  initial = "",
  container: HTMLElement = messagesEl,
  durationMs?: number,
): HTMLDivElement {
  const details = document.createElement("details");
  details.className = "reasoning";
  // One compact line (opencode-style); click to expand.
  details.open = false;
  // Live blocks measure their own thinking time; history blocks get it passed in.
  if (durationMs === undefined) details.dataset.start = String(performance.now());
  const summary = document.createElement("summary");
  const label = document.createElement("span");
  label.className = "reasoning-label";
  label.textContent = durationMs === undefined ? "Мысль" : `Мысль ${formatThought(durationMs)}`;
  summary.append(label);
  const body = document.createElement("div");
  body.className = "reasoning-body";
  reasoningRaw.set(body, initial);
  body.innerHTML = formatText(initial);
  details.append(summary, body);
  append(details, container);
  return body;
}

/** Appends streamed reasoning and re-renders it (markdown + code blocks). */
function appendReasoning(body: HTMLDivElement, text: string): void {
  const raw = (reasoningRaw.get(body) ?? "") + text;
  reasoningRaw.set(body, raw);
  body.innerHTML = formatText(raw);
  const details = body.closest<HTMLDetailsElement>("details.reasoning");
  const started = details?.dataset.start;
  if (details && started) {
    const label = details.querySelector<HTMLElement>(".reasoning-label");
    if (label) label.textContent = `Мысль ${formatThought(performance.now() - Number(started))}`;
  }
}

let planCollapsed = false;

function renderPlan(items: PlanItem[] | undefined): void {
  const list = items ?? [];
  if (list.length === 0) {
    planEl.hidden = true;
    planEl.innerHTML = "";
    return;
  }
  planEl.hidden = false;
  planEl.innerHTML = "";
  planEl.classList.toggle("collapsed", planCollapsed);

  const done = list.filter((item) => item.status === "done").length;
  const title = document.createElement("button");
  title.type = "button";
  title.className = "plan-title";
  const syncTitle = () => {
    title.textContent = `${planCollapsed ? "▸" : "▾"} План · ${done}/${list.length}`;
  };
  syncTitle();
  title.onclick = () => {
    planCollapsed = !planCollapsed;
    planEl.classList.toggle("collapsed", planCollapsed);
    syncTitle();
  };

  const ul = document.createElement("ul");
  ul.className = "plan-list";
  for (const item of list) {
    const li = document.createElement("li");
    li.className = `plan-item ${item.status}`;
    const mark = document.createElement("span");
    mark.className = "plan-mark";
    mark.textContent =
      item.status === "done" ? "✓" : item.status === "in_progress" ? "◐" : "○";
    const text = document.createElement("span");
    text.textContent = item.step;
    li.append(mark, text);
    ul.appendChild(li);
  }
  planEl.append(title, ul);
}

const collapsedFolders = new Set<string>();
const SESSION_DRAG = "application/x-starfate-session";

function buildSessionItem(meta: SessionMeta): HTMLElement {
  const item = document.createElement("button");
  item.className = "session" + (current?.id === meta.id ? " active" : "");
  item.draggable = true;
  item.ondragstart = (ev) => {
    ev.dataTransfer?.setData(SESSION_DRAG, meta.id);
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
    item.classList.add("dragging");
  };
  item.ondragend = () => item.classList.remove("dragging");
  const label = document.createElement("span");
  label.className = "session-title";
  label.textContent = meta.title;

  const move = document.createElement("span");
  move.className = "session-move";
  move.textContent = "📁";
  move.title = "Переместить в папку";
  move.onclick = (ev) => {
    ev.stopPropagation();
    openFolderMenu(meta, move);
  };

  const del = document.createElement("span");
  del.className = "session-del";
  del.textContent = "×";
  del.title = "Удалить";
  del.onclick = async (ev) => {
    ev.stopPropagation();
    await api.deleteSession(meta.id);
    if (current?.id === meta.id) current = null;
    await refreshSessions();
    if (!current) await newChat();
  };

  item.append(label, move, del);
  item.onclick = () => void selectSession(meta.id);
  return item;
}

/** Makes an element a drop target that files a chat into `folderId`. */
function attachFolderDrop(el: HTMLElement, folderId: string | null): void {
  el.addEventListener("dragover", (ev) => {
    if (!ev.dataTransfer?.types.includes(SESSION_DRAG)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
    el.classList.add("drop-target");
  });
  el.addEventListener("dragleave", () => el.classList.remove("drop-target"));
  el.addEventListener("drop", async (ev) => {
    const id = ev.dataTransfer?.getData(SESSION_DRAG);
    el.classList.remove("drop-target");
    if (!id) return;
    ev.preventDefault();
    ev.stopPropagation();
    await api.setSessionFolder(id, folderId);
    await refreshSessions();
  });
}

function openFolderMenu(meta: SessionMeta, anchor: HTMLElement): void {
  document.querySelector(".folder-menu")?.remove();
  const menu = document.createElement("div");
  menu.className = "folder-menu";
  const addItem = (text: string, folderId: string | null) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className =
      "folder-menu-item" + ((meta.folderId ?? null) === folderId ? " selected" : "");
    option.textContent = text;
    option.onclick = async (ev) => {
      ev.stopPropagation();
      menu.remove();
      await api.setSessionFolder(meta.id, folderId);
      await refreshSessions();
    };
    menu.appendChild(option);
  };
  addItem("Без папки", null);
  for (const folder of config.chatFolders ?? []) addItem(folder.name, folder.id);

  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 200))}px`;
  menu.style.top = `${rect.bottom + 4}px`;
  const close = (event: MouseEvent) => {
    if (!menu.contains(event.target as Node)) {
      menu.remove();
      document.removeEventListener("mousedown", close, true);
    }
  };
  setTimeout(() => document.addEventListener("mousedown", close, true), 0);
}

function buildFolderSection(folder: ChatFolder, chats: SessionMeta[]): HTMLElement {
  const section = document.createElement("div");
  section.className = "folder";
  const collapsed = collapsedFolders.has(folder.id);

  const head = document.createElement("div");
  head.className = "folder-head";

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "folder-toggle";
  toggle.textContent = collapsed ? "▸" : "▾";
  toggle.onclick = () => {
    if (collapsedFolders.has(folder.id)) collapsedFolders.delete(folder.id);
    else collapsedFolders.add(folder.id);
    renderSessionList();
  };

  const name = document.createElement("input");
  name.className = "folder-name";
  name.value = folder.name;
  name.title = "Переименовать папку";
  name.onclick = (ev) => ev.stopPropagation();
  name.onchange = async () => {
    folder.name = name.value.trim() || "Папка";
    name.value = folder.name;
    await api.setConfig(config);
  };

  const count = document.createElement("span");
  count.className = "folder-count";
  count.textContent = String(chats.length);

  const del = document.createElement("button");
  del.type = "button";
  del.className = "folder-del";
  del.textContent = "×";
  del.title = "Удалить папку (чаты останутся)";
  del.onclick = async () => {
    config.chatFolders = (config.chatFolders ?? []).filter((f) => f.id !== folder.id);
    await api.setConfig(config);
    for (const chat of sessions.filter((s) => s.folderId === folder.id)) {
      await api.setSessionFolder(chat.id, null);
    }
    await refreshSessions();
  };

  head.append(toggle, name, count, del);
  attachFolderDrop(head, folder.id);
  section.appendChild(head);

  if (!collapsed) {
    const list = document.createElement("div");
    list.className = "folder-chats";
    attachFolderDrop(list, folder.id);
    for (const meta of chats) list.appendChild(buildSessionItem(meta));
    if (chats.length === 0) {
      const empty = document.createElement("div");
      empty.className = "folder-empty";
      empty.textContent = "перетащите чат сюда";
      list.appendChild(empty);
    }
    section.appendChild(list);
  }
  return section;
}

function renderSessionList(): void {
  sessionsEl.innerHTML = "";
  const folders = config.chatFolders ?? [];
  const used = new Set(folders.map((folder) => folder.id));

  for (const folder of folders) {
    const chats = sessions.filter((session) => session.folderId === folder.id);
    sessionsEl.appendChild(buildFolderSection(folder, chats));
  }

  const loose = sessions.filter((session) => !session.folderId || !used.has(session.folderId));
  if (folders.length > 0 && loose.length > 0) {
    const head = document.createElement("div");
    head.className = "folder-head loose-head";
    head.textContent = "Без папки";
    attachFolderDrop(head, null);
    sessionsEl.appendChild(head);
  }
  for (const meta of loose) sessionsEl.appendChild(buildSessionItem(meta));
}

async function createFolder(): Promise<void> {
  const folder: ChatFolder = { id: `folder-${Date.now()}`, name: "Новая папка" };
  config.chatFolders = [...(config.chatFolders ?? []), folder];
  await api.setConfig(config);
  renderSessionList();
}

function activeProviderOf(cfg: AppConfig): ProviderConfig {
  return cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0];
}

function updateModelLabel(): void {
  const provider = activeProviderOf(config);
  modelLabel.textContent = provider ? `${provider.name} · ${provider.model}` : "не настроено";
}

const EFFORT_LABELS: Record<string, string> = {
  low: "низкий",
  medium: "средний",
  high: "высокий",
  max: "макс",
};

function initEffortSelect(): void {
  const provider = activeProviderOf(config);
  const modelConfig = provider?.modelConfigs?.find((c) => c.id === provider.model);
  const levels = (modelConfig?.reasoningLevels ?? []).filter(Boolean);
  const values = levels.length > 0 ? levels : ["low", "medium", "high", "max"];

  effortSelect.innerHTML = "";
  const auto = document.createElement("option");
  auto.value = "default";
  auto.textContent = "Effort: авто";
  effortSelect.appendChild(auto);
  for (const level of values) {
    const option = document.createElement("option");
    option.value = level;
    option.textContent = `Effort: ${EFFORT_LABELS[level] ?? level}`;
    effortSelect.appendChild(option);
  }

  const current = config.effort ?? "default";
  effortSelect.value = current === "default" || values.includes(current) ? current : "default";
  effortSelect.onchange = async () => {
    config.effort = effortSelect.value as EffortLevel;
    await api.setConfig(config);
  };
}

function initProviderSelect(): void {
  providerSelect.innerHTML = "";
  for (const provider of config.providers) {
    const option = document.createElement("option");
    option.value = provider.id;
    option.textContent = provider.name;
    providerSelect.appendChild(option);
  }
  providerSelect.value = config.activeProviderId;
  providerSelect.onchange = async () => {
    config.activeProviderId = providerSelect.value;
    await api.setConfig(config);
    await initModelSelect();
    initEffortSelect();
    updateModelLabel();
  };
}

let modelSelectToken = 0;

async function initModelSelect(): Promise<void> {
  // Guard against overlapping calls: /models can be slow, and a second call
  // (e.g. the provider was switched mid-fetch) must not append to the first.
  const token = ++modelSelectToken;
  const provider = activeProviderOf(config);
  if (!provider) {
    modelSelect.replaceChildren();
    modelSelect.disabled = true;
    return;
  }
  modelSelect.disabled = true;

  let models: string[] = [];
  try {
    models = await api.listModels(provider.id);
    modelSelect.title = "Модель активного провайдера";
  } catch (err: any) {
    modelSelect.title = `Не удалось получить список моделей: ${err?.message ?? err}`;
  }
  if (token !== modelSelectToken) return; // a newer call took over

  // Dedupe defensively and never show an empty entry.
  models = [...new Set(models.filter((id) => id.length > 0))];

  let current = provider.model;
  if (current && !models.includes(current)) {
    models.unshift(current);
  } else if (!current) {
    // No model chosen yet: fall back to the first available one.
    current = models[0] ?? "";
    if (current !== provider.model) {
      provider.model = current;
      void api.setConfig(config);
    }
  }

  const options = models.map((id) => {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = id;
    return option;
  });
  modelSelect.replaceChildren(...options);
  modelSelect.value = current;
  modelSelect.disabled = models.length === 0;
  modelSelect.onchange = async () => {
    provider.model = modelSelect.value;
    await api.setConfig(config);
    initEffortSelect();
    updateModelLabel();
  };
}

async function refreshSessions(): Promise<void> {
  sessions = await api.listSessions();
  renderSessionList();
}

async function selectSession(id: string): Promise<void> {
  const session = await api.loadSession(id);
  if (!session) return;
  current = session;
  titleEl.textContent = session.title;
  renderHistory(session);
  renderPlan(session.plan);
  renderSessionList();
  renderChatFolder();
  scrollToBottom();
  void refreshContext();
}

async function newChat(): Promise<void> {
  const session = await api.createSession();
  current = session;
  titleEl.textContent = session.title;
  messagesEl.innerHTML = "";
  toolMap.clear();
  subagentCards.clear();
  live = null;
  renderPlan([]);
  clearAttachments();
  await refreshSessions();
  renderChatFolder();
  void refreshContext();
  inputEl.focus();
}

// --- per-chat working folder -----------------------------------------------

function renderChatFolder(): void {
  if (!current) {
    chatFolderEl.hidden = true;
    return;
  }
  // The picker is only needed while the chat is empty; hide it afterwards.
  chatFolderEl.hidden = current.messages.length > 0;
  if (chatFolderEl.hidden) return;
  const own = current.workspace;
  const workspace = own || config.workspace;
  chatFolderEl.classList.toggle("unset", !own);
  if (!workspace) {
    chatFolderPathEl.textContent = "📁 Выберите папку для работы этого чата";
    chatFolderPathEl.title = "Рабочая папка не задана";
    return;
  }
  chatFolderPathEl.textContent = `📁 ${workspace}${own ? "" : "  ·  глобальная"}`;
  chatFolderPathEl.title = workspace;
}

async function pickChatFolder(): Promise<void> {
  if (!current) return;
  const folder = await api.pickFolder();
  if (!folder) return;
  current = await api.setSessionWorkspace(current.id, folder);
  renderChatFolder();
}

function effectiveWorkspace(): string | null {
  return current?.workspace || config.workspace || null;
}

function updateMemoryStatus(): void {
  const ws = effectiveWorkspace();
  memoryStatusEl.textContent = ws
    ? `Папка: ${ws} · файл: ${config.memoryFile || "AGENTS.md"}`
    : "Рабочая папка не выбрана — память недоступна, пока не выберете папку чата.";
}

// --- context stats panel ---------------------------------------------------

function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleString("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function statsRows(stats: SessionStats): Array<[string, string]> {
  const n = (value: number) => value.toLocaleString("ru-RU");
  return [
    ["Сессия", stats.title],
    ["Сообщения", n(stats.messages)],
    ["Провайдер", stats.provider],
    ["Модель", stats.model],
    ["Лимит контекста", stats.contextLimit ? n(stats.contextLimit) : "—"],
    ["Текущий контекст", n(stats.contextTokens)],
    ["Всего токенов (с кешем)", n(stats.totalTokens)],
    ["Новые токены (без кеша)", n(Math.max(0, stats.inputTokens - stats.cacheRead) + stats.outputTokens)],
    ["Использование", stats.contextLimit ? `${Math.round(stats.usagePercent * 100)}%` : "—"],
    ["Входные токены", n(stats.inputTokens)],
    ["Выходные токены", n(stats.outputTokens)],
    ["Токены рассуждения", n(stats.reasoningTokens)],
    ["Токены кеша (чтение/запись)", `${n(stats.cacheRead)} / ${n(stats.cacheWrite)}`],
    ["Сообщения пользователя", n(stats.userMessages)],
    ["Сообщения ассистента", n(stats.assistantMessages)],
    ["Сессия создана", formatDate(stats.createdAt)],
    ["Последняя активность", formatDate(stats.updatedAt)],
  ];
}

async function openStatsPanel(): Promise<void> {
  document.querySelector(".stats-panel")?.remove();
  if (!current) return;
  let stats = lastStats;
  try {
    stats = await api.sessionStats(current.id);
    lastStats = stats;
  } catch {
    // Fall back to the cached stats.
  }
  if (!stats) return;

  const panel = document.createElement("div");
  panel.className = "stats-panel";
  const grid = document.createElement("div");
  grid.className = "stats-grid";
  for (const [label, value] of statsRows(stats)) {
    const item = document.createElement("div");
    item.className = "stats-item";
    const labelEl = document.createElement("div");
    labelEl.className = "stats-label";
    labelEl.textContent = label;
    const valueEl = document.createElement("div");
    valueEl.className = "stats-value";
    valueEl.textContent = value;
    valueEl.title = value;
    item.append(labelEl, valueEl);
    grid.appendChild(item);
  }
  panel.appendChild(grid);
  document.body.appendChild(panel);

  const rect = contextUsageBtn.getBoundingClientRect();
  panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 400))}px`;
  panel.style.top = `${rect.bottom + 6}px`;
  const close = (event: MouseEvent) => {
    if (!panel.contains(event.target as Node) && event.target !== contextUsageBtn) {
      panel.remove();
      document.removeEventListener("mousedown", close, true);
    }
  };
  setTimeout(() => document.addEventListener("mousedown", close, true), 0);
}

async function compactContext(): Promise<void> {
  if (!current || streaming) return;
  contextCompactBtn.disabled = true;
  contextCompactBtn.textContent = "Сжимаю…";
  try {
    current = await api.sessionCompact(current.id);
    renderHistory(current);
    renderPlan(current.plan);
    renderChatFolder();
    await refreshContext();
    void refreshSessions();
  } catch (err: any) {
    makeBubble("error", formatText(`Не удалось сжать контекст: ${err?.message ?? err}`));
  } finally {
    contextCompactBtn.disabled = false;
    contextCompactBtn.textContent = "Сжать";
  }
}

// --- agent events ----------------------------------------------------------

function handleEvent(event: AgentEvent): void {
  if (!current || event.sessionId !== current.id) return;

  switch (event.type) {
    case "delta": {
      if (event.subagent) {
        const card = subagentCards.get(event.subagent);
        if (card) subDelta(card, event.text);
        break;
      }
      if (!firstTokenAt) firstTokenAt = performance.now();
      if (!live) {
        const bubble = makeBubble("assistant", "");
        bubble.classList.add("streaming");
        live = { textEl: bubble, text: "" };
      }
      live.text += event.text;
      live.textEl.innerHTML = formatText(live.text);
      scrollToBottom();
      break;
    }
    case "reasoning": {
      if (!config.showReasoning) break;
      if (event.subagent) {
        const card = subagentCards.get(event.subagent);
        if (card) subReasoning(card, event.text);
        break;
      }
      if (!firstTokenAt) firstTokenAt = performance.now();
      if (!liveReasoning) liveReasoning = addReasoningBlock();
      appendReasoning(liveReasoning, event.text);
      scrollToBottom();
      break;
    }
    case "tool_start": {
      if (event.subagent) {
        const card = subagentCards.get(event.subagent);
        if (card) {
          finalizeSubLive(card);
          card.tools.set(event.id, addToolBlock(event.name, event.args, card.body));
        }
        break;
      }
      finalizeLive();
      liveReasoning = null;
      toolMap.set(event.id, addToolBlock(event.name, event.args));
      break;
    }
    case "tool_end": {
      if (event.subagent) {
        const card = subagentCards.get(event.subagent);
        const block = card?.tools.get(event.id);
        if (block) fillToolBlock(block, event.result, event.isError ?? false);
        card?.tools.delete(event.id);
        break;
      }
      const block = toolMap.get(event.id);
      if (block) fillToolBlock(block, event.result, event.isError ?? false);
      toolMap.delete(event.id);
      break;
    }
    case "approval_request":
      enqueueApproval({ id: event.id, name: event.name, args: event.args, reason: event.reason });
      break;
    case "plan":
      renderPlan(event.items);
      break;
    case "stage":
      finalizeLive();
      addStageDivider(event.name, event.index, event.total);
      break;
    case "rotation":
      addRotationNotice(event.from, event.to, event.reason, event.limit);
      break;
    case "notice":
      addNotice(event.text);
      break;
    case "subagent": {
      if (event.status === "start") {
        createSubagentCard(event.id, event.name, event.index, event.total);
        break;
      }
      const card = subagentCards.get(event.id);
      if (card) {
        finalizeSubLive(card);
        const isError = event.status === "error";
        card.stateEl.textContent = isError ? "✗ ошибка" : "✓ готово";
        card.stateEl.classList.toggle("err", isError);
        card.root.classList.toggle("err", isError);
        if (!isError) card.root.open = false;
      }
      break;
    }
    case "assistant_done":
      if (event.subagent) {
        const card = subagentCards.get(event.subagent);
        if (card) finalizeSubLive(card);
      } else {
        // A plugin's `afterResponse` hook may have rewritten the text after the
        // deltas streamed in, so show the final (stored) version.
        if (live && typeof event.message?.content === "string" && event.message.content !== live.text) {
          live.text = event.message.content;
          live.textEl.innerHTML = formatText(live.text);
        }
        finalizeLive();
        liveReasoning = null;
        // Keep the token counter live as the conversation grows.
        void refreshContext();
      }
      break;
    case "done":
      finalizeLive();
      finishSubagentCards();
      clearApprovals();
      if (runStartedAt) addTimingNote(performance.now() - runStartedAt, firstTokenAt ? firstTokenAt - runStartedAt : 0);
      setStreaming(false);
      void refreshSessions();
      void refreshContext();
      break;
    case "error":
      finalizeLive();
      finishSubagentCards();
      clearApprovals();
      makeBubble("error", formatText(event.message));
      if (runStartedAt) addTimingNote(performance.now() - runStartedAt, firstTokenAt ? firstTokenAt - runStartedAt : 0);
      setStreaming(false);
      void refreshSessions();
      void refreshContext();
      break;
  }
}

// --- attachments -----------------------------------------------------------

let pendingAttachments: AttachmentMeta[] = [];

function renderAttachments(): void {
  attachmentsEl.innerHTML = "";
  attachmentsEl.classList.toggle("active", pendingAttachments.length > 0);
  pendingAttachments.forEach((file, index) => {
    const chip = document.createElement("span");
    chip.className = "attach-chip";
    const label = document.createElement("span");
    label.className = "attach-name";
    label.textContent = file.name;
    label.title = file.path;
    const remove = document.createElement("span");
    remove.className = "attach-remove";
    remove.textContent = "×";
    remove.onclick = () => {
      pendingAttachments.splice(index, 1);
      renderAttachments();
    };
    chip.append(label, remove);
    attachmentsEl.appendChild(chip);
  });
}

async function pickAttachments(): Promise<void> {
  const files = await api.pickFiles();
  for (const file of files) {
    if (!pendingAttachments.some((f) => f.path === file.path)) {
      pendingAttachments.push(file);
    }
  }
  renderAttachments();
}

function clearAttachments(): void {
  pendingAttachments = [];
  renderAttachments();
}

// --- composer --------------------------------------------------------------

async function sendMessage(): Promise<void> {
  if (streaming || !current) return;
  const text = inputEl.value.trim();
  const attachments = pendingAttachments.slice();
  if (!text && attachments.length === 0) return;

  if (!current.workspace && !config.workspace) {
    makeBubble("error", formatText("Сначала выберите рабочую папку для этого чата."));
    void pickChatFolder();
    return;
  }

  makeUserBubble(text, attachments);
  inputEl.value = "";
  inputEl.style.height = "auto";
  clearAttachments();
  finalizeLive();
  toolMap.clear();
  chatFolderEl.hidden = true;
  setStreaming(true);

  try {
    await api.send(current.id, text, attachments);
  } catch (err: any) {
    makeBubble("error", formatText(err?.message ?? String(err)));
    setStreaming(false);
  }
}

// --- settings --------------------------------------------------------------

const providersEl = $<HTMLDivElement>("providers");
const permissionsEl = $<HTMLDivElement>("permissions");
const rolesEl = $<HTMLDivElement>("roles");
const pipelineEnabledEl = $<HTMLInputElement>("pipeline-enabled");
const workspaceEl = $<HTMLInputElement>("workspace");
const systemPromptEl = $<HTMLTextAreaElement>("system-prompt");
const memoryFileEl = $<HTMLInputElement>("memory-file");
const memoryTextEl = $<HTMLTextAreaElement>("memory-text");
const memoryStatusEl = $<HTMLParagraphElement>("memory-status");
const ctxPruneEl = $<HTMLInputElement>("ctx-prune");
const ctxKeepToolsEl = $<HTMLInputElement>("ctx-keep-tools");
const ctxKeepAttachEl = $<HTMLInputElement>("ctx-keep-attach");
const ctxAutoCompactEl = $<HTMLInputElement>("ctx-auto-compact");
const verifierAutoEl = $<HTMLInputElement>("verifier-auto");
const verifierVerifyEl = $<HTMLInputElement>("verifier-verify");
const verifierProviderEl = $<HTMLSelectElement>("verifier-provider");
const verifierModelEl = $<HTMLInputElement>("verifier-model");
const verifierPromptEl = $<HTMLTextAreaElement>("verifier-prompt");
let toolsCache: ToolInfo[] = [];

const PERMISSION_LABELS: Record<PermissionMode, string> = {
  allow: "разрешено",
  ask: "спрашивать",
  deny: "запрещено",
};

async function buildPermissionRows(): Promise<void> {
  if (toolsCache.length === 0) toolsCache = await api.listTools();
  permissionsEl.innerHTML = "";
  for (const tool of toolsCache) {
    const row = document.createElement("div");
    row.className = "perm-row";

    const name = document.createElement("span");
    name.className = "perm-name";
    name.textContent = tool.name;
    name.title = tool.description;

    const select = document.createElement("select");
    for (const mode of ["allow", "ask", "deny"] as PermissionMode[]) {
      const option = document.createElement("option");
      option.value = mode;
      option.textContent = PERMISSION_LABELS[mode];
      select.appendChild(option);
    }
    select.value = config.permissions[tool.name] ?? "ask";
    select.onchange = () => {
      config.permissions[tool.name] = select.value as PermissionMode;
    };

    row.append(name, select);
    permissionsEl.appendChild(row);
  }
}

// --- role pipeline (settings) ----------------------------------------------

function smallButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ghost icon-small";
  button.textContent = label;
  button.onclick = onClick;
  return button;
}

function moveRole(index: number, delta: number): void {
  const roles = config.pipeline;
  const target = index + delta;
  if (target < 0 || target >= roles.length) return;
  [roles[index], roles[target]] = [roles[target], roles[index]];
  void buildRoleRows();
}

function buildSubagentProviderSelect(): void {
  subagentsProviderEl.innerHTML = "";
  const inherit = document.createElement("option");
  inherit.value = "";
  inherit.textContent = "Как у основного агента";
  subagentsProviderEl.appendChild(inherit);
  for (const p of config.providers) {
    const option = document.createElement("option");
    option.value = p.id;
    option.textContent = p.name;
    subagentsProviderEl.appendChild(option);
  }
}

function buildVerifierProviderSelect(): void {
  verifierProviderEl.innerHTML = "";
  const active = document.createElement("option");
  active.value = "";
  active.textContent = "активный API";
  verifierProviderEl.appendChild(active);
  for (const p of config.providers) {
    const option = document.createElement("option");
    option.value = p.id;
    option.textContent = p.name;
    verifierProviderEl.appendChild(option);
  }
}

function fmtDuration(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60000));
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ч ${min % 60} мин`;
  const d = Math.floor(h / 24);
  return `${d} д ${h % 24} ч`;
}

async function buildRoleRows(): Promise<void> {
  const statuses = await api
    .rotationStatus()
    .catch(() => [] as RoleRotationStatus[]);
  const skillList = await api
    .skillsList()
    .then((info) => info.skills)
    .catch(() => [] as SkillInfo[]);
  const baseTools = await api.listTools().catch(() => [] as ToolInfo[]);
  const toolList = [...baseTools];
  // Tools the loop adds on top of the base registry, so they can be selected too.
  for (const extra of [
    { name: "spawn_agents", description: "параллельные субагенты" },
    { name: "skill", description: "загрузка скилла по имени" },
  ]) {
    if (!toolList.some((tool) => tool.name === extra.name)) toolList.push(extra);
  }
  const byRole = new Map(statuses.map((status) => [status.roleId, status]));
  rolesEl.innerHTML = "";
  config.pipeline.forEach((role, index) => {
    rolesEl.appendChild(buildRoleRow(role, index, byRole.get(role.id), skillList, toolList));
  });
}

// --- skills (settings) -----------------------------------------------------

function collectSkillsConfig(): SkillSettings {
  const prev = config.skills ?? { enabled: true, pinned: [], projectDir: ".starfate/skills" };
  return {
    enabled: skillsEnabledEl.checked,
    projectDir: skillsProjectDirEl.value.trim() || ".starfate/skills",
    globalDir: prev.globalDir,
    pinned: prev.pinned ?? [],
  };
}

function renderSkillRows(skills: SkillInfo[]): void {
  skillsListEl.innerHTML = "";
  if (skills.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent =
      "Скиллы не найдены. Положите папку со SKILL.md в проектную или глобальную папку.";
    skillsListEl.appendChild(empty);
    return;
  }
  const pinned = new Set(config.skills?.pinned ?? []);
  for (const skill of skills) {
    const row = document.createElement("div");
    row.className = "skill-row";

    const info = document.createElement("div");
    info.className = "skill-info";
    const nameEl = document.createElement("div");
    nameEl.className = "skill-name";
    nameEl.append(document.createTextNode(skill.name));
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = skill.scope === "project" ? "проект" : "глобальный";
    nameEl.append(document.createTextNode(" "), badge);
    const desc = document.createElement("div");
    desc.className = "skill-desc";
    desc.textContent = skill.description || "(без описания)";
    desc.title = skill.path;
    info.append(nameEl, desc);

    const always = document.createElement("label");
    always.className = "toggle skill-pin";
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = pinned.has(skill.name);
    check.onchange = () => {
      const set = new Set(config.skills?.pinned ?? []);
      if (check.checked) set.add(skill.name);
      else set.delete(skill.name);
      config.skills = { ...collectSkillsConfig(), pinned: [...set] };
    };
    always.append(check, document.createTextNode("всегда"));

    row.append(info, always);
    skillsListEl.appendChild(row);
  }
}

async function buildSkillsPanel(): Promise<void> {
  const skills = config.skills ?? {
    enabled: true,
    pinned: [],
    projectDir: ".starfate/skills",
  };
  skillsEnabledEl.checked = skills.enabled !== false;
  skillsProjectDirEl.value = skills.projectDir ?? ".starfate/skills";
  try {
    const info = await api.skillsList();
    skillsGlobalDirEl.value = info.globalDir;
    renderSkillRows(info.skills);
  } catch {
    skillsGlobalDirEl.value = "";
    renderSkillRows([]);
  }
}

// --- store (built-in catalog) ----------------------------------------------

let storeEntries: StoreEntry[] = [];
let storeTag = "";
let toolStatus: Record<string, boolean> = {};

function renderToolStatus(): void {
  storeToolStatusEl.innerHTML = "";
  const names = Object.keys(toolStatus);
  if (names.length === 0) return;
  for (const name of names) {
    const badge = document.createElement("span");
    badge.className = `req-badge ${toolStatus[name] ? "ok" : "bad"}`;
    badge.textContent = `${toolStatus[name] ? "✓" : "✗"} ${name}`;
    storeToolStatusEl.appendChild(badge);
  }
}

async function refreshToolStatus(): Promise<void> {
  const names = new Set<string>(["node", "npx", "uv", "uvx", "docker", "git"]);
  for (const entry of storeEntries) for (const tool of entry.tools ?? []) names.add(tool);
  try {
    toolStatus = await api.checkTools([...names]);
  } catch {
    toolStatus = {};
  }
  renderToolStatus();
}

function renderStoreRows(): void {
  storeListEl.innerHTML = "";
  const visible = storeEntries.filter((entry) => !storeTag || entry.tags.includes(storeTag));
  if (visible.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "В этой категории пока нет пакетов.";
    storeListEl.appendChild(empty);
    return;
  }
  for (const entry of visible) {
    const row = document.createElement("div");
    row.className = "skill-row store-row";

    const info = document.createElement("div");
    info.className = "skill-info";
    const nameEl = document.createElement("div");
    nameEl.className = "skill-name";
    nameEl.append(document.createTextNode(entry.name));
    if (entry.installed) {
      const done = document.createElement("span");
      done.className = "badge store-badge";
      done.textContent = "установлено";
      nameEl.append(document.createTextNode(" "), done);
    }
    for (const tag of entry.tags.slice(0, 3)) {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = tag;
      nameEl.append(document.createTextNode(" "), b);
    }
    const desc = document.createElement("div");
    desc.className = "skill-desc";
    desc.textContent = entry.description;
    info.append(nameEl, desc);

    if (entry.tools?.length) {
      const toolsRow = document.createElement("div");
      toolsRow.className = "store-tools-row";
      for (const tool of entry.tools) {
        const ok = toolStatus[tool];
        const chip = document.createElement("span");
        chip.className = `req-badge ${ok ? "ok" : ok === false ? "bad" : ""}`;
        chip.textContent = `${ok ? "✓" : ok === false ? "✗" : "•"} ${tool}`;
        toolsRow.appendChild(chip);
      }
      info.appendChild(toolsRow);
    }

    if (entry.requires?.length) {
      const req = document.createElement("ul");
      req.className = "store-requires";
      for (const item of entry.requires) {
        const li = document.createElement("li");
        li.textContent = item;
        req.appendChild(li);
      }
      info.appendChild(req);
    }
    if (entry.source) {
      const src = document.createElement("div");
      src.className = "store-source";
      src.textContent = entry.source;
      src.title = entry.source;
      info.appendChild(src);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = entry.installed ? "ghost" : "primary";
    btn.textContent = entry.installed ? "Удалить" : "Установить";
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = entry.installed ? "Удаление…" : "Установка…";
      try {
        const res = entry.installed
          ? await api.storeUninstall(entry.id)
          : await api.storeInstall(entry.id);
        config = res.config;
        await buildStorePanel();
        await buildSkillsPanel();
        buildMcpRows();
        void refreshMcpStatus();
      } catch (err: any) {
        btn.disabled = false;
        btn.textContent = entry.installed ? "Удалить" : "Установить";
        alert(`Не получилось: ${err?.message ?? err}`);
      }
    };

    row.append(info, btn);
    storeListEl.appendChild(row);
  }
}

async function buildStorePanel(): Promise<void> {
  try {
    storeEntries = await api.storeList();
  } catch {
    storeEntries = [];
  }
  await refreshToolStatus();
  renderStoreRows();
}

function wireStoreFilters(): void {
  const chips = Array.from(
    settingsEl.querySelectorAll<HTMLButtonElement>(".chip[data-store-tag]"),
  );
  for (const chip of chips) {
    chip.onclick = () => {
      storeTag = chip.dataset.storeTag ?? "";
      for (const other of chips) other.classList.toggle("active", other === chip);
      void buildStorePanel();
    };
  }
  const check = document.getElementById("store-check") as HTMLButtonElement | null;
  if (check) {
    check.onclick = async () => {
      await refreshToolStatus();
      renderStoreRows();
    };
  }
}

// --- plugins (settings) ----------------------------------------------------

function collectPluginsConfig(): PluginSettings {
  return {
    enabled: pluginsEnabledEl.checked,
    projectDir: pluginsProjectDirEl.value.trim() || ".starfate/plugins",
  };
}

function renderPluginRows(plugins: PluginInfo[]): void {
  pluginsListEl.innerHTML = "";
  if (plugins.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "Плагины не найдены. Положите .js-файл в проектную или глобальную папку.";
    pluginsListEl.appendChild(empty);
    return;
  }
  for (const plugin of plugins) {
    const row = document.createElement("div");
    row.className = "skill-row";
    const info = document.createElement("div");
    info.className = "skill-info";
    const nameEl = document.createElement("div");
    nameEl.className = "skill-name";
    nameEl.append(document.createTextNode(plugin.name));
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = plugin.scope === "project" ? "проект" : "глобальный";
    nameEl.append(document.createTextNode(" "), badge);
    const desc = document.createElement("div");
    desc.className = "skill-desc" + (plugin.error ? " err" : "");
    desc.textContent = plugin.error
      ? `Ошибка: ${plugin.error}`
      : plugin.tools.length > 0
        ? `Инструменты: ${plugin.tools.join(", ")}`
        : "Инструментов нет";
    desc.title = plugin.path;
    info.append(nameEl, desc);
    row.appendChild(info);
    pluginsListEl.appendChild(row);
  }
}

async function buildPluginsPanel(): Promise<void> {
  const p = config.plugins ?? { enabled: true, projectDir: ".starfate/plugins" };
  pluginsEnabledEl.checked = p.enabled !== false;
  pluginsProjectDirEl.value = p.projectDir ?? ".starfate/plugins";
  try {
    const info = await api.pluginsList();
    pluginsGlobalDirEl.value = info.globalDir;
    renderPluginRows(info.plugins);
  } catch {
    pluginsGlobalDirEl.value = "";
    renderPluginRows([]);
  }
}

function buildRoleRow(
  role: AgentRole,
  index: number,
  status?: RoleRotationStatus,
  skillList: SkillInfo[] = [],
  toolList: ToolInfo[] = [],
): HTMLElement {
  const box = document.createElement("div");
  box.className = "provider";

  const head = document.createElement("div");
  head.className = "provider-head";

  const enabledLabel = document.createElement("label");
  const enabled = document.createElement("input");
  enabled.type = "checkbox";
  enabled.checked = role.enabled;
  enabled.onchange = () => {
    role.enabled = enabled.checked;
  };
  enabledLabel.append(enabled, document.createTextNode("вкл"));

  const kindSelect = document.createElement("select");
  kindSelect.className = "role-kind";
  kindSelect.title = "Тип роли. Шаблон задаёт инструкции и доступ к инструментам.";
  for (const preset of ROLE_PRESETS) {
    const option = document.createElement("option");
    option.value = preset.id;
    option.textContent = preset.name;
    option.title = preset.hint;
    kindSelect.appendChild(option);
  }

  const nameInput = document.createElement("input");
  nameInput.className = "role-name";
  nameInput.value = role.name;
  nameInput.placeholder = "Название роли";
  nameInput.oninput = () => {
    role.name = nameInput.value;
  };

  const syncKindUi = () => {
    const kind = roleKindOf(role);
    kindSelect.value = kind;
    nameInput.style.display = kind === "custom" ? "" : "none";
  };
  syncKindUi();

  kindSelect.onchange = () => {
    const kind = kindSelect.value as RolePresetId;
    role.kind = kind;
    const preset = rolePreset(kind);
    role.name = preset.name;
    role.prompt = preset.prompt;
    role.tools = preset.tools;
    nameInput.value = role.name;
    void buildRoleRows();
  };

  const toolsLabel = document.createElement("label");
  const tools = document.createElement("input");
  tools.type = "checkbox";
  tools.checked = role.tools;
  tools.onchange = () => {
    role.tools = tools.checked;
    renderToolChecks();
  };
  toolsLabel.append(tools, document.createTextNode("тулзы"));

  // One-click switch for every MCP tool of the role: turn the whole MCP access
  // off/on without touching the built-in tools.
  const mcpNames = toolList.filter((tool) => tool.name.startsWith("mcp__")).map((tool) => tool.name);
  const isMcpOn = (): boolean => {
    const list = role.toolList;
    if (!role.tools) return false;
    if (!list) return true; // no allowlist = all tools, MCP included
    return mcpNames.some((name) => list.includes(name));
  };
  const mcpButton = document.createElement("button");
  mcpButton.type = "button";
  mcpButton.className = "ghost mcp-toggle";
  const syncMcpButton = (): void => {
    const hasMcp = mcpNames.length > 0;
    const on = isMcpOn();
    mcpButton.disabled = !hasMcp || !role.tools;
    mcpButton.textContent = on ? "выкл MCP" : "вкл MCP";
    mcpButton.title = on
      ? "Выключить все MCP-инструменты у этой роли"
      : "Включить все MCP-инструменты у этой роли";
    mcpButton.classList.toggle("off", !on);
  };
  mcpButton.onclick = () => {
    const allNames = toolList.map((tool) => tool.name);
    const current = role.toolList ? new Set(role.toolList) : new Set(allNames);
    if (isMcpOn()) {
      for (const name of mcpNames) current.delete(name);
    } else {
      for (const name of mcpNames) current.add(name);
    }
    const next = allNames.filter((name) => current.has(name));
    // Selecting every tool again means "no restriction".
    role.toolList = next.length === allNames.length ? undefined : next;
    renderToolChecks();
  };

  const parallelLabel = document.createElement("label");
  const parallel = document.createElement("input");
  parallel.type = "checkbox";
  parallel.checked = role.parallel === true;
  parallel.title = "Запускать стадию несколькими воркерами параллельно";
  parallel.onchange = () => {
    role.parallel = parallel.checked;
  };
  parallelLabel.append(parallel, document.createTextNode("параллельно"));

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "ghost";
  remove.textContent = "Удалить";
  remove.onclick = () => {
    config.pipeline = config.pipeline.filter((r) => r.id !== role.id);
    void buildRoleRows();
  };

  head.append(
    enabledLabel,
    kindSelect,
    nameInput,
    toolsLabel,
    mcpButton,
    parallelLabel,
    smallButton("↑", () => moveRole(index, -1)),
    smallButton("↓", () => moveRole(index, 1)),
    remove,
  );

  const apiWrap = document.createElement("div");
  apiWrap.className = "api-rows";
  const apiIds: string[] =
    role.providerIds && role.providerIds.length > 0
      ? [...role.providerIds]
      : role.providerId
        ? [role.providerId]
        : [];
  const statusMap = new Map<string, RotationKeyStatus>(
    (status?.keys ?? []).map((key) => [key.providerId, key]),
  );
  const resetByProvider: Record<string, number> = { ...(role.resetMinutesByProvider ?? {}) };
  const syncReset = () => {
    const cleaned: Record<string, number> = {};
    for (const id of apiIds) {
      const value = resetByProvider[id];
      if (value && value > 0) cleaned[id] = value;
    }
    role.resetMinutesByProvider = Object.keys(cleaned).length > 0 ? cleaned : undefined;
  };

  const syncApis = () => {
    const ids = apiIds.filter(Boolean);
    role.providerIds = ids;
    role.providerId = ids[0];
  };

  const renderApiRows = () => {
    apiWrap.innerHTML = "";
    if (apiIds.length === 0) {
      const hint = document.createElement("span");
      hint.className = "api-hint";
      hint.textContent = "активный API (по умолчанию)";
      apiWrap.appendChild(hint);
    }
    apiIds.forEach((id, apiIndex) => {
      const rowEl = document.createElement("div");
      rowEl.className = "api-row";
      const st = statusMap.get(id);
      if (st?.exhausted) {
        rowEl.classList.add("exhausted");
        rowEl.title =
          st.resetInMs > 0
            ? `Лимит исчерпан · сброс через ${fmtDuration(st.resetInMs)}`
            : "Лимит исчерпан";
      }
      const select = document.createElement("select");
      for (const p of config.providers) {
        const option = document.createElement("option");
        option.value = p.id;
        option.textContent = p.name;
        select.appendChild(option);
      }
      select.value = id;
      select.onchange = () => {
        apiIds[apiIndex] = select.value;
        syncApis();
        renderApiRows();
      };
      const reset = document.createElement("input");
      reset.type = "number";
      reset.min = "0";
      reset.className = "api-reset";
      reset.placeholder = "сброс, мин";
      reset.title =
        "Через сколько минут после последнего использования лимит ЭТОГО ключа обновится (первый раз). Дальше — строго каждые 7 дней.";
      reset.value = resetByProvider[id] ? String(resetByProvider[id]) : "";
      reset.oninput = () => {
        resetByProvider[id] = Number(reset.value) || 0;
        syncReset();
      };
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "ghost icon-mini";
      rm.textContent = "×";
      rm.title = "Убрать API";
      rm.onclick = () => {
        apiIds.splice(apiIndex, 1);
        syncApis();
        renderApiRows();
      };
      rowEl.append(select, reset, rm);
      apiWrap.appendChild(rowEl);
    });
    const add = document.createElement("button");
    add.type = "button";
    add.className = "ghost api-add";
    add.textContent = "+ добавить API";
    add.disabled = apiIds.length >= config.providers.length;
    add.onclick = () => {
      const used = new Set(apiIds);
      const next = config.providers.find((p) => !used.has(p.id)) ?? config.providers[0];
      if (!next) return;
      apiIds.push(next.id);
      syncApis();
      renderApiRows();
    };
    apiWrap.appendChild(add);
  };
  renderApiRows();

  const modelInput = document.createElement("input");
  modelInput.value = role.model ?? "";
  modelInput.placeholder = "модель (по умолчанию у API)";
  modelInput.oninput = () => {
    role.model = modelInput.value.trim() || undefined;
  };

  const effortRoleSelect = document.createElement("select");
  const effortAuto = document.createElement("option");
  effortAuto.value = "";
  effortAuto.textContent = "как в API (по умолчанию)";
  effortRoleSelect.appendChild(effortAuto);
  for (const level of ["low", "medium", "high", "max"]) {
    const option = document.createElement("option");
    option.value = level;
    option.textContent = EFFORT_LABELS[level] ?? level;
    effortRoleSelect.appendChild(option);
  }
  effortRoleSelect.value =
    role.effort && role.effort !== "default" ? role.effort : "";
  effortRoleSelect.onchange = () => {
    role.effort = effortRoleSelect.value
      ? (effortRoleSelect.value as EffortLevel)
      : undefined;
  };
  effortRoleSelect.title =
    "Уровень рассуждений для этой роли. Пусто — как в API (глобальная настройка).";

  const workersInput = document.createElement("input");
  workersInput.type = "number";
  workersInput.min = "0";
  workersInput.max = "20";
  workersInput.title =
    "Пусто — по одному воркеру на шаг плана (веер); число — фиксированное количество воркеров";
  workersInput.placeholder = "воркеров: авто по плану";
  workersInput.value = role.parallel && role.workers ? String(role.workers) : "";
  workersInput.oninput = () => {
    const value = Number(workersInput.value);
    role.workers = workersInput.value.trim() && value > 1 ? value : undefined;
  };
  const rotationGrid = document.createElement("div");
  rotationGrid.className = "provider-grid";
  const tokensInput = document.createElement("input");
  tokensInput.type = "number";
  tokensInput.min = "0";
  tokensInput.placeholder = "токенов до смены ключа";
  tokensInput.title =
    "Сколько токенов потратить на одном ключе, прежде чем перейти к следующему. Пусто — без смены по токенам.";
  tokensInput.value = role.rotateEveryTokens ? String(role.rotateEveryTokens) : "";
  tokensInput.oninput = () => {
    role.rotateEveryTokens = Number(tokensInput.value) || undefined;
  };
  const minutesInput = document.createElement("input");
  minutesInput.type = "number";
  minutesInput.min = "0";
  minutesInput.placeholder = "минут до смены ключа";
  minutesInput.title =
    "Сколько минут использовать один ключ, прежде чем перейти к следующему (для API с лимитами по времени, напр. в минуту/час). Пусто — без смены по времени.";
  minutesInput.value = role.rotateEveryMinutes ? String(role.rotateEveryMinutes) : "";
  minutesInput.oninput = () => {
    role.rotateEveryMinutes = Number(minutesInput.value) || undefined;
  };
  rotationGrid.append(tokensInput, minutesInput);

  const prompt = document.createElement("textarea");
  prompt.rows = 3;
  prompt.className = "role-prompt";
  prompt.value = role.prompt;
  prompt.placeholder = "Инструкции роли";
  prompt.oninput = () => {
    role.prompt = prompt.value;
  };

  const fields = document.createElement("div");
  fields.className = "role-fields";

  const apiLabel = document.createElement("span");
  apiLabel.className = "role-label";
  apiLabel.textContent = "API / ключи (несколько — ротация; «сброс, мин» — у каждого свой)";
  fields.append(apiLabel, apiWrap);

  fields.appendChild(labeledField("Модель", modelInput, "Пусто — модель API по умолчанию"));
  fields.appendChild(
    labeledField(
      "Рассуждения (effort)",
      effortRoleSelect,
      "Пусто — как в API (глобальная настройка)",
    ),
  );
  fields.appendChild(
    labeledField(
      "Воркеров (параллельно; пусто — по шагам плана)",
      workersInput,
      "При включённом «параллельно» пусто = один воркер на шаг плана; число = фиксированно",
    ),
  );

  const rotationLabel = document.createElement("span");
  rotationLabel.className = "role-label";
  rotationLabel.textContent = "Смена ключа";
  fields.append(rotationLabel, rotationGrid);

  if (status && status.keys.length > 0) {
    const listEl = document.createElement("div");
    listEl.className = "rotation-status";
    for (const key of status.keys) {
      const item = document.createElement("div");
      item.className =
        "rotation-key" +
        (key.exhausted ? " exhausted" : key.nearLimit ? " near" : "");
      const name = document.createElement("span");
      name.className = "rotation-key-name";
      name.textContent = key.providerName;
      const info = document.createElement("span");
      const parts: string[] = [];
      const spent = Math.round(key.spent).toLocaleString("ru-RU");
      parts.push(
        key.limit > 0 ? `${spent} / ${key.limit.toLocaleString("ru-RU")} ток.` : `${spent} ток.`,
      );
      if (key.exhausted && key.resetInMs > 0) {
        parts.push(`лимит исчерпан · сброс через ${fmtDuration(key.resetInMs)}`);
      } else if (key.exhausted) {
        parts.push("лимит исчерпан");
      } else {
        if (key.nearLimit && key.remainingTokens > 0) {
          parts.push(`скоро смена · осталось ${key.remainingTokens.toLocaleString("ru-RU")} ток.`);
        } else if (key.remainingTokens > 0) {
          parts.push(`осталось ${key.remainingTokens.toLocaleString("ru-RU")} ток.`);
        }
        if (key.resetInMs > 0) parts.push(`сброс через ${fmtDuration(key.resetInMs)}`);
      }
      if (key.weekly) parts.push("далее раз в 7 дней");
      info.textContent = parts.join(" · ");
      item.title =
        `${key.providerName}: ` +
        (key.resetMinutes > 0 ? `сброс ${key.resetMinutes} мин` : "без сброса") +
        (key.weekly ? ", далее каждые 7 дней" : "") +
        ` · ${info.textContent}`;
      item.append(name, info);
      listEl.appendChild(item);
    }
    fields.appendChild(listEl);
  }

  const skillsLabel = document.createElement("span");
  skillsLabel.className = "role-label";
  skillsLabel.textContent = "Скиллы";
  const skillsWrap = document.createElement("div");
  skillsWrap.className = "api-rows";
  const skillNames: string[] = [...(role.skills ?? [])];
  const syncSkills = () => {
    role.skills = skillNames.length > 0 ? [...skillNames] : undefined;
  };
  const renderSkillRows = () => {
    skillsWrap.innerHTML = "";
    if (skillNames.length === 0) {
      const hint = document.createElement("span");
      hint.className = "api-hint";
      hint.textContent =
        skillList.length > 0
          ? "все скиллы (по умолчанию)"
          : "скиллы не найдены — добавьте их на вкладке «Скиллы»";
      skillsWrap.appendChild(hint);
    }
    skillNames.forEach((name, skillIndex) => {
      const rowEl = document.createElement("div");
      rowEl.className = "api-row";
      const select = document.createElement("select");
      for (const skill of skillList) {
        const option = document.createElement("option");
        option.value = skill.name;
        option.textContent = skill.name;
        select.appendChild(option);
      }
      select.value = name;
      select.onchange = () => {
        skillNames[skillIndex] = select.value;
        syncSkills();
      };
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "ghost icon-mini";
      rm.textContent = "×";
      rm.title = "Убрать скилл";
      rm.onclick = () => {
        skillNames.splice(skillIndex, 1);
        syncSkills();
        renderSkillRows();
      };
      rowEl.append(select, rm);
      skillsWrap.appendChild(rowEl);
    });
    const add = document.createElement("button");
    add.type = "button";
    add.className = "ghost api-add";
    add.textContent = "+ добавить скилл";
    add.disabled = skillList.length === 0 || skillNames.length >= skillList.length;
    add.onclick = () => {
      const used = new Set(skillNames);
      const next = skillList.find((skill) => !used.has(skill.name)) ?? skillList[0];
      if (!next) return;
      skillNames.push(next.name);
      syncSkills();
      renderSkillRows();
    };
    skillsWrap.appendChild(add);
  };
  renderSkillRows();
  fields.append(skillsLabel, skillsWrap);

  // Per-role tool allowlist: everything checked (or the field unset) = all tools.
  const toolsListLabel = document.createElement("span");
  toolsListLabel.className = "role-label";
  toolsListLabel.textContent = "Инструменты и MCP";
  const toolsWrap = document.createElement("div");
  toolsWrap.className = "api-rows";
  function renderToolChecks(): void {
    toolsWrap.innerHTML = "";
    syncMcpButton();
    if (!role.tools) {
      const off = document.createElement("span");
      off.className = "api-hint";
      off.textContent = "инструменты отключены для роли";
      toolsWrap.appendChild(off);
      return;
    }
    if (toolList.length === 0) {
      const none = document.createElement("span");
      none.className = "api-hint";
      none.textContent = "инструменты не найдены";
      toolsWrap.appendChild(none);
      return;
    }
    const selected = role.toolList ? new Set(role.toolList) : null;
    const hint = document.createElement("span");
    hint.className = "api-hint";
    const syncHint = () => {
      hint.textContent = role.toolList
        ? `только отмеченные (${role.toolList.length})`
        : "все инструменты (по умолчанию)";
    };
    const onToggle = () => {
      const checked = Array.from(
        toolsWrap.querySelectorAll<HTMLInputElement>("input[type=checkbox]"),
      )
        .filter((input) => input.checked)
        .map((input) => input.dataset.name ?? "");
      // All known tools checked means "no restriction" (future tools included).
      role.toolList = checked.length === toolList.length ? undefined : checked;
      syncHint();
      syncMcpButton();
    };
    const buildGrid = (tools: ToolInfo[], shortLabel = false): HTMLElement => {
      const grid = document.createElement("div");
      grid.className = "tool-checks";
      for (const tool of tools) {
        const labelEl = document.createElement("label");
        labelEl.className = "toggle tool-check";
        labelEl.title = tool.description || tool.name;
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.name = tool.name;
        box.checked = selected ? selected.has(tool.name) : true;
        box.onchange = onToggle;
        const text = shortLabel ? (tool.name.split("__").slice(2).join("__") || tool.name) : tool.name;
        labelEl.append(box, document.createTextNode(text));
        grid.appendChild(labelEl);
      }
      return grid;
    };

    const builtins = toolList.filter((tool) => !tool.name.startsWith("mcp__"));
    const mcpTools = toolList.filter((tool) => tool.name.startsWith("mcp__"));

    if (builtins.length > 0) toolsWrap.appendChild(buildGrid(builtins));

    // MCP tools get their own category, grouped per server (names: mcp__<server>__<tool>).
    if (mcpTools.length > 0) {
      const byServer = new Map<string, ToolInfo[]>();
      for (const tool of mcpTools) {
        const serverId = tool.name.split("__")[1] ?? "mcp";
        const list = byServer.get(serverId) ?? [];
        list.push(tool);
        byServer.set(serverId, list);
      }
      for (const [serverId, tools] of byServer) {
        const group = document.createElement("div");
        group.className = "tool-group";
        const groupHead = document.createElement("span");
        groupHead.className = "tool-group-label";
        const serverName = tools[0]?.description.match(/^\[(.*?)\]/)?.[1] ?? serverId;
        groupHead.textContent = `MCP · ${serverName}`;
        group.append(groupHead, buildGrid(tools, true));
        toolsWrap.appendChild(group);
      }
    }

    syncHint();
    syncMcpButton();
    toolsWrap.append(hint);
  }
  renderToolChecks();
  fields.append(toolsListLabel, toolsWrap);

  fields.appendChild(prompt);

  box.append(head, fields);
  return box;
}

// --- MCP servers (settings) ------------------------------------------------

const mcpServersEl = $<HTMLDivElement>("mcp-servers");
const mcpStatusEl = $<HTMLParagraphElement>("mcp-status");

function parseArgs(text: string): string[] {
  return text
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function envToText(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

function textToEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

function buildMcpRows(): void {
  mcpServersEl.innerHTML = "";
  for (const server of config.mcpServers) {
    mcpServersEl.appendChild(buildMcpRow(server));
  }
}

function buildMcpRow(server: McpServerConfig): HTMLElement {
  const box = document.createElement("div");
  box.className = "provider";

  const head = document.createElement("div");
  head.className = "provider-head";
  const enabledLabel = document.createElement("label");
  const enabled = document.createElement("input");
  enabled.type = "checkbox";
  enabled.checked = server.enabled;
  enabled.onchange = () => {
    server.enabled = enabled.checked;
  };
  enabledLabel.append(enabled, document.createTextNode("вкл"));

  const name = document.createElement("input");
  name.value = server.name;
  name.placeholder = "Название";
  name.oninput = () => {
    server.name = name.value;
  };

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "ghost";
  remove.textContent = "Удалить";
  remove.onclick = () => {
    config.mcpServers = config.mcpServers.filter((s) => s.id !== server.id);
    buildMcpRows();
  };
  head.append(enabledLabel, name, remove);

  const grid = document.createElement("div");
  grid.className = "provider-grid";
  const command = document.createElement("input");
  command.value = server.command;
  command.placeholder = "команда (npx, node, путь)";
  command.oninput = () => {
    server.command = command.value;
  };
  const args = document.createElement("input");
  args.value = server.args.join(" ");
  args.placeholder = "аргументы через пробел";
  args.oninput = () => {
    server.args = parseArgs(args.value);
  };
  grid.append(command, args);

  const env = document.createElement("textarea");
  env.rows = 2;
  env.className = "mcp-env";
  env.value = envToText(server.env ?? {});
  env.placeholder = "ENV: KEY=VALUE (по строкам)";
  env.oninput = () => {
    server.env = textToEnv(env.value);
  };

  box.append(head, grid, env);
  return box;
}

async function refreshMcpStatus(): Promise<void> {
  try {
    const status = await api.mcpStatus();
    mcpStatusEl.textContent =
      status.length === 0
        ? "Серверы не настроены."
        : status
            .map((s) =>
              s.error ? `${s.name}: ошибка — ${s.error}` : `${s.name}: ${s.toolCount} инстр.`,
            )
            .join("  ·  ");
  } catch (err: any) {
    mcpStatusEl.textContent = `Не удалось получить статус: ${err?.message ?? err}`;
  }
}

async function buildProviderRows(): Promise<void> {
  providersEl.innerHTML = "";
  for (const provider of config.providers) {
    providersEl.appendChild(await buildProviderRow(provider));
  }
}

function mk<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function labeledField(label: string, control: HTMLElement, hint?: string): HTMLDivElement {
  const field = mk("div", "field");
  const span = mk("span");
  span.append(document.createTextNode(label));
  if (hint) {
    const q = mk("span", "field-q");
    q.textContent = "?";
    q.title = hint;
    span.append(document.createTextNode(" "), q);
  }
  field.append(span, control);
  return field;
}

function formatTokens(value?: number): string {
  if (!value || value <= 0) return "";
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (value >= 1000) {
    const k = value / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  return String(value);
}

function replaceModel(provider: ProviderConfig, oldId: string, next: ModelConfig): void {
  const list = provider.modelConfigs ?? (provider.modelConfigs = []);
  const index = oldId ? list.findIndex((config) => config.id === oldId) : -1;
  if (index >= 0) list[index] = next;
  else list.push(next);
  if (!provider.model || provider.model === oldId) provider.model = next.id;
}

const INPUT_TYPE_LABELS: Array<[ModelInputType, string]> = [
  ["text", "Текст"],
  ["image", "Изображение"],
  ["video", "Видео"],
  ["pdf", "PDF"],
];

function buildModelRow(
  provider: ProviderConfig,
  id: string,
  onToggle?: () => void,
): HTMLElement {
  const model = (provider.modelConfigs ?? []).find((config) => config.id === id);
  const disabled = new Set(provider.disabledModels ?? []);
  const row = mk("div", "model-row");

  const name = mk("span", "model-name");
  name.textContent = id;
  name.title = id;
  row.appendChild(name);

  if (model?.contextWindow) {
    const badge = mk("span", "badge");
    badge.textContent = formatTokens(model.contextWindow);
    badge.title = `Контекстное окно: ${model.contextWindow.toLocaleString("ru-RU")} токенов`;
    row.appendChild(badge);
  }
  const inputs = model?.inputTypes ?? ["text"];
  for (const [value, label] of INPUT_TYPE_LABELS) {
    if (value !== "text" && inputs.includes(value)) {
      const badge = mk("span", "badge");
      badge.textContent = value === "image" ? "Зрение" : label;
      row.appendChild(badge);
    }
  }

  const actions = mk("div", "model-actions");
  if (model) {
    const edit = mk("button", "ghost icon-mini");
    edit.type = "button";
    edit.textContent = "✎";
    edit.title = "Изменить модель";
    edit.onclick = () =>
      openModelEditor(model, (next) => {
        replaceModel(provider, id, next);
        void buildProviderRows();
      });

    const del = mk("button", "ghost icon-mini");
    del.type = "button";
    del.textContent = "🗑";
    del.title = "Удалить модель";
    del.onclick = () => {
      provider.modelConfigs = (provider.modelConfigs ?? []).filter((c) => c.id !== id);
      provider.disabledModels = (provider.disabledModels ?? []).filter((m) => m !== id);
      if (provider.model === id) {
        provider.model = provider.modelConfigs[0]?.id ?? provider.model;
      }
      void buildProviderRows();
    };
    actions.append(edit, del);
  }
  row.appendChild(actions);

  const toggle = mk("label", "switch");
  toggle.title = "Показывать модель в списке выбора";
  const check = mk("input");
  check.type = "checkbox";
  check.checked = !disabled.has(id);
  check.onchange = () => {
    const set = new Set(provider.disabledModels ?? []);
    if (check.checked) set.delete(id);
    else set.add(id);
    provider.disabledModels = [...set];
    onToggle?.();
  };
  const track = mk("span", "switch-track");
  toggle.append(check, track);
  row.appendChild(toggle);

  return row;
}

function openModelEditor(
  existing: ModelConfig | null,
  onSave: (model: ModelConfig) => void,
): void {
  const draft: ModelConfig = structuredClone(
    existing ?? { id: "", inputTypes: ["text"], reasoningLevels: [], enabled: true },
  );

  const dialog = mk("dialog", "model-editor");
  const body = mk("div", "model-editor-body");
  const heading = mk("h2");
  heading.textContent = draft.id ? "Модель" : "Новая модель";
  body.appendChild(heading);

  const idInput = mk("input");
  idInput.value = draft.id;
  idInput.placeholder = "например gpt-4o-mini";
  body.appendChild(labeledField("ID модели", idInput));

  const ctxInput = mk("input");
  ctxInput.type = "number";
  ctxInput.min = "0";
  ctxInput.placeholder = "напр. 128000";
  ctxInput.value = draft.contextWindow ? String(draft.contextWindow) : "";
  body.appendChild(labeledField("Контекстное окно", ctxInput, "Размер контекста модели в токенах"));

  const outInput = mk("input");
  outInput.type = "number";
  outInput.min = "0";
  outInput.placeholder = "напр. 8192";
  outInput.value = draft.maxOutputTokens ? String(draft.maxOutputTokens) : "";
  body.appendChild(labeledField("Макс. токенов вывода", outInput, "Лимит max_tokens в ответе"));

  const advanced = mk("details", "advanced");
  const advSummary = mk("summary");
  advSummary.textContent = "Расширенные настройки";
  advanced.appendChild(advSummary);

  const typeBoxes: Partial<Record<ModelInputType, HTMLInputElement>> = {};
  const typesRow = mk("div", "chip-row");
  const selectedTypes = draft.inputTypes ?? ["text"];
  for (const [value, label] of INPUT_TYPE_LABELS) {
    const chip = mk("label", "chip");
    const check = mk("input");
    check.type = "checkbox";
    check.checked = value === "text" || selectedTypes.includes(value);
    if (value === "text") {
      check.disabled = true;
      chip.classList.add("locked");
    }
    typeBoxes[value] = check;
    chip.append(check, document.createTextNode(label));
    typesRow.appendChild(chip);
  }
  advanced.appendChild(labeledField("Типы ввода", typesRow));

  const capDefs: Array<[keyof ModelConfig, string]> = [
    ["structuredOutput", "Структурированный вывод"],
    ["webSearch", "Встроенный веб-поиск"],
    ["systemInDialog", "Системные сообщения в ходе диалога"],
  ];
  const capBoxes: Partial<Record<keyof ModelConfig, HTMLInputElement>> = {};
  const capsRow = mk("div", "chip-row");
  for (const [key, label] of capDefs) {
    const chip = mk("label", "chip");
    const check = mk("input");
    check.type = "checkbox";
    check.checked = draft[key] === true;
    capBoxes[key] = check;
    chip.append(check, document.createTextNode(label));
    capsRow.appendChild(chip);
  }
  advanced.appendChild(labeledField("Возможности модели", capsRow));

  const levels: string[] = [...(draft.reasoningLevels ?? [])];
  const levelsWrap = mk("div", "levels");
  const levelsList = mk("div", "level-list");
  const renderLevels = () => {
    levelsList.innerHTML = "";
    levels.forEach((level, index) => {
      const rowEl = mk("div", "level-row");
      const input = mk("input");
      input.value = level;
      input.placeholder = "напр. low / medium / high";
      input.oninput = () => {
        levels[index] = input.value;
      };
      const rm = mk("button", "ghost icon-mini");
      rm.type = "button";
      rm.textContent = "×";
      rm.title = "Удалить уровень";
      rm.onclick = () => {
        levels.splice(index, 1);
        renderLevels();
      };
      rowEl.append(input, rm);
      levelsList.appendChild(rowEl);
    });
  };
  renderLevels();
  const addLevel = mk("button", "ghost icon-small");
  addLevel.type = "button";
  addLevel.textContent = "+";
  addLevel.title = "Добавить уровень";
  addLevel.onclick = () => {
    levels.push("");
    renderLevels();
  };
  levelsWrap.append(levelsList, addLevel);
  advanced.appendChild(
    labeledField("Уровни рассуждения (от низкого к высокому)", levelsWrap),
  );

  const paramSelect = mk("select");
  const paramDefs: Array<[ReasoningParam, string]> = [
    ["none", "Не отправлять"],
    ["reasoning_effort", "reasoning_effort (OpenAI)"],
    ["thinking", "thinking (Anthropic)"],
  ];
  for (const [value, label] of paramDefs) {
    const option = mk("option");
    option.value = value;
    option.textContent = label;
    paramSelect.appendChild(option);
  }
  paramSelect.value = draft.reasoningParam ?? "none";
  advanced.appendChild(labeledField("Сопоставление параметров рассуждения", paramSelect));

  body.appendChild(advanced);

  const actions = mk("div", "dialog-actions");
  const reset = mk("button", "ghost link-left");
  reset.type = "button";
  reset.textContent = "Сбросить форму";
  const cancel = mk("button", "ghost");
  cancel.type = "button";
  cancel.textContent = "Отмена";
  const save = mk("button", "primary");
  save.type = "button";
  save.textContent = "Сохранить";
  actions.append(reset, cancel, save);
  body.appendChild(actions);

  reset.onclick = () => {
    idInput.value = "";
    ctxInput.value = "";
    outInput.value = "";
    for (const value of Object.keys(typeBoxes) as ModelInputType[]) {
      const box = typeBoxes[value]!;
      box.checked = value === "text";
    }
    for (const key of Object.keys(capBoxes) as Array<keyof ModelConfig>) {
      capBoxes[key]!.checked = false;
    }
    levels.length = 0;
    renderLevels();
    paramSelect.value = "none";
    idInput.focus();
  };
  cancel.onclick = () => dialog.close();
  save.onclick = () => {
    const id = idInput.value.trim();
    if (!id) {
      idInput.focus();
      return;
    }
    const next: ModelConfig = {
      id,
      enabled: draft.enabled !== false,
      contextWindow: Number(ctxInput.value) || undefined,
      maxOutputTokens: Number(outInput.value) || undefined,
      inputTypes: INPUT_TYPE_LABELS.map(([value]) => value).filter(
        (value) => value === "text" || typeBoxes[value]?.checked,
      ),
      structuredOutput: capBoxes.structuredOutput?.checked || undefined,
      webSearch: capBoxes.webSearch?.checked || undefined,
      systemInDialog: capBoxes.systemInDialog?.checked || undefined,
      reasoningLevels: levels.map((level) => level.trim()).filter(Boolean),
      reasoningParam: paramSelect.value as ReasoningParam,
    };
    onSave(next);
    dialog.close();
  };

  dialog.appendChild(body);
  dialog.addEventListener("close", () => dialog.remove());
  document.body.appendChild(dialog);
  dialog.showModal();
}

async function buildProviderRow(provider: ProviderConfig): Promise<HTMLElement> {
  const box = mk("div", "provider");

  const head = mk("div", "provider-head");

  const nameInput = mk("input", "provider-name");
  nameInput.value = provider.name;
  nameInput.placeholder = "Название";
  nameInput.oninput = () => {
    provider.name = nameInput.value;
  };

  const radio = mk("input");
  radio.type = "radio";
  radio.name = "active-provider";
  radio.checked = provider.id === config.activeProviderId;
  radio.onchange = () => {
    config.activeProviderId = provider.id;
  };
  const radioLabel = mk("label", "toggle");
  radioLabel.append(radio, document.createTextNode("активный"));

  const enabledLabel = mk("label", "toggle");
  const enabled = mk("input");
  enabled.type = "checkbox";
  enabled.checked = provider.enabled !== false;
  enabled.onchange = () => {
    provider.enabled = enabled.checked;
  };
  enabledLabel.append(enabled, document.createTextNode("вкл"));

  const remove = mk("button", "ghost");
  remove.type = "button";
  remove.textContent = "Удалить";
  remove.onclick = () => {
    config.providers = config.providers.filter((p) => p.id !== provider.id);
    if (config.activeProviderId === provider.id && config.providers[0]) {
      config.activeProviderId = config.providers[0].id;
    }
    void buildProviderRows();
  };

  head.append(nameInput, radioLabel, enabledLabel, remove);

  const baseURL = mk("input");
  baseURL.value = provider.baseURL;
  baseURL.placeholder = "https://…/v1";
  baseURL.oninput = () => {
    provider.baseURL = baseURL.value.trim();
  };

  const format = mk("select");
  const formatDefs: Array<[ApiFormat, string]> = [
    ["openai", "OpenAI-совместимый (/v1/chat/completions)"],
    ["anthropic", "Anthropic messages (/v1/messages)"],
  ];
  for (const [value, label] of formatDefs) {
    const option = mk("option");
    option.value = value;
    option.textContent = label;
    format.appendChild(option);
  }
  format.value = provider.apiFormat ?? "openai";
  format.onchange = () => {
    provider.apiFormat = format.value as ApiFormat;
  };

  const keyWrap = mk("div", "key-wrap");
  const key = mk("input");
  key.type = "password";
  key.value = provider.apiKey;
  key.placeholder = "API-ключ";
  key.oninput = () => {
    provider.apiKey = key.value;
  };
  const eye = mk("button", "ghost icon-mini eye");
  eye.type = "button";
  eye.textContent = "👁";
  eye.title = "Показать / скрыть ключ";
  eye.onclick = () => {
    key.type = key.type === "password" ? "text" : "password";
  };
  keyWrap.append(key, eye);

  const modelsHeader = mk("div", "models-header");
  const modelsToggle = mk("button", "ghost models-toggle");
  modelsToggle.type = "button";
  modelsToggle.title = "Свернуть / развернуть список моделей";
  const caret = mk("span", "caret");
  caret.textContent = "▾";
  const modelsTitle = mk("span");
  modelsTitle.textContent = "Список моделей";
  modelsToggle.append(caret, modelsTitle);

  const modelsTools = mk("div", "models-tools");
  const toggleAll = mk("button", "ghost");
  toggleAll.type = "button";
  const addModel = mk("button", "ghost");
  addModel.type = "button";
  addModel.textContent = "+ Добавить модель";
  addModel.onclick = () =>
    openModelEditor(null, (next) => {
      replaceModel(provider, "", next);
      void buildProviderRows();
    });
  modelsTools.append(toggleAll, addModel);
  modelsHeader.append(modelsToggle, modelsTools);

  const search = mk("input", "model-search");
  search.type = "text";
  search.placeholder = "Поиск моделей…";

  const list = mk("div", "model-list");

  let allModels: string[] = [];
  try {
    allModels = await api.listAllModels(provider.id);
  } catch {
    allModels = (provider.modelConfigs ?? []).map((c) => c.id);
  }

  const enabledCount = () => {
    const disabled = new Set(provider.disabledModels ?? []);
    return allModels.filter((id) => !disabled.has(id)).length;
  };
  const updateToggleAll = () => {
    const enabled = enabledCount();
    toggleAll.disabled = allModels.length === 0;
    toggleAll.textContent =
      allModels.length > 0 && enabled === 0 ? "Включить всё" : "Выключить всё";
    modelsTitle.textContent = `Список моделей (показано ${enabled}/${allModels.length})`;
  };

  const renderList = () => {
    list.innerHTML = "";
    const query = search.value.trim().toLowerCase();
    const filtered = query
      ? allModels.filter((id) => id.toLowerCase().includes(query))
      : allModels;
    if (filtered.length === 0) {
      const empty = mk("p", "hint");
      empty.textContent = allModels.length
        ? "Ничего не найдено по запросу."
        : "Модели не найдены — включите загрузку из /models или добавьте вручную.";
      list.appendChild(empty);
      return;
    }
    for (const id of filtered) {
      list.appendChild(buildModelRow(provider, id, updateToggleAll));
    }
  };

  toggleAll.onclick = () => {
    if (enabledCount() === 0) provider.disabledModels = [];
    else provider.disabledModels = [...allModels];
    renderList();
    updateToggleAll();
  };
  search.oninput = renderList;
  renderList();
  updateToggleAll();

  const fetchLabel = mk("label", "toggle");
  const fetchToggle = mk("input");
  fetchToggle.type = "checkbox";
  fetchToggle.checked = provider.fetchModels !== false;
  fetchToggle.onchange = () => {
    provider.fetchModels = fetchToggle.checked;
  };
  fetchLabel.append(fetchToggle, document.createTextNode("Загружать список моделей из /models"));

  const modelsBody = mk("div", "models-body");
  modelsBody.append(search, list, fetchLabel);
  let modelsOpen = false;
  const applyCollapse = () => {
    modelsBody.hidden = !modelsOpen;
    caret.textContent = modelsOpen ? "▾" : "▸";
  };
  modelsToggle.onclick = () => {
    modelsOpen = !modelsOpen;
    applyCollapse();
  };
  applyCollapse();

  box.append(
    head,
    labeledField("Base URL", baseURL),
    labeledField("Формат API", format),
    labeledField("API Key", keyWrap),
    modelsHeader,
    modelsBody,
  );
  return box;
}

function activateSettingsTab(name: string): void {
  const tabs = Array.from(settingsEl.querySelectorAll<HTMLButtonElement>(".tab"));
  tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === name));
  settingsEl.querySelectorAll<HTMLElement>(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.panel === name);
  });
}

function wireSettingsTabs(): void {
  const tabs = Array.from(settingsEl.querySelectorAll<HTMLButtonElement>(".tab"));
  for (const tab of tabs) {
    tab.onclick = () => activateSettingsTab(tab.dataset.tab ?? "main");
  }
}

async function openSettings(): Promise<void> {
  workspaceEl.value = config.workspace;
  systemPromptEl.value = config.systemPrompt;
  memoryFileEl.value = config.memoryFile || "AGENTS.md";
  updateMemoryStatus();
  memoryTextEl.value = await api.memoryRead(effectiveWorkspace() ?? undefined);
  themeSelect.value = config.theme ?? "obsidian";
  showReasoningEl.checked = config.showReasoning !== false;
  wallpaperDraft = { ...WALLPAPER_DEFAULTS, ...(config.wallpaper ?? {}) };
  syncWallpaperUi();
  const ctx = config.context;
  ctxPruneEl.checked = ctx?.prune !== false;
  ctxKeepToolsEl.value = String(ctx?.keepToolResults ?? 4);
  ctxKeepAttachEl.value = String(ctx?.keepAttachmentMessages ?? 2);
  ctxAutoCompactEl.checked = ctx?.autoCompact !== false;
  const sub = config.subagents ?? { enabled: true, systemPrompt: "", maxParallel: 3 };
  buildSubagentProviderSelect();
  subagentsEnabledEl.checked = sub.enabled !== false;
  subagentsProviderEl.value = sub.providerId ?? "";
  subagentsModelEl.value = sub.model ?? "";
  subagentsMaxEl.value = String(sub.maxParallel || 3);
  subagentsPromptEl.value = sub.systemPrompt ?? "";
  const verifier = config.verifier ?? {
    autoApprove: false,
    verify: false,
    prompt: "",
    timeoutMs: 8000,
  };
  verifierAutoEl.checked = verifier.autoApprove === true;
  verifierVerifyEl.checked = verifier.verify === true;
  buildVerifierProviderSelect();
  verifierProviderEl.value = verifier.providerId ?? "";
  verifierModelEl.value = verifier.model ?? "";
  verifierPromptEl.value = verifier.prompt ?? "";
  toolsCache = [];
  void buildProviderRows();
  await buildPermissionRows();
  buildMcpRows();
  pipelineEnabledEl.checked = config.pipelineEnabled;
  void buildRoleRows();
  void buildSkillsPanel();
  void buildStorePanel();
  void buildPluginsPanel();
  void refreshMcpStatus();
  activateSettingsTab("main");
  settingsEl.showModal();
}

function wireUi(): void {
  $<HTMLButtonElement>("new-chat").onclick = () => void newChat();
  $<HTMLButtonElement>("new-folder").onclick = () => void createFolder();
  attachFolderDrop(sessionsEl, null);
  pickChatFolderBtn.onclick = () => void pickChatFolder();
  $<HTMLButtonElement>("open-settings").onclick = () => void openSettings();
  stopBtn.onclick = () => {
    if (current) void api.stop(current.id);
  };
  attachBtn.onclick = () => void pickAttachments();
  contextUsageBtn.onclick = () => void openStatsPanel();
  contextCompactBtn.onclick = () => void compactContext();

  composerEl.onsubmit = (ev) => {
    ev.preventDefault();
    void sendMessage();
  };
  inputEl.onkeydown = (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      composerEl.requestSubmit();
    }
  };
  inputEl.oninput = () => {
    inputEl.style.height = "auto";
    inputEl.style.height = `${Math.min(inputEl.scrollHeight, 200)}px`;
  };

  $<HTMLButtonElement>("pick-folder").onclick = async () => {
    const folder = await api.pickFolder();
    if (folder) workspaceEl.value = folder;
  };

  // Wallpaper + glass controls (live preview; persisted on Save).
  wallpaperSelectEl.onchange = () => {
    const value = wallpaperSelectEl.value;
    if (value === "local") {
      void pickWallpaperDraft();
      return;
    }
    if (value === "none") {
      wallpaperDraft = { ...wallpaperDraft, kind: "none" };
      delete wallpaperDraft.preset;
      delete wallpaperDraft.path;
    } else if (value.startsWith("preset:")) {
      const preset = value.slice("preset:".length) as WallpaperPresetId;
      wallpaperDraft = { ...wallpaperDraft, kind: "preset", preset };
      delete wallpaperDraft.path;
    }
    syncWallpaperUi();
    applyWallpaper(wallpaperDraft);
  };
  $<HTMLButtonElement>("wallpaper-pick").onclick = () => void pickWallpaperDraft();
  const onGlassSliderInput = () => {
    wallpaperDraft = {
      ...wallpaperDraft,
      opacity: clampNumber(Number(wallpaperOpacityEl.value), 0.35, 1, 0.78),
      blur: clampNumber(Number(wallpaperBlurEl.value), 0, 40, 16),
    };
    syncWallpaperSliders();
    applyGlass(wallpaperDraft.opacity, wallpaperDraft.blur);
  };
  wallpaperOpacityEl.oninput = onGlassSliderInput;
  wallpaperBlurEl.oninput = onGlassSliderInput;
  $<HTMLButtonElement>("wallpaper-reset").onclick = () => {
    wallpaperDraft = { ...WALLPAPER_DEFAULTS };
    syncWallpaperUi();
    applyWallpaper(wallpaperDraft);
  };
  // Keep the range track fill in sync for any slider added later.
  document.addEventListener("input", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.type === "range") updateRangeFill(target);
  });
  $<HTMLButtonElement>("add-provider").onclick = () => {
    config.providers.push({
      id: `custom-${Date.now()}`,
      name: "Новый провайдер",
      baseURL: "https://api.example.com/v1",
      apiKey: "",
      model: "",
      apiFormat: "openai",
      modelConfigs: [],
      fetchModels: true,
    });
    void buildProviderRows();
  };
  $<HTMLButtonElement>("add-mcp").onclick = () => {
    config.mcpServers.push({
      id: `mcp-${Date.now()}`,
      name: "Новый сервер",
      command: "npx",
      args: [],
      env: {},
      enabled: true,
    });
    buildMcpRows();
  };
  $<HTMLButtonElement>("reload-mcp").onclick = async () => {
    mcpStatusEl.textContent = "Переподключение…";
    await api.setConfig(config);
    await refreshMcpStatus();
  };
  $<HTMLButtonElement>("skills-reload").onclick = async () => {
    config.skills = collectSkillsConfig();
    await api.setConfig(config);
    await buildSkillsPanel();
  };
  $<HTMLButtonElement>("plugins-reload").onclick = async () => {
    config.plugins = collectPluginsConfig();
    await api.setConfig(config);
    await api.pluginsReload();
    await buildPluginsPanel();
  };
  wireStoreFilters();

  // Add-role buttons: pick a template instead of typing a name.
  const addRoleRow = $<HTMLDivElement>("add-role-row");
  const addRoleLabel = document.createElement("span");
  addRoleLabel.className = "api-hint";
  addRoleLabel.textContent = "Добавить роль:";
  addRoleRow.appendChild(addRoleLabel);
  for (const preset of ROLE_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ghost role-add";
    btn.textContent = `+ ${preset.name}`;
    btn.title = preset.hint;
    btn.onclick = () => {
      const used = config.pipeline.map((role) => role.name);
      config.pipeline.push({
        id: `${preset.id}-${Date.now()}`,
        name: uniqueRoleName(preset.name, used),
        kind: preset.id,
        tools: preset.tools,
        enabled: true,
        prompt: preset.prompt,
      });
      void buildRoleRows();
    };
    addRoleRow.appendChild(btn);
  }
  const addRoleHint = document.createElement("span");
  addRoleHint.className = "api-hint";
  addRoleHint.textContent = "можно несколько — дубли нумеруются";
  addRoleRow.appendChild(addRoleHint);
  $<HTMLButtonElement>("cancel-settings").onclick = async () => {
    config = await api.getConfig();
    applyTheme();
    applyWallpaper(config.wallpaper);
    settingsEl.close();
  };
  $<HTMLButtonElement>("save-settings").onclick = async () => {
    config.workspace = workspaceEl.value;
    config.systemPrompt = systemPromptEl.value;
    config.memoryFile = memoryFileEl.value.trim() || "AGENTS.md";
    config.pipelineEnabled = pipelineEnabledEl.checked;
    config.theme = (themeSelect.value as ThemeName) ?? "obsidian";
    config.wallpaper = { ...wallpaperDraft };
    config.showReasoning = showReasoningEl.checked;
    config.subagents = {
      enabled: subagentsEnabledEl.checked,
      providerId: subagentsProviderEl.value || undefined,
      model: subagentsModelEl.value.trim() || undefined,
      systemPrompt: subagentsPromptEl.value,
      maxParallel: Math.max(1, Number(subagentsMaxEl.value) || 3),
    };
    config.skills = collectSkillsConfig();
    config.plugins = collectPluginsConfig();
    config.context = {
      prune: ctxPruneEl.checked,
      keepToolResults: Math.max(0, Number(ctxKeepToolsEl.value) || 0),
      prunedToolChars: config.context?.prunedToolChars ?? 600,
      keepAttachmentMessages: Math.max(0, Number(ctxKeepAttachEl.value) || 0),
      autoCompact: ctxAutoCompactEl.checked,
    };
    config.verifier = {
      autoApprove: verifierAutoEl.checked,
      verify: verifierVerifyEl.checked,
      providerId: verifierProviderEl.value || undefined,
      model: verifierModelEl.value.trim() || undefined,
      prompt: verifierPromptEl.value,
      timeoutMs: config.verifier?.timeoutMs ?? 8000,
    };
    await api.setConfig(config);
    try {
      await api.memoryWrite(effectiveWorkspace(), memoryTextEl.value);
    } catch {
      // No workspace selected; keep the settings but skip writing the notes.
    }
    applyTheme();
    applyWallpaper(config.wallpaper);
    initProviderSelect();
    await initModelSelect();
    initEffortSelect();
    updateModelLabel();
    settingsEl.close();
  };
  $<HTMLButtonElement>("memory-reload").onclick = async () => {
    config.memoryFile = memoryFileEl.value.trim() || "AGENTS.md";
    await api.setConfig(config);
    updateMemoryStatus();
    memoryTextEl.value = await api.memoryRead(effectiveWorkspace() ?? undefined);
  };
}

// --- drag & drop -----------------------------------------------------------

function wireDragDrop(): void {
  let depth = 0;
  const hide = () => {
    depth = 0;
    dropOverlay.hidden = true;
  };

  window.addEventListener("dragenter", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    depth++;
    dropOverlay.hidden = false;
  });
  window.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    depth--;
    if (depth <= 0) hide();
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    hide();
    if (streaming) return;
    const files = event.dataTransfer?.files;
    if (!files) return;
    for (const file of Array.from(files)) {
      let filePath = "";
      try {
        filePath = api.getPathForFile(file);
      } catch {
        filePath = "";
      }
      if (filePath && !pendingAttachments.some((a) => a.path === filePath)) {
        pendingAttachments.push({ name: file.name, path: filePath });
      }
    }
    renderAttachments();
  });
}

// --- custom controls (themed dropdowns & number steppers) ------------------

function enhanceSelect(select: HTMLSelectElement): void {
  if (select.multiple || select.dataset.enhanced === "1") return;
  const parent = select.parentNode;
  if (!parent) return;
  select.dataset.enhanced = "1";

  const wrap = document.createElement("div");
  wrap.className = "cselect";
  if (select.id) wrap.classList.add(`cs-${select.id}`);
  parent.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.classList.add("cselect-native");

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cselect-btn";
  const label = document.createElement("span");
  label.className = "cselect-label";
  btn.appendChild(label);

  const menu = document.createElement("div");
  menu.className = "cselect-menu";
  const searchable = select.dataset.search === "1";
  let searchInput: HTMLInputElement | null = null;
  const items = document.createElement("div");
  items.className = "cselect-items";
  if (searchable) {
    searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "cselect-search";
    searchInput.placeholder = "Поиск…";
    searchInput.onclick = (event) => event.stopPropagation();
    searchInput.oninput = () => renderItems();
    menu.append(searchInput, items);
  } else {
    menu.appendChild(items);
  }
  wrap.append(btn, menu);

  const sync = () => {
    const option = select.selectedOptions[0];
    label.textContent = option ? option.textContent ?? "" : "";
    wrap.classList.toggle("disabled", select.disabled);
    btn.disabled = select.disabled;
  };

  const close = () => {
    wrap.classList.remove("open");
    document.removeEventListener("mousedown", onDocDown, true);
  };
  const onDocDown = (event: MouseEvent) => {
    if (!wrap.contains(event.target as Node)) close();
  };

  const renderItems = () => {
    items.innerHTML = "";
    const query = (searchInput?.value ?? "").trim().toLowerCase();
    const current = select.value;
    for (const option of Array.from(select.options)) {
      const text = option.textContent ?? "";
      if (query && !text.toLowerCase().includes(query)) continue;
      const item = document.createElement("div");
      item.className = "cselect-option" + (option.value === current ? " selected" : "");
      item.textContent = text;
      item.onclick = (event) => {
        event.stopPropagation();
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        close();
      };
      items.appendChild(item);
    }
    sync();
  };

  const rebuild = () => {
    if (searchInput) searchInput.value = "";
    renderItems();
  };

  // Keep the popup inside the window: flip to the left/up when it would
  // overflow the viewport (e.g. the model picker sits at the top-right corner).
  const placeMenu = () => {
    menu.style.left = "0";
    menu.style.right = "auto";
    menu.style.top = "calc(100% + 4px)";
    menu.style.bottom = "auto";
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) {
      menu.style.left = "auto";
      menu.style.right = "0";
    }
    if (rect.bottom > window.innerHeight - 8) {
      menu.style.top = "auto";
      menu.style.bottom = "calc(100% + 4px)";
    }
  };

  const open = () => {
    if (select.disabled) return;
    rebuild();
    wrap.classList.add("open");
    placeMenu();
    if (searchInput) setTimeout(() => searchInput?.focus(), 0);
    document.addEventListener("mousedown", onDocDown, true);
  };

  btn.onclick = (event) => {
    event.stopPropagation();
    if (wrap.classList.contains("open")) close();
    else open();
  };

  const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  if (descriptor?.get && descriptor?.set) {
    Object.defineProperty(select, "value", {
      configurable: true,
      get() {
        return descriptor.get!.call(select);
      },
      set(value: string) {
        descriptor.set!.call(select, value);
        sync();
      },
    });
  }

  new MutationObserver(() => rebuild()).observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });

  sync();
}

function enhanceNumber(input: HTMLInputElement): void {
  if (input.dataset.enhanced === "1") return;
  const parent = input.parentNode;
  if (!parent) return;
  input.dataset.enhanced = "1";

  const wrap = document.createElement("div");
  wrap.className = "nstepper";
  parent.insertBefore(wrap, input);
  wrap.appendChild(input);

  const up = document.createElement("button");
  up.type = "button";
  up.className = "nstep nstep-up";
  up.tabIndex = -1;
  const down = document.createElement("button");
  down.type = "button";
  down.className = "nstep nstep-down";
  down.tabIndex = -1;
  wrap.append(up, down);

  const bump = (direction: number) => {
    const step = Number(input.step) || 1;
    const min = input.min !== "" ? Number(input.min) : -Infinity;
    const max = input.max !== "" ? Number(input.max) : Infinity;
    const current = input.value === "" ? 0 : Number(input.value);
    const next = Math.min(max, Math.max(min, current + direction * step));
    input.value = String(next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  up.onclick = () => bump(1);
  down.onclick = () => bump(-1);
}

function enhanceAllControls(): void {
  const enhanceWithin = (root: ParentNode) => {
    root.querySelectorAll<HTMLSelectElement>("select:not([multiple])").forEach(enhanceSelect);
    root.querySelectorAll<HTMLInputElement>('input[type="number"]').forEach(enhanceNumber);
  };
  enhanceWithin(document);

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of Array.from(mutation.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches("select:not([multiple])")) enhanceSelect(node as HTMLSelectElement);
        if (node.matches('input[type="number"]')) enhanceNumber(node as HTMLInputElement);
        enhanceWithin(node);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

// --- bootstrap -------------------------------------------------------------

async function init(): Promise<void> {
  config = await api.getConfig();
  api.onEvent(handleEvent);
  applyTheme();
  applyWallpaper(config.wallpaper);
  enhanceAllControls();
  wireWindowControls();
  wireUi();
  wireSettingsTabs();
  wireDragDrop();
  initProviderSelect();
  initEffortSelect();
  await initModelSelect();
  await refreshSessions();
  if (sessions.length > 0) {
    await selectSession(sessions[0].id);
  } else {
    await newChat();
  }
  updateModelLabel();
}

void init();
