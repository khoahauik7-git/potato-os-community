import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  DEFAULT_BRAND_VOICE,
  DEFAULT_MODELS,
  type ProviderId,
} from "./constants";
import { getDb, getSetting, getUserMonthSpendUsd, type UserRecord } from "./db";
import {
  readFreeChatRules,
  readMasterMemoryRules,
  readProjectFounderRules,
  searchVaultForContext,
  type VaultSearchHit,
} from "./vault";
import {
  getProjectMap,
  MASTER_PROJECT_ID,
  resolveDynamicAssistant,
} from "./projects";
import { selectCrossPaneWorkingMemory } from "./working-memory";
import {
  ensureMuseAccountShim,
  runWithMuseAccountLock,
  selectMuseAccountForCall,
} from "./muse";
import { resolveImageGenerationIntent } from "./image-intent";
import { searchZaloDirectory } from "./zalo-search";
import {
  buildSkillIndexBlock,
  recordSkillUsage,
  resolveSkillForTurn,
} from "./skills";
import { buildAgentToolPromptSection } from "./agent-tools";
import { isPdfReportRequest, renderMarkdownToPdfFile } from "./pdf-report";
import {
  generateChatImageViaCodex,
  hasChatGptCodexAuth,
} from "./ai-wallpaper";
import {
  buildAttachmentPromptContext,
  type ChatAttachmentMeta,
} from "./attachments";

export interface ChatTurnResult {
  reply: string;
  resolvedModelId?: string;
  citations: {
    relPath: string;
    title: string;
    sectionLabel: string;
    visibility: string;
  }[];
  workingMemoryUsed: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  usedLiveApi: boolean;
}

export interface LocalCliStatus {
  codexInstalled: boolean;
  codexAuthFound: boolean;
  codexInstallCmd: string;
  claudeInstalled: boolean;
  agyInstalled: boolean;
  agyInstallCmd: string;
  museInstalled: boolean;
  museDir: string | null;
}

export function resolveMuseDir(): string | null {
  const fromSetting = getSetting("muse_dir").trim();
  const candidates = [
    fromSetting,
    (process.env.POTATO_MUSE_DIR || "").trim(),
    path.join(process.cwd(), "tools", "Muse-Chat-MCP"),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, "muse-server.mjs"))) {
        return dir;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function checkMuseShimHealth(shimUrl: string): Promise<{
  running: boolean;
  loggedIn?: boolean;
}> {
  const origin = shimUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
  try {
    // Use /v1/models (instant ~1ms, does NOT launch Chrome like /health does!)
    const res = await fetch(`${origin}/v1/models`, {
      signal: AbortSignal.timeout(1200),
      cache: "no-store",
    });
    if (!res.ok) return { running: false };
    return { running: true };
  } catch {
    return { running: false };
  }
}

async function ensureMuseShimRunning(shimUrl: string): Promise<string> {
  const origin = shimUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
  const h = await checkMuseShimHealth(origin);
  if (h.running) return origin;

  const museDir = resolveMuseDir();
  if (!museDir) {
    throw new Error(
      "Không tìm thấy thư mục Muse-Chat-MCP và cổng Muse Shim (127.0.0.1:8787) chưa chạy."
    );
  }

  const serverScript = path.join(museDir, "muse-server.mjs");
  const child = spawn(process.execPath, [serverScript, "--serve-only"], {
    cwd: museDir,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      MUSE_PROFILE_DIR: path.join(museDir, ".muse-profile"),
    },
  });
  child.unref();

  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 450));
    const check = await checkMuseShimHealth(origin);
    if (check.running) return origin;
  }

  throw new Error(
    "Không thể tự khởi động Muse Shim tại " +
      origin +
      ". Anh thử chạy file DANG-NHAP-MUSE.bat để kiểm tra phiên đăng nhập Muse nhé."
  );
}

export function getAgyInstallCommand(): string {
  return process.platform === "win32"
    ? "irm https://antigravity.google/cli/install.ps1 | iex"
    : "curl -fsSL https://antigravity.google/cli/install.sh | bash";
}

function resolveBinary(baseName: string): string | null {
  const isWin = process.platform === "win32";
  const home = os.homedir();
  const candidates = isWin ? [`${baseName}.exe`, `${baseName}.cmd`, baseName] : [baseName];

  // Check common package-manager global bin dirs explicitly in case PATH differs
  const commonDirs = isWin
    ? [
        process.env.APPDATA ? path.join(process.env.APPDATA, "npm") : "",
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "pnpm") : "",
        path.join(home, ".volta", "bin"),
        path.join(home, ".bun", "bin"),
        path.join(home, ".cargo", "bin"),
        path.join(home, "scoop", "shims"),
        path.join(home, ".local", "bin"),
      ].filter(Boolean)
    : [
        "/usr/local/bin",
        "/opt/homebrew/bin",
        path.join(home, ".volta", "bin"),
        path.join(home, ".bun", "bin"),
        path.join(home, ".cargo", "bin"),
        path.join(home, ".local", "bin"),
      ];

  for (const dir of commonDirs) {
    for (const bin of candidates) {
      const full = path.join(dir, bin);
      try {
        if (fs.existsSync(full)) return full;
      } catch {
        // ignore
      }
    }
  }

  for (const bin of candidates) {
    const check = spawnSync(isWin ? "where" : "which", [bin], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (check.status === 0 && check.stdout.trim()) {
      return check.stdout.trim().split(/\r?\n/)[0].trim();
    }
  }
  return null;
}

