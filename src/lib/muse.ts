import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { getDb, getSetting, setSetting } from "./db";
import { getProjectMap } from "./projects";

export interface MuseAccountConfig {
  id: string; // e.g. "muse-1", "muse-2"
  name: string; // e.g. "Muse #1 (Chính)"
  port: number; // 8787, 8788, 8789...
  cdpPort: number; // 9222, 9223, 9224...
  profileFolder: string; // relative to Muse-Chat-MCP dir, e.g. ".muse-profile" or ".muse-profile-muse-2"
  assignedBu: string; // "" or bu_id
  enabled: boolean;
}

export interface MuseAccountLiveStatus extends MuseAccountConfig {
  shimUrl: string;
  running: boolean;
  busy: boolean;
  profileReady: boolean;
  profileLocked: boolean;
  todayTokens: number;
  todayTurns: number;
  monthTokens: number;
  monthTurns: number;
}

// Track which Muse accounts are currently processing a prompt (for Auto-Pool load balancing)
declare global {
  // eslint-disable-next-line no-var
  var __potatoBusyMuse: Set<string> | undefined;
}

function getBusySet(): Set<string> {
  if (!globalThis.__potatoBusyMuse) {
    globalThis.__potatoBusyMuse = new Set<string>();
  }
  return globalThis.__potatoBusyMuse;
}

export function resolveLocalMuseDir(): string | null {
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

export function listMuseAccounts(): MuseAccountConfig[] {
  const raw = getSetting("muse_accounts");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as MuseAccountConfig[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      // fall through to default
    }
  }

  const def: MuseAccountConfig[] = [
    {
      id: "muse-1",
      name: "Muse #1 (Chính)",
      port: 8787,
      cdpPort: 9222,
      profileFolder: ".muse-profile",
      assignedBu: "",
      enabled: true,
    },
  ];
  setSetting("muse_accounts", JSON.stringify(def));
  return def;
}

export function saveMuseAccounts(accounts: MuseAccountConfig[]): void {
  setSetting("muse_accounts", JSON.stringify(accounts));
}

export function addMuseAccount(params: {
  name?: string;
  assignedBu?: string;
}): MuseAccountConfig {
  const accounts = listMuseAccounts();
  const usedPorts = new Set(accounts.map((a) => a.port));
  const usedCdp = new Set(accounts.map((a) => a.cdpPort));

  let nextPort = 8787;
  while (usedPorts.has(nextPort)) nextPort++;
  let nextCdp = 9222;
  while (usedCdp.has(nextCdp)) nextCdp++;

  const nextNum = accounts.length + 1;
  const id = `muse-${nextNum}-${crypto.randomBytes(2).toString("hex")}`;
  const projMap = getProjectMap();
  const bu = params.assignedBu && projMap[params.assignedBu] ? params.assignedBu : "";
  const buLabel = bu ? ` (${projMap[bu].shortName})` : "";
  const name =
    (params.name || "").trim() || `Muse #${nextNum}${buLabel}`;

  const created: MuseAccountConfig = {
    id,
    name,
    port: nextPort,
    cdpPort: nextCdp,
    profileFolder: `.muse-profile-${id}`,
    assignedBu: bu,
    enabled: true,
  };

  accounts.push(created);
  saveMuseAccounts(accounts);
  return created;
}

export function updateMuseAccount(
  id: string,
  patch: Partial<Pick<MuseAccountConfig, "name" | "assignedBu" | "enabled">>
): MuseAccountConfig | null {
  const accounts = listMuseAccounts();
  const idx = accounts.findIndex((a) => a.id === id);
  if (idx === -1) return null;

  const projMap = getProjectMap();
  const cur = accounts[idx];
  const updated: MuseAccountConfig = {
    ...cur,
    name:
      typeof patch.name === "string" && patch.name.trim()
        ? patch.name.trim()
        : cur.name,
    assignedBu:
      typeof patch.assignedBu === "string"
        ? patch.assignedBu && projMap[patch.assignedBu]
          ? patch.assignedBu
          : ""
        : cur.assignedBu,
    enabled:
      typeof patch.enabled === "boolean" ? patch.enabled : cur.enabled,
  };

  accounts[idx] = updated;
  saveMuseAccounts(accounts);
  return updated;
}

