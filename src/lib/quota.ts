import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { getDb, getUserMonthSpendUsd, type UserRecord } from "./db";
import {
  checkMuseShimHealth,
  detectLocalClis,
  listAgyModels,
  resolveAgyBinary,
} from "./ai";
import { getMuseAccountsLiveStatus } from "./muse";

export interface RateWindowInfo {
  usedPercent: number;
  leftPercent: number;
  windowMinutes: number;
  resetsAt: number | null; // epoch seconds
  isReset: boolean;
}

export interface AgyQuotaGroup {
  name: string;
  shortName: string;
  fiveHour: RateWindowInfo | null;
  weekly: RateWindowInfo | null;
}

export interface CodexQuotaStatus {
  installed: boolean;
  loggedIn: boolean;
  email: string | null;
  planType: string | null;
  accountIdShort: string | null;
  primary5h: RateWindowInfo | null;
  secondary7d: RateWindowInfo | null;
  creditsBalance: string | null;
  source: "live" | "session_cache" | "none";
  measuredAtIso: string | null;
}

export interface QuotaPayload {
  codex: CodexQuotaStatus;
  antigravity: {
    installed: boolean;
    modelsCount: number;
    installCmd: string;
    groups: AgyQuotaGroup[];
    measuredAtIso: string | null;
  };
  claudeInstalled: boolean;
  muse: {
    installed: boolean;
    running: boolean;
    profileReady: boolean;
    profileLocked: boolean;
    accountsCount: number;
    readyCount: number;
    shimUrl: string;
    todayPromptTokens: number;
    todayCompletionTokens: number;
    todayTotalTokens: number;
    todayTurns: number;
    monthPromptTokens: number;
    monthCompletionTokens: number;
    monthTotalTokens: number;
    monthTurns: number;
  };
  apiBudget: {
    spentUsd: number;
    budgetUsd: number;
    usedPercent: number;
    monthTurns: number;
  };
  fetchedAt: string;
}