export function resolveCodexBinary(): string | null {
  const envBin = (process.env.POTATO_CODEX_BIN || "").trim();
  if (envBin && fs.existsSync(envBin)) return envBin;

  const fromStd = resolveBinary("codex");
  if (fromStd) return fromStd;

  const isWin = process.platform === "win32";
  const home = os.homedir();
  const localApp = process.env.LOCALAPPDATA || "";
  const binName = isWin ? "codex.exe" : "codex";

  // 1. Check Codex Desktop App locations (Windows / macOS)
  const desktopPaths = isWin
    ? [
        path.join(localApp, "Programs", "Codex", "resources", "codex.exe"),
        path.join(localApp, "Programs", "Codex", "bin", "codex.exe"),
        path.join(localApp, "Programs", "Codex", "codex.exe"),
        path.join(localApp, "OpenAI", "Codex", "codex.exe"),
      ]
    : [
        "/Applications/Codex.app/Contents/Resources/codex",
        path.join(home, "Applications", "Codex.app", "Contents", "Resources", "codex"),
      ];
  for (const p of desktopPaths) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }

  // 2. Check VS Code / Antigravity / Cursor / Windsurf OpenAI Codex extension bundled binary!
  const extRoots = [
    path.join(home, ".vscode", "extensions"),
    path.join(home, ".antigravity", "extensions"),
    path.join(home, ".cursor", "extensions"),
    path.join(home, ".windsurf", "extensions"),
    path.join(home, ".vscode-insiders", "extensions"),
  ];
  const archSubdirs = isWin
    ? ["windows-x86_64", "windows-arm64", "win32-x64", "win32-arm64"]
    : process.platform === "darwin"
    ? ["macos-aarch64", "macos-x86_64", "darwin-arm64", "darwin-x64"]
    : ["linux-x86_64", "linux-aarch64", "linux-x64"];

  for (const root of extRoots) {
    try {
      if (!fs.existsSync(root)) continue;
      const entries = fs
        .readdirSync(root)
        .filter((name) => name.toLowerCase().startsWith("openai.chatgpt-"))
        .sort()
        .reverse(); // newest version first
      for (const dir of entries) {
        for (const sub of archSubdirs) {
          const candidate = path.join(root, dir, "bin", sub, binName);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

export function resolveAgyBinary(): string | null {
  const envBin = (
    process.env.POTATO_AGY_BIN ||
    process.env.JAVIS_AGY_BIN ||
    ""
  ).trim();
  if (envBin && fs.existsSync(envBin)) return envBin;

  const fromPath = resolveBinary("agy");
  if (fromPath) return fromPath;

  const home = os.homedir();
  const localApp = process.env.LOCALAPPDATA || "";
  const appData = process.env.APPDATA || "";
  const extraPaths = [
    path.join(localApp, "agy", "bin", "agy.exe"),
    path.join(localApp, "Programs", "antigravity", "agy.exe"),
    path.join(appData, "npm", "agy.cmd"),
    path.join(home, ".local", "bin", "agy.exe"),
    path.join(home, ".local", "bin", "agy"),
    path.join(home, ".antigravity", "bin", "agy.exe"),
    path.join(home, ".antigravity", "bin", "agy"),
    "/usr/local/bin/agy",
    "/opt/homebrew/bin/agy",
  ];

  for (const p of extraPaths) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

export interface AgyModelEntry {
  slug: string;
  label: string;
}

export interface CodexModelEntry {
  slug: string;
  displayName: string;
  defaultEffort: string;
  efforts: string[];
}

export interface PickerEffortVariant {
  key: string; // e.g. "low", "medium", "high", "xhigh", "neon"
  label: string; // e.g. "Low", "Medium", "High", "XHigh"
  modelId: string; // full "<provider>:<slug>"
  reasoningEffort?: string; // passed to CLI when effort isn't baked into slug
}

export interface PickerModelFamily {
  id: string; // stable family key
  provider: ProviderId;
  name: string; // e.g. "Gemini 4 Neon", "GPT-6.2-Sol"
  badge?: string; // e.g. "New", "Default"
  defaultVariantKey: string;
  variants: PickerEffortVariant[];
}

export interface PickerProviderTab {
  id: string; // "codex" | "antigravity" | "claude" | "api" | "local"
  label: string;
  families: PickerModelFamily[];
}

export function listCodexModels(): CodexModelEntry[] {
  const codexHome = process.env.CODEX_HOME
    ? path.resolve(process.env.CODEX_HOME)
    : path.join(os.homedir(), ".codex");
  const cachePath = path.join(codexHome, "models_cache.json");
  if (!fs.existsSync(cachePath)) return [];

  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        default_reasoning_level?: string;
        visibility?: string;
        supported_reasoning_levels?: Array<{ effort?: string }>;
      }>;
    };
    const out: CodexModelEntry[] = [];
    for (const m of parsed.models || []) {
      if (m.visibility !== "list" || !m.slug) continue;
      const efforts = (m.supported_reasoning_levels || [])
        .map((x) => (x.effort || "").trim())
        .filter(Boolean);
      out.push({
        slug: m.slug,
        displayName: (m.display_name || m.slug).trim(),
        defaultEffort: m.default_reasoning_level || efforts[0] || "medium",
        efforts: efforts.length > 0 ? efforts : ["low", "medium", "high"],
      });
    }
    return out;
  } catch {
    return [];
  }
}

const EFFORT_LABELS: Record<string, string> = {
  off: "Off",
  none: "Off",
  minimal: "Min",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
  ultra: "Ultra",
  neon: "Neon",
  carbon: "Carbon",
  argon: "Argon",
};

const EFFORT_ORDER = [
  "off",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "argon",
  "carbon",
  "neon",
];

export function groupAgyModelsToFamilies(
  entries: AgyModelEntry[]
): PickerModelFamily[] {
  const familyMap = new Map<
    string,
    { name: string; variants: PickerEffortVariant[]; badge?: string }
  >();

  for (const item of entries) {
    // Parse labels like "Gemini 4 Neon (High)" or "Orchestrator (Neon)"
    const parenMatch = item.label.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    const baseName = parenMatch ? parenMatch[1].trim() : item.label.trim();
    const variantRaw = parenMatch ? parenMatch[2].trim() : "Default";
    const variantKey = variantRaw.toLowerCase();

    const famKey = baseName.toLowerCase();
    let fam = familyMap.get(famKey);
    if (!fam) {
      const isNew =
        baseName.toLowerCase().includes("neon") ||
        baseName.toLowerCase().includes("orchestrator");
      fam = {
        name: baseName,
        variants: [],
        badge: isNew ? "New" : undefined,
      };
      familyMap.set(famKey, fam);
    }

    if (!fam.variants.some((v) => v.key === variantKey)) {
      fam.variants.push({
        key: variantKey,
        label: EFFORT_LABELS[variantKey] || variantRaw,
        modelId: `antigravity-cli:${item.slug}`,
      });
    }
  }

  const families: PickerModelFamily[] = [];
  for (const [key, fam] of familyMap.entries()) {
    fam.variants.sort((a, b) => {
      const ia = EFFORT_ORDER.indexOf(a.key);
      const ib = EFFORT_ORDER.indexOf(b.key);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const pref =
      fam.variants.find((v) => v.key === "high") ||
      fam.variants.find((v) => v.key === "medium") ||
      fam.variants.find((v) => v.key === "neon") ||
      fam.variants[0];

    families.push({
      id: `agy-${key}`,
      provider: "antigravity-cli",
      name: fam.name,
      badge: fam.badge,
      defaultVariantKey: pref?.key || "default",
      variants: fam.variants,
    });
  }

  return families;
}

let agyModelsCache: { ts: number; bin: string; models: AgyModelEntry[] } = {
  ts: 0,
  bin: "",
  models: [],
};

export function listAgyModels(force = false): AgyModelEntry[] {
  const bin = resolveAgyBinary();
  if (!bin) return [];
  const now = Date.now();
  if (
    !force &&
    agyModelsCache.bin === bin &&
    now - agyModelsCache.ts < 60_000
  ) {
    return agyModelsCache.models;
  }

  const models: AgyModelEntry[] = [];
  const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);

  try {
    const r = spawnSync(bin, ["models"], {
      encoding: "utf8",
      timeout: 15_000,
      windowsHide: true,
      shell: isCmd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (r.status === 0 && r.stdout) {
      for (const line of r.stdout.split(/\r?\n/)) {
        const cleaned = line.trim().replace(/^[*->•\s]+/, "");
        if (!cleaned || cleaned.endsWith(":")) continue;
        const parts = cleaned.split(/\t+|\s{2,}/);
        const slug = (parts[0] || "").trim();
        const label = (parts[1] || slug).trim();
        if (
          slug &&
          !slug.includes(" ") &&
          !models.some((m) => m.slug === slug)
        ) {
          models.push({ slug, label });
        }
      }
    }
  } catch {
    // ignore
  }

  agyModelsCache = { ts: now, bin, models };
  return models;
}

export function detectLocalClis(): LocalCliStatus {
  const museDir = resolveMuseDir();
  return {
    codexInstalled: Boolean(resolveCodexBinary()),
    codexAuthFound: hasChatGptCodexAuth(),
    codexInstallCmd: "npm i -g @openai/codex",
    claudeInstalled: Boolean(resolveBinary("claude")),
    agyInstalled: Boolean(resolveAgyBinary()),
    agyInstallCmd: getAgyInstallCommand(),
    museInstalled: Boolean(museDir),
    museDir,
  };
}

function parseModelId(raw: string): { provider: ProviderId; modelName: string } {
  if (raw.includes(":")) {
    const idx = raw.indexOf(":");
    const p = raw.slice(0, idx) as ProviderId;
    const m = raw.slice(idx + 1);
    return { provider: p, modelName: m };
  }
  // Legacy fallback
  return { provider: "openrouter", modelName: raw };
}

function runSubprocessWithStdin(
  binPath: string,
  args: string[],
  stdinText: string,
  timeoutMs = 120_000
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath);
    const child = spawn(binPath, args, {
      cwd: process.cwd(),
      shell: isCmd,
      windowsHide: true,
      env: { ...process.env },
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      reject(new Error("Quá thời gian chờ phản hồi từ CLI (120 giây)."));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });

    child.stdin.write(stdinText, "utf8");
    child.stdin.end();
  });
}

function formatConversationPromptForCli(
  systemPrompt: string,
  history: { role: "user" | "assistant"; content: string }[],
  userMessage: string
): string {
  const histBlock =
    history.length > 0
      ? history
          .slice(-8)
          .map(
            (m) =>
              `${m.role === "user" ? "Người dùng" : "Trợ lý"}: ${m.content}`
          )
          .join("\n\n")
      : "(Chưa có lịch sử trước đó)";

  return `[HƯỚNG DẪN HỆ THỐNG & SECOND BRAIN]
${systemPrompt}

[LỊCH SỬ HỘI THOẠI GẦN NHẤT]
${histBlock}

[CÂU HỎI MỚI CỦA NGƯỜI DÙNG]
${userMessage}

Hãy trả lời trực tiếp cho người dùng bằng tiếng Việt (hoặc song ngữ theo yêu cầu), không cần giải thích về công cụ hay file hệ thống.`;
}

async function callCodexCli(
  fullPrompt: string,
  modelOverride: string,
  reasoningEffort?: string,
  imagePaths: string[] = []
): Promise<string> {
  const bin = resolveCodexBinary();
  if (!bin) {
    throw new Error(
      "Không tìm thấy Codex CLI trên máy. Hãy kiểm tra cài đặt hoặc chọn model API khác."
    );
  }
  const tmpOut = path.join(
    os.tmpdir(),
    `potato-codex-${crypto.randomBytes(6).toString("hex")}.txt`
  );
  const customModel =
    modelOverride && modelOverride !== "default"
      ? modelOverride
      : getSetting("codex_cli_model").trim();

  const buildArgs = (opts: {
    includeEphemeral: boolean;
    includeIgnoreUserConfig: boolean;
    useEffortFlag: boolean;
  }): string[] => {
    const a = [
      "exec",
      "-",
      "-s",
      "read-only",
      "--skip-git-repo-check",
      "--color",
      "never",
      "-o",
      tmpOut,
    ];
    if (opts.includeEphemeral) a.push("--ephemeral");
    if (opts.includeIgnoreUserConfig) a.push("--ignore-user-config");
    for (const imgPath of imagePaths.slice(0, 4)) {
      if (fs.existsSync(imgPath)) {
        a.push("-i", imgPath);
      }
    }
    if (customModel) {
      a.push("-m", customModel);
    }
    const effort = (reasoningEffort || "").trim().toLowerCase();
    if (
      effort &&
      ["low", "medium", "high", "xhigh", "max", "ultra"].includes(effort)
    ) {
      if (opts.useEffortFlag) {
        a.push("--effort", effort);
      } else {
        a.push("-c", `model_reasoning_effort="${effort}"`);
      }
    }
    return a;
  };

  const extractRealCodexError = (stderr: string, stdout: string): string => {
    const raw = (stderr || stdout || "").trim();
    if (!raw) return "Không có chi tiết lỗi từ Codex.";
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const meaningful = lines.filter(
      (l) =>
        !/^Warning:\s*-c\/--config/i.test(l) &&
        !/\bWARN\s+codex_state::/i.test(l) &&
        !/failed to open memories db/i.test(l)
    );
    const picked = (meaningful.length > 0 ? meaningful : lines).slice(-5).join(" | ");
    if (/401|unauthorized|not logged in|login required|authentication/i.test(picked)) {
      return "Phiên đăng nhập ChatGPT/Codex đã hết hạn hoặc chưa đăng nhập CLI. Mở PowerShell chạy `codex login` rồi thử lại nhé.";
    }
    if (/usage limit|rate limit|quota|429/i.test(picked)) {
      return `Tài khoản ChatGPT/Codex đang chạm giới hạn gói cước: ${picked.slice(0, 260)}`;
    }
    return picked.slice(-360);
  };

  try {
    let opts = {
      includeEphemeral: true,
      includeIgnoreUserConfig: true,
      useEffortFlag: false,
    };
    let res = await runSubprocessWithStdin(bin, buildArgs(opts), fullPrompt);

    // Compatibility retry if user's Codex version doesn't support a flag
    if (res.code !== 0 && /unexpected argument/i.test(res.stderr || "")) {
      const errLow = (res.stderr || "").toLowerCase();
      opts = {
        includeEphemeral: !errLow.includes("--ephemeral"),
        includeIgnoreUserConfig: !errLow.includes("--ignore-user-config"),
        useEffortFlag: false,
      };
      res = await runSubprocessWithStdin(bin, buildArgs(opts), fullPrompt);
    }

    let reply = "";
    if (fs.existsSync(tmpOut)) {
      reply = fs.readFileSync(tmpOut, "utf8").trim();
    }
    if (!reply && res.stdout.trim()) {
      reply = res.stdout.trim();
    }
    if (res.code !== 0 && !reply) {
      throw new Error(
        `Codex CLI lỗi (${res.code}): ${extractRealCodexError(res.stderr, res.stdout)}`
      );
    }
    return reply || "Codex CLI không trả về nội dung.";
  } finally {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      // ignore
    }
  }
}

async function callAntigravityCli(
  fullPrompt: string,
  modelOverride: string,
  reasoningEffort?: string
): Promise<string> {
  const bin = resolveAgyBinary();
  if (!bin) {
    throw new Error(
      `Chưa tìm thấy Antigravity CLI (agy) trên máy. Cài 1 lần bằng PowerShell: ${getAgyInstallCommand()} sau đó gõ agy để đăng nhập Google.`
    );
  }

  const customModel =
    modelOverride && modelOverride !== "default"
      ? modelOverride
      : getSetting("antigravity_cli_model").trim();

  const normalizedEffort = (reasoningEffort || "").trim().toLowerCase();
  const validEfforts = new Set(["none", "low", "medium", "high", "xhigh", "max"]);
  const baseModelArgs = customModel ? ["--model", customModel] : [];
  const effortArgs =
    normalizedEffort && validEfforts.has(normalizedEffort)
      ? ["--effort", normalizedEffort]
      : [];

  // agy CLI reads prompt cleanly from stdin when `--print` is omitted,
  // avoiding both `--print` swallowing `--output-format` AND Windows argv length limits.
  const attempts: Array<{ args: string[]; stdinText: string }> = [
    {
      args: [
        "--output-format",
        "text",
        "--disable-slash-commands",
        ...baseModelArgs,
        ...effortArgs,
      ],
      stdinText: fullPrompt,
    },
    {
      args: ["--output-format", "text", ...baseModelArgs],
      stdinText: fullPrompt,
    },
  ];
  if (fullPrompt.length <= 24000) {
    attempts.push({
      args: [
        "--output-format",
        "text",
        ...baseModelArgs,
        ...effortArgs,
        "--print",
        fullPrompt,
      ],
      stdinText: "",
    });
  }

  let lastErr = "";
  for (const attempt of attempts) {
    const res = await runSubprocessWithStdin(bin, attempt.args, attempt.stdinText);
    const out = res.stdout.trim();
    const err = res.stderr.trim();
    if (res.code === 0 && out) {
      return out;
    }
    lastErr = err || out || `exit code ${res.code}`;
    const lower = lastErr.toLowerCase();
    const retryableFlagErr =
      lower.includes("empty prompt") ||
      lower.includes("missing prompt") ||
      lower.includes("prompt is required") ||
      lower.includes("flag provided but not defined") ||
      lower.includes("unknown flag") ||
      lower.includes("took \"--") ||
      lower.includes("usage:");
    if (!retryableFlagErr) {
      break;
    }
  }

  throw new Error(`Antigravity CLI lỗi: ${lastErr.slice(0, 300)}`);
}

async function callClaudeCli(
  fullPrompt: string,
  modelOverride: string
): Promise<string> {
  const bin = resolveBinary("claude");
  if (!bin) {
    throw new Error(
      "Không tìm thấy Claude Code CLI trên máy. Hãy kiểm tra cài đặt hoặc chọn model khác."
    );
  }
  const customModel =
    modelOverride && modelOverride !== "default"
      ? modelOverride
      : getSetting("claude_cli_model").trim();

  const args = [
    "-p",
    "--output-format",
    "text",
    "--no-session-persistence",
    "--tools",
    "",
  ];
  if (customModel) {
    args.push("--model", customModel);
  }

  const res = await runSubprocessWithStdin(bin, args, fullPrompt);
  const reply = res.stdout.trim();
  if (res.code !== 0 && !reply) {
    throw new Error(
      `Claude CLI lỗi (${res.code}): ${(res.stderr || res.stdout).slice(0, 300)}`
    );
  }
  return reply || "Claude CLI không trả về nội dung.";
}

async function callGeminiApi(params: {
  apiKey: string;
  modelName: string;
  systemPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  userMessage: string;
}): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
  const { apiKey, modelName, systemPrompt, history, userMessage } = params;
  const contents = [
    ...history.slice(-12).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    { role: "user", parts: [{ text: userMessage }] },
  ];

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.4 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Gemini API lỗi (${res.status}): ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
    };
  };

  const reply =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || "")
      .join("")
      .trim() || "Gemini không trả về nội dung.";

  return {
    reply,
    promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
    completionTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

async function callOpenAiCompatApi(params: {
  endpointUrl: string;
  apiKey: string;
  modelName: string;
  systemPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  userMessage: string;
  extraHeaders?: Record<string, string>;
  providerLabel: string;
}): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
  const {
    endpointUrl,
    apiKey,
    modelName,
    systemPrompt,
    history,
    userMessage,
    extraHeaders,
    providerLabel,
  } = params;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(extraHeaders || {}),
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await fetch(endpointUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: modelName,
      messages: [
        { role: "system", content: systemPrompt },
        ...history.slice(-12),
        { role: "user", content: userMessage },
      ],
      temperature: 0.4,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `${providerLabel} trả về lỗi (${res.status}): ${errText.slice(0, 260)}`
    );
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  return {
    reply:
      data.choices?.[0]?.message?.content?.trim() ||
      `${providerLabel} không trả về nội dung.`,
    promptTokens: data.usage?.prompt_tokens ?? 0,
    completionTokens: data.usage?.completion_tokens ?? 0,
  };
}