export function deleteMuseAccount(id: string): boolean {
  const accounts = listMuseAccounts();
  if (accounts.length <= 1) return false; // Always keep at least 1 Muse slot
  const next = accounts.filter((a) => a.id !== id);
  if (next.length === accounts.length) return false;
  saveMuseAccounts(next);
  return true;
}

export async function isMusePortRunning(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/models`, {
      signal: AbortSignal.timeout(900),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function ensureMuseAccountShim(
  account: MuseAccountConfig
): Promise<string> {
  const origin = `http://127.0.0.1:${account.port}`;
  if (await isMusePortRunning(account.port)) {
    return origin;
  }

  const museDir = resolveLocalMuseDir();
  if (!museDir) {
    throw new Error(
      "Không tìm thấy thư mục tools/Muse-Chat-MCP trong Potato OS."
    );
  }

  const serverScript = path.join(museDir, "muse-server.mjs");
  const profileDir = path.join(museDir, account.profileFolder);
  fs.mkdirSync(profileDir, { recursive: true });

  const child = spawn(process.execPath, [serverScript, "--serve-only"], {
    cwd: museDir,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      MUSE_SHIM_PORT: String(account.port),
      MUSE_PROFILE_DIR: profileDir,
      MUSE_CDP: `http://127.0.0.1:${account.cdpPort}`,
    },
  });
  child.unref();

  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 400));
    if (await isMusePortRunning(account.port)) {
      return origin;
    }
  }

  throw new Error(
    `Không khởi động được ${account.name} trên cổng ${account.port}. Anh kiểm tra lại đã đóng cửa sổ Chrome thường hoặc đăng nhập con Muse này chưa nhé.`
  );
}

export function resolveChromeExecutable(): string | null {
  if (process.platform === "win32") {
    const cands = [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      path.join(
        process.env.LOCALAPPDATA || "",
        "Google",
        "Chrome",
        "Application",
        "chrome.exe"
      ),
    ];
    for (const c of cands) {
      if (c && fs.existsSync(c)) return c;
    }
    return null;
  }
  return "google-chrome";
}