function getCodexHome(): string {
  return process.env.CODEX_HOME
    ? path.resolve(process.env.CODEX_HOME)
    : path.join(os.homedir(), ".codex");
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  try {
    const parts = jwt.split(".");
    if (parts.length < 2) return {};
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = "=".repeat((4 - (payload.length % 4)) % 4);
    const json = Buffer.from(payload + pad, "base64").toString("utf8");
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function readActiveCodexAuth(): {
  loggedIn: boolean;
  accessToken: string | null;
  accountId: string | null;
  email: string | null;
  planType: string | null;
} {
  const authPath = path.join(getCodexHome(), "auth.json");
  if (!fs.existsSync(authPath)) {
    return {
      loggedIn: false,
      accessToken: null,
      accountId: null,
      email: null,
      planType: null,
    };
  }

  try {
    const raw = JSON.parse(fs.readFileSync(authPath, "utf8")) as {
      tokens?: {
        id_token?: string;
        access_token?: string;
        account_id?: string;
      };
      OPENAI_API_KEY?: string;
    };

    const tokens = raw.tokens;
    if (!tokens || (!tokens.id_token && !tokens.access_token)) {
      return {
        loggedIn: Boolean(raw.OPENAI_API_KEY),
        accessToken: null,
        accountId: null,
        email: raw.OPENAI_API_KEY ? "API Key mode" : null,
        planType: raw.OPENAI_API_KEY ? "api" : null,
      };
    }

    const claims = decodeJwtPayload(tokens.id_token || tokens.access_token || "");
    const authClaim = (claims["https://api.openai.com/auth"] || {}) as Record<
      string,
      unknown
    >;

    const email = typeof claims.email === "string" ? claims.email : null;
    const planType =
      typeof authClaim.chatgpt_plan_type === "string"
        ? authClaim.chatgpt_plan_type
        : null;
    const accountId =
      tokens.account_id ||
      (typeof authClaim.chatgpt_account_id === "string"
        ? authClaim.chatgpt_account_id
        : null);

    return {
      loggedIn: true,
      accessToken: tokens.access_token || null,
      accountId,
      email,
      planType,
    };
  } catch {
    return {
      loggedIn: false,
      accessToken: null,
      accountId: null,
      email: null,
      planType: null,
    };
  }
}

function makeWindow(
  usedRaw: number | undefined,
  windowSecOrMin: number | undefined,
  isSeconds: boolean,
  resetsAt: number | null
): RateWindowInfo | null {
  if (typeof usedRaw !== "number" || Number.isNaN(usedRaw)) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const isReset = resetsAt !== null && resetsAt <= nowSec;
  const usedPercent = isReset
    ? 0
    : Math.min(100, Math.max(0, Math.round(usedRaw)));
  const leftPercent = Math.max(0, 100 - usedPercent);
  const windowMinutes =
    typeof windowSecOrMin === "number"
      ? isSeconds
        ? Math.round(windowSecOrMin / 60)
        : windowSecOrMin
      : 300;

  return {
    usedPercent,
    leftPercent,
    windowMinutes,
    resetsAt,
    isReset,
  };
}

// Short 15s in-memory cache keyed by accountId so switching Codex accounts refreshes immediately
let liveUsageCache: {
  accountKey: string;
  ts: number;
  data: {
    email: string | null;
    planType: string | null;
    primary5h: RateWindowInfo | null;
    secondary7d: RateWindowInfo | null;
    creditsBalance: string | null;
    measuredAtIso: string;
  };
} | null = null;

async function fetchLiveWhamUsage(
  accessToken: string,
  accountId: string | null,
  force: boolean
) {
  const accountKey = `${accountId || ""}:${accessToken.slice(-12)}`;
  const now = Date.now();
  if (
    !force &&
    liveUsageCache &&
    liveUsageCache.accountKey === accountKey &&
    now - liveUsageCache.ts < 15_000
  ) {
    return liveUsageCache.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "codex-cli",
      Accept: "application/json",
    };
    if (accountId) {
      headers["ChatGPT-Account-Id"] = accountId;
    }

    const res = await fetch("https://chatgpt.com/backend-api/wham/usage", {
      headers,
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      email?: string;
      plan_type?: string;
      rate_limit?: {
        primary_window?: {
          used_percent?: number;
          limit_window_seconds?: number;
          reset_at?: number;
        };
        secondary_window?: {
          used_percent?: number;
          limit_window_seconds?: number;
          reset_at?: number;
        };
      };
      credits?: {
        balance?: string | number;
      };
    };

    const pw = json.rate_limit?.primary_window;
    const sw = json.rate_limit?.secondary_window;

    const parsed = {
      email: typeof json.email === "string" ? json.email : null,
      planType: typeof json.plan_type === "string" ? json.plan_type : null,
      primary5h: makeWindow(
        pw?.used_percent,
        pw?.limit_window_seconds,
        true,
        typeof pw?.reset_at === "number" ? pw.reset_at : null
      ),
      secondary7d: makeWindow(
        sw?.used_percent,
        sw?.limit_window_seconds,
        true,
        typeof sw?.reset_at === "number" ? sw.reset_at : null
      ),
      creditsBalance:
        json.credits?.balance !== undefined && json.credits?.balance !== null
          ? String(json.credits.balance)
          : null,
      measuredAtIso: new Date().toISOString(),
    };

    liveUsageCache = { accountKey, ts: now, data: parsed };
    return parsed;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function findRecentJsonlFiles(
  dir: string,
  limit = 4
): { full: string; mtimeMs: number }[] {
  const found: { full: string; mtimeMs: number }[] = [];
  if (!fs.existsSync(dir)) return found;

  function walk(cur: string, depth: number) {
    if (depth > 4) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.isFile() && e.name.endsWith(".jsonl")) {
        try {
          found.push({ full, mtimeMs: fs.statSync(full).mtimeMs });
        } catch {
          // ignore
        }
      }
    }
  }
  walk(dir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, limit);
}

function readFallbackSessionRateLimits() {
  const sessionsDir = path.join(getCodexHome(), "sessions");
  for (const file of findRecentJsonlFiles(sessionsDir, 4)) {
    try {
      const stat = fs.statSync(file.full);
      const readSize = Math.min(stat.size, 512 * 1024);
      const fd = fs.openSync(file.full, "r");
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, Math.max(0, stat.size - readSize));
      fs.closeSync(fd);

      for (const line of buf.toString("utf8").split(/\r?\n/).reverse()) {
        if (!line.includes('"rate_limits"')) continue;
        try {
          const obj = JSON.parse(line) as {
            timestamp?: string;
            payload?: {
              rate_limits?: {
                primary?: {
                  used_percent?: number;
                  window_minutes?: number;
                  resets_at?: number;
                };
                secondary?: {
                  used_percent?: number;
                  window_minutes?: number;
                  resets_at?: number;
                };
                credits?: { balance?: string | number };
                plan_type?: string;
              };
            };
          };
          const rl = obj.payload?.rate_limits;
          if (!rl || (!rl.primary && !rl.secondary)) continue;
          return {
            primary5h: makeWindow(
              rl.primary?.used_percent,
              rl.primary?.window_minutes,
              false,
              typeof rl.primary?.resets_at === "number"
                ? rl.primary.resets_at
                : null
            ),
            secondary7d: makeWindow(
              rl.secondary?.used_percent,
              rl.secondary?.window_minutes,
              false,
              typeof rl.secondary?.resets_at === "number"
                ? rl.secondary.resets_at
                : null
            ),
            creditsBalance:
              rl.credits?.balance !== undefined
                ? String(rl.credits.balance)
                : null,
            planType: typeof rl.plan_type === "string" ? rl.plan_type : null,
            measuredAtIso: obj.timestamp || new Date(file.mtimeMs).toISOString(),
          };
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

let agyUsageCache: {
  ts: number;
  groups: AgyQuotaGroup[];
  measuredAtIso: string | null;
} | null = null;

function fetchLiveAgyUsage(force: boolean): {
  groups: AgyQuotaGroup[];
  measuredAtIso: string | null;
} {
  const bin = resolveAgyBinary();
  if (!bin) return { groups: [], measuredAtIso: null };

  const now = Date.now();
  if (!force && agyUsageCache && now - agyUsageCache.ts < 20_000) {
    return {
      groups: agyUsageCache.groups,
      measuredAtIso: agyUsageCache.measuredAtIso,
    };
  }

  try {
    const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const res = spawnSync(bin, ["usage", "--json"], {
      encoding: "utf8",
      timeout: 12_000,
      windowsHide: true,
      shell: isCmd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (res.status === 0 && res.stdout?.trim()) {
      const parsed = JSON.parse(res.stdout.trim()) as {
        command?: {
          data?: {
            groups?: Array<{
              name?: string;
              buckets?: Array<{
                window?: string;
                remaining_fraction?: number;
                reset_time?: string;
              }>;
            }>;
          };
        };
      };

      const rawGroups = parsed.command?.data?.groups || [];
      const groups: AgyQuotaGroup[] = [];

      for (const g of rawGroups) {
        const name = g.name || "Antigravity";
        const shortName = name.toLowerCase().includes("gemini")
          ? "Gemini"
          : name.toLowerCase().includes("claude")
          ? "Claude & GPT"
          : name;

        let fiveHour: RateWindowInfo | null = null;
        let weekly: RateWindowInfo | null = null;

        for (const b of g.buckets || []) {
          if (typeof b.remaining_fraction !== "number") continue;
          const leftPct = Math.min(
            100,
            Math.max(0, Math.round(b.remaining_fraction * 100))
          );
          const resetsAt = b.reset_time
            ? Math.floor(Date.parse(b.reset_time) / 1000)
            : null;
          const validReset =
            resetsAt !== null && !Number.isNaN(resetsAt) ? resetsAt : null;
          const isReset =
            validReset !== null && validReset <= Math.floor(Date.now() / 1000);

          const winInfo: RateWindowInfo = {
            leftPercent: isReset ? 100 : leftPct,
            usedPercent: isReset ? 0 : Math.max(0, 100 - leftPct),
            windowMinutes: b.window === "weekly" ? 10080 : 300,
            resetsAt: validReset,
            isReset,
          };

          if (b.window === "5h") fiveHour = winInfo;
          else if (b.window === "weekly") weekly = winInfo;
        }

        groups.push({ name, shortName, fiveHour, weekly });
      }

      const measuredAtIso = new Date().toISOString();
      agyUsageCache = { ts: now, groups, measuredAtIso };
      return { groups, measuredAtIso };
    }
  } catch {
    // ignore
  }

  return agyUsageCache
    ? {
        groups: agyUsageCache.groups,
        measuredAtIso: agyUsageCache.measuredAtIso,
      }
    : { groups: [], measuredAtIso: null };
}

export async function getLiveQuotaStatus(
  user: UserRecord,
  forceRefresh = false
): Promise<QuotaPayload> {
  const clis = detectLocalClis();
  const auth = readActiveCodexAuth();

  let primary5h: RateWindowInfo | null = null;
  let secondary7d: RateWindowInfo | null = null;
  let creditsBalance: string | null = null;
  let email = auth.email;
  let planType = auth.planType;
  let measuredAtIso: string | null = null;
  let source: "live" | "session_cache" | "none" = "none";

  // 1. Prefer real-time wham/usage endpoint (exact same source as Codex App!)
  if (clis.codexInstalled && auth.accessToken) {
    const live = await fetchLiveWhamUsage(
      auth.accessToken,
      auth.accountId,
      forceRefresh
    );
    if (live) {
      primary5h = live.primary5h;
      secondary7d = live.secondary7d;
      creditsBalance = live.creditsBalance;
      email = live.email || email;
      planType = live.planType || planType;
      measuredAtIso = live.measuredAtIso;
      source = "live";
    }
  }

  // 2. Fallback to local session JSONL if offline
  if (source === "none" && clis.codexInstalled) {
    const fb = readFallbackSessionRateLimits();
    if (fb) {
      primary5h = fb.primary5h;
      secondary7d = fb.secondary7d;
      creditsBalance = fb.creditsBalance;
      planType = planType || fb.planType;
      measuredAtIso = fb.measuredAtIso;
      source = "session_cache";
    }
  }

  const db = getDb();
  const spentUsd = getUserMonthSpendUsd(user.id);
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const turnsRow = db
    .prepare(
      `SELECT COUNT(*) as c FROM messages m
       JOIN conversations c2 ON c2.id = m.conversation_id
       WHERE c2.user_id = ? AND m.role = 'assistant' AND m.created_at LIKE ?`
    )
    .get(user.id, `${monthPrefix}%`) as { c: number } | undefined;

  const budgetPct =
    user.monthly_budget_usd > 0
      ? Math.min(100, Math.round((spentUsd / user.monthly_budget_usd) * 100))
      : 0;

  const agyUsage = clis.agyInstalled
    ? fetchLiveAgyUsage(forceRefresh)
    : { groups: [], measuredAtIso: null };

  const museShimRow = db
    .prepare("SELECT value FROM settings WHERE key = 'muse_shim_url'")
    .get() as { value: string } | undefined;
  const museShimUrl = (museShimRow?.value || "http://127.0.0.1:8787").trim();
  const museHealth = await checkMuseShimHealth(museShimUrl);

  const profileDir = clis.museDir
    ? path.join(clis.museDir, ".muse-profile")
    : "";
  const profileReady = Boolean(
    profileDir && fs.existsSync(path.join(profileDir, "Default"))
  );
  const profileLocked = Boolean(
    profileDir &&
      !museHealth.running &&
      (fs.existsSync(path.join(profileDir, "lockfile")) ||
        fs.existsSync(path.join(profileDir, "SingletonLock")))
  );

  // Muse token stats from Potato OS conversation ledger (local calendar date, not UTC!)
  const nowLocal = new Date();
  const todayPrefix = `${nowLocal.getFullYear()}-${String(
    nowLocal.getMonth() + 1
  ).padStart(2, "0")}-${String(nowLocal.getDate()).padStart(2, "0")}`;
  const localMonthPrefix = todayPrefix.slice(0, 7);

  const museToday = db
    .prepare(
      `SELECT COALESCE(SUM(m.prompt_tokens), 0) as pin,
              COALESCE(SUM(m.completion_tokens), 0) as pout,
              COUNT(*) as turns
       FROM messages m
       JOIN conversations c2 ON c2.id = m.conversation_id
       WHERE c2.user_id = ? AND m.role = 'assistant'
         AND m.model_id LIKE 'muse:%'
         AND date(m.created_at, 'localtime') = ?`
    )
    .get(user.id, todayPrefix) as
    | { pin: number; pout: number; turns: number }
    | undefined;

  const museMonth = db
    .prepare(
      `SELECT COALESCE(SUM(m.prompt_tokens), 0) as pin,
              COALESCE(SUM(m.completion_tokens), 0) as pout,
              COUNT(*) as turns
       FROM messages m
       JOIN conversations c2 ON c2.id = m.conversation_id
       WHERE c2.user_id = ? AND m.role = 'assistant'
         AND m.model_id LIKE 'muse:%'
         AND strftime('%Y-%m', m.created_at, 'localtime') = ?`
    )
    .get(user.id, localMonthPrefix) as
    | { pin: number; pout: number; turns: number }
    | undefined;

  const todayPin = Number(museToday?.pin ?? 0);
  const todayPout = Number(museToday?.pout ?? 0);
  const monthPin = Number(museMonth?.pin ?? 0);
  const monthPout = Number(museMonth?.pout ?? 0);

  const museAccounts = await getMuseAccountsLiveStatus(user.id);
  const enabledMuseAccounts = museAccounts.filter((a) => a.enabled);
  const anyMuseRunning =
    museHealth.running || enabledMuseAccounts.some((a) => a.running);
  const readyCount = enabledMuseAccounts.filter(
    (a) => a.profileReady || a.running
  ).length;
  const anyMuseLocked = enabledMuseAccounts.some((a) => a.profileLocked);

  return {
    codex: {
      installed: clis.codexInstalled,
      loggedIn: auth.loggedIn,
      email,
      planType,
      accountIdShort: auth.accountId ? auth.accountId.slice(0, 8) : null,
      primary5h,
      secondary7d,
      creditsBalance,
      source,
      measuredAtIso,
    },
    antigravity: {
      installed: clis.agyInstalled,
      modelsCount: clis.agyInstalled ? listAgyModels().length : 0,
      installCmd: clis.agyInstallCmd,
      groups: agyUsage.groups,
      measuredAtIso: agyUsage.measuredAtIso,
    },
    claudeInstalled: clis.claudeInstalled,
    muse: {
      installed: clis.museInstalled || anyMuseRunning,
      running: anyMuseRunning,
      profileReady: profileReady || readyCount > 0,
      profileLocked: anyMuseLocked && readyCount === 0,
      accountsCount: enabledMuseAccounts.length,
      readyCount,
      shimUrl: museShimUrl,
      todayPromptTokens: todayPin,
      todayCompletionTokens: todayPout,
      todayTotalTokens: todayPin + todayPout,
      todayTurns: Number(museToday?.turns ?? 0),
      monthPromptTokens: monthPin,
      monthCompletionTokens: monthPout,
      monthTotalTokens: monthPin + monthPout,
      monthTurns: Number(museMonth?.turns ?? 0),
    },
    apiBudget: {
      spentUsd,
      budgetUsd: user.monthly_budget_usd,
      usedPercent: budgetPct,
      monthTurns: turnsRow?.c ?? 0,
    },
    fetchedAt: new Date().toISOString(),
  };
}