async function callAnthropicApi(params: {
  apiKey: string;
  modelName: string;
  systemPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  userMessage: string;
}): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
  const { apiKey, modelName, systemPrompt, history, userMessage } = params;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: modelName,
      max_tokens: 2048,
      system: systemPrompt,
      messages: [
        ...history.slice(-12),
        { role: "user", content: userMessage },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Anthropic API lỗi (${res.status}): ${errText.slice(0, 260)}`
    );
  }

  const data = (await res.json()) as {
    content?: { type: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };

  const reply =
    data.content
      ?.filter((c) => c.type === "text")
      .map((c) => c.text || "")
      .join("")
      .trim() || "Anthropic không trả về nội dung.";

  return {
    reply,
    promptTokens: data.usage?.input_tokens ?? 0,
    completionTokens: data.usage?.output_tokens ?? 0,
  };
}

async function callOllamaApi(params: {
  baseUrl: string;
  modelName: string;
  systemPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  userMessage: string;
}): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
  const { baseUrl, modelName, systemPrompt, history, userMessage } = params;
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const res = await fetch(`${cleanBase}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: modelName,
      stream: false,
      messages: [
        { role: "system", content: systemPrompt },
        ...history.slice(-12),
        { role: "user", content: userMessage },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Ollama lỗi (${res.status}): ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };

  return {
    reply: data.message?.content?.trim() || "Ollama không trả về nội dung.",
    promptTokens: data.prompt_eval_count ?? 0,
    completionTokens: data.eval_count ?? 0,
  };
}