export function launchCleanChromeLogin(account: MuseAccountConfig): {
  profileDir: string;
} {
  const museDir = resolveLocalMuseDir();
  if (!museDir) {
    throw new Error("Không tìm thấy thư mục tools/Muse-Chat-MCP.");
  }
  const chrome = resolveChromeExecutable();
  if (!chrome) {
    throw new Error("Không tìm thấy trình duyệt Google Chrome trên máy.");
  }
  const profileDir = path.join(museDir, account.profileFolder);
  fs.mkdirSync(profileDir, { recursive: true });

  const child = spawn(
    chrome,
    [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${account.cdpPort}`,
      "--no-first-run",
      "--no-default-browser-check",
      "https://muse.ai/",
    ],
    {
      detached: true,
      stdio: "ignore",
    }
  );
  child.unref();
  return { profileDir };
}

/**
 * Pick the best Muse account for a request:
 * - If accountId === "auto" -> pick an enabled, ready, non-busy account (round-robin/idle first)
 * - Otherwise pick the exact requested accountId (fallback to first enabled account)
 */
export function selectMuseAccountForCall(
  requestedAccountId: string
): MuseAccountConfig {
  const accounts = listMuseAccounts();
  const enabled = accounts.filter((a) => a.enabled);
  if (enabled.length === 0) {
    throw new Error("Tất cả tài khoản Muse AI đang bị tắt trong Cài đặt.");
  }

  if (requestedAccountId && requestedAccountId !== "auto") {
    const exact = enabled.find((a) => a.id === requestedAccountId);
    if (exact) return exact;
  }

  const busy = getBusySet();
  const museDir = resolveLocalMuseDir();

  // Prefer enabled + logged-in (profileReady) + currently idle
  const idleReady = enabled.find((a) => {
    if (busy.has(a.id)) return false;
    if (!museDir) return true;
    return fs.existsSync(path.join(museDir, a.profileFolder, "Default"));
  });
  if (idleReady) return idleReady;

  const anyIdle = enabled.find((a) => !busy.has(a.id));
  return anyIdle || enabled[0];
}

export async function runWithMuseAccountLock<T>(
  accountId: string,
  fn: () => Promise<T>
): Promise<T> {
  const busy = getBusySet();
  busy.add(accountId);
  try {
    return await fn();
  } finally {
    busy.delete(accountId);
  }
}

export async function getMuseAccountsLiveStatus(
  userId?: string
): Promise<MuseAccountLiveStatus[]> {
  const accounts = listMuseAccounts();
  const museDir = resolveLocalMuseDir();
  const busy = getBusySet();
  const db = getDb();
  const nowLocal = new Date();
  const todayLocal = `${nowLocal.getFullYear()}-${String(
    nowLocal.getMonth() + 1
  ).padStart(2, "0")}-${String(nowLocal.getDate()).padStart(2, "0")}`;
  const monthLocal = todayLocal.slice(0, 7);

  const results = await Promise.all(
    accounts.map(async (acc, idx) => {
      const running = await isMusePortRunning(acc.port);
      const profileDir = museDir ? path.join(museDir, acc.profileFolder) : "";
      const profileReady = Boolean(
        profileDir && fs.existsSync(path.join(profileDir, "Default"))
      );
      const profileLocked = Boolean(
        profileDir &&
          !running &&
          (fs.existsSync(path.join(profileDir, "lockfile")) ||
            fs.existsSync(path.join(profileDir, "SingletonLock")))
      );

      // Count tokens for this Muse account (also include legacy "muse:muse-spark-1.3" on first account)
      const likePattern = `muse:${acc.id}:%`;
      const isPrimary = idx === 0;
      const whereModel = isPrimary
        ? "(m.model_id LIKE ? OR m.model_id IN ('muse:muse-spark-1.3', 'muse:muse-spark-1.3-contributor', 'muse:muse'))"
        : "m.model_id LIKE ?";

      const userFilter = userId ? "AND c2.user_id = ?" : "";
      const todayParams = userId
        ? [likePattern, todayLocal, userId]
        : [likePattern, todayLocal];
      const monthParams = userId
        ? [likePattern, monthLocal, userId]
        : [likePattern, monthLocal];

      const todayRow = db
        .prepare(
          `SELECT COALESCE(SUM(m.prompt_tokens + m.completion_tokens), 0) as tok, COUNT(*) as turns
           FROM messages m
           JOIN conversations c2 ON c2.id = m.conversation_id
           WHERE m.role = 'assistant' AND ${whereModel}
             AND date(m.created_at, 'localtime') = ? ${userFilter}`
        )
        .get(...todayParams) as { tok: number; turns: number } | undefined;

      const monthRow = db
        .prepare(
          `SELECT COALESCE(SUM(m.prompt_tokens + m.completion_tokens), 0) as tok, COUNT(*) as turns
           FROM messages m
           JOIN conversations c2 ON c2.id = m.conversation_id
           WHERE m.role = 'assistant' AND ${whereModel}
             AND strftime('%Y-%m', m.created_at, 'localtime') = ? ${userFilter}`
        )
        .get(...monthParams) as { tok: number; turns: number } | undefined;

      return {
        ...acc,
        shimUrl: `http://127.0.0.1:${acc.port}`,
        running,
        busy: busy.has(acc.id),
        profileReady,
        profileLocked,
        todayTokens: Number(todayRow?.tok ?? 0),
        todayTurns: Number(todayRow?.turns ?? 0),
        monthTokens: Number(monthRow?.tok ?? 0),
        monthTurns: Number(monthRow?.turns ?? 0),
      };
    })
  );

  return results;
}