export async function runAssistantTurn(params: {
  user: UserRecord;
  assistantId: string;
  modelId: string;
  reasoningEffort?: string;
  conversationId?: string;
  useWorkingMemory?: boolean;
  history: { role: "user" | "assistant"; content: string }[];
  userMessage: string;
  attachments?: ChatAttachmentMeta[];
}): Promise<ChatTurnResult> {
  const wantsPdf = isPdfReportRequest(params.userMessage);
  const result = await runAssistantTurnCore(params, wantsPdf);

  if (
    wantsPdf &&
    result.usedLiveApi &&
    result.reply &&
    !/!\[[^\]]*\]\(\/api\/theme\/wallpaper\//.test(result.reply)
  ) {
    try {
      const assistant = resolveDynamicAssistant(params.assistantId);
      const firstHeading =
        result.reply.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
        params.userMessage
          .replace(
            /^(?:gửi|xuất|tạo|làm|viết|soạn)\s+(?:cho\s+anh\s+|giúp\s+anh\s+)?/i,
            ""
          )
          .replace(/\s*(?:bằng\s+file\s*pdf|file\s*pdf|dạng\s*pdf|\.pdf)\s*/gi, " ")
          .trim()
          .slice(0, 80) ||
        `Báo cáo ${assistant.name}`;
      const pdfTitle =
        firstHeading.charAt(0).toUpperCase() + firstHeading.slice(1);
      const pdf = await renderMarkdownToPdfFile({
        title: pdfTitle,
        projectName: assistant.name,
        markdownBody: result.reply,
        userId: params.user.id,
      });
      const kb = Math.max(1, Math.round(pdf.byteSize / 1024));
      result.reply = `${result.reply}\n\n📄 **File PDF báo cáo đã sẵn sàng:** [${pdf.fileName}](${pdf.url}) (${kb} KB)`;
    } catch (pdfErr) {
      const errMsg =
        pdfErr instanceof Error ? pdfErr.message : "Lỗi xuất PDF";
      result.reply = `${result.reply}\n\n*(Lưu ý: Chưa xuất được file PDF tự động: ${errMsg})*`;
    }
  }

  return result;
}

async function runAssistantTurnCore(
  params: {
    user: UserRecord;
    assistantId: string;
    modelId: string;
    reasoningEffort?: string;
    conversationId?: string;
    useWorkingMemory?: boolean;
    history: { role: "user" | "assistant"; content: string }[];
    userMessage: string;
    attachments?: ChatAttachmentMeta[];
  },
  wantsPdf = false
): Promise<ChatTurnResult> {
  const {
    user,
    assistantId,
    modelId,
    reasoningEffort,
    conversationId,
    useWorkingMemory = true,
    history,
    userMessage,
    attachments = [],
  } = params;
  const assistant = resolveDynamicAssistant(assistantId);
  const { provider, modelName } = parseModelId(modelId);
  const modelDef = DEFAULT_MODELS.find((m) => m.id === modelId);

  // 1. Budget check (only applies to paid API providers; $0 CLI/local still works)
  const isPaidProvider =
    provider !== "codex-cli" &&
    provider !== "antigravity-cli" &&
    provider !== "claude-cli" &&
    provider !== "muse" &&
    provider !== "ollama";
  const spent = getUserMonthSpendUsd(user.id);
  if (isPaidProvider && spent >= user.monthly_budget_usd) {
    throw new Error(
      `Tài khoản của bạn đã chạm hạn mức chi phí AI tháng này ($${spent.toFixed(
        2
      )} / $${user.monthly_budget_usd.toFixed(
        2
      )}). Vui lòng liên hệ Admin (Founder) để mở thêm hạn mức hoặc chuyển sang model gói sẵn.`
    );
  }

  // 2. Retrieve relevant Second Brain files respecting strict RBAC & 1-way project links
  const contextMode: "master" | "project" | "free" =
    assistant.kind === "free"
      ? "free"
      : assistant.kind === "master"
      ? "master"
      : "project";

  const hits = searchVaultForContext(user, userMessage, {
    mode: contextMode,
    focusProjectId: assistant.projectId,
    linkedProjects: assistant.linkedProjects,
    maxFiles: 6,
  });

  const citations = hits.map((h) => ({
    relPath: h.relPath,
    title: h.title,
    sectionLabel:
      h.viaLink === "wikilink"
        ? `🔗 ${h.sectionLabel}`
        : h.viaLink === "project"
        ? `← ${h.sectionLabel}`
        : h.sectionLabel,
    visibility: h.visibility,
  }));

  let systemPrompt = "";
  let wmCount = 0;

  if (contextMode === "free") {
    // Off-topic / general chat: isolated from business docs & business MEMORY.md,
    // reads ONLY dedicated FREE-RULES.md so Founder's off-topic rules apply cleanly!
    const freeRules = readFreeChatRules(user);
    const freeRulesBlock = freeRules
      ? `\n\n## QUY TẮC RIÊNG CHO CHAT TỰ DO / NGOÀI LỀ (FREE-RULES.md)\n${freeRules}`
      : "";
    systemPrompt = `${assistant.systemFocus}${freeRulesBlock}\n\nNgười dùng hiện tại: ${user.name}.\nQuy tắc: TUYỆT ĐỐI không tự nhận "Ảnh của anh đây ạ" hay "Em đã đính kèm ảnh" nếu bạn không thực sự xuất ra đường dẫn ảnh hợp lệ.`;
  } else {
    const brandVoice = getSetting("brand_voice") || DEFAULT_BRAND_VOICE;
    const masterRules = readMasterMemoryRules(user);
    const projectRules =
      contextMode === "project"
        ? readProjectFounderRules(user, assistant.projectId)
        : "";
    const projMap = getProjectMap();

    const linkedNote =
      contextMode === "project" && assistant.linkedProjects.length > 0
        ? `\n## Liên kết não 1 chiều (Chỉ kéo đọc về cho dự án ${assistant.name})\nDự án này đang kéo tài liệu & ghi chú tham chiếu 1 chiều từ: ${assistant.linkedProjects
            .map((pid) => projMap[pid]?.name || pid)
            .join(", ")}. Khi dùng dữ liệu từ dự án nguồn, ghi rõ tên dự án nguồn.`
        : "";

    const vaultContextBlock =
      hits.length > 0
        ? hits
            .map((h, idx) => {
              const linkTag =
                h.viaLink === "wikilink"
                  ? " · [Kéo 1 chiều qua [[wikilink]]]"
                  : h.viaLink === "project"
                  ? " · [Kéo 1 chiều từ dự án liên kết]"
                  : "";
              return `### [Tài liệu ${idx + 1}] ${h.title}\n- Đường dẫn: \`${h.relPath}\` (${h.sectionLabel} / ${h.visibility}${linkTag})\n\n${h.content.slice(
                0,
                3500
              )}`;
            })
            .join("\n\n---\n\n")
        : "(Chưa có tài liệu .md khớp trong phạm vi dự án này — bạn có thể trả lời dựa trên kiến thức chuyên môn và gợi ý lưu thành tài liệu mới nếu cần.)";

    // 2b. Tier-2 Cross-Pane Working Memory with strict 1-way boundary!
    // - Master Brain sees all projects
    // - Project A sees ONLY [A, ...A.linkedProjects, Não Tổng] — never leaks back into source projects!
    const allowedWmProjects =
      contextMode === "master"
        ? null
        : Array.from(
            new Set([
              ...(assistant.projectId ? [assistant.projectId] : []),
              ...assistant.linkedProjects,
              MASTER_PROJECT_ID,
            ])
          );

    const wmItems = useWorkingMemory
      ? selectCrossPaneWorkingMemory({
          userId: user.id,
          excludeConversationId: conversationId,
          allowedProjectIds: allowedWmProjects,
          query: userMessage,
          maxItems: 6,
        })
      : [];

    wmCount = wmItems.length;

    const workingMemoryBlock =
      wmItems.length > 0
        ? `\n\n## TẦNG 2 — TRÍ NHỚ CÔNG VIỆC GẦN ĐÂY (Working Memory · 72h)\n(Các đầu việc người dùng vừa làm ở các màn/model khác trong phạm vi cho phép)\n` +
          wmItems
            .map((w, idx) => {
              const hhmm = w.created_at.slice(11, 16);
              return `${idx + 1}. [${hhmm} · ${w.bu_label} · ${w.model_id}] Chủ đề: "${w.topic}"\n   Kết quả/Ý chính: ${w.summary}`;
            })
            .join("\n")
        : "";

    const masterRulesBlock = masterRules
      ? `\n\n## NÃO TỔNG — QUY TẮC & VĂN PHONG CHUNG (MEMORY.md)\n${masterRules}`
      : "";
    const projectRulesBlock = projectRules
      ? `\n\n## QUY TẮC RIÊNG CỦA DỰ ÁN ${assistant.name.toUpperCase()} (quy-tac-founder.md)\n${projectRules}`
      : "";

    systemPrompt = `${assistant.systemFocus}${masterRulesBlock}${projectRulesBlock}${linkedNote}

## Brand Voice của Potato OS
${brandVoice}

## Người dùng đang trò chuyện
- Tên: ${user.name}
- Vai trò: ${user.role}
- Các dự án được gán quyền nội bộ: ${user.bus.join(", ") || "Chỉ đọc public"}

## Quy tắc bắt buộc
1. Ưu tiên trả lời dựa trên TÀI LIỆU SECOND BRAIN (Tầng 3) và TRÍ NHỚ CÔNG VIỆC GẦN ĐÂY (Tầng 2) bên dưới. Không tự bịa giá, bảng phí hay chính sách nếu tài liệu không nêu.
2. Khi dùng thông tin từ tài liệu nào (đặc biệt là tài liệu kéo 1 chiều từ dự án khác), hãy nhắc ngắn tên tài liệu/dự án nguồn để dễ đối chiếu.
3. Nếu người dùng nhờ soạn tin nhắn bằng tiếng Anh hoặc ngôn ngữ khác, viết tự nhiên, sẵn sàng copy gửi ngay.
4. TUYỆT ĐỐI không tự nhận "Ảnh của anh đây ạ" hay "Em đã đính kèm ảnh" nếu bạn không thực sự tạo ra đường dẫn ảnh hợp lệ. Nếu người dùng muốn tạo ảnh mới, nhắc ngắn anh nhắn rõ "tạo ảnh ..." để hệ thống gọi bộ render ảnh thật.

## TẦNG 3 — TÀI LIỆU SECOND BRAIN ĐƯỢC PHÉP TRUY CẬP
${vaultContextBlock}${workingMemoryBlock}`;
  }

  // 2.32. Potato Skill Engine — 3-Level Progressive Disclosure (strictly isolated by brain scope!)
  try {
    const skillIndex = buildSkillIndexBlock({
      contextMode,
      projectId: assistant.projectId || undefined,
    });
    if (skillIndex.block) {
      systemPrompt = `${systemPrompt}\n\n${skillIndex.block}`;
    }
    const activeSkillMatch = resolveSkillForTurn({
      contextMode,
      projectId: assistant.projectId || undefined,
      userMessage,
    });
    if (activeSkillMatch) {
      const sk = activeSkillMatch.skill;
      recordSkillUsage(sk);
      systemPrompt = `${systemPrompt}\n\n## KỸ NĂNG ĐANG KÍCH HOẠT (LEVEL 2 — ${activeSkillMatch.explicit ? "GỌI TAY" : "TỰ ĐỘNG"}: /${sk.slug})\n- Tên skill: **${sk.name}** (${sk.group})\n- Lý do nạp: ${activeSkillMatch.reason}\n- Hãy tuân thủ chính xác quy trình & cấu trúc bên dưới khi trả lời:\n\n${sk.body.slice(0, 10_000)}`;

      // If morning briefing skill ("giao-ban-sang") is active, also ground live open tasks & Muse highlights!
      if (sk.slug === "giao-ban-sang") {
        try {
          const db = getDb();
          const openTasks = db
            .prepare(
              `SELECT short_code, title, project_id, assignee_name, priority, due_text
               FROM tasks WHERE status != 'done'
               ORDER BY CASE priority WHEN 'high' THEN 0 ELSE 1 END, created_at DESC LIMIT 12`
            )
            .all() as Array<{
            short_code: string;
            title: string;
            project_id: string;
            assignee_name: string;
            priority: string;
            due_text: string;
          }>;
          const taskLines =
            openTasks.length > 0
              ? openTasks
                  .map(
                    (t) =>
                      `- [${t.short_code}] ${t.priority === "high" ? "🔴 " : ""}${t.title} (${t.project_id} · ${t.assignee_name || "Chưa gán"}${t.due_text ? ` · Hạn: ${t.due_text}` : ""})`
                  )
                  .join("\n")
              : "- Không có việc tồn đọng nào đang mở.";
          systemPrompt = `${systemPrompt}\n\n### DỮ LIỆU CÔNG VIỆC LIVE CHO GIAO BAN SÁNG\n${taskLines}`;
        } catch {
          // ignore task grounding error
        }
      }
    }
  } catch {
    // never fail chat turn on skill loader error
  }

  // 2.35. Inject live connected websites (for business/master modes) & monitored Zalo groups (when asked about groups/Zalo!)
  try {
    const db = getDb();
    if (contextMode !== "free") {
      const allowedProjIds =
        contextMode === "master"
          ? null
          : Array.from(
              new Set([
                ...(assistant.projectId ? [assistant.projectId] : []),
                ...assistant.linkedProjects,
              ])
            );
      const wRows = (
        allowedProjIds
          ? db
              .prepare(
                `SELECT project_id, name, url, role, last_score, last_response_ms, last_scanned_at
                 FROM project_websites
                 WHERE project_id IN (${allowedProjIds.map(() => "?").join(",")})
                 ORDER BY last_scanned_at DESC`
              )
              .all(...allowedProjIds)
          : db
              .prepare(
                `SELECT project_id, name, url, role, last_score, last_response_ms, last_scanned_at
                 FROM project_websites
                 ORDER BY project_id ASC, last_scanned_at DESC`
              )
              .all()
      ) as Array<{
        project_id: string;
        name: string;
        url: string;
        role: string;
        last_score: number;
        last_response_ms: number;
        last_scanned_at: string | null;
      }>;

      if (wRows.length > 0) {
        const projMap = getProjectMap();
        const webLines = wRows
          .map((w) => {
            const pName = projMap[w.project_id]?.shortName || w.project_id;
            return `- [${pName}] ${w.name} (${w.url}) · Điểm SEO & vận hành: **${w.last_score}/100** · Tốc độ: ${w.last_response_ms}ms · Quét lúc: ${w.last_scanned_at ? w.last_scanned_at.slice(0, 16).replace("T", " ") : "chưa quét"}`;
          })
          .join("\n");
        systemPrompt = `${systemPrompt}\n\n## WEBSITE ĐÃ KẾT NỐI TRỰC TIẾP TRÊN POTATO OS (Dữ liệu thật trong hệ thống)\n${webLines}`;
      }
    }

    // Live Zalo Personal directory (friends + aliases + groups) & monitored group messages!
    if (user.role === "admin" || user.role === "manager") {
      const stripAccents = (s: string) =>
        (s || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/đ/g, "d");
      const normMsg = stripAccents(userMessage);

      const monitoredGroups = db
        .prepare(
          `SELECT t.account_id, t.thread_id, t.thread_type, t.title, t.alias_name, t.member_count, t.reply_mode, t.project_id, t.message_count, t.last_message_preview, a.display_name as acc_name, a.status as acc_status
           FROM zalo_personal_threads t
           JOIN zalo_personal_accounts a ON a.id = t.account_id
           WHERE t.monitored = 1
           ORDER BY t.last_message_at DESC, t.title ASC
           LIMIT 25`
        )
        .all() as Array<{
        account_id: string;
        thread_id: string;
        thread_type: number;
        title: string;
        alias_name: string;
        member_count: number;
        reply_mode: string;
        project_id: string;
        message_count: number;
        last_message_preview: string;
        acc_name: string;
        acc_status: string;
      }>;

      const recentHistoryNorm = stripAccents(
        history
          .slice(-4)
          .map((h) => h.content)
          .join(" ")
      );
      const asksZaloExplicit =
        /(?:nhom|group|zalo|theo\s+doi|tom\s+tat|tin\s+nhan|ban\s+be|danh\s+ba|lien\s+he|ten\s+goi\s+nho|biet\s+danh)/i.test(
          normMsg
        ) ||
        monitoredGroups.some((g) => {
          const gt = stripAccents(`${g.title} ${g.alias_name || ""}`);
          const kws = gt.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
          return kws.some((k) => normMsg.includes(k));
        });
      const asksContactLookup =
        /(?:tim\s+duoc|tim\s+thay|tim\s+giup|tim\s+cho|tim\s+anh|tim\s+chi|tim\s+ban|tim\s+khong\s+ra|co\s+thay|kiem\s+tra|ai\s+la|la\s+ai|sdt|so\s+dien\s+thoai|go\s+ten|tuong\s+doi\s+sat|gan\s+dung)/i.test(
          normMsg
        ) ||
        /^(?:a|anh|c|chi|e|em|chu|co|bac|thay)\s+[a-z0-9]/i.test(normMsg) ||
        /(?:zalo|ban\s+be|danh\s+ba|ten\s+goi\s+nho|nhom\s+|khop\s+)/i.test(
          recentHistoryNorm
        );

      // General fuzzy + alias + exact Zalo directory search (fast local SQLite < 2ms, zero hardcoded cases!)
      const dirSearch = searchZaloDirectory({
        query: userMessage,
        limit: 18,
      });

      const hasStrongContactHit =
        dirSearch.hits.length > 0 &&
        (dirSearch.hits[0].matchKind === "exact_alias" ||
          dirSearch.hits[0].matchKind === "exact_name" ||
          dirSearch.hits[0].score >= 12);
      const asksZalo =
        asksZaloExplicit ||
        (asksContactLookup && (dirSearch.totalFriends > 0 || dirSearch.totalGroups > 0)) ||
        hasStrongContactHit;

      if (asksZalo) {
        const sections: string[] = [];

        // A. Monitored threads + their latest 15 captured messages
        if (monitoredGroups.length > 0) {
          const lines: string[] = [];
          for (const g of monitoredGroups) {
            const modeTxt =
              g.reply_mode === "observe"
                ? "Chỉ theo dõi"
                : g.reply_mode === "mention"
                ? "Chỉ trả lời khi @gọi"
                : "Tự trả lời";
            const aliasTag =
              g.alias_name && g.alias_name !== g.title
                ? ` (Tên gợi nhớ: ${g.alias_name})`
                : "";
            lines.push(
              `- ${g.thread_type === 1 ? "Nhóm" : "Cá nhân"}: **${g.title}**${aliasTag} (${g.member_count} thành viên · Nick Zalo: ${g.acc_name} [${g.acc_status}] · Chế độ: ${modeTxt} · Đã gom: ${g.message_count} tin)`
            );

            const recent = db
              .prepare(
                `SELECT sender_name, content, created_at
                 FROM zalo_personal_messages
                 WHERE account_id = ? AND thread_id = ?
                 ORDER BY created_at DESC LIMIT 15`
              )
              .all(g.account_id, g.thread_id) as Array<{
              sender_name: string;
              content: string;
              created_at: string;
            }>;
            if (recent.length > 0) {
              lines.push(
                "  Tin nhắn gần nhất đã gom:\n" +
                  recent
                    .reverse()
                    .map(
                      (m) =>
                        `    • [${m.created_at.slice(11, 16)}] ${m.sender_name}: ${m.content.slice(0, 180)}`
                    )
                    .join("\n")
              );
            } else {
              lines.push(
                "  (Đã kết nối & đang bật theo dõi live — chưa có tin nhắn mới phát sinh từ lúc bật theo dõi.)"
              );
            }
          }
          sections.push(
            `### Các nhóm/chat đang bật theo dõi live (${monitoredGroups.length})\n${lines.join("\n")}`
          );
        }

        // B. Full Zalo directory search (searches ALL synced friends + aliases + phone + groups with fuzzy matching!)
        if (dirSearch.totalFriends > 0 || dirSearch.totalGroups > 0) {
          if (dirSearch.hits.length > 0) {
            const formatHit = (h: (typeof dirSearch.hits)[number]) => {
              const row = h.row;
              const kind = row.thread_type === 1 ? "Nhóm" : "Bạn bè Zalo";
              const aliasDisplay =
                row.alias_name && row.alias_name !== row.title
                  ? ` · Tên gợi nhớ: **${row.alias_name}** (Tên Zalo gốc: **${row.title}**)`
                  : ` · **${row.title}**`;
              const phoneTag = row.phone_number ? ` · SĐT: ${row.phone_number}` : "";
              const monTxt =
                row.monitored === 1 ? "Đang bật theo dõi" : "Chưa bật theo dõi";
              const badge =
                h.matchKind === "exact_alias"
                  ? "Khớp Tên gợi nhớ"
                  : h.matchKind === "exact_name"
                  ? "Khớp Tên gốc"
                  : `Gần đúng (${h.matchedTokens}/${h.totalTokens} từ${
                      h.matchedHints.length ? `: ${h.matchedHints.join(", ")}` : ""
                    })`;
              return `- [${kind} · ${badge}]${aliasDisplay}${phoneTag} · ${monTxt} · ID: \`${row.thread_id}\``;
            };

            sections.push(
              `### Kết quả tìm trong toàn bộ danh bạ Zalo đã đồng bộ (${dirSearch.totalFriends} bạn bè · ${dirSearch.totalAliases} tên gợi nhớ · ${dirSearch.totalGroups} nhóm · từ khóa: "${dirSearch.queryTokens.join(" ")}")\n${dirSearch.hits
                .map(formatHit)
                .join("\n")}`
            );
          } else {
            sections.push(
              `### Danh bạ Zalo đã đồng bộ: tổng cộng ${dirSearch.totalFriends} bạn bè (${dirSearch.totalAliases} tên gợi nhớ) và ${dirSearch.totalGroups} hội nhóm (chưa thấy mục nào khớp từ khóa "${dirSearch.queryTokens.join(" ")}").`
            );
          }
        }

        if (sections.length > 0) {
          systemPrompt = `${systemPrompt}\n\n## DỮ LIỆU ZALO CÁ NHÂN TRỰC TIẾP TRÊN POTATO OS (LIVE MỚI NHẤT)\n(QUAN TRỌNG: Đây là dữ liệu thật vừa truy xuất trực tiếp từ SQLite Zalo Cá Nhân — LUÔN ưu tiên TUYỆT ĐỐI dữ liệu này hơn các câu trả lời cũ trong lịch sử chat. Nếu anh yêu cầu gửi tin nhắn hoặc đặt lịch, HÃY DÙNG THẺ <potato_action> bên dưới để hệ thống thực thi TRỰC TIẾP — tuyệt đối KHÔNG nói "em chưa thể gửi" và KHÔNG bảo anh copy lệnh dán lại.)\n${sections.join("\n\n")}`;
        }
      }
    }
  } catch {
    // ignore live grounding errors
  }

  // 2.35. Inject Teachable Action Playbook + Universal Tool-Calling Contract (<potato_action>)
  if (user.role === "admin" || user.role === "manager") {
    try {
      const toolContract = buildAgentToolPromptSection({
        user,
        assistantId,
        projectId: assistant.projectId || undefined,
        conversationId,
        userMessage,
        history,
        attachments,
      });
      if (toolContract) {
        systemPrompt = `${systemPrompt}\n\n${toolContract}`;
      }
    } catch {
      // ignore playbook/tool contract errors
    }
  }

  // 2.4. Inject attached files & keyword-matched decomposed chunks into systemPrompt!
  const attCtx = buildAttachmentPromptContext({
    attachments,
    userMessage,
  });
  if (attCtx.contextBlock) {
    systemPrompt = `${systemPrompt}${attCtx.contextBlock}`;
  }
  if (wantsPdf) {
    systemPrompt = `${systemPrompt}\n\n## Yêu cầu định dạng xuất PDF\nNgười dùng yêu cầu gửi báo cáo dạng file PDF. Hãy viết trực tiếp nội dung báo cáo hoàn chỉnh, chuyên nghiệp bằng Markdown chuẩn (có tiêu đề chính #, các mục lớn ##, gạch đầu dòng rõ ràng, bảng số liệu nếu có) để hệ thống tự động đóng gói thành file PDF gửi ngay cho người dùng. Không nói "tôi không thể tạo file PDF" vì hệ thống Potato OS sẽ tự xuất file PDF từ câu trả lời của bạn.`;
  }

  // 2.5. Direct & Follow-up In-Chat Image Generation ($0 via ChatGPT/Codex gpt-image-2!)
  const imageIntent = resolveImageGenerationIntent(userMessage, history);
  if (attCtx.imageDiskPaths.length === 0 && imageIntent.shouldGenerate) {
    if (!hasChatGptCodexAuth()) {
      return {
        reply:
          "Hiện máy chưa có phiên đăng nhập ChatGPT/Codex (`~/.codex/auth.json`) nên em chưa thể xuất ảnh trực tiếp 0đ được. Anh đăng nhập Codex rồi nhắn lại giúp em nhé!",
        citations: [],
        workingMemoryUsed: 0,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        usedLiveApi: false,
      };
    }
    try {
      const preferredModel = provider === "codex-cli" ? modelName : undefined;
      const img = await generateChatImageViaCodex(imageIntent.prompt, {
        preferredModel,
        reasoningEffort,
      });
      const safeAlt = imageIntent.prompt
        .replace(/[\[\]()\r\n]+/g, " ")
        .trim()
        .slice(0, 120);
      const qLabel =
        img.quality === "high"
          ? "chất lượng cao"
          : img.quality === "low"
          ? "nhanh"
          : "tiêu chuẩn";
      const reply = `Ảnh theo yêu cầu của anh đã hoàn tất ạ:\n\n![${safeAlt}](${img.url})\n\n*Tạo bằng ChatGPT Image (${img.modelUsed} · ${qLabel} · 0đ gói sẵn). Anh bấm vào ảnh để phóng to, tải về hoặc đặt làm hình nền nhé.*`;
      return {
        reply,
        resolvedModelId:
          preferredModel ? `codex-cli:${preferredModel}` : "codex-cli:gpt-image-2",
        citations: [],
        workingMemoryUsed: 0,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        usedLiveApi: true,
      };
    } catch (imgErr) {
      const errMsg =
        imgErr instanceof Error
          ? imgErr.message
          : "Lỗi không xác định khi tạo ảnh";
      return {
        reply: `Em đã gọi bộ tạo ảnh ChatGPT nhưng hiện gặp lỗi nên chưa xuất được ảnh cho anh:\n\n> ${errMsg}\n\nAnh thử bấm gửi lại sau ít phút hoặc kiểm tra hạn mức 5 giờ của Codex nhé!`,
        citations: [],
        workingMemoryUsed: 0,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        usedLiveApi: false,
      };
    }
  }

  // 3. Route by provider (Javis OS style!)
  if (provider === "codex-cli") {
    if (getSetting("codex_cli_enabled") !== "true" || !resolveBinary("codex")) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Codex CLI chưa được bật hoặc chưa cài trên máy.",
      });
    }
    const fullPrompt = formatConversationPromptForCli(
      systemPrompt,
      history,
      userMessage
    );
    try {
      const reply = await callCodexCli(
        fullPrompt,
        modelName,
        reasoningEffort,
        attCtx.imageDiskPaths.map((x) => x.path)
      );
      return {
        reply,
        citations,
        workingMemoryUsed: wmCount,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        usedLiveApi: true,
      };
    } catch (codexErr) {
      // Auto-fallback to Antigravity CLI (0đ) when Codex hits 5h/weekly quota limit!
      if (
        getSetting("antigravity_cli_enabled") === "true" &&
        resolveAgyBinary()
      ) {
        const agyModels = listAgyModels();
        const fallbackSlug =
          agyModels.find((m) => /gemini.*neon|gemini.*flash/i.test(m.slug))?.slug ||
          agyModels[0]?.slug ||
          "gemini-4-neon";
        const reply = await callAntigravityCli(fullPrompt, fallbackSlug);
        return {
          reply,
          resolvedModelId: `antigravity-cli:${fallbackSlug}`,
          citations,
          workingMemoryUsed: wmCount,
          promptTokens: 0,
          completionTokens: 0,
          costUsd: 0,
          usedLiveApi: true,
        };
      }
      throw codexErr;
    }
  }

  if (provider === "antigravity-cli") {
    if (
      getSetting("antigravity_cli_enabled") !== "true" ||
      !resolveAgyBinary()
    ) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: `Chưa cài Antigravity CLI (agy) trên máy. Chạy lệnh PowerShell: ${getAgyInstallCommand()} rồi gõ agy để đăng nhập.`,
      });
    }
    const fullPrompt = formatConversationPromptForCli(
      systemPrompt,
      history,
      userMessage
    );
    const reply = await callAntigravityCli(fullPrompt, modelName, reasoningEffort);
    return {
      reply,
      citations,
      workingMemoryUsed: wmCount,
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      usedLiveApi: true,
    };
  }

  if (provider === "claude-cli") {
    if (
      getSetting("claude_cli_enabled") !== "true" ||
      !resolveBinary("claude")
    ) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Claude Code CLI chưa được bật hoặc chưa cài trên máy.",
      });
    }
    const fullPrompt = formatConversationPromptForCli(
      systemPrompt,
      history,
      userMessage
    );
    const reply = await callClaudeCli(fullPrompt, modelName);
    return {
      reply,
      citations,
      workingMemoryUsed: wmCount,
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      usedLiveApi: true,
    };
  }

  if (provider === "muse") {
    if (getSetting("muse_enabled") !== "true") {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Muse AI đang bị tắt trong mục Cài đặt.",
      });
    }

    // Parse "muse:<accountId>:<modelSlug>" OR legacy "muse:<modelSlug>"
    let requestedAccountId = "auto";
    let chosenModel = "muse-spark-1.3";
    if (modelName.includes(":")) {
      const idx = modelName.indexOf(":");
      requestedAccountId = modelName.slice(0, idx) || "auto";
      chosenModel = modelName.slice(idx + 1) || "muse-spark-1.3";
    } else if (modelName && modelName !== "default") {
      chosenModel = modelName;
    }

    const account = selectMuseAccountForCall(requestedAccountId);
    const origin = await ensureMuseAccountShim(account);

    return await runWithMuseAccountLock(account.id, async () => {
      const res = await fetch(`${origin}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer muse-local",
          "x-muse-timeout-ms": "210000",
        },
        body: JSON.stringify({
          model: chosenModel,
          stream: false,
          messages: [
            { role: "system", content: systemPrompt },
            ...history.slice(-8),
            { role: "user", content: userMessage },
          ],
        }),
        signal: AbortSignal.timeout(220_000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(
          `${account.name} (cổng ${account.port}) trả về lỗi (${res.status}): ${errText.slice(
            0,
            260
          )}`
        );
      }

      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const reply =
        data.choices?.[0]?.message?.content?.trim() ||
        `${account.name} không trả về nội dung.`;

      const estPromptTokens = Math.max(
        1,
        Math.ceil((systemPrompt.length + userMessage.length) / 4)
      );
      const estCompletionTokens = Math.max(1, Math.ceil(reply.length / 4));

      return {
        reply,
        resolvedModelId: `muse:${account.id}:${chosenModel}`,
        citations,
        workingMemoryUsed: wmCount,
        promptTokens:
          data.usage?.prompt_tokens && data.usage.prompt_tokens > 0
            ? data.usage.prompt_tokens
            : estPromptTokens,
        completionTokens:
          data.usage?.completion_tokens && data.usage.completion_tokens > 0
            ? data.usage.completion_tokens
            : estCompletionTokens,
        costUsd: 0,
        usedLiveApi: true,
      };
    });
  }

  if (provider === "gemini") {
    const apiKey = getSetting("gemini_api_key").trim();
    if (!apiKey) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Chưa dán Google Gemini API Key trong mục Cài đặt.",
      });
    }
    const out = await callGeminiApi({
      apiKey,
      modelName,
      systemPrompt,
      history,
      userMessage,
    });
    const costUsd = calcCost(modelDef, out.promptTokens, out.completionTokens);
    return { ...out, citations, workingMemoryUsed: wmCount, costUsd, usedLiveApi: true };
  }

  if (provider === "openrouter") {
    const apiKey = getSetting("openrouter_api_key").trim();
    if (!apiKey) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Chưa dán OpenRouter API Key trong mục Cài đặt.",
      });
    }
    const out = await callOpenAiCompatApi({
      endpointUrl: "https://openrouter.ai/api/v1/chat/completions",
      apiKey,
      modelName,
      systemPrompt,
      history,
      userMessage,
      extraHeaders: {
        "HTTP-Referer": "http://localhost:3000",
        "X-Title": "Potato OS",
      },
      providerLabel: "OpenRouter",
    });
    const costUsd = calcCost(modelDef, out.promptTokens, out.completionTokens);
    return { ...out, citations, workingMemoryUsed: wmCount, costUsd, usedLiveApi: true };
  }

  if (provider === "openai") {
    const apiKey = getSetting("openai_api_key").trim();
    if (!apiKey) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Chưa dán OpenAI API Key trong mục Cài đặt.",
      });
    }
    const out = await callOpenAiCompatApi({
      endpointUrl: "https://api.openai.com/v1/chat/completions",
      apiKey,
      modelName,
      systemPrompt,
      history,
      userMessage,
      providerLabel: "OpenAI",
    });
    const costUsd = calcCost(modelDef, out.promptTokens, out.completionTokens);
    return { ...out, citations, workingMemoryUsed: wmCount, costUsd, usedLiveApi: true };
  }

  if (provider === "deepseek") {
    const apiKey = getSetting("deepseek_api_key").trim();
    if (!apiKey) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Chưa dán DeepSeek API Key trong mục Cài đặt.",
      });
    }
    const out = await callOpenAiCompatApi({
      endpointUrl: "https://api.deepseek.com/chat/completions",
      apiKey,
      modelName,
      systemPrompt,
      history,
      userMessage,
      providerLabel: "DeepSeek",
    });
    const costUsd = calcCost(modelDef, out.promptTokens, out.completionTokens);
    return { ...out, citations, workingMemoryUsed: wmCount, costUsd, usedLiveApi: true };
  }

  if (provider === "anthropic") {
    const apiKey = getSetting("anthropic_api_key").trim();
    if (!apiKey) {
      return buildOfflineVaultPreview({
        assistantName: assistant.name,
        userMessage,
        hits,
        citations,
        reason: "Chưa dán Anthropic API Key trong mục Cài đặt.",
      });
    }
    const out = await callAnthropicApi({
      apiKey,
      modelName,
      systemPrompt,
      history,
      userMessage,
    });
    const costUsd = calcCost(modelDef, out.promptTokens, out.completionTokens);
    return { ...out, citations, workingMemoryUsed: wmCount, costUsd, usedLiveApi: true };
  }

  if (provider === "ollama") {
    const baseUrl = getSetting("ollama_base_url").trim() || "http://127.0.0.1:11434";
    const m =
      modelName && modelName !== "default"
        ? modelName
        : getSetting("ollama_model").trim() || "qwen2.5:7b";
    const out = await callOllamaApi({
      baseUrl,
      modelName: m,
      systemPrompt,
      history,
      userMessage,
    });
    return { ...out, citations, workingMemoryUsed: wmCount, costUsd: 0, usedLiveApi: true };
  }

  // custom OpenAI-compatible endpoint
  const base = getSetting("custom_base_url").trim().replace(/\/+$/, "");
  const customKey = getSetting("custom_api_key").trim();
  const customModel =
    modelName && modelName !== "default"
      ? modelName
      : getSetting("custom_model").trim();
  if (!base || !customModel) {
    return buildOfflineVaultPreview({
      assistantName: assistant.name,
      userMessage,
      hits,
      citations,
      reason: "Chưa nhập Base URL hoặc tên Model cho Endpoint tùy chỉnh.",
    });
  }
  const endpointUrl = base.endsWith("/chat/completions")
    ? base
    : `${base}/chat/completions`;
  const out = await callOpenAiCompatApi({
    endpointUrl,
    apiKey: customKey,
    modelName: customModel,
    systemPrompt,
    history,
    userMessage,
    providerLabel: "Custom API",
  });
  const costUsd = calcCost(modelDef, out.promptTokens, out.completionTokens);
  return { ...out, citations, workingMemoryUsed: wmCount, costUsd, usedLiveApi: true };
}

function calcCost(
  modelDef: (typeof DEFAULT_MODELS)[number] | undefined,
  promptTokens: number,
  completionTokens: number
): number {
  if (!modelDef) {
    return ((promptTokens + completionTokens) / 1_000_000) * 1.0;
  }
  return (
    (promptTokens / 1_000_000) * modelDef.inputCostPer1M +
    (completionTokens / 1_000_000) * modelDef.outputCostPer1M
  );
}

function buildOfflineVaultPreview(params: {
  assistantName: string;
  userMessage: string;
  hits: VaultSearchHit[];
  citations: ChatTurnResult["citations"];
  reason: string;
}): ChatTurnResult {
  const { assistantName, userMessage, hits, citations, reason } = params;

  const header = `> **Chế độ Xem trước Kho Tri Thức** (${reason})  
> **${assistantName}** đã tự động tra cứu trong **Second Brain** theo đúng quyền phân cấp của bạn cho câu hỏi: *"${userMessage}"*\n\n`;

  if (hits.length === 0) {
    return {
      reply:
        header +
        `Chưa tìm thấy tài liệu khớp từ khóa trong phạm vi quyền của bạn.\n\n👉 Anh có thể chuyển sang **ChatGPT / Codex (Gói tháng có sẵn · 0đ API)** ở góc trên bên phải hoặc dán API Key trong mục **Cài đặt**!`,
      citations: [],
      workingMemoryUsed: 0,
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      usedLiveApi: false,
    };
  }

  const body = hits
    .slice(0, 3)
    .map((h, i) => {
      const previewLines = h.content
        .split("\n")
        .filter((l) => l.trim().length > 0)
        .slice(0, 8)
        .join("\n");
      return `### ${i + 1}. ${h.title} (\`${h.sectionLabel} · ${h.visibility}\`)\n${previewLines}`;
    })
    .join("\n\n---\n\n");

  const footer = `\n\n---\n💡 **Mẹo tiết kiệm:** Anh chọn **ChatGPT / Codex (Gói tháng có sẵn · 0đ API)** hoặc **Claude Code** ở góc trên bên phải để dùng ngay gói tháng sẵn có trên máy mà không tốn thêm tiền API!`;

  return {
    reply: header + body + footer,
    citations,
    workingMemoryUsed: 0,
    promptTokens: 0,
    completionTokens: 0,
    costUsd: 0,
    usedLiveApi: false,
  };
}
