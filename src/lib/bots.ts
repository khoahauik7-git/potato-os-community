import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, getSetting, getUserById, type UserRecord } from "./db";
import { runAssistantTurn } from "./ai";
import { DEFAULT_MODELS } from "./constants";
import { listDynamicAssistants, resolveDynamicAssistant } from "./projects";
import { recordWorkingMemory } from "./working-memory";
import { getCachedDailyBriefing } from "./briefing";
import {
  ADHOC_PROJECT_ID,
  ADHOC_PROJECT_LABEL,
  classifyBotMessage,
  resolveProjectTargetByText,
  type BotRoutingDecision,
  type ZaloSendCandidate,
} from "./bot-router";
import {
  createTask,
  findStaffByBotChatId,
  findTaskByCodeOrQuery,
  listStaffContacts,
  listTasks,
  updateTask,
} from "./tasks";
import {
  FREE_RULES_REL_PATH,
  MASTER_MEMORY_REL_PATH,
  readFreeChatRules,
  readMasterMemoryRules,
  readVaultFile,
  writeVaultFileAuthorized,
} from "./vault";
import { isPdfReportRequest } from "./pdf-report";
import {
  buildZaloGroupsDigestForBot,
  listZaloPersonalAccounts,
  sendLocalFileViaZaloPersonal,
  sendManualZaloPersonalMessage,
} from "./zalo-personal";
import { searchZaloDirectory } from "./zalo-search";
import {
  computeNextRunDate,
  createScheduledMessage,
  deleteScheduledMessage,
  findScheduledMessageByCodeOrQuery,
  formatVnDateTime,
  listScheduledMessages,
  registerScheduledDeliveryHandler,
  runScheduledMessageNow,
  toggleScheduledMessage,
  updateScheduledMessageTarget,
  type ParsedScheduleSpec,
  type ScheduledMessageRecord,
} from "./zalo-scheduler";
import {
  extractExplicitSkillCall,
  findSkillBySlug,
  listAllSkills,
  type SkillScope,
} from "./skills";
import {
  appendActionPlaybookEntry,
  listTaughtPlaybookLines,
  removeActionPlaybookEntry,
  type PlaybookCategory,
  type PlaybookScope,
} from "./agent-playbook";
import { executeAgentActionsFromReply } from "./agent-tools";
import {
  approveSkillCandidate,
  learnSkillFromInput,
  listSkillCandidates,
  notifyConversationTurnForAutoLearn,
} from "./skill-learner";

export type BotPlatform = "telegram" | "zalo_bot" | "zalo_oa";
export type BotRoutingMode = "auto" | "pinned" | "public_only";

export interface BotExtraConfig {
  /** Custom API base URL override for Zalo Bot Platform (default: https://bot-api.zaloplatforms.com) */
  apiBaseUrl?: string;
  /** Zalo OA fields */
  oaId?: string;
  appId?: string;
  secretKey?: string;
  refreshToken?: string;
  webhookSecret?: string;
  /** Welcome greeting override */
  welcomeMessage?: string;
}

export interface BotChannelRecord {
  id: string;
  platform: BotPlatform;
  name: string;
  enabled: boolean;
  hasToken: boolean;
  maskedToken: string;
  extraConfig: {
    apiBaseUrl: string;
    oaId: string;
    appId: string;
    hasSecretKey: boolean;
    hasRefreshToken: boolean;
    webhookSecret: string;
    welcomeMessage: string;
  };
  botUsername: string;
  botDisplayName: string;
  assistantId: string;
  routingMode: BotRoutingMode;
  modelId: string;
  allowedChatIds: string;
  lastUpdateId: number;
  lastError: string;
  lastConnectedAt: string | null;
  totalMessages: number;
  running: boolean;
  createdAt: string;
  updatedAt: string;
}

interface RawBotChannelRow {
  id: string;
  platform: string;
  name: string;
  enabled: number;
  token: string;
  extra_config_json: string;
  bot_username: string;
  bot_display_name: string;
  assistant_id: string;
  routing_mode?: string;
  model_id: string;
  allowed_chat_ids: string;
  last_update_id: number;
  last_error: string;
  last_connected_at: string | null;
  total_messages: number;
  created_at: string;
  updated_at: string;
}

export interface BotSessionRecord {
  id: string;
  channelId: string;
  externalChatId: string;
  externalUserName: string;
  conversationId: string;
  assistantId: string;
  messageCount: number;
  lastMessageAt: string;
}

export interface BotLogRecord {
  id: string;
  channelId: string;
  direction: "in" | "out" | "system" | "error";
  externalChatId: string;
  senderName: string;
  preview: string;
  status: string;
  createdAt: string;
}

interface BotWorkerState {
  channelId: string;
  platform: BotPlatform;
  running: boolean;
  abortController: AbortController;
  startedAt: number;
}

interface BotRuntimeRegistry {
  workers: Map<string, BotWorkerState>;
  booted: boolean;
  activeChatLocks: Map<string, Promise<void>>;
}

declare global {
  // eslint-disable-next-line no-var
  var __potatoBotRuntime: BotRuntimeRegistry | undefined;
}

function getRuntime(): BotRuntimeRegistry {
  if (!globalThis.__potatoBotRuntime) {
    globalThis.__potatoBotRuntime = {
      workers: new Map(),
      booted: false,
      activeChatLocks: new Map(),
    };
  }
  return globalThis.__potatoBotRuntime;
}

const DEFAULT_ZALO_BOT_BASE = "https://bot-api.zaloplatforms.com";
const WALLPAPER_DIR = path.join(process.cwd(), "data", "wallpapers");
const ATTACHMENTS_DIR = path.join(process.cwd(), "data", "attachments");

export function maskSecret(val: string): string {
  const s = (val || "").trim();
  if (!s) return "";
  if (s.length <= 10) return `${s.slice(0, 2)}••••${s.slice(-2)}`;
  return `${s.slice(0, 6)}••••••${s.slice(-4)}`;
}

function parseExtraConfig(raw: string): BotExtraConfig {
  try {
    const obj = JSON.parse(raw || "{}");
    return obj && typeof obj === "object" ? (obj as BotExtraConfig) : {};
  } catch {
    return {};
  }
}

function toPublicRecord(row: RawBotChannelRow): BotChannelRecord {
  const extra = parseExtraConfig(row.extra_config_json);
  const rt = getRuntime();
  const worker = rt.workers.get(row.id);
  const isPollingPlatform =
    row.platform === "telegram" || row.platform === "zalo_bot";
  const running = isPollingPlatform
    ? Boolean(worker?.running && row.enabled === 1)
    : row.enabled === 1 && Boolean(row.token.trim());

  return {
    id: row.id,
    platform: row.platform as BotPlatform,
    name: row.name,
    enabled: row.enabled === 1,
    hasToken: Boolean(row.token.trim()),
    maskedToken: maskSecret(row.token),
    extraConfig: {
      apiBaseUrl: (extra.apiBaseUrl || "").trim() || DEFAULT_ZALO_BOT_BASE,
      oaId: (extra.oaId || "").trim(),
      appId: (extra.appId || "").trim(),
      hasSecretKey: Boolean((extra.secretKey || "").trim()),
      hasRefreshToken: Boolean((extra.refreshToken || "").trim()),
      webhookSecret: (extra.webhookSecret || "").trim(),
      welcomeMessage: (extra.welcomeMessage || "").trim(),
    },
    botUsername: row.bot_username || "",
    botDisplayName: row.bot_display_name || "",
    assistantId: row.assistant_id || "00-ecosystem",
    routingMode:
      row.routing_mode === "pinned" || row.routing_mode === "public_only"
        ? row.routing_mode
        : "auto",
    modelId: row.model_id || "",
    allowedChatIds: row.allowed_chat_ids || "",
    lastUpdateId: row.last_update_id || 0,
    lastError: row.last_error || "",
    lastConnectedAt: row.last_connected_at || null,
    totalMessages: row.total_messages || 0,
    running,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getRawChannel(id: string): RawBotChannelRow | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM bot_channels WHERE id = ?")
    .get(id) as RawBotChannelRow | undefined;
  return row || null;
}

function getOwnerUser(): UserRecord {
  const db = getDb();
  const adminRow = db
    .prepare(
      `SELECT id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY created_at ASC LIMIT 1`
    )
    .get() as { id: string } | undefined;
  const fallbackRow =
    adminRow ||
    (db
      .prepare(`SELECT id FROM users WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1`)
      .get() as { id: string } | undefined);
  if (fallbackRow) {
    const u = getUserById(fallbackRow.id);
    if (u) return u;
  }
  throw new Error("Không tìm thấy tài khoản quản trị Potato OS.");
}

export function appendBotLog(params: {
  channelId: string;
  direction: "in" | "out" | "system" | "error";
  externalChatId?: string;
  senderName?: string;
  preview: string;
  status?: string;
}): void {
  try {
    const db = getDb();
    const id = `blog-${crypto.randomBytes(6).toString("hex")}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO bot_logs (id, channel_id, direction, external_chat_id, sender_name, preview, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.channelId,
      params.direction,
      (params.externalChatId || "").slice(0, 80),
      (params.senderName || "").slice(0, 80),
      (params.preview || "").replace(/\s+/g, " ").trim().slice(0, 320),
      params.status || "ok",
      now
    );

    // Prune older logs beyond latest 120 per channel
    db.prepare(
      `DELETE FROM bot_logs
       WHERE channel_id = ?
         AND id NOT IN (
           SELECT id FROM bot_logs WHERE channel_id = ? ORDER BY created_at DESC LIMIT 120
         )`
    ).run(params.channelId, params.channelId);
  } catch {
    // ignore log errors
  }
}

export function listBotChannels(): BotChannelRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM bot_channels ORDER BY created_at DESC`)
    .all() as unknown as RawBotChannelRow[];
  return rows.map(toPublicRecord);
}

export function getBotChannel(id: string): BotChannelRecord | null {
  const row = getRawChannel(id);
  return row ? toPublicRecord(row) : null;
}

export function listBotLogs(channelId?: string, limit = 40): BotLogRecord[] {
  const db = getDb();
  const safeLimit = Math.min(120, Math.max(1, limit));
  const rows = (channelId
    ? db
        .prepare(
          `SELECT * FROM bot_logs WHERE channel_id = ? ORDER BY created_at DESC LIMIT ?`
        )
        .all(channelId, safeLimit)
    : db
        .prepare(`SELECT * FROM bot_logs ORDER BY created_at DESC LIMIT ?`)
        .all(safeLimit)) as Array<{
    id: string;
    channel_id: string;
    direction: string;
    external_chat_id: string;
    sender_name: string;
    preview: string;
    status: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    channelId: r.channel_id,
    direction: r.direction as BotLogRecord["direction"],
    externalChatId: r.external_chat_id,
    senderName: r.sender_name,
    preview: r.preview,
    status: r.status,
    createdAt: r.created_at,
  }));
}

export function listBotSessions(channelId?: string, limit = 30): BotSessionRecord[] {
  const db = getDb();
  const safeLimit = Math.min(80, Math.max(1, limit));
  const rows = (channelId
    ? db
        .prepare(
          `SELECT * FROM bot_sessions WHERE channel_id = ? ORDER BY last_message_at DESC LIMIT ?`
        )
        .all(channelId, safeLimit)
    : db
        .prepare(`SELECT * FROM bot_sessions ORDER BY last_message_at DESC LIMIT ?`)
        .all(safeLimit)) as Array<{
    id: string;
    channel_id: string;
    external_chat_id: string;
    external_user_name: string;
    conversation_id: string;
    assistant_id: string;
    message_count: number;
    last_message_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    channelId: r.channel_id,
    externalChatId: r.external_chat_id,
    externalUserName: r.external_user_name,
    conversationId: r.conversation_id,
    assistantId: r.assistant_id,
    messageCount: r.message_count,
    lastMessageAt: r.last_message_at,
  }));
}

export function getActiveBotsSummary(): {
  total: number;
  running: number;
  telegramRunning: number;
  zaloRunning: number;
} {
  const channels = listBotChannels();
  let running = 0;
  let telegramRunning = 0;
  let zaloRunning = 0;
  for (const c of channels) {
    if (c.running) {
      running++;
      if (c.platform === "telegram") telegramRunning++;
      else zaloRunning++;
    }
  }
  return {
    total: channels.length,
    running,
    telegramRunning,
    zaloRunning,
  };
}

export function createBotChannel(input: {
  platform: BotPlatform;
  name: string;
  token: string;
  assistantId?: string;
  routingMode?: BotRoutingMode;
  modelId?: string;
  allowedChatIds?: string;
  enabled?: boolean;
  extraConfig?: BotExtraConfig;
}): BotChannelRecord {
  const platform: BotPlatform =
    input.platform === "zalo_bot" || input.platform === "zalo_oa"
      ? input.platform
      : "telegram";
  const prefix =
    platform === "telegram"
      ? "bot-tg"
      : platform === "zalo_bot"
      ? "bot-zb"
      : "bot-zoa";
  const id = `${prefix}-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();

  const extra: BotExtraConfig = {
    apiBaseUrl: (input.extraConfig?.apiBaseUrl || "").trim() || undefined,
    oaId: (input.extraConfig?.oaId || "").trim() || undefined,
    appId: (input.extraConfig?.appId || "").trim() || undefined,
    secretKey: (input.extraConfig?.secretKey || "").trim() || undefined,
    refreshToken: (input.extraConfig?.refreshToken || "").trim() || undefined,
    webhookSecret:
      (input.extraConfig?.webhookSecret || "").trim() ||
      (platform === "zalo_oa"
        ? `potato-zalo-${crypto.randomBytes(6).toString("hex")}`
        : undefined),
    welcomeMessage: (input.extraConfig?.welcomeMessage || "").trim() || undefined,
  };

  const defaultName =
    platform === "telegram"
      ? "Bot Telegram Potato OS"
      : platform === "zalo_bot"
      ? "Bot Zalo (bot.zapps.me)"
      : "Zalo Official Account (OA)";

  const routingMode: BotRoutingMode =
    input.routingMode === "pinned" || input.routingMode === "public_only"
      ? input.routingMode
      : "auto";

  const db = getDb();
  db.prepare(
    `INSERT INTO bot_channels
      (id, platform, name, enabled, token, extra_config_json, assistant_id, routing_mode, model_id, allowed_chat_ids, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    platform,
    (input.name || "").trim() || defaultName,
    input.enabled ? 1 : 0,
    (input.token || "").trim(),
    JSON.stringify(extra),
    (input.assistantId || "00-ecosystem").trim() || "00-ecosystem",
    routingMode,
    (input.modelId || "").trim(),
    (input.allowedChatIds || "").trim(),
    now,
    now
  );

  appendBotLog({
    channelId: id,
    direction: "system",
    preview: `Đã tạo kênh ${platform === "telegram" ? "Telegram" : platform === "zalo_bot" ? "Zalo Bot" : "Zalo OA"} "${(input.name || "").trim() || defaultName}".`,
  });

  if (input.enabled && (input.token || "").trim()) {
    startBotWorker(id);
  }

  return getBotChannel(id)!;
}

export function updateBotChannel(
  id: string,
  patch: {
    name?: string;
    token?: string;
    enabled?: boolean;
    assistantId?: string;
    routingMode?: BotRoutingMode;
    modelId?: string;
    allowedChatIds?: string;
    addAllowedChatId?: string;
    extraConfig?: Partial<BotExtraConfig>;
  }
): BotChannelRecord | null {
  const existing = getRawChannel(id);
  if (!existing) return null;

  const extra = parseExtraConfig(existing.extra_config_json);
  if (patch.extraConfig) {
    if (patch.extraConfig.apiBaseUrl !== undefined) {
      extra.apiBaseUrl = patch.extraConfig.apiBaseUrl.trim() || undefined;
    }
    if (patch.extraConfig.oaId !== undefined) {
      extra.oaId = patch.extraConfig.oaId.trim() || undefined;
    }
    if (patch.extraConfig.appId !== undefined) {
      extra.appId = patch.extraConfig.appId.trim() || undefined;
    }
    if (patch.extraConfig.secretKey !== undefined && patch.extraConfig.secretKey.trim()) {
      extra.secretKey = patch.extraConfig.secretKey.trim();
    }
    if (
      patch.extraConfig.refreshToken !== undefined &&
      patch.extraConfig.refreshToken.trim()
    ) {
      extra.refreshToken = patch.extraConfig.refreshToken.trim();
    }
    if (patch.extraConfig.webhookSecret !== undefined) {
      extra.webhookSecret = patch.extraConfig.webhookSecret.trim() || undefined;
    }
    if (patch.extraConfig.welcomeMessage !== undefined) {
      extra.welcomeMessage = patch.extraConfig.welcomeMessage.trim() || undefined;
    }
  }

  let allowed =
    patch.allowedChatIds !== undefined
      ? patch.allowedChatIds.trim()
      : existing.allowed_chat_ids;

  if (patch.addAllowedChatId && patch.addAllowedChatId.trim()) {
    const newId = patch.addAllowedChatId.trim();
    const list = parseAllowedIds(allowed);
    if (!list.includes(newId)) {
      list.push(newId);
      allowed = list.join(", ");
    }
  }

  const nextToken =
    patch.token !== undefined && patch.token.trim()
      ? patch.token.trim()
      : existing.token;
  const nextEnabled =
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  const nextName =
    patch.name !== undefined && patch.name.trim()
      ? patch.name.trim()
      : existing.name;
  const nextAssistantId =
    patch.assistantId !== undefined
      ? patch.assistantId.trim() || "00-ecosystem"
      : existing.assistant_id;
  const nextRoutingMode: BotRoutingMode =
    patch.routingMode === "auto" ||
    patch.routingMode === "pinned" ||
    patch.routingMode === "public_only"
      ? patch.routingMode
      : existing.routing_mode === "pinned" || existing.routing_mode === "public_only"
      ? existing.routing_mode
      : "auto";
  const nextModelId =
    patch.modelId !== undefined ? patch.modelId.trim() : existing.model_id;
  const now = new Date().toISOString();

  const db = getDb();
  db.prepare(
    `UPDATE bot_channels
     SET name = ?, enabled = ?, token = ?, extra_config_json = ?, assistant_id = ?, routing_mode = ?, model_id = ?, allowed_chat_ids = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextName,
    nextEnabled,
    nextToken,
    JSON.stringify(extra),
    nextAssistantId,
    nextRoutingMode,
    nextModelId,
    allowed,
    now,
    id
  );

  // Restart or stop worker cleanly when token / enabled changes
  if (nextEnabled === 1 && nextToken) {
    if (
      patch.enabled === true ||
      (patch.token !== undefined && patch.token.trim()) ||
      patch.extraConfig?.apiBaseUrl !== undefined
    ) {
      stopBotWorker(id);
      startBotWorker(id);
    } else if (!getRuntime().workers.get(id)?.running) {
      startBotWorker(id);
    }
  } else {
    stopBotWorker(id);
  }

  return getBotChannel(id);
}

export function deleteBotChannel(id: string): boolean {
  stopBotWorker(id);
  const db = getDb();
  const res = db.prepare("DELETE FROM bot_channels WHERE id = ?").run(id);
  return Number(res.changes || 0) > 0;
}

function parseAllowedIds(raw: string): string[] {
  return (raw || "")
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitMessageText(text: string, maxLen: number): string[] {
  const clean = (text || "").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const parts: string[] = [];
  let remaining = clean;
  while (remaining.length > maxLen) {
    let cut = remaining.lastIndexOf("\n\n", maxLen);
    if (cut < maxLen * 0.45) cut = remaining.lastIndexOf("\n", maxLen);
    if (cut < maxLen * 0.45) cut = remaining.lastIndexOf(" ", maxLen);
    if (cut < maxLen * 0.3) cut = maxLen;
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

function stripMarkdownForPlainChat(md: string): string {
  return (md || "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "") // remove inline image tags (handled separately via sendPhoto)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1 ($2)")
    .replace(/^#{1,6}\s+/gm, "▪ ")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractGeneratedImagePaths(reply: string): Array<{ alt: string; localPath: string }> {
  const results: Array<{ alt: string; localPath: string }> = [];
  const re = /!\[([^\]]*)\]\(\/api\/theme\/wallpaper\/([^)\s/\\]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(reply)) !== null) {
    const fileName = m[2];
    const localPath = path.join(WALLPAPER_DIR, fileName);
    if (fs.existsSync(localPath)) {
      results.push({ alt: m[1] || "Ảnh từ Potato OS", localPath });
    }
  }
  return results;
}

function extractGeneratedPdfPaths(
  reply: string
): Array<{ fileName: string; localPath: string }> {
  const results: Array<{ fileName: string; localPath: string }> = [];
  const re = /\[([^\]]+\.pdf)\]\(\/api\/chat\/attachments\/(att-pdf-[a-z0-9]+)(?:\?[^)]*)?\)/gi;
  const db = getDb();
  let m: RegExpExecArray | null;
  while ((m = re.exec(reply)) !== null) {
    const fileName = m[1];
    const attId = m[2];
    const row = db
      .prepare(`SELECT stored_name, file_name FROM chat_attachments WHERE id = ?`)
      .get(attId) as { stored_name?: string; file_name?: string } | undefined;
    if (row?.stored_name) {
      const localPath = path.join(ATTACHMENTS_DIR, row.stored_name);
      if (fs.existsSync(localPath)) {
        results.push({
          fileName: row.file_name || fileName,
          localPath,
        });
      }
    }
  }
  return results;
}

/* ===========================
 * Platform API Clients
 * =========================== */

async function telegramApi<T = unknown>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`;
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: signal || AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: T;
    description?: string;
  } | null;
  if (!res.ok || !data?.ok) {
    throw new Error(
      data?.description || `Telegram API ${method} lỗi HTTP ${res.status}`
    );
  }
  return data.result as T;
}

async function telegramSendPhotoFile(
  token: string,
  chatId: string,
  localPath: string,
  caption?: string
): Promise<void> {
  const bytes = fs.readFileSync(localPath);
  const fileName = path.basename(localPath);
  const mime = fileName.endsWith(".jpg")
    ? "image/jpeg"
    : fileName.endsWith(".webp")
    ? "image/webp"
    : "image/png";
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("photo", new Blob([bytes], { type: mime }), fileName);
  if (caption) form.append("caption", caption.slice(0, 950));

  const res = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(token)}/sendPhoto`,
    {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(45_000),
    }
  );
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Telegram sendPhoto lỗi (${res.status}): ${t.slice(0, 160)}`);
  }
}

async function telegramSendDocumentFile(
  token: string,
  chatId: string,
  localPath: string,
  fileName: string,
  caption?: string
): Promise<void> {
  const bytes = fs.readFileSync(localPath);
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append(
    "document",
    new Blob([bytes], { type: "application/pdf" }),
    fileName
  );
  if (caption) form.append("caption", caption.slice(0, 950));

  const res = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(token)}/sendDocument`,
    {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(45_000),
    }
  );
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(
      `Telegram sendDocument lỗi (${res.status}): ${t.slice(0, 160)}`
    );
  }
}

async function zaloBotSendMultipartFile(
  token: string,
  extra: BotExtraConfig,
  chatId: string,
  method: "sendPhoto" | "sendFile",
  fieldName: "photo" | "file",
  localPath: string,
  fileName: string,
  mime: string,
  caption?: string
): Promise<boolean> {
  try {
    const base = getZaloBotBaseUrl(extra);
    const bytes = fs.readFileSync(localPath);
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append(fieldName, new Blob([bytes], { type: mime }), fileName);
    if (caption) form.append("caption", caption.slice(0, 500));

    const res = await fetch(`${base}/bot${token}/${method}`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(35_000),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return Boolean(res.ok && data?.ok !== false);
  } catch {
    return false;
  }
}

function getZaloBotBaseUrl(extra: BotExtraConfig): string {
  return ((extra.apiBaseUrl || DEFAULT_ZALO_BOT_BASE).trim() || DEFAULT_ZALO_BOT_BASE).replace(
    /\/+$/,
    ""
  );
}

async function zaloBotApi<T = unknown>(
  token: string,
  extra: BotExtraConfig,
  method: string,
  body?: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const base = getZaloBotBaseUrl(extra);
  const url = `${base}/bot${token}/${method}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
    signal: signal || AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: T;
    description?: string;
    message?: string;
    error_code?: number;
  } | null;
  if (!res.ok || data?.ok === false) {
    throw new Error(
      data?.description ||
        data?.message ||
        `Zalo Bot API ${method} lỗi HTTP ${res.status}`
    );
  }
  return (data?.result ?? data) as T;
}

async function refreshZaloOaAccessToken(channel: RawBotChannelRow): Promise<string | null> {
  const extra = parseExtraConfig(channel.extra_config_json);
  if (!extra.refreshToken || !extra.appId || !extra.secretKey) return null;

  const form = new URLSearchParams();
  form.set("refresh_token", extra.refreshToken);
  form.set("app_id", extra.appId);
  form.set("grant_type", "refresh_token");

  const res = await fetch("https://oauth.zaloapp.com/v4/oa/access_token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      secret_key: extra.secretKey,
    },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
  });

  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    error_name?: string;
    error_description?: string;
  } | null;

  if (!res.ok || !data?.access_token) {
    throw new Error(
      data?.error_description ||
        data?.error_name ||
        `Không thể làm mới Zalo OA Token (HTTP ${res.status})`
    );
  }

  const nextExtra: BotExtraConfig = {
    ...extra,
    refreshToken: data.refresh_token || extra.refreshToken,
  };
  const db = getDb();
  db.prepare(
    `UPDATE bot_channels SET token = ?, extra_config_json = ?, updated_at = ? WHERE id = ?`
  ).run(data.access_token, JSON.stringify(nextExtra), new Date().toISOString(), channel.id);

  appendBotLog({
    channelId: channel.id,
    direction: "system",
    preview: "Đã tự động làm mới Zalo OA Access Token thành công.",
  });

  return data.access_token;
}

async function zaloOaRequest(
  channel: RawBotChannelRow,
  url: string,
  method: "GET" | "POST",
  body?: Record<string, unknown>,
  allowRefresh = true
): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method,
    headers: {
      access_token: channel.token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const errCode = typeof data.error === "number" ? data.error : 0;

  // Zalo OA expired access token codes: -216 or -124
  if (allowRefresh && (errCode === -216 || errCode === -124)) {
    const refreshed = await refreshZaloOaAccessToken(channel);
    if (refreshed) {
      const updated = getRawChannel(channel.id);
      if (updated) {
        return zaloOaRequest(updated, url, method, body, false);
      }
    }
  }

  if (!res.ok || (errCode !== 0 && errCode !== undefined)) {
    throw new Error(
      String(
        data.message ||
          `Zalo OA lỗi (code ${errCode || res.status})`
      )
    );
  }

  return data;
}

async function sendTextToExternalChat(
  channel: RawBotChannelRow,
  chatId: string,
  text: string,
  images: Array<{ alt: string; localPath: string }> = [],
  pdfs: Array<{ fileName: string; localPath: string }> = []
): Promise<void> {
  const extra = parseExtraConfig(channel.extra_config_json);
  const plain = stripMarkdownForPlainChat(text);

  if (channel.platform === "telegram") {
    const chunks = splitMessageText(plain, 3900);
    for (const part of chunks) {
      await telegramApi(channel.token, "sendMessage", {
        chat_id: chatId,
        text: part,
      });
    }
    for (const img of images) {
      await telegramSendPhotoFile(channel.token, chatId, img.localPath, img.alt);
    }
    for (const pdf of pdfs) {
      await telegramSendDocumentFile(
        channel.token,
        chatId,
        pdf.localPath,
        pdf.fileName,
        `📄 Báo cáo PDF từ Potato OS: ${pdf.fileName}`
      );
    }
    return;
  }

  if (channel.platform === "zalo_bot") {
    const chunks = splitMessageText(plain, 1900);
    for (const part of chunks) {
      await zaloBotApi(channel.token, extra, "sendMessage", {
        chat_id: chatId,
        text: part,
      });
    }

    const fallbackNotes: string[] = [];

    for (const img of images) {
      const fName = path.basename(img.localPath);
      const mime = fName.endsWith(".jpg")
        ? "image/jpeg"
        : fName.endsWith(".webp")
        ? "image/webp"
        : "image/png";
      const sentDirect = await zaloBotSendMultipartFile(
        channel.token,
        extra,
        chatId,
        "sendPhoto",
        "photo",
        img.localPath,
        fName,
        mime,
        img.alt
      );
      if (!sentDirect) {
        const viaPersonal = await sendLocalFileViaZaloPersonal({
          localPath: img.localPath,
          fileName: fName,
          caption: `🖼️ Ảnh từ Potato OS: ${img.alt}`,
        }).catch(() => ({ delivered: false, accountName: undefined, reason: "" }));
        if (viaPersonal.delivered) {
          fallbackNotes.push(
            `🖼️ Đã gửi file ảnh gốc (${fName}) thẳng vào "Cloud của tôi" trên Zalo (${viaPersonal.accountName || "Zalo Cá Nhân"})!`
          );
        } else {
          fallbackNotes.push(
            `🖼️ Ảnh gốc (${fName}) đã lưu sẵn trong mục Chat của Potato OS trên máy tính.`
          );
        }
      }
    }

    for (const pdf of pdfs) {
      const sentDirect = await zaloBotSendMultipartFile(
        channel.token,
        extra,
        chatId,
        "sendFile",
        "file",
        pdf.localPath,
        pdf.fileName,
        "application/pdf",
        `Báo cáo PDF: ${pdf.fileName}`
      );
      if (!sentDirect) {
        const viaPersonal = await sendLocalFileViaZaloPersonal({
          localPath: pdf.localPath,
          fileName: pdf.fileName,
          caption: `📄 Báo cáo PDF từ Potato OS: ${pdf.fileName}`,
        }).catch(() => ({ delivered: false, accountName: undefined, reason: "" }));
        if (viaPersonal.delivered) {
          fallbackNotes.push(
            `📎 Đã gửi thẳng file PDF gốc (${pdf.fileName}) vào mục "Cloud của tôi" trên Zalo (${viaPersonal.accountName || "Zalo Cá Nhân"})!`
          );
        } else {
          fallbackNotes.push(
            `📎 File PDF (${pdf.fileName}) đã tạo xong và lưu sẵn trong lịch sử Chat trên Potato OS.`
          );
        }
      }
    }

    if (fallbackNotes.length > 0) {
      await zaloBotApi(channel.token, extra, "sendMessage", {
        chat_id: chatId,
        text: fallbackNotes.join("\n"),
      }).catch(() => undefined);
    }
    return;
  }

  // Zalo OA v3 Customer Service text message + personal cloud fallback for local files
  const chunks = splitMessageText(plain, 1900);
  for (const part of chunks) {
    await zaloOaRequest(
      channel,
      "https://openapi.zalo.me/v3.0/oa/message/cs",
      "POST",
      {
        recipient: { user_id: chatId },
        message: { text: part },
      }
    );
  }
  for (const img of images) {
    await sendLocalFileViaZaloPersonal({
      localPath: img.localPath,
      fileName: path.basename(img.localPath),
      caption: `🖼️ Ảnh từ Potato OS: ${img.alt}`,
    }).catch(() => undefined);
  }
  for (const pdf of pdfs) {
    await sendLocalFileViaZaloPersonal({
      localPath: pdf.localPath,
      fileName: pdf.fileName,
      caption: `📄 Báo cáo PDF từ Potato OS: ${pdf.fileName}`,
    }).catch(() => undefined);
  }
}

/* ===========================
 * Verify, Test & Simulate
 * =========================== */

export async function verifyBotChannel(id: string): Promise<{
  ok: boolean;
  botUsername: string;
  botDisplayName: string;
  message: string;
  channel: BotChannelRecord;
}> {
  const raw = getRawChannel(id);
  if (!raw) throw new Error("Không tìm thấy cấu hình bot.");
  if (!raw.token.trim()) {
    throw new Error("Chưa nhập Bot Token / Access Token.");
  }

  const extra = parseExtraConfig(raw.extra_config_json);
  const db = getDb();
  const now = new Date().toISOString();

  try {
    let username = "";
    let displayName = "";

    if (raw.platform === "telegram") {
      const me = await telegramApi<{
        id: number;
        username?: string;
        first_name?: string;
      }>(raw.token, "getMe");
      username = me.username ? `@${me.username}` : String(me.id);
      displayName = me.first_name || username;
    } else if (raw.platform === "zalo_bot") {
      const me = await zaloBotApi<{
        id?: string;
        account_name?: string;
        display_name?: string;
        name?: string;
        username?: string;
      }>(raw.token, extra, "getMe");
      displayName =
        me?.display_name || me?.account_name || me?.name || raw.name;
      username = me?.username || me?.id || "Zalo Bot";
    } else {
      const res = await zaloOaRequest(
        raw,
        "https://openapi.zalo.me/v2.0/oa/getoa",
        "GET"
      );
      const oaData = (res.data || {}) as {
        oa_id?: string;
        name?: string;
      };
      displayName = oaData.name || raw.name;
      username = oaData.oa_id ? `OA ${oaData.oa_id}` : "Zalo OA";
      if (oaData.oa_id && !extra.oaId) {
        extra.oaId = String(oaData.oa_id);
        db.prepare(
          `UPDATE bot_channels SET extra_config_json = ? WHERE id = ?`
        ).run(JSON.stringify(extra), id);
      }
    }

    db.prepare(
      `UPDATE bot_channels
       SET bot_username = ?, bot_display_name = ?, last_error = '', last_connected_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(username, displayName, now, now, id);

    appendBotLog({
      channelId: id,
      direction: "system",
      preview: `Kết nối thành công: ${displayName} (${username})`,
      status: "ok",
    });

    return {
      ok: true,
      botUsername: username,
      botDisplayName: displayName,
      message: `Kết nối thành công với ${displayName} (${username})!`,
      channel: getBotChannel(id)!,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Lỗi kiểm tra kết nối";
    db.prepare(
      `UPDATE bot_channels SET last_error = ?, updated_at = ? WHERE id = ?`
    ).run(errMsg.slice(0, 300), now, id);
    appendBotLog({
      channelId: id,
      direction: "error",
      preview: `Kiểm tra kết nối thất bại: ${errMsg}`,
      status: "error",
    });
    throw new Error(errMsg);
  }
}

export async function sendBotTestMessage(params: {
  channelId: string;
  chatId: string;
  text?: string;
  sendBriefing?: boolean;
}): Promise<{ ok: boolean; sentPreview: string }> {
  const raw = getRawChannel(params.channelId);
  if (!raw) throw new Error("Không tìm thấy bot.");
  if (!raw.token.trim()) throw new Error("Bot chưa có Token.");
  const chatId = (params.chatId || "").trim();
  if (!chatId) throw new Error("Anh nhập Chat ID / User ID người nhận trước nhé.");

  let bodyText = (params.text || "").trim();
  if (params.sendBriefing) {
    const assistant = resolveDynamicAssistant(raw.assistant_id);
    const projectId = assistant.projectId || "00-ecosystem";
    const brief = getCachedDailyBriefing(projectId);
    if (brief && brief.items.length > 0) {
      const top = brief.items.slice(0, 4);
      bodyText =
        `📰 BẢN TIN MUSE HÔM NAY — ${assistant.name.toUpperCase()}\n\n` +
        top
          .map(
            (it, i) =>
              `${i + 1}. ${it.title}\n   • ${it.teaser}\n   💡 Gợi ý: ${it.projectInsight}`
          )
          .join("\n\n");
    } else {
      bodyText = `📰 Bản tin Muse cho dự án ${assistant.name} đang được cập nhật trên Potato OS.`;
    }
  }

  if (!bodyText) {
    bodyText = `Xin chào từ Potato OS! 🥔\nKết nối ${raw.name} đã hoạt động bình thường. Anh có thể nhắn trực tiếp để hỏi đáp với Second Brain ngay bây giờ.`;
  }

  await sendTextToExternalChat(raw, chatId, bodyText);
  appendBotLog({
    channelId: raw.id,
    direction: "out",
    externalChatId: chatId,
    senderName: raw.name,
    preview: bodyText,
    status: "ok",
  });
  return { ok: true, sentPreview: bodyText.slice(0, 180) };
}

/* ===========================
 * Shared Incoming Message Pipeline
 * =========================== */

function getOrCreateBotSession(params: {
  channel: RawBotChannelRow;
  externalChatId: string;
  senderName: string;
  owner: UserRecord;
  forceNew?: boolean;
  overrideAssistantId?: string;
}): BotSessionRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = db
    .prepare(
      `SELECT * FROM bot_sessions WHERE channel_id = ? AND external_chat_id = ?`
    )
    .get(params.channel.id, params.externalChatId) as
    | {
        id: string;
        channel_id: string;
        external_chat_id: string;
        external_user_name: string;
        conversation_id: string;
        assistant_id: string;
        message_count: number;
        last_message_at: string;
      }
    | undefined;

  const targetAssistantId =
    params.overrideAssistantId ||
    existing?.assistant_id ||
    params.channel.assistant_id ||
    "00-ecosystem";

  const modelId =
    params.channel.model_id || getSetting("default_model") || DEFAULT_MODELS[0].id;

  if (existing && !params.forceNew) {
    if (
      params.overrideAssistantId &&
      params.overrideAssistantId !== existing.assistant_id
    ) {
      db.prepare(
        `UPDATE bot_sessions SET assistant_id = ?, external_user_name = ?, last_message_at = ? WHERE id = ?`
      ).run(
        targetAssistantId,
        params.senderName || existing.external_user_name,
        now,
        existing.id
      );
      existing.assistant_id = targetAssistantId;
    }
    return {
      id: existing.id,
      channelId: existing.channel_id,
      externalChatId: existing.external_chat_id,
      externalUserName: params.senderName || existing.external_user_name,
      conversationId: existing.conversation_id,
      assistantId: existing.assistant_id,
      messageCount: existing.message_count,
      lastMessageAt: existing.last_message_at,
    };
  }

  const convId = `conv-${crypto.randomBytes(6).toString("hex")}`;
  const tag =
    params.channel.platform === "telegram"
      ? "[Telegram]"
      : params.channel.platform === "zalo_bot"
      ? "[Zalo Bot]"
      : "[Zalo OA]";
  const convTitle = `${tag} ${params.senderName || params.externalChatId}`.slice(
    0,
    60
  );

  db.prepare(
    `INSERT INTO conversations (id, user_id, assistant_id, model_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    convId,
    params.owner.id,
    targetAssistantId,
    modelId,
    convTitle,
    now,
    now
  );

  if (existing) {
    db.prepare(
      `UPDATE bot_sessions
       SET conversation_id = ?, assistant_id = ?, external_user_name = ?, last_message_at = ?
       WHERE id = ?`
    ).run(
      convId,
      targetAssistantId,
      params.senderName || existing.external_user_name,
      now,
      existing.id
    );
    return {
      id: existing.id,
      channelId: existing.channel_id,
      externalChatId: existing.external_chat_id,
      externalUserName: params.senderName || existing.external_user_name,
      conversationId: convId,
      assistantId: targetAssistantId,
      messageCount: existing.message_count,
      lastMessageAt: now,
    };
  }

  const sessId = `bsess-${crypto.randomBytes(5).toString("hex")}`;
  db.prepare(
    `INSERT INTO bot_sessions
      (id, channel_id, external_chat_id, external_user_name, conversation_id, assistant_id, message_count, last_message_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    sessId,
    params.channel.id,
    params.externalChatId,
    params.senderName || params.externalChatId,
    convId,
    targetAssistantId,
    now
  );

  return {
    id: sessId,
    channelId: params.channel.id,
    externalChatId: params.externalChatId,
    externalUserName: params.senderName || params.externalChatId,
    conversationId: convId,
    assistantId: targetAssistantId,
    messageCount: 0,
    lastMessageAt: now,
  };
}

function runWithChatLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const rt = getRuntime();
  const prev = rt.activeChatLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((r) => {
    release = r;
  });
  const chained = prev.then(() => current);
  rt.activeChatLocks.set(key, chained);

  return prev
    .catch(() => undefined)
    .then(fn)
    .finally(() => {
      release();
      if (rt.activeChatLocks.get(key) === chained) {
        rt.activeChatLocks.delete(key);
      }
    });
}

interface PendingBotActionRow {
  id: string;
  channel_id: string;
  external_chat_id: string;
  action_type:
    | "assign_task"
    | "save_knowledge"
    | "send_zalo_message"
    | "send_zalo_multi"
    | "schedule_message";
  payload_json: string;
  summary_text: string;
  expires_at: string;
  created_at: string;
}

function getLatestPendingAction(
  channelId: string,
  externalChatId: string
): PendingBotActionRow | null {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT * FROM bot_pending_actions
       WHERE channel_id = ? AND external_chat_id = ? AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(channelId, externalChatId, nowIso) as PendingBotActionRow | undefined;
  return row || null;
}

function savePendingAction(params: {
  channelId: string;
  externalChatId: string;
  actionType:
    | "assign_task"
    | "save_knowledge"
    | "send_zalo_message"
    | "send_zalo_multi"
    | "schedule_message";
  payload: Record<string, unknown>;
  summaryText: string;
}): string {
  const db = getDb();
  // Replace any older pending action for this chat so there's never confusion
  db.prepare(
    `DELETE FROM bot_pending_actions WHERE channel_id = ? AND external_chat_id = ?`
  ).run(params.channelId, params.externalChatId);

  const id = `bact-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date();
  const expires = new Date(now.getTime() + 15 * 60 * 1000);
  db.prepare(
    `INSERT INTO bot_pending_actions
      (id, channel_id, external_chat_id, action_type, payload_json, summary_text, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.channelId,
    params.externalChatId,
    params.actionType,
    JSON.stringify(params.payload),
    params.summaryText,
    expires.toISOString(),
    now.toISOString()
  );
  return id;
}

function clearPendingAction(id: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM bot_pending_actions WHERE id = ?`).run(id);
}

function slugifyFileName(title: string): string {
  const base = (title || "ghi-chu")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "ghi-chu"}-${Date.now().toString(36).slice(-4)}.md`;
}

/**
 * Push a notification directly to a Potato OS user via their linked Telegram or Zalo Chat ID.
 * Returns whether a live bot message was delivered.
 */
export async function notifyUserViaBot(params: {
  userId: string;
  text: string;
  preferredChannelId?: string;
}): Promise<{ delivered: boolean; channelName?: string; reason?: string }> {
  const staff = listStaffContacts().find((s) => s.id === params.userId);
  if (!staff) return { delivered: false, reason: "Không tìm thấy nhân sự." };

  const db = getDb();
  const activeChannels = db
    .prepare(
      `SELECT * FROM bot_channels WHERE enabled = 1 AND token != '' ORDER BY updated_at DESC`
    )
    .all() as unknown as RawBotChannelRow[];

  if (activeChannels.length === 0) {
    return { delivered: false, reason: "Chưa có Bot Telegram/Zalo nào đang bật." };
  }

  // Prefer the same channel if it matches user's linked platform
  const sorted = [...activeChannels].sort((a, b) => {
    if (a.id === params.preferredChannelId) return -1;
    if (b.id === params.preferredChannelId) return 1;
    return 0;
  });

  for (const ch of sorted) {
    const targetChatId =
      ch.platform === "telegram" ? staff.telegramChatId : staff.zaloChatId;
    if (!targetChatId) continue;
    try {
      await sendTextToExternalChat(ch, targetChatId, params.text);
      appendBotLog({
        channelId: ch.id,
        direction: "out",
        externalChatId: targetChatId,
        senderName: `${ch.name} → ${staff.name}`,
        preview: params.text,
        status: "ok",
      });
      return { delivered: true, channelName: ch.name };
    } catch {
      // try next enabled channel
    }
  }

  return {
    delivered: false,
    reason: `Chưa gắn Telegram/Zalo Chat ID cho ${staff.name} (vào tab Nhân sự để điền ID).`,
  };
}

export async function handleIncomingBotMessage(params: {
  channelId: string;
  externalChatId: string;
  senderName: string;
  text: string;
  sendReplyExternally?: boolean;
}): Promise<{
  handled: boolean;
  blocked?: boolean;
  replyText: string;
  conversationId?: string;
  routing?: {
    intent: string;
    intentLabel: string;
    assistantId: string;
    assistantName: string;
    projectId: string;
  };
}> {
  const lockKey = `${params.channelId}:${params.externalChatId}`;
  return runWithChatLock(lockKey, async () => {
    const channel = getRawChannel(params.channelId);
    if (!channel) {
      throw new Error("Không tìm thấy kênh bot.");
    }

    const incomingText = (params.text || "").trim();
    if (!incomingText) {
      return { handled: false, replyText: "" };
    }

    const chatId = String(params.externalChatId).trim();
    const senderName = (params.senderName || chatId).trim();
    const routingMode: BotRoutingMode =
      channel.routing_mode === "pinned" || channel.routing_mode === "public_only"
        ? channel.routing_mode
        : "auto";

    appendBotLog({
      channelId: channel.id,
      direction: "in",
      externalChatId: chatId,
      senderName,
      preview: incomingText,
    });

    // Check whitelist if configured
    const allowedList = parseAllowedIds(channel.allowed_chat_ids);
    if (allowedList.length > 0 && !allowedList.includes(chatId)) {
      const msg = `Bot này đang bật chế độ riêng tư. Chat ID của bạn là: ${chatId} (nhờ Admin thêm vào danh sách cho phép trên Potato OS).`;
      appendBotLog({
        channelId: channel.id,
        direction: "system",
        externalChatId: chatId,
        senderName,
        preview: `Đã chặn Chat ID chưa cấp phép: ${chatId} (${senderName}). Bấm "+ Cho phép" để mở quyền.`,
        status: "blocked",
      });
      if (params.sendReplyExternally !== false) {
        await sendTextToExternalChat(channel, chatId, msg).catch(() => undefined);
      }
      return { handled: true, blocked: true, replyText: msg };
    }

    const owner = getOwnerUser();
    const matchedStaff = findStaffByBotChatId(
      channel.platform as BotPlatform,
      chatId
    );
    // Effective user for RBAC:
    // - public_only: strictly guest (reads public/ docs only, never internal/)
    // - matched staff: uses that staff member's real role & BU permissions
    // - otherwise: Founder/owner
    const effectiveUser: UserRecord =
      routingMode === "public_only"
        ? {
            ...owner,
            id: `guest-${chatId}`,
            name: senderName,
            role: "staff",
            bus: [],
          }
        : matchedStaff || owner;

    const extra = parseExtraConfig(channel.extra_config_json);
    const db = getDb();

    const sendQuickReply = async (
      replyText: string,
      status = "ok"
    ): Promise<void> => {
      if (params.sendReplyExternally !== false) {
        await sendTextToExternalChat(channel, chatId, replyText);
        appendBotLog({
          channelId: channel.id,
          direction: "out",
          externalChatId: chatId,
          senderName: channel.name,
          preview: replyText,
          status,
        });
      } else {
        appendBotLog({
          channelId: channel.id,
          direction: "out",
          externalChatId: chatId,
          senderName: `${channel.name} (Mô phỏng)`,
          preview: replyText,
          status: "simulated",
        });
      }
    };

    // Send "typing..." indicator on Telegram
    if (params.sendReplyExternally !== false && channel.platform === "telegram") {
      telegramApi(channel.token, "sendChatAction", {
        chat_id: chatId,
        action: "typing",
      }).catch(() => undefined);
    }

    const lower = incomingText.toLowerCase();

    // =================================================================
    // 0. SAFE CONFIRMATION GATE (OK / Hủy) for pending Task or Brain save
    // =================================================================
    const pending = getLatestPendingAction(channel.id, chatId);
    if (pending) {
      // Check Cancel FIRST so "Hủy" can never accidentally match any project keyword!
      const isCancel =
        /^(?:hủy|huy|không|khong|bỏ|bo|thôi|thoi|cancel|no|n)[.!?]*$/i.test(
          incomingText
        );
      if (isCancel) {
        clearPendingAction(pending.id);
        const replyText = "Đã hủy thao tác vừa rồi nhé anh! Anh cần em hỗ trợ việc gì tiếp theo cứ nhắn ạ.";
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }

      // Dedicated confirmation handler for scheduled / recurring messages ("OK", "OK 1", "OK 2", "OK nhắc anh", "OK nhóm Vận hành", "OK hôm nay", "OK mỗi ngày")
      if (pending.action_type === "schedule_message") {
        const startsConfirm =
          /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|đặt\s*lịch|dat\s*lich|lưu|luu|có|co|yes|y|chuẩn|chuan|gửi|gui)\b/i.test(
            incomingText
          );
        const isPureChoice = /^\d+$/.test(incomingText.trim());
        if (startsConfirm || isPureChoice) {
          const payload = JSON.parse(pending.payload_json) as {
            targetKind: "zalo_personal" | "bot_chat";
            recipientQuery: string;
            messageText: string;
            ambiguousSelfVsGroup?: boolean;
            schedule: ParsedScheduleSpec;
            candidates: ZaloSendCandidate[];
          };
          const cands = Array.isArray(payload.candidates) ? payload.candidates : [];
          const numM = incomingText.match(/\b(\d+)\b/);
          const chosenNum = numM ? Number(numM[1]) : 1;
          const lowerConfirm = incomingText.toLowerCase();

          // Detect explicit override to personal bot reminder ("OK nhắc anh", "OK bot", or last choice in ambiguousSelfVsGroup)
          let effectiveTargetKind: "zalo_personal" | "bot_chat" = payload.targetKind;
          let overriddenCandidate: ZaloSendCandidate | null = null;

          if (
            /(?:nhắc\s+anh|nhac\s+anh|báo\s+riêng|bao\s+rieng|qua\s+bot|bot\s+zalo)/i.test(
              lowerConfirm
            ) ||
            (payload.ambiguousSelfVsGroup && numM && chosenNum === cands.length + 1)
          ) {
            effectiveTargetKind = "bot_chat";
          } else {
            // Check if user explicitly typed a custom group/friend override: "OK nhóm Vận hành" / "OK Minh Đức"
            const afterOk = incomingText
              .replace(
                /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|đặt\s*lịch|dat\s*lich|lưu|luu|gửi|gui)\s*/i,
                ""
              )
              .replace(
                /(?:^|\s)(?:mỗi\s+ngày|moi\s+ngay|hàng\s+ngày|hang\s+ngay|hôm\s+nay|hom\s+nay|sáng\s+nay|sang\s+nay|ngày\s+mai|ngay\s+mai)(?=$|\s)/gi,
                " "
              )
              .trim();
            if (afterOk && !/^\d+$/.test(afterOk) && afterOk.length >= 2) {
              const isGrp = /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(afterOk);
              const dir = searchZaloDirectory({
                query: afterOk,
                onlyType: isGrp ? 1 : undefined,
                limit: 1,
              });
              if (dir.hits[0]) {
                const h = dir.hits[0].row;
                overriddenCandidate = {
                  accountId: h.account_id,
                  threadId: h.thread_id,
                  threadType: (h.thread_type === 1 ? 1 : 0) as 0 | 1,
                  title: h.title,
                  aliasName: h.alias_name || "",
                  phoneNumber: h.phone_number || "",
                  score: dir.hits[0].score,
                  matchKind: dir.hits[0].matchKind,
                };
                effectiveTargetKind = "zalo_personal";
              }
            }
          }

          const chosenIdx = Math.max(
            0,
            Math.min(Math.max(0, cands.length - 1), chosenNum - 1)
          );

          // Optional quick schedule overrides ("OK mỗi ngày" or "OK hôm nay")
          let schedType = payload.schedule.scheduleType;
          let schedLabel = payload.schedule.scheduleLabel;
          let nextRunAt = payload.schedule.nextRunAt;
          const timeOfDay = payload.schedule.timeOfDay;
          const daysOfWeek = payload.schedule.daysOfWeek || [];
          const intervalMinutes = payload.schedule.intervalMinutes || 0;

          if (/mỗi\s+ngày|moi\s+ngay|hàng\s+ngày|hang\s+ngay/i.test(lowerConfirm) && timeOfDay) {
            schedType = "daily";
            schedLabel = `Lặp lại mỗi ngày lúc ${timeOfDay}`;
            nextRunAt = computeNextRunDate({
              scheduleType: "daily",
              timeOfDay,
              daysOfWeek: [],
              intervalMinutes: 0,
            }).toISOString();
          } else if (/hôm\s+nay|hom\s+nay|sáng\s+nay|sang\s+nay/i.test(lowerConfirm) && timeOfDay) {
            const [hh, mm] = timeOfDay.split(":").map(Number);
            const today = new Date();
            today.setHours(hh || 6, mm || 0, 0, 0);
            if (today.getTime() > Date.now() + 5000) {
              nextRunAt = today.toISOString();
              if (schedType === "once") {
                schedLabel = `1 lần lúc ${formatVnDateTime(nextRunAt)}`;
              }
            }
          }

          clearPendingAction(pending.id);

          let created: ScheduledMessageRecord;
          if (effectiveTargetKind === "bot_chat") {
            created = createScheduledMessage({
              targetKind: "bot_chat",
              channelId: channel.id,
              notifyChatId: chatId,
              threadId: chatId,
              threadType: 0,
              targetLabel: `🤖 Nhắc riêng cho ${senderName} (${channel.name})`,
              messageText: payload.messageText,
              scheduleType: schedType,
              scheduleLabel: schedLabel,
              timeOfDay,
              daysOfWeek,
              intervalMinutes,
              nextRunAt,
            });
          } else {
            const chosen = overriddenCandidate || cands[chosenIdx];
            if (!chosen) {
              const replyText =
                "Không tìm thấy người nhận/nhóm Zalo để đặt lịch. Anh nhắn lại kèm tên nhóm (VD: \"6h sáng mai gửi vào nhóm Vận hành: ...\") nhé!";
              await sendQuickReply(replyText);
              return { handled: true, replyText };
            }
            const targetDisplay =
              chosen.aliasName && chosen.aliasName !== chosen.title
                ? `${chosen.threadType === 1 ? "👥" : "👤"} ${chosen.aliasName} (${chosen.title})`
                : `${chosen.threadType === 1 ? "👥" : "👤"} ${chosen.title}`;
            created = createScheduledMessage({
              targetKind: "zalo_personal",
              accountId: chosen.accountId,
              channelId: channel.id,
              notifyChatId: chatId,
              threadId: chosen.threadId,
              threadType: chosen.threadType,
              targetLabel: targetDisplay,
              messageText: payload.messageText,
              scheduleType: schedType,
              scheduleLabel: schedLabel,
              timeOfDay,
              daysOfWeek,
              intervalMinutes,
              nextRunAt,
            });
          }

          const replyText =
            `✅ Đã đặt lịch gửi tự động [${created.shortCode}] thành công!\n` +
            `• Nơi gửi: ${created.targetLabel}${created.targetKind === "zalo_personal" ? " (gửi thật qua Zalo Cá Nhân)" : ""}\n` +
            `• Tần suất: ${created.scheduleLabel}\n` +
            `• Lần chạy kế tiếp: ${formatVnDateTime(created.nextRunAt)}\n` +
            `• Nội dung: "${created.messageText}"\n\n` +
            `💡 Quản lý nhanh: "/lich" để xem lịch · "/chaylich ${created.shortCode}" để gửi thử ngay · "/huylich ${created.shortCode}" để tắt.`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            routing: {
              intent: "schedule_message",
              intentLabel: "Đã đặt lịch gửi tin",
              assistantId: "free",
              assistantName: "Chat Tự Do (Ngoài lề)",
              projectId: "00-ecosystem",
            },
          };
        }
      }

      // Multi-recipient confirmation handler ("OK" / "đúng rồi")
      if (pending.action_type === "send_zalo_multi") {
        const startsWithConfirmWord =
          /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|gửi|gui|đúng\s*rồi|dung\s*roi|đúng|dung|chuẩn\s*rồi|chuan\s*roi|ừ|uh|có|co|yes|y|chuẩn|chuan)\b/i.test(
            incomingText
          );
        if (startsWithConfirmWord) {
          const payload = JSON.parse(pending.payload_json) as {
            messageText?: string;
            targets?: ZaloSendCandidate[];
          };
          const targets = Array.isArray(payload.targets) ? payload.targets : [];
          const finalMsg = String(payload.messageText || "").trim();
          clearPendingAction(pending.id);
          const sentLines: string[] = [];
          const errLines: string[] = [];
          for (const t of targets) {
            const disp =
              t.aliasName && t.aliasName !== t.title
                ? `${t.aliasName} (Tên gốc: ${t.title})`
                : t.title;
            const icon = t.threadType === 1 ? "👥 Nhóm" : "👤";
            if (params.sendReplyExternally === false) {
              sentLines.push(`• ${icon} ${disp}`);
            } else {
              try {
                await sendManualZaloPersonalMessage({
                  accountId: t.accountId,
                  threadId: t.threadId,
                  threadType: t.threadType,
                  text: finalMsg,
                });
                sentLines.push(`• ${icon} ${disp}`);
              } catch (err) {
                errLines.push(
                  `• ${icon} ${disp}: ${err instanceof Error ? err.message : String(err)}`
                );
              }
            }
          }
          const replyText =
            `✅ Đã gửi tin nhắn Zalo cho ${sentLines.length}/${targets.length} người/nhóm!\n` +
            `• Đến:\n${sentLines.join("\n")}\n` +
            (errLines.length > 0 ? `• Lỗi:\n${errLines.join("\n")}\n` : "") +
            `• Nội dung:\n${finalMsg}`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            routing: {
              intent: "send_zalo_message",
              intentLabel: "Đã gửi tin nhắn Zalo",
              assistantId: "free",
              assistantName: "Chat Tự Do (Ngoài lề)",
              projectId: "00-ecosystem",
            },
          };
        }
      }

      // Dedicated confirmation handler for sending a Zalo Personal message ("OK", "OK 1", "OK 2", "đúng rồi", "OK <nội dung mới>", "1", "2")
      if (pending.action_type === "send_zalo_message") {
        const sendConfirmMatch = incomingText.match(
          /^(?:(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|gửi|gui|đúng\s*rồi|dung\s*roi|đúng|dung|chuẩn\s*rồi|chuan\s*roi|ừ|uh|có|co|yes|y|chuẩn|chuan)\b)?\s*(?:(\d+)\b)?\s*(?:[:|-]\s*)?(.*)$/i
        );
        const startsWithConfirmWord =
          /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|gửi|gui|đúng\s*rồi|dung\s*roi|đúng|dung|chuẩn\s*rồi|chuan\s*roi|ừ|uh|có|co|yes|y|chuẩn|chuan)\b/i.test(
            incomingText
          );
        const isPureNumberChoice = /^\d+$/.test(incomingText.trim());

        if (startsWithConfirmWord || isPureNumberChoice) {
          const payload = JSON.parse(pending.payload_json) as {
            recipientQuery?: string;
            messageText?: string;
            candidates?: ZaloSendCandidate[];
          };
          const candidates = Array.isArray(payload.candidates)
            ? payload.candidates
            : [];
          const chosenNum = sendConfirmMatch?.[1]
            ? Number(sendConfirmMatch[1])
            : 1;
          const customText = (sendConfirmMatch?.[2] || "").trim();
          const targetIdx =
            chosenNum >= 1 && chosenNum <= candidates.length ? chosenNum - 1 : 0;
          const chosen = candidates[targetIdx];
          const finalMsg =
            customText &&
            !/^(?:đi|nhé|nha|ngay|luôn|ạ)[.!?]*$/i.test(customText)
              ? customText
              : String(payload.messageText || "").trim();

          clearPendingAction(pending.id);

          if (!chosen || !finalMsg) {
            const replyText =
              "Không tìm thấy thông tin người nhận hoặc nội dung để gửi. Anh nhắn lại giúp em nhé!";
            await sendQuickReply(replyText);
            return { handled: true, replyText };
          }

          try {
            if (params.sendReplyExternally === false) {
              const targetDisplay =
                chosen.aliasName && chosen.aliasName !== chosen.title
                  ? `${chosen.aliasName} (Tên gốc: ${chosen.title})`
                  : chosen.title;
              const replyText =
                `✅ [Mô phỏng] Sẵn sàng gửi tin nhắn Zalo thành công!\n` +
                `• Đến: ${targetDisplay}\n` +
                `• Nội dung: "${finalMsg}"`;
              await sendQuickReply(replyText);
              return { handled: true, replyText };
            }

            const sent = await sendManualZaloPersonalMessage({
              accountId: chosen.accountId,
              threadId: chosen.threadId,
              threadType: chosen.threadType,
              text: finalMsg,
            });
            const targetDisplay =
              chosen.aliasName && chosen.aliasName !== chosen.title
                ? `${chosen.aliasName} (Tên gốc: ${chosen.title})`
                : chosen.title;
            const replyText =
              `✅ Đã gửi tin nhắn Zalo thành công!\n` +
              `• Từ nick: ${sent.accountName || "Zalo Cá Nhân"}\n` +
              `• Đến: ${targetDisplay}\n` +
              `• Nội dung: "${finalMsg}"`;
            await sendQuickReply(replyText);
            return {
              handled: true,
              replyText,
              routing: {
                intent: "send_zalo_message",
                intentLabel: "Đã gửi tin nhắn Zalo",
                assistantId: "free",
                assistantName: "Chat Tự Do (Ngoài lề)",
                projectId: "00-ecosystem",
              },
            };
          } catch (sendErr) {
            const errMsg =
              sendErr instanceof Error ? sendErr.message : String(sendErr);
            const replyText = `⚠️ Chưa gửi được tin nhắn Zalo: ${errMsg}\nAnh kiểm tra kết nối Zalo Cá Nhân (QR) trong tab Bot Zalo / Tele trên Potato OS nhé!`;
            await sendQuickReply(replyText, "error");
            return { handled: true, replyText };
          }
        }
      }

      const isPlainConfirm =
        /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|lưu\s*đi|luu\s*di|có|co|yes|y|chuẩn|chuan)[.!?]*$/i.test(
          incomingText
        );
      // Allow "OK mobility", "đổi stay", "chuyển sang f&b", or a direct project name like "mobility" to override project & confirm!
      const overrideMatch = incomingText.match(
        /^(?:(?:ok|okay|duyệt|duyet|xác\s*nhận|đổi|doi|chuyển|chuyen|gán|gan)\s+(?:sang\s+|về\s+|cho\s+|dự\s+án\s+)?)?(.+)$/i
      );
      const overrideTarget =
        !isPlainConfirm && overrideMatch?.[1] && incomingText.length <= 42
          ? resolveProjectTargetByText(overrideMatch[1].trim())
          : null;
      const isConfirm = isPlainConfirm || Boolean(overrideTarget);

      if (isConfirm) {
        clearPendingAction(pending.id);
        const payload = JSON.parse(pending.payload_json) as Record<string, unknown>;
        if (overrideTarget) {
          payload.projectId = overrideTarget.projectId;
          payload.assistantId = overrideTarget.assistantId;
          payload.assistantName = overrideTarget.label;
          if (pending.action_type === "save_knowledge") {
            if (overrideTarget.projectId === "all") {
              payload.ruleScope = "all";
            } else if (overrideTarget.projectId === ADHOC_PROJECT_ID) {
              payload.ruleScope = "free";
            } else if (overrideTarget.projectId === "00-ecosystem") {
              payload.ruleScope = "master";
            } else {
              payload.ruleScope = "project";
            }
          }
        }

        if (pending.action_type === "assign_task") {
          const created = createTask({
            title: String(payload.title || ""),
            projectId: String(payload.projectId || "00-ecosystem"),
            assigneeUserId: (payload.assigneeUserId as string | null) || null,
            assigneeName: String(payload.assigneeName || ""),
            createdByUserId: effectiveUser.id,
            sourceChannelId: channel.id,
            sourceChatId: chatId,
            priority:
              payload.priority === "high" || payload.priority === "low"
                ? payload.priority
                : "normal",
            dueText: String(payload.dueText || ""),
          });

          let notifyLine = "";
          if (created.assigneeUserId && params.sendReplyExternally !== false) {
            const notif = await notifyUserViaBot({
              userId: created.assigneeUserId,
              preferredChannelId: channel.id,
              text:
                `📌 BẠN CÓ VIỆC MỚI [${created.shortCode}] TỪ ${effectiveUser.name.toUpperCase()}\n` +
                `• Đầu việc: ${created.title}\n` +
                `• Dự án: ${String(payload.assistantName || created.projectId)}\n` +
                (created.dueText ? `• Hạn: ${created.dueText}\n` : "") +
                (created.priority === "high" ? `• Mức độ: 🔴 Gấp\n` : "") +
                `\nKhi làm xong, bạn nhắn: /xong ${created.shortCode} để báo lại cho bạn nhé!`,
            });
            notifyLine = notif.delivered
              ? `\n🔔 Đã tự động nhắn báo việc sang Bot cho ${created.assigneeName}!`
              : `\nℹ️ Đã lưu bảng Giao việc trên Potato OS (${notif.reason || "nhân sự chưa gắn Chat ID"}).`;
          } else if (created.assigneeName) {
            notifyLine = `\nℹ️ Đã lưu trên bảng Giao việc Potato OS (gắn Telegram/Zalo ID cho ${created.assigneeName} trong mục Nhân sự để tự động nhắn báo việc).`;
          }

          const replyText =
            `✅ Đã tạo phiếu việc [${created.shortCode}] thành công!\n` +
            `• Việc: ${created.title}\n` +
            `• Dự án: ${String(payload.assistantName || created.projectId)}\n` +
            `• Phụ trách: ${created.assigneeName || "Chưa gán"}` +
            (created.dueText ? `\n• Hạn: ${created.dueText}` : "") +
            notifyLine;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            routing: {
              intent: "assign_task",
              intentLabel: "Đã xác nhận giao việc",
              assistantId: String(payload.assistantId || "ecosystem"),
              assistantName: String(payload.assistantName || "Não Tổng"),
              projectId: created.projectId,
            },
          };
        }

        if (pending.action_type === "save_knowledge") {
          const projectId = String(payload.projectId || "00-ecosystem");
          const visibility =
            payload.visibility === "internal" ? "internal" : "public";
          const title = String(payload.title || "Ghi chú từ Bot");
          const content = String(payload.content || "").trim();
          const ruleScope = String(payload.ruleScope || "master") as
            | "free"
            | "project"
            | "master"
            | "all";
          const isFounderRule = Boolean(payload.isFounderRule);

          const appendRuleToMd = (
            targetRel: string,
            defaultHeader: string,
            sectionHeading: string
          ) => {
            const cur = readVaultFile(owner, targetRel);
            const existingMd = cur?.content || `${defaultHeader}\n`;
            const dateStr = new Date().toLocaleDateString("vi-VN");
            const bullet = `- [${dateStr}] ${content}`;
            const nextMd = existingMd.includes(sectionHeading)
              ? `${existingMd.trimEnd()}\n${bullet}\n`
              : `${existingMd.trimEnd()}\n\n${sectionHeading}\n${bullet}\n`;
            writeVaultFileAuthorized(
              targetRel,
              nextMd,
              `bot: save founder rule into ${targetRel}`
            );
          };

          let savedNote = "";
          const relPath =
            ruleScope === "free"
              ? FREE_RULES_REL_PATH
              : ruleScope === "master"
              ? MASTER_MEMORY_REL_PATH
              : ruleScope === "project" && isFounderRule
              ? `${projectId}/internal/quy-tac-founder.md`
              : `${projectId}/${visibility}/${slugifyFileName(title)}`;

          if (effectiveUser.role === "admin") {
            try {
              if (ruleScope === "all") {
                appendRuleToMd(
                  MASTER_MEMORY_REL_PATH,
                  "# MEMORY.md — Quy tắc chung Não Tổng Potato OS",
                  "## Quy tắc Founder dặn thêm"
                );
                appendRuleToMd(
                  FREE_RULES_REL_PATH,
                  "# FREE-RULES.md — Quy tắc riêng cho Chat Tự Do / Ngoài lề",
                  "## Quy tắc Ngoài lề"
                );
                savedNote = `Đã ghi vào **CẢ 2** (\`${MASTER_MEMORY_REL_PATH}\` + \`${FREE_RULES_REL_PATH}\`) — áp dụng cho toàn bộ các dự án kinh doanh lẫn Chat Tự Do!`;
              } else if (ruleScope === "free") {
                appendRuleToMd(
                  FREE_RULES_REL_PATH,
                  "# FREE-RULES.md — Quy tắc riêng cho Chat Tự Do / Ngoài lề",
                  "## Quy tắc Ngoài lề"
                );
                savedNote = `Đã ghi riêng vào **Ngoài lề** (\`${FREE_RULES_REL_PATH}\`) — chỉ áp dụng cho Chat Tự Do, tuyệt đối không làm nhiễu các dự án kinh doanh!`;
              } else if (ruleScope === "master" && isFounderRule) {
                appendRuleToMd(
                  MASTER_MEMORY_REL_PATH,
                  "# MEMORY.md — Quy tắc chung Não Tổng Potato OS",
                  "## Quy tắc Founder dặn thêm"
                );
                savedNote = `Đã ghi vào **Não Tổng** (\`${MASTER_MEMORY_REL_PATH}\`) — áp dụng chung cho hệ sinh thái Nomad!`;
              } else if (ruleScope === "project" && isFounderRule) {
                const projLabel = String(payload.assistantName || projectId);
                appendRuleToMd(
                  `${projectId}/internal/quy-tac-founder.md`,
                  `# Quy tắc riêng của Founder cho dự án ${projLabel}`,
                  "## Quy tắc vận hành"
                );
                savedNote = `Đã ghi riêng vào **Dự án ${projLabel}** (\`${projectId}/internal/quy-tac-founder.md\`) — chỉ áp dụng cho ${projLabel}!`;
              } else {
                writeVaultFileAuthorized(
                  relPath,
                  content,
                  `bot: save knowledge ${title}`
                );
                savedNote = `Đã ghi thẳng vào Second Brain: \`${relPath}\`!`;
              }
            } catch {
              // fallback to knowledge draft
            }
          }
          if (!savedNote) {
            const draftId = `draft-${crypto.randomBytes(5).toString("hex")}`;
            db.prepare(
              `INSERT INTO knowledge_drafts (id, author_id, bu_id, visibility, target_path, title, content, note, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
            ).run(
              draftId,
              effectiveUser.id,
              projectId,
              visibility,
              relPath,
              title,
              content,
              `Gửi nhanh qua Bot (${channel.name})`,
              new Date().toISOString()
            );
            savedNote = `Đã đưa vào hàng chờ Duyệt Tri Thức (${relPath}).`;
          }

          const replyText = `✅ Đã lưu tri thức thành công!\n• Tiêu đề: ${title}\n• ${savedNote}`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            routing: {
              intent: "save_knowledge",
              intentLabel: "Đã lưu vào Second Brain",
              assistantId: String(payload.assistantId || "ecosystem"),
              assistantName: String(payload.assistantName || "Não Tổng"),
              projectId,
            },
          };
        }
      }
      // If user sent a completely new message instead of OK/Hủy, clear stale pending and proceed
      clearPendingAction(pending.id);
    }

    // =================================================================
    // 1. Built-in Slash Commands (/start, /moi, /duan, /auto, /tin)
    // =================================================================
    if (lower === "/start" || lower === "/help" || lower === "/huongdan") {
      const sess = getOrCreateBotSession({
        channel,
        externalChatId: chatId,
        senderName,
        owner,
      });
      const currentAsst = resolveDynamicAssistant(sess.assistantId);
      const modeLabel =
        routingMode === "auto"
          ? "Tự phân loại thông minh (Auto-Router)"
          : routingMode === "public_only"
          ? `Tiếp khách Public (${currentAsst.name})`
          : `Ghim cứng dự án (${currentAsst.name})`;
      const replyText =
        extra.welcomeMessage ||
        `Xin chào ${senderName}! 🥔\nEm là trợ lý Potato OS · Chế độ: ${modeLabel}.\n\nAnh cứ nhắn tự nhiên như nói chuyện thật:\n• Hỏi đáp / báo giá → em tự chọn đúng não dự án (các dự án của bạn hoặc Não Tổng)\n• "Giao cho Linh ..." → tạo việc & báo sang Bot cho nhân sự (có hỏi anh OK trước)\n• "Ghi nhớ quy định ..." → lưu thẳng vào Second Brain (.md)\n• "Tạo ảnh ..." → vẽ ảnh AI 0đ gửi thẳng về máy\n\nLệnh nhanh:\n• /viec — xem danh sách việc đang mở\n• /xong T-01 — báo hoàn thành việc\n• /duan — xem & đổi dự án thủ công\n• /tin — xem Bản tin Muse hôm nay\n• /moi — mở cuộc trò chuyện mới\n\nChat ID của bạn: ${chatId}`;
      await sendQuickReply(replyText);
      return { handled: true, replyText, conversationId: sess.conversationId };
    }

    if (lower === "/moi" || lower === "/new" || lower === "/reset") {
      const sess = getOrCreateBotSession({
        channel,
        externalChatId: chatId,
        senderName,
        owner,
        forceNew: true,
      });
      const currentAsst = resolveDynamicAssistant(sess.assistantId);
      const replyText = `Đã mở cuộc trò chuyện mới sạch sẽ (${currentAsst.name}). Anh nhắn nội dung tiếp theo nhé!`;
      await sendQuickReply(replyText);
      return { handled: true, replyText, conversationId: sess.conversationId };
    }

    if (lower === "/auto") {
      updateBotChannel(channel.id, { routingMode: "auto" });
      const replyText =
        "🧭 Đã bật chế độ Tự phân loại thông minh (Auto-Router)! Từ giờ anh cứ nhắn tự nhiên, em sẽ tự chọn đúng não dự án & loại việc cho anh.";
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (lower.startsWith("/duan") || lower.startsWith("/project")) {
      const arg = incomingText.replace(/^\/(?:duan|project)\s*/i, "").trim();
      const allAssts = listDynamicAssistants();
      if (!arg) {
        const sess = getOrCreateBotSession({
          channel,
          externalChatId: chatId,
          senderName,
          owner,
        });
        const listText = allAssts
          .map(
            (a) =>
              `${a.id === sess.assistantId ? "✅" : "•"} ${a.name} (gõ: /duan ${a.id})`
          )
          .join("\n");
        const replyText = `Danh sách dự án / não trên Potato OS:\n${listText}\n\n(Gõ /auto để bật lại tự phân loại thông minh)`;
        await sendQuickReply(replyText);
        return { handled: true, replyText, conversationId: sess.conversationId };
      }

      const normArg = arg.toLowerCase();
      const found = allAssts.find(
        (a) =>
          a.id.toLowerCase() === normArg ||
          a.roleLabel.toLowerCase() === normArg ||
          a.name.toLowerCase().includes(normArg) ||
          a.id.toLowerCase().includes(normArg)
      );
      if (!found) {
        const replyText = `Chưa tìm thấy dự án "${arg}". Anh gõ /duan để xem danh sách đầy đủ nhé.`;
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }

      const sess = getOrCreateBotSession({
        channel,
        externalChatId: chatId,
        senderName,
        owner,
        forceNew: true,
        overrideAssistantId: found.id,
      });
      const replyText = `Đã chuyển não bot sang dự án "${found.name}" (${found.roleLabel}). Anh nhắn câu hỏi ngay bên dưới nhé!`;
      await sendQuickReply(replyText);
      return { handled: true, replyText, conversationId: sess.conversationId };
    }

    if (
      lower === "/lich" ||
      lower === "/schedules" ||
      /^(?:xem|danh\s+sách|liet\s+ke)\s+(?:các\s+)?lịch(?:\s+(?:gửi|nhắc|hẹn))?$/i.test(incomingText)
    ) {
      const items = listScheduledMessages({ onlyEnabled: false, limit: 20 });
      const active = items.filter((s) => s.enabled);
      const replyText =
        active.length === 0
          ? `⏰ Hiện chưa có lịch gửi tin tự động nào đang bật.\n\nVí dụ đặt lịch nhanh:\n• "6h sáng mai báo cho anh tin này: ..."\n• "8h sáng mỗi ngày gửi vào nhóm Vận hành: Chào cả nhà!"\n• "Mỗi thứ 2 lúc 8h30 nhắn cho Minh Đức: Gửi báo cáo tuần nhé"\n• "Mỗi 2 tiếng gửi vào nhóm Vận hành: Kiểm tra hệ thống"`
          : `⏰ DANH SÁCH LỊCH GỬI TIN ĐANG CHẠY (${active.length})\n\n` +
            active
              .map(
                (s) =>
                  `• [${s.shortCode}] ${s.targetLabel}\n` +
                  `  ⏱ ${s.scheduleLabel} · Kế tiếp: ${formatVnDateTime(s.nextRunAt)}\n` +
                  `  💬 "${s.messageText.slice(0, 90)}${s.messageText.length > 90 ? "..." : ""}"` +
                  (s.runCount > 0 ? ` (đã chạy ${s.runCount} lần)` : "")
              )
              .join("\n\n") +
            `\n\n💡 Nhắn "/huylich L-01" để tắt lịch, hoặc "/chaylich L-01" để chạy thử ngay.`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    const cancelSchedMatch =
      incomingText.match(/^\/(?:huylich|tatlich|xoalich)\s+(.+)$/i) ||
      incomingText.match(/^(?:hủy|tắt|xóa|dừng)\s+lịch\s+(L-?\d+|.+)$/i);
    if (cancelSchedMatch) {
      const q = cancelSchedMatch[1].trim();
      const found = findScheduledMessageByCodeOrQuery(q);
      if (!found) {
        const replyText = `Không tìm thấy lịch nào khớp "${q}". Anh nhắn "/lich" để xem mã lịch (VD: L-01) nhé!`;
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }
      if (/xóa|xoalich/i.test(incomingText)) {
        deleteScheduledMessage(found.id);
      } else {
        toggleScheduledMessage(found.id, false);
      }
      const replyText = `✅ Đã tắt lịch [${found.shortCode}] (${found.targetLabel} · ${found.scheduleLabel}).`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    const runSchedMatch = incomingText.match(/^\/(?:chaylich|testlich)\s+(.+)$/i);
    if (runSchedMatch) {
      const q = runSchedMatch[1].trim();
      const found = findScheduledMessageByCodeOrQuery(q);
      if (!found) {
        const replyText = `Không tìm thấy lịch nào khớp "${q}". Anh nhắn "/lich" để xem mã lịch nhé!`;
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }
      const r = await runScheduledMessageNow(found.id, false);
      const replyText = r.ok
        ? `✅ Đã chạy thử lịch [${found.shortCode}] → ${found.targetLabel} thành công!`
        : `⚠️ Chạy thử lịch [${found.shortCode}] gặp lỗi: ${r.error}`;
      await sendQuickReply(replyText, r.ok ? "ok" : "error");
      return { handled: true, replyText };
    }

    const redirectSchedMatch =
      incomingText.match(/^\/(?:doilich|chuyenlich)\s+(L-?\d+)\s+(.+)$/i) ||
      incomingText.match(/^(?:đổi|chuyển)\s+lịch\s+(L-?\d+)\s+(?:sang|vào|cho|tới)\s+(.+)$/i);
    if (redirectSchedMatch) {
      const code = redirectSchedMatch[1].trim();
      const targetQuery = redirectSchedMatch[2].trim();
      const found = findScheduledMessageByCodeOrQuery(code);
      if (!found) {
        const replyText = `Không tìm thấy lịch "${code}". Anh nhắn "/lich" để xem mã lịch nhé!`;
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }
      const isGrp = /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(targetQuery);
      const dir = searchZaloDirectory({
        query: targetQuery,
        onlyType: isGrp ? 1 : undefined,
        limit: 1,
      });
      if (!dir.hits[0]) {
        const replyText = `Chưa tìm thấy nhóm hoặc liên hệ Zalo nào khớp "${targetQuery}" để chuyển lịch ${found.shortCode}.`;
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }
      const h = dir.hits[0].row;
      const targetLabel =
        h.alias_name && h.alias_name !== h.title
          ? `${h.thread_type === 1 ? "👥" : "👤"} ${h.alias_name} (${h.title})`
          : `${h.thread_type === 1 ? "👥" : "👤"} ${h.title}`;
      const updated = updateScheduledMessageTarget({
        id: found.id,
        targetKind: "zalo_personal",
        accountId: h.account_id,
        threadId: h.thread_id,
        threadType: (h.thread_type === 1 ? 1 : 0) as 0 | 1,
        targetLabel,
        reenable: true,
      });
      const replyText =
        `✅ Đã chuyển đích gửi cho lịch [${found.shortCode}] thành công!\n` +
        `• Nơi gửi mới: ${targetLabel} (gửi thật qua Zalo Cá Nhân)\n` +
        `• Lần chạy kế tiếp: ${updated ? formatVnDateTime(updated.nextRunAt) : ""}\n` +
        `• Nội dung: "${found.messageText}"`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (lower === "/skill" || lower === "/skills") {
      const all = listAllSkills();
      const active = all.filter((s) => s.enabled);
      const pendingCands = listSkillCandidates(10).filter((c) => c.status === "pending");
      const tierA = active.filter((s) => s.tier === "A");
      const tierB = active.filter((s) => s.tier === "B");
      const custom = active.filter((s) => s.tier === "custom");

      const fmt = (list: typeof active) =>
        list
          .map(
            (s) =>
              `• /${s.slug} — ${s.name}${s.scope === "free" ? " [Ngoài lề]" : ""}${s.usageCount > 0 ? ` (${s.usageCount} lần)` : ""}`
          )
          .join("\n");

      const parts: string[] = [
        `🧩 KHO SKILL POTATO OS (${active.length}/${all.length} đang bật)`,
      ];
      if (tierA.length) parts.push(`\n⚡ NHÓM A — Sẵn sàng chạy ngay:\n${fmt(tierA)}`);
      if (tierB.length) parts.push(`\n📊 NHÓM B — Số liệu & Email:\n${fmt(tierB)}`);
      if (custom.length) parts.push(`\n✨ SKILL TỰ TẠO / TỰ HỌC:\n${fmt(custom)}`);
      if (pendingCands.length) {
        parts.push(
          `\n🧠 Có ${pendingCands.length} skill Tự học đang chờ duyệt (nhắn "/duyetskill" để duyệt ngay cái mới nhất).`
        );
      }
      parts.push(
        `\n💡 Cách dùng: gõ "/<slug> <yêu cầu>" để gọi ngay (VD: /giao-ban-sang, /bao-cao-ca-sang, /bao-gia-khach-hang), hoặc nhắn "/hocskill <mô tả>" để AI tự học tạo skill mới!`
      );
      const replyText = parts.join("\n");
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (lower === "/hocskill" || lower.startsWith("/hocskill ")) {
      if (effectiveUser.role !== "admin") {
        const replyText = "Chỉ bạn (Founder/Admin) mới kích hoạt Tự học Skill được ạ.";
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }
      const arg = incomingText.replace(/^\/hocskill\s*/i, "").trim();
      const sess = getOrCreateBotSession({
        channel,
        externalChatId: chatId,
        senderName,
        owner,
      });
      const sessAsst = resolveDynamicAssistant(sess.assistantId);
      const scopeHint: SkillScope =
        sessAsst.kind === "free"
          ? "free"
          : sessAsst.kind === "master"
          ? "master"
          : "project";
      const res = await learnSkillFromInput({
        user: owner,
        conversationId: arg ? undefined : sess.conversationId,
        customInstruction: arg || undefined,
        scopeHint,
        projectIdHint: sessAsst.projectId || "00-ecosystem",
      });
      const replyText =
        res.status === "proposed" && res.candidate
          ? `🧠 ĐÃ ĐỀ XUẤT SKILL MỚI CHỜ DUYỆT!\n` +
            `• Tên: ${res.candidate.name} (/${res.candidate.slug})\n` +
            `• Nhóm: ${res.candidate.group} · Tầng: ${res.candidate.scope}\n` +
            `• Mô tả: ${res.candidate.description}\n` +
            `• Lý do: ${res.candidate.reason}\n\n` +
            `👉 Nhắn "/duyetskill" để duyệt & kích hoạt ngay, hoặc vào tab Skills trên Potato OS để chỉnh sửa chi tiết.`
          : res.status === "auto_applied" && res.skill
          ? `✅ Đã tự học & kích hoạt ngay skill "${res.skill.name}" (/${res.skill.slug})!`
          : `ℹ️ ${res.message}`;
      await sendQuickReply(replyText);
      return { handled: true, replyText, conversationId: sess.conversationId };
    }

    if (lower === "/duyetskill") {
      if (effectiveUser.role !== "admin") {
        const replyText = "Chỉ bạn (Founder/Admin) mới duyệt Skill được ạ.";
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }
      const pending = listSkillCandidates(10).filter((c) => c.status === "pending");
      if (pending.length === 0) {
        const replyText = "Hiện không có đề xuất Skill tự học nào đang chờ duyệt ạ.";
        await sendQuickReply(replyText);
        return { handled: true, replyText };
      }
      const latest = pending[0];
      const out = approveSkillCandidate(latest.id);
      const replyText = out.ok && out.skill
        ? `✅ Đã duyệt & kích hoạt skill "${out.skill.name}" (/${out.skill.slug})!\nTừ giờ anh có thể gõ /${out.skill.slug} hoặc nhắn tự nhiên để dùng ngay.`
        : `⚠️ Không thể duyệt skill "${latest.name}": ${out.error || "Lỗi không xác định"}`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (lower === "/tin" || lower === "/news" || lower === "/briefing") {
      const sess = getOrCreateBotSession({
        channel,
        externalChatId: chatId,
        senderName,
        owner,
      });
      const asst = resolveDynamicAssistant(sess.assistantId);
      const brief = getCachedDailyBriefing(asst.projectId || "00-ecosystem");
      const replyText =
        brief && brief.items.length > 0
          ? `📰 BẢN TIN MUSE HÔM NAY — ${asst.name.toUpperCase()}\n\n` +
            brief.items
              .slice(0, 4)
              .map(
                (it, i) =>
                  `${i + 1}. ${it.title}\n   • ${it.teaser}\n   💡 ${it.projectInsight}`
              )
              .join("\n\n")
          : `Hiện chưa có Bản tin Muse hôm nay cho dự án "${asst.name}". Anh mở Potato OS trên máy để Muse tự quét bản tin nhé.`;
      await sendQuickReply(replyText);
      return { handled: true, replyText, conversationId: sess.conversationId };
    }

    if (lower === "/so" || lower === "/sotay" || lower === "/playbook") {
      const freeList = listTaughtPlaybookLines({ scope: "free" });
      const masterList = listTaughtPlaybookLines({ scope: "master" });
      const fmtLines = (arr: string[]) =>
        arr.length > 0 ? arr.join("\n") : "• (Chưa có quy tắc anh dạy thêm)";
      const replyText =
        `📘 SỔ TAY DẠY BRAIN POTATO OS\n\n` +
        `1️⃣ NGOÀI LỀ (Chat Tự Do):\n${fmtLines(freeList.lines)}\n\n` +
        `2️⃣ NÃO TỔNG (Nomad):\n${fmtLines(masterList.lines)}\n\n` +
        `💡 Lệnh nhanh: /day <quy tắc hoặc biệt danh> · /xoasotay <từ khóa>`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (lower.startsWith("/day ") || lower.startsWith("/daybrain ")) {
      const entry = incomingText.replace(/^\/(?:daybrain|day)\s+/i, "").trim();
      const sessRow = db
        .prepare(
          `SELECT assistant_id FROM bot_sessions WHERE channel_id = ? AND external_chat_id = ? LIMIT 1`
        )
        .get(channel.id, chatId) as { assistant_id?: string } | undefined;
      const asst = resolveDynamicAssistant(
        sessRow?.assistant_id || channel.assistant_id || "free"
      );
      const scope: PlaybookScope =
        asst.kind === "free" ? "free" : asst.kind === "master" ? "master" : "project";
      const cat: PlaybookCategory =
        /(?:là\s+nhóm|là\s+anh|là\s+chị|gọi\s+tắt|biệt\s+danh)/i.test(entry)
          ? "alias"
          : /(?:mẫu\s+(?:tin|báo\s+cáo)|form)/i.test(entry)
          ? "template"
          : "rule";
      const saved = appendActionPlaybookEntry({
        scope,
        projectId: asst.projectId || undefined,
        category: cat,
        entry,
      });
      const replyText = saved.alreadyExisted
        ? `🧠 Brain đã nhớ sẵn quy tắc này rồi ạ:\n• ${saved.entry}`
        : `🧠 Đã dạy & lưu vĩnh viễn vào Sổ tay Brain (${saved.scopeLabel})!\n• ${saved.entry}`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (lower === "/xoasotay" || lower.startsWith("/xoasotay ")) {
      const q = incomingText.replace(/^\/xoasotay\s*/i, "").trim();
      const sessRow = db
        .prepare(
          `SELECT assistant_id FROM bot_sessions WHERE channel_id = ? AND external_chat_id = ? LIMIT 1`
        )
        .get(channel.id, chatId) as { assistant_id?: string } | undefined;
      const asst = resolveDynamicAssistant(
        sessRow?.assistant_id || channel.assistant_id || "free"
      );
      const scope: PlaybookScope =
        asst.kind === "free" ? "free" : asst.kind === "master" ? "master" : "project";
      const res = removeActionPlaybookEntry({
        scope,
        projectId: asst.projectId || undefined,
        query: q,
      });
      const replyText = res.removed
        ? `🗑️ Đã xóa khỏi Sổ tay Brain:\n${res.removed}`
        : `ℹ️ Không tìm thấy dòng quy tắc nào khớp "${q || "gần nhất"}".`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (lower === "/quytac" || lower === "/rules") {
      const mRules = readMasterMemoryRules(owner).trim();
      const fRules = readFreeChatRules(owner).trim();
      const replyText =
        `📜 QUY TẮC FOUNDER ĐANG ÁP DỤNG\n\n` +
        `1️⃣ NÃO TỔNG (Nomad · MEMORY.md):\n${mRules ? mRules.slice(0, 750) : "(Chưa có quy tắc)"}\n\n` +
        `2️⃣ NGOÀI LỀ (Chat Tự Do · FREE-RULES.md):\n${fRules ? fRules.slice(0, 750) : "(Chưa có quy tắc riêng ngoài lề)"}`;
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    if (
      lower === "/nhom" ||
      lower.startsWith("/tomtat") ||
      /^(?:tóm\s+tắt|xem\s+tin)\s+nhóm\s+/i.test(incomingText)
    ) {
      const query = incomingText
        .replace(/^\/(?:nhom|tomtat)\s*/i, "")
        .replace(/^(?:tóm\s+tắt|xem\s+tin)\s+nhóm\s+/i, "")
        .trim();
      if (query && params.sendReplyExternally !== false) {
        await sendTextToExternalChat(
          channel,
          chatId,
          `✍️ Não Tổng đang đọc & tóm tắt nhóm "${query}" cho anh...`
        ).catch(() => undefined);
      }
      const replyText = await buildZaloGroupsDigestForBot(query);
      await sendQuickReply(replyText);
      return { handled: true, replyText };
    }

    // =================================================================
    // 2. SMART 3-WAY AUTO-ROUTER (shared by Telegram, Zalo Bot & Zalo OA!)
    // =================================================================
    const existingSession = getOrCreateBotSession({
      channel,
      externalChatId: chatId,
      senderName,
      owner,
    });

    const recentBotHist = db
      .prepare(
        `SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 8`
      )
      .all(existingSession.conversationId) as Array<{ role: string; content: string }>;

    const decision: BotRoutingDecision = classifyBotMessage({
      text: incomingText,
      routingMode,
      defaultAssistantId: channel.assistant_id || "ecosystem",
      sessionAssistantId: existingSession.assistantId,
      recentHistory: recentBotHist.reverse(),
    });

    const routingMeta = {
      intent: decision.intent,
      intentLabel: decision.intentLabel,
      assistantId: decision.assistantId,
      assistantName: decision.assistantName,
      projectId: decision.projectId,
    };

    // --- Intent A0: Reassign Task Project (/doipj T-01 mobility or "đổi dự án T-01 sang mobility") ---
    if (decision.intent === "reassign_task_project" && decision.reassignDraft) {
      const targetTask = findTaskByCodeOrQuery(decision.reassignDraft.taskQuery);
      const targetProj = resolveProjectTargetByText(decision.reassignDraft.targetQuery);
      if (!targetTask) {
        const replyText = `Em chưa tìm thấy công việc "${decision.reassignDraft.taskQuery}". Anh nhắn /viec để xem mã công việc (VD: T-01) nhé!`;
        await sendQuickReply(replyText);
        return { handled: true, replyText, routing: routingMeta };
      }
      if (!targetProj) {
        const replyText = `Chưa nhận diện được dự án "${decision.reassignDraft.targetQuery}". Anh thử nhập: stay, mobility, f&b, work, play, não tổng hoặc ngoài luồng nhé!`;
        await sendQuickReply(replyText);
        return { handled: true, replyText, routing: routingMeta };
      }
      updateTask(targetTask.id, { projectId: targetProj.projectId });
      const replyText = `✅ Đã chuyển công việc [${targetTask.shortCode}] "${targetTask.title}" sang dự án **${targetProj.label}**!\n— 🧭 ${targetProj.label} · ${decision.intentLabel}`;
      await sendQuickReply(replyText);
      return {
        handled: true,
        replyText,
        conversationId: existingSession.conversationId,
        routing: {
          ...routingMeta,
          projectId: targetProj.projectId,
          assistantId: targetProj.assistantId,
          assistantName: targetProj.label,
        },
      };
    }

    // --- Intent A: Task Report (/viec or "xem việc đang làm") ---
    if (decision.intent === "task_report") {
      const openTasks = listTasks({
        onlyOpen: true,
        assigneeUserId:
          effectiveUser.role === "staff" ? effectiveUser.id : undefined,
        limit: 15,
      });
      const replyText =
        openTasks.length === 0
          ? `📋 Hiện chưa có công việc nào đang mở!\nAnh có thể nhắn "Giao cho Linh ..." để tạo việc mới ngay trên ${channel.platform === "telegram" ? "Telegram" : "Zalo"}.`
          : `📋 DANH SÁCH VIỆC ĐANG MỞ (${openTasks.length} việc)\n\n` +
            openTasks
              .map((t) => {
                const pri = t.priority === "high" ? "🔴 " : "";
                const who = t.assigneeName ? ` · 👤 ${t.assigneeName}` : "";
                const due = t.dueText ? ` · ⏰ ${t.dueText}` : "";
                return `${pri}[${t.shortCode}] ${t.title}${who}${due}`;
              })
              .join("\n") +
            `\n\n💡 Nhắn "/xong T-01" để báo hoàn thành việc.\n— 🧭 ${decision.assistantName} · ${decision.intentLabel}`;
      await sendQuickReply(replyText);
      return {
        handled: true,
        replyText,
        conversationId: existingSession.conversationId,
        routing: routingMeta,
      };
    }

    // --- Intent B: Complete Task (/xong T-01 or "Em xong việc T-01 rồi") ---
    if (decision.intent === "complete_task") {
      const target = findTaskByCodeOrQuery(
        decision.completeQuery || "",
        matchedStaff?.id || null
      );
      if (!target) {
        const replyText =
          "Em chưa tìm thấy công việc đang mở nào khớp yêu cầu. Anh/bạn nhắn /viec để xem mã công việc (VD: T-01) rồi nhắn /xong T-01 nhé!";
        await sendQuickReply(replyText);
        return { handled: true, replyText, routing: routingMeta };
      }

      const updated = updateTask(target.id, {
        status: "done",
        completionNote: `Báo xong qua Bot bởi ${senderName}: ${incomingText}`,
      });

      // Notify Founder back if a staff member completed a task created from another chat!
      if (
        updated &&
        params.sendReplyExternally !== false &&
        updated.sourceChannelId &&
        updated.sourceChatId &&
        updated.sourceChatId !== chatId
      ) {
        const srcCh = getRawChannel(updated.sourceChannelId);
        if (srcCh && srcCh.enabled === 1 && srcCh.token) {
          await sendTextToExternalChat(
            srcCh,
            updated.sourceChatId,
            `✅ BÁO CÁO HOÀN THÀNH VIỆC [${updated.shortCode}]\n• Đầu việc: ${updated.title}\n• Người báo: ${senderName}\n• Nội dung: ${incomingText}`
          ).catch(() => undefined);
        }
      }

      const replyText = `✅ Đã đánh dấu hoàn thành [${target.shortCode}] "${target.title}"!\n— 🧭 ${decision.assistantName} · ${decision.intentLabel}`;
      await sendQuickReply(replyText);
      return {
        handled: true,
        replyText,
        conversationId: existingSession.conversationId,
        routing: routingMeta,
      };
    }

    // --- Intent C: Assign Task -> Safe Confirmation Gate (OK / OK <dự án> / Hủy) ---
    if (decision.intent === "assign_task" && decision.taskDraft) {
      const td = decision.taskDraft;
      const isAdhoc = decision.projectId === ADHOC_PROJECT_ID;
      const summaryText =
        `📋 XÁC NHẬN GIAO VIỆC\n` +
        `• Đầu việc: ${td.title}\n` +
        `• Phân loại: ${isAdhoc ? `${ADHOC_PROJECT_LABEL} (Việc vặt / Cá nhân)` : decision.assistantName}\n` +
        `• Người nhận: ${td.assigneeName}\n` +
        (td.dueText ? `• Hạn hoàn thành: ${td.dueText}\n` : "") +
        (td.priority === "high" ? `• Mức ưu tiên: 🔴 Gấp\n` : "") +
        `\n👉 Anh trả lời:\n` +
        `• "OK" để tạo việc${td.assignee ? ` & báo cho ${td.assignee.name}` : ""}\n` +
        `• "OK <tên dự án>" (VD: OK stay, OK mobility, OK f&b, OK work, OK play, OK não tổng, OK ngoài luồng) nếu muốn đổi đúng dự án rồi tạo ngay\n` +
        `• "Hủy" để bỏ qua`;

      savePendingAction({
        channelId: channel.id,
        externalChatId: chatId,
        actionType: "assign_task",
        payload: {
          title: td.title,
          projectId: decision.projectId,
          assistantId: decision.assistantId,
          assistantName: decision.assistantName,
          assigneeUserId: td.assignee?.id || null,
          assigneeName:
            td.assignee?.name ||
            (td.assigneeName !== "Chưa gán người nhận" ? td.assigneeName : ""),
          dueText: td.dueText,
          priority: td.priority,
        },
        summaryText,
      });

      await sendQuickReply(summaryText);
      return {
        handled: true,
        replyText: summaryText,
        conversationId: existingSession.conversationId,
        routing: routingMeta,
      };
    }

    // --- Intent S: Scheduled / Recurring Message (Bot reminder OR Zalo Group/Friend) ---
    if (decision.intent === "schedule_message" && decision.scheduleDraft) {
      const sd = decision.scheduleDraft;
      if (sd.targetKind === "zalo_personal") {
        const accounts = listZaloPersonalAccounts();
        if (accounts.length === 0) {
          const replyText =
            'Chưa có tài khoản Zalo Cá Nhân (Quét QR) nào được nối trên Potato OS nên em chưa thể đặt lịch gửi vào nhóm/bạn bè Zalo. Anh vào tab "Bot Zalo / Tele" → bấm "Kết nối Zalo Cá Nhân (QR)" nhé!';
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        }
        if (sd.candidates.length === 0) {
          const replyText = `Em chưa tìm thấy nhóm hoặc liên hệ Zalo nào khớp "${sd.recipientQuery}" để đặt lịch gửi. Anh thử gõ sát tên nhóm/tên gợi nhớ hơn nhé!`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        }
      }

      const fmtTarget = (c: ZaloSendCandidate) => {
        const icon = c.threadType === 1 ? "👥 Nhóm" : "👤";
        const nameStr =
          c.aliasName && c.aliasName !== c.title
            ? `${c.aliasName} (Tên gốc: ${c.title})`
            : c.title;
        return `${icon} ${nameStr}`;
      };

      const top = sd.candidates[0];
      const second = sd.candidates[1];
      const hasMultipleClose =
        sd.targetKind === "zalo_personal" &&
        Boolean(second) &&
        (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

      const senderAccName =
        listZaloPersonalAccounts()[0]?.displayName || "Zalo Cá Nhân";

      // Clear, unambiguous schedule target -> activate immediately without extra OK!
      if (!sd.ambiguousSelfVsGroup && !hasMultipleClose) {
        let created: ScheduledMessageRecord | null = null;
        if (sd.targetKind === "bot_chat") {
          created = createScheduledMessage({
            targetKind: "bot_chat",
            channelId: channel.id,
            notifyChatId: chatId,
            threadId: chatId,
            threadType: 0,
            targetLabel: `🤖 Nhắc riêng cho ${senderName} (${channel.name})`,
            messageText: sd.messageText,
            scheduleType: sd.schedule.scheduleType,
            scheduleLabel: sd.schedule.scheduleLabel,
            timeOfDay: sd.schedule.timeOfDay,
            daysOfWeek: sd.schedule.daysOfWeek,
            intervalMinutes: sd.schedule.intervalMinutes,
            nextRunAt: sd.schedule.nextRunAt,
          });
        } else if (top) {
          const targetDisplay =
            top.aliasName && top.aliasName !== top.title
              ? `${top.threadType === 1 ? "👥" : "👤"} ${top.aliasName} (${top.title})`
              : `${top.threadType === 1 ? "👥" : "👤"} ${top.title}`;
          created = createScheduledMessage({
            targetKind: "zalo_personal",
            accountId: top.accountId,
            channelId: channel.id,
            notifyChatId: chatId,
            threadId: top.threadId,
            threadType: top.threadType,
            targetLabel: targetDisplay,
            messageText: sd.messageText,
            scheduleType: sd.schedule.scheduleType,
            scheduleLabel: sd.schedule.scheduleLabel,
            timeOfDay: sd.schedule.timeOfDay,
            daysOfWeek: sd.schedule.daysOfWeek,
            intervalMinutes: sd.schedule.intervalMinutes,
            nextRunAt: sd.schedule.nextRunAt,
          });
        }
        if (created) {
          const replyText =
            `✅ Đã đặt lịch gửi tự động [${created.shortCode}] ngay!\n` +
            `• Nơi gửi: ${created.targetLabel}${created.targetKind === "zalo_personal" ? ` (nick ${senderAccName})` : ""}\n` +
            `• Lịch chạy: ${created.scheduleLabel}\n` +
            `• Lần gửi tới: ${formatVnDateTime(created.nextRunAt)}\n` +
            `• Nội dung: "${created.messageText}"\n\n` +
            `💡 Quản lý nhanh: "/lich" · "/doilich ${created.shortCode} <nhóm>" · "/huylich ${created.shortCode}"`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        }
      }

      const summaryText =
        sd.ambiguousSelfVsGroup && sd.candidates.length > 0
          ? `⏰ XÁC NHẬN ĐẶT LỊCH GỬI TIN (chọn nơi gửi)\n` +
            `Anh chưa ghi rõ tên nhóm — em gợi ý sẵn nhóm đang theo dõi:\n` +
            sd.candidates
              .slice(0, 3)
              .map((c, idx) => `${idx + 1}. ${fmtTarget(c)} (qua nick ${senderAccName})${idx === 0 ? " ← Mặc định nếu nhắn OK" : ""}`)
              .join("\n") +
            `\n${Math.min(sd.candidates.length, 3) + 1}. 🤖 Nhắc riêng cho anh trên ${channel.name}\n` +
            `• Lịch chạy: ${sd.schedule.scheduleLabel}\n` +
            `• Lần gửi tới: ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
            `• Nội dung: "${sd.messageText}"\n\n` +
            `👉 Anh trả lời:\n` +
            `• "OK" (hoặc "OK 1") → tự gửi vào ${fmtTarget(top)} đúng giờ\n` +
            `• "OK ${Math.min(sd.candidates.length, 3) + 1}" (hoặc "OK nhắc anh") → chỉ nhắc riêng anh trên Bot\n` +
            `• "OK <tên nhóm/người>" → gửi sang nhóm/người khác (VD: "OK nhóm Vận hành" / "OK mỗi ngày")\n` +
            `• "Hủy" → không đặt lịch`
          : sd.targetKind === "bot_chat"
          ? `⏰ XÁC NHẬN ĐẶT LỊCH NHẮC RIÊNG CHO ANH\n` +
            `• Nơi nhận: 🤖 Báo trực tiếp trên ${channel.name}\n` +
            `• Lịch chạy: ${sd.schedule.scheduleLabel}\n` +
            `• Lần gửi tới: ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
            `• Nội dung: "${sd.messageText}"\n\n` +
            `👉 Anh trả lời:\n` +
            `• "OK" để nhắc riêng anh trên Bot\n` +
            `• "OK <tên nhóm/người>" nếu muốn gửi thẳng vào nhóm Zalo (VD: "OK nhóm Vận hành")\n` +
            `• "OK hôm nay" hoặc "OK mỗi ngày" nếu muốn đổi nhịp chạy · "Hủy" để bỏ`
          : hasMultipleClose
          ? `⏰ XÁC NHẬN ĐẶT LỊCH GỬI ZALO (qua nick ${senderAccName})\n` +
            `Có ${Math.min(sd.candidates.length, 4)} đích gửi khớp "${sd.recipientQuery}":\n` +
            sd.candidates
              .slice(0, 4)
              .map((c, idx) => `${idx + 1}. ${fmtTarget(c)}`)
              .join("\n") +
            `\n• Lịch chạy: ${sd.schedule.scheduleLabel}\n` +
            `• Lần gửi tới: ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
            `• Nội dung: "${sd.messageText}"\n\n` +
            `👉 Anh trả lời:\n` +
            `• "OK 1" hoặc "OK 2" để chọn đúng nhóm/người nhận và kích hoạt lịch\n` +
            `• "Hủy" để không đặt lịch`
          : `⏰ XÁC NHẬN ĐẶT LỊCH GỬI ZALO (qua nick ${senderAccName})\n` +
            `• Nơi gửi: ${fmtTarget(top)}\n` +
            `• Lịch chạy: ${sd.schedule.scheduleLabel}\n` +
            `• Lần gửi tới: ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
            `• Nội dung: "${sd.messageText}"\n\n` +
            `👉 Anh trả lời:\n` +
            `• "OK" để kích hoạt lịch ngay\n` +
            `• "OK hôm nay" hoặc "OK mỗi ngày" nếu muốn đổi nhịp chạy\n` +
            `• "Hủy" để không đặt lịch`;

      savePendingAction({
        channelId: channel.id,
        externalChatId: chatId,
        actionType: "schedule_message",
        payload: {
          targetKind: sd.targetKind,
          recipientQuery: sd.recipientQuery,
          messageText: sd.messageText,
          ambiguousSelfVsGroup: Boolean(sd.ambiguousSelfVsGroup),
          schedule: sd.schedule,
          candidates: sd.candidates.slice(0, 4),
        },
        summaryText,
      });

      await sendQuickReply(summaryText);
      return {
        handled: true,
        replyText: summaryText,
        conversationId: existingSession.conversationId,
        routing: routingMeta,
      };
    }

    // --- Intent Z: Send Zalo Personal Message -> 1-tap OK / Hủy Confirmation Gate ---
    if (decision.intent === "send_zalo_message" && decision.zaloSendDraft) {
      const zd = decision.zaloSendDraft;
      const accounts = listZaloPersonalAccounts();
      if (accounts.length === 0) {
        const replyText =
          'Chưa có tài khoản Zalo Cá Nhân (Quét QR) nào được nối trên Potato OS nên em chưa thể gửi tin Zalo thay anh được. Anh vào tab "Bot Zalo / Tele" → bấm "Kết nối Zalo Cá Nhân (QR)" nhé!';
        await sendQuickReply(replyText);
        return {
          handled: true,
          replyText,
          conversationId: existingSession.conversationId,
          routing: routingMeta,
        };
      }

      if (zd.candidates.length === 0) {
        const replyText = `Em chưa tìm thấy liên hệ hoặc nhóm Zalo nào khớp "${zd.recipientQuery}" trong danh bạ đã đồng bộ. Anh thử gõ sát tên gợi nhớ hoặc bấm "Đồng bộ nhóm & bạn bè" trên Potato OS nhé!`;
        await sendQuickReply(replyText);
        return {
          handled: true,
          replyText,
          conversationId: existingSession.conversationId,
          routing: routingMeta,
        };
      }

      const senderAccName = accounts[0]?.displayName || accounts[0]?.name || "Zalo Cá Nhân";

      // Multi-recipient branch (e.g. "gửi riêng luôn cho anh Tuấn với anh Nam nhé")
      if (zd.multiTargets && zd.multiTargets.length >= 2) {
        const missing = zd.multiTargets.filter((t) => t.candidates.length === 0);
        if (missing.length === zd.multiTargets.length) {
          const replyText = `Em chưa tìm thấy liên hệ Zalo nào khớp "${zd.recipientQuery}". Anh thử gõ sát tên hơn nhé!`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        }
        const resolvedTargets: ZaloSendCandidate[] = [];
        for (const mt of zd.multiTargets) {
          if (mt.candidates[0]) resolvedTargets.push(mt.candidates[0]);
        }
        if (resolvedTargets.length > 0) {
          const sentLines: string[] = [];
          const errLines: string[] = [];
          for (const t of resolvedTargets) {
            const disp =
              t.aliasName && t.aliasName !== t.title
                ? `${t.aliasName} (Tên gốc: ${t.title})`
                : t.title;
            const icon = t.threadType === 1 ? "👥 Nhóm" : "👤";
            if (params.sendReplyExternally === false) {
              sentLines.push(`• ${icon} ${disp}`);
            } else {
              try {
                await sendManualZaloPersonalMessage({
                  accountId: t.accountId,
                  threadId: t.threadId,
                  threadType: t.threadType,
                  text: zd.messageText,
                });
                sentLines.push(`• ${icon} ${disp}`);
              } catch (err) {
                errLines.push(
                  `• ${icon} ${disp}: ${err instanceof Error ? err.message : String(err)}`
                );
              }
            }
          }
          const replyText =
            `✅ Đã gửi tin nhắn Zalo cho ${sentLines.length}/${resolvedTargets.length} người/nhóm!\n` +
            `• Từ nick: ${senderAccName}\n` +
            `• Đến:\n${sentLines.join("\n")}\n` +
            (errLines.length > 0 ? `• Lỗi:\n${errLines.join("\n")}\n` : "") +
            `• Nội dung:\n${zd.messageText}`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        }
      }

      const top = zd.candidates[0];
      const second = zd.candidates[1];
      const hasMultipleClose =
        Boolean(second) &&
        (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

      // Clear, unambiguous match -> SEND IMMEDIATELY (no extra OK round-trip!)
      if (!hasMultipleClose && (top.matchKind !== "fuzzy" || zd.candidates.length === 1)) {
        const targetDisplay =
          top.aliasName && top.aliasName !== top.title
            ? `${top.aliasName} (Tên gốc: ${top.title})`
            : top.title;
        if (params.sendReplyExternally === false) {
          const replyText =
            `✅ [Mô phỏng] Đã gửi ngay vào Zalo!\n` +
            `• Từ nick: ${senderAccName}\n` +
            `• Đến: ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
            `• Nội dung: "${zd.messageText}"`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        }
        try {
          const sent = await sendManualZaloPersonalMessage({
            accountId: top.accountId,
            threadId: top.threadId,
            threadType: top.threadType,
            text: zd.messageText,
          });
          const replyText =
            `✅ Đã gửi tin nhắn Zalo ngay lập tức!\n` +
            `• Từ nick: ${sent.accountName || senderAccName}\n` +
            `• Đến: ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
            `• Nội dung:\n${zd.messageText}`;
          await sendQuickReply(replyText);
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        } catch (sendErr) {
          const errMsg = sendErr instanceof Error ? sendErr.message : String(sendErr);
          const replyText = `⚠️ Chưa gửi được tin nhắn Zalo tới ${targetDisplay}: ${errMsg}\nAnh kiểm tra lại kết nối Zalo Cá Nhân (QR) trên Potato OS nhé!`;
          await sendQuickReply(replyText, "error");
          return {
            handled: true,
            replyText,
            conversationId: existingSession.conversationId,
            routing: routingMeta,
          };
        }
      }

      const fmtTarget = (c: ZaloSendCandidate) => {
        const icon = c.threadType === 1 ? "👥 Nhóm" : "👤";
        const nameStr =
          c.aliasName && c.aliasName !== c.title
            ? `${c.aliasName} (Tên gốc: ${c.title})`
            : c.title;
        return `${icon} ${nameStr}`;
      };

      const summaryText = hasMultipleClose
        ? `📨 XÁC NHẬN GỬI TIN NHẮN ZALO (qua nick ${senderAccName})\n` +
          `Có ${Math.min(zd.candidates.length, 4)} liên hệ khớp "${zd.recipientQuery}":\n` +
          zd.candidates
            .slice(0, 4)
            .map((c, idx) => `${idx + 1}. ${fmtTarget(c)}`)
            .join("\n") +
          `\n• Nội dung sẽ gửi: "${zd.messageText}"\n\n` +
          `👉 Anh trả lời:\n` +
          `• "OK 1" hoặc "OK 2" để gửi đúng người đó (hoặc "OK 1 <nội dung mới>")\n` +
          `• "Hủy" để không gửi`
        : `📨 XÁC NHẬN GỬI TIN NHẮN ZALO (qua nick ${senderAccName})\n` +
          `• Người nhận: ${fmtTarget(top)}\n` +
          `• Nội dung sẽ gửi: "${zd.messageText}"\n\n` +
          `👉 Anh trả lời:\n` +
          `• "OK" để gửi ngay lập tức\n` +
          `• "OK <nội dung mới>" để sửa nội dung rồi gửi luôn\n` +
          `• "Hủy" để không gửi`;

      savePendingAction({
        channelId: channel.id,
        externalChatId: chatId,
        actionType: "send_zalo_message",
        payload: {
          recipientQuery: zd.recipientQuery,
          messageText: zd.messageText,
          candidates: zd.candidates.slice(0, 4),
        },
        summaryText,
      });

      await sendQuickReply(summaryText);
      return {
        handled: true,
        replyText: summaryText,
        conversationId: existingSession.conversationId,
        routing: routingMeta,
      };
    }

    // --- Intent D: Save Knowledge / Founder Rule -> Context-Aware Confirmation Gate ---
    if (decision.intent === "save_knowledge" && decision.knowledgeDraft) {
      const kd = decision.knowledgeDraft;
      const scopeTargetLabel =
        kd.ruleScope === "free"
          ? `Ngoài lề / Chat Tự Do (${FREE_RULES_REL_PATH} — không chạm các dự án kinh doanh)`
          : kd.ruleScope === "project"
          ? `Riêng dự án ${decision.assistantName} (${decision.projectId}/internal/quy-tac-founder.md)`
          : `Não Tổng — Quy tắc chung Nomad (${MASTER_MEMORY_REL_PATH})`;

      const summaryText =
        `🧠 XÁC NHẬN LƯU QUY TẮC / TRI THỨC (.md)\n` +
        `• Nơi lưu theo ngữ cảnh: ${scopeTargetLabel}\n` +
        `• Nội dung: "${kd.isFounderRule ? kd.content : kd.title}"\n\n` +
        `👉 Anh trả lời:\n` +
        `• "OK" để lưu đúng vào chỗ trên\n` +
        `• "OK ngoài lề" / "OK não tổng" / "OK mobility" / "OK stay" / "OK tất cả" nếu muốn đổi nơi lưu\n` +
        `• "Hủy" để chỉ nhắc miệng, không ghi file`;

      savePendingAction({
        channelId: channel.id,
        externalChatId: chatId,
        actionType: "save_knowledge",
        payload: {
          projectId: decision.projectId,
          assistantId: decision.assistantId,
          assistantName: decision.assistantName,
          title: kd.title,
          content: kd.content,
          visibility: kd.visibility,
          ruleScope: kd.ruleScope,
          isFounderRule: kd.isFounderRule,
        },
        summaryText,
      });

      await sendQuickReply(summaryText);
      return {
        handled: true,
        replyText: summaryText,
        conversationId: existingSession.conversationId,
        routing: routingMeta,
      };
    }

    // --- Intent Z2: Quick Follow-up Send ("Giờ e gửi luôn đi", "Gửi luôn vào nhóm Dự án đi") ---
    // SAFETY RULE: NEVER blindly fall back to a monitored group or stale scheduled_messages row!
    const quickFollowUpSend =
      routingMode !== "public_only"
        ? incomingText.match(
            /^(?:giờ\s+|bây\s+giờ\s+|vậy\s+|thế\s+)?(?:em|e)?\s*(?:gửi|nhắn|báo)\s+(?:luôn|ngay|lại|đi|giúp\s+anh|hộ\s+anh)(?:\s+(?:vào|cho|lên|sang|tới)\s+(.+?))?(?:\s+(?:luôn|ngay|đi|nhé|nha|giúp\s+anh|hộ\s+anh|ạ))?[.!?]*$/i
          )
        : null;
    if (quickFollowUpSend) {
      const lastAi = db
        .prepare(
          `SELECT content FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1`
        )
        .get(existingSession.conversationId) as { content?: string } | undefined;
      const lastAiText = String(lastAi?.content || "");
      const quoted = lastAiText.match(/>\s*([^\n]+(?:\n>\s*[^\n]+)*)/);
      let quotedTargetFromDraft = "";
      let msgToSend = "";
      if (quoted?.[1]) {
        const rawQuoted = quoted[1].replace(/\n>\s*/g, "\n").trim();
        const draftPrefix = rawQuoted.match(
          /^(?:Gửi|Nhắn)\s+(?:ngay\s+|luôn\s+|riêng\s+)?(?:vào|cho|tới|đến|sang|lên)\s+([^:\n]+):\s*([\s\S]+)$/i
        );
        if (draftPrefix) {
          quotedTargetFromDraft = draftPrefix[1].trim();
          msgToSend = draftPrefix[2].trim();
        } else {
          msgToSend = rawQuoted;
        }
      }

      const recHint = ((quickFollowUpSend[1] || "").trim() || quotedTargetFromDraft).trim();
      if (
        msgToSend &&
        recHint &&
        !/^(?:nhóm\s+đó|nhóm\s+kia|nhóm|đó|nó)$/i.test(recHint)
      ) {
        const isGrp = /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(recHint);
        const candidates: ZaloSendCandidate[] = searchZaloDirectory({
          query: recHint,
          onlyType: isGrp ? 1 : undefined,
          limit: 4,
        }).hits.map((h) => ({
          accountId: h.row.account_id,
          threadId: h.row.thread_id,
          threadType: (h.row.thread_type === 1 ? 1 : 0) as 0 | 1,
          title: h.row.title,
          aliasName: h.row.alias_name || "",
          phoneNumber: h.row.phone_number || "",
          score: h.score,
          matchKind: h.matchKind,
        }));

        if (candidates.length > 0) {
          const senderAccName =
            listZaloPersonalAccounts()[0]?.displayName || "Zalo Cá Nhân";
          const top = candidates[0];
          const targetName =
            top.aliasName && top.aliasName !== top.title
              ? `${top.aliasName} (${top.title})`
              : top.title;
          const summaryText =
            `📨 XÁC NHẬN GỬI NGAY VÀO ZALO (qua nick ${senderAccName})\n` +
            `• Nơi gửi: ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetName}\n` +
            `• Nội dung sẽ gửi: "${msgToSend}"\n\n` +
            `👉 Anh trả lời "OK" để gửi ngay lập tức (hoặc "Hủy" để bỏ).`;
          savePendingAction({
            channelId: channel.id,
            externalChatId: chatId,
            actionType: "send_zalo_message",
            payload: {
              recipientQuery: targetName,
              messageText: msgToSend,
              candidates,
            },
            summaryText,
          });
          await sendQuickReply(summaryText);
          return {
            handled: true,
            replyText: summaryText,
            conversationId: existingSession.conversationId,
            routing: {
              intent: "send_zalo_message",
              intentLabel: "Gửi ngay tin vừa soạn",
              assistantId: "free",
              assistantName: "Chat Tự Do (Ngoài lề)",
              projectId: "00-ecosystem",
            },
          };
        }
      }

      const askTargetText =
        `⚠️ Em chưa thấy rõ tên người nhận hoặc nhóm Zalo cho lệnh vừa rồi (em không tự chọn nhóm mặc định để tránh gửi nhầm).\nAnh nhắn rõ tên đích giúp em nhé (VD: "gửi vào nhóm Dự án đi" hoặc "gửi riêng cho anh Tuấn với anh Nam nhé").`;
      await sendQuickReply(askTargetText);
      return {
        handled: true,
        replyText: askTargetText,
        conversationId: existingSession.conversationId,
        routing: {
          intent: "send_zalo_message",
          intentLabel: "Hỏi lại đích gửi Zalo",
          assistantId: "free",
          assistantName: "Chat Tự Do (Ngoài lề)",
          projectId: "00-ecosystem",
        },
      };
    }

    // =================================================================
    // 3. Standard AI Turn (Auto-Routed Brain + Smart Engine Selection!)
    // =================================================================
    const explicitSkillCall = extractExplicitSkillCall(incomingText);
    const explicitSkill = explicitSkillCall
      ? findSkillBySlug(explicitSkillCall.slug, { includeDisabled: false })
      : null;

    let targetAssistantId = decision.assistantId;
    if (explicitSkill && routingMode === "auto") {
      if (explicitSkill.scope === "free") {
        targetAssistantId = "free";
      } else if (explicitSkill.scope === "project" && explicitSkill.projectId) {
        const matchedAsst = listDynamicAssistants().find(
          (a) => a.projectId === explicitSkill.projectId
        );
        if (matchedAsst) targetAssistantId = matchedAsst.id;
      } else {
        targetAssistantId = "ecosystem";
      }
    }

    const session = getOrCreateBotSession({
      channel,
      externalChatId: chatId,
      senderName,
      owner,
      overrideAssistantId:
        routingMode === "auto" ? targetAssistantId : undefined,
    });

    // Smart Model Selection: if bot uses default/auto model and intent is market research, prefer Muse AI if enabled!
    let modelId =
      channel.model_id && channel.model_id !== "auto"
        ? channel.model_id
        : getSetting("default_model") || DEFAULT_MODELS[0].id;
    if (
      (!channel.model_id || channel.model_id === "auto") &&
      decision.preferredEngine === "muse" &&
      getSetting("muse_enabled") === "true"
    ) {
      modelId = "muse:auto:muse-spark-1.3";
    }

    const now = new Date().toISOString();

    const history = db
      .prepare(
        `SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC`
      )
      .all(session.conversationId) as Array<{
      role: "user" | "assistant";
      content: string;
    }>;

    const userMsgId = `msg-${crypto.randomBytes(6).toString("hex")}`;
    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, model_id, created_at)
       VALUES (?, ?, 'user', ?, ?, ?)`
    ).run(userMsgId, session.conversationId, incomingText, modelId, now);

    // Send immediate live "Đang soạn tin..." status naming the EXACT active Brain!
    let telegramStatusMsgId: number | null = null;
    let telegramTypingTimer: ReturnType<typeof setInterval> | null = null;
    if (params.sendReplyExternally !== false) {
      const wantsPdfNow = isPdfReportRequest(incomingText);
      const typingLabel = explicitSkill
        ? `🧩 Đang chạy skill "${explicitSkill.name}" (/${explicitSkill.slug})...`
        : decision.intent === "create_image"
        ? `🎨 ${decision.assistantName} đang vẽ ảnh cho anh...`
        : wantsPdfNow
        ? `📄 ${decision.assistantName} đang tổng hợp dữ liệu & xuất file PDF...`
        : decision.intent === "market_briefing"
        ? `🔎 ${decision.assistantName} đang quét tin & soạn phân tích...`
        : `✍️ ${decision.assistantName} đang soạn tin...`;

      if (channel.platform === "telegram") {
        telegramApi<{ message_id?: number }>(channel.token, "sendMessage", {
          chat_id: chatId,
          text: typingLabel,
        })
          .then((sent) => {
            if (typeof sent?.message_id === "number") {
              telegramStatusMsgId = sent.message_id;
            }
          })
          .catch(() => undefined);
        telegramTypingTimer = setInterval(() => {
          telegramApi(channel.token, "sendChatAction", {
            chat_id: chatId,
            action: "typing",
          }).catch(() => undefined);
        }, 4500);
      } else if (channel.platform === "zalo_bot") {
        // Trigger native typing action (best-effort) + immediate named brain status text!
        zaloBotApi(channel.token, extra, "sendChatAction", {
          chat_id: chatId,
          action: "typing",
        }).catch(() => undefined);
        await zaloBotApi(channel.token, extra, "sendMessage", {
          chat_id: chatId,
          text: typingLabel,
        }).catch(() => undefined);
      } else {
        await sendTextToExternalChat(channel, chatId, typingLabel).catch(
          () => undefined
        );
      }
    }

    let replyText = "";
    try {
      const turn = await runAssistantTurn({
        user: effectiveUser,
        assistantId: targetAssistantId,
        modelId,
        conversationId: session.conversationId,
        useWorkingMemory: routingMode !== "public_only",
        history,
        userMessage: incomingText,
      });

      const effectiveModelId = turn.resolvedModelId || modelId;

      // Execute any real <potato_action> Tool-Calls emitted by the AI (send_zalo, schedule_zalo, teach_brain, create_task...)!
      let executedReply = turn.reply;
      if (
        routingMode !== "public_only" &&
        (effectiveUser.role === "admin" || effectiveUser.role === "manager") &&
        turn.reply
      ) {
        const resolvedForTools = resolveDynamicAssistant(targetAssistantId);
        const toolRun = await executeAgentActionsFromReply({
          reply: turn.reply,
          user: effectiveUser,
          assistantId: targetAssistantId,
          projectId: resolvedForTools.projectId || undefined,
          pendingSaver: {
            savePending: (p) => {
              savePendingAction({
                channelId: channel.id,
                externalChatId: chatId,
                actionType: p.actionType,
                payload: p.payload,
                summaryText: p.summaryText,
              });
            },
            defaultBotReceipt: () => ({
              channelId: channel.id,
              notifyChatId: chatId,
            }),
          },
          simulateExternalSend: params.sendReplyExternally === false,
        });
        executedReply = toolRun.finalReply;
      }

      if (effectiveUser.role === "admin" && turn.usedLiveApi) {
        const resolvedAsst = resolveDynamicAssistant(targetAssistantId);
        notifyConversationTurnForAutoLearn({
          conversationId: session.conversationId,
          user: owner,
          scopeHint:
            resolvedAsst.kind === "free"
              ? "free"
              : resolvedAsst.kind === "master"
              ? "master"
              : "project",
          projectIdHint: resolvedAsst.projectId || "00-ecosystem",
        });
      }
      replyText = executedReply;

      if (routingMode !== "public_only" && turn.usedLiveApi && executedReply) {
        recordWorkingMemory({
          userId: owner.id,
          conversationId: session.conversationId,
          assistantId: targetAssistantId,
          modelId: effectiveModelId,
          userMessage: incomingText,
          assistantReply: executedReply,
        });
      }

      const aiTime = new Date().toISOString();
      const aiMsgId = `msg-${crypto.randomBytes(6).toString("hex")}`;
      db.prepare(
        `INSERT INTO messages (id, conversation_id, role, content, model_id, citations_json, prompt_tokens, completion_tokens, cost_usd, created_at)
         VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        aiMsgId,
        session.conversationId,
        executedReply,
        effectiveModelId,
        JSON.stringify(turn.citations),
        turn.promptTokens,
        turn.completionTokens,
        turn.costUsd,
        aiTime
      );

      db.prepare(
        `UPDATE conversations SET assistant_id = ?, model_id = ?, updated_at = ? WHERE id = ?`
      ).run(targetAssistantId, effectiveModelId, aiTime, session.conversationId);

      db.prepare(
        `UPDATE bot_sessions SET message_count = message_count + 1, assistant_id = ?, external_user_name = ?, last_message_at = ? WHERE id = ?`
      ).run(targetAssistantId, senderName, aiTime, session.id);

      db.prepare(
        `UPDATE bot_channels SET total_messages = total_messages + 1, last_error = '', last_connected_at = ?, updated_at = ? WHERE id = ?`
      ).run(aiTime, aiTime, channel.id);

      // Append transparent 1-line routing footer when in Auto-Router mode
      if (routingMode === "auto") {
        replyText = `${replyText}\n\n— 🧭 ${decision.assistantName} · ${decision.intentLabel}`;
      }
    } catch (aiErr) {
      const errMsg =
        aiErr instanceof Error ? aiErr.message : "Lỗi AI không xác định";
      replyText = `Xin lỗi anh, AI Potato OS tạm thời gặp lỗi: ${errMsg.slice(0, 220)}`;
      appendBotLog({
        channelId: channel.id,
        direction: "error",
        externalChatId: chatId,
        senderName,
        preview: `Lỗi AI: ${errMsg}`,
        status: "error",
      });
    } finally {
      if (telegramTypingTimer) {
        clearInterval(telegramTypingTimer);
        telegramTypingTimer = null;
      }
      if (channel.platform === "telegram" && telegramStatusMsgId) {
        telegramApi(channel.token, "deleteMessage", {
          chat_id: chatId,
          message_id: telegramStatusMsgId,
        }).catch(() => undefined);
      }
    }

    const generatedImages = extractGeneratedImagePaths(replyText);
    const generatedPdfs = extractGeneratedPdfPaths(replyText);

    if (params.sendReplyExternally !== false) {
      try {
        await sendTextToExternalChat(
          channel,
          chatId,
          replyText,
          generatedImages,
          generatedPdfs
        );
        appendBotLog({
          channelId: channel.id,
          direction: "out",
          externalChatId: chatId,
          senderName: channel.name,
          preview: `[${decision.assistantName} · ${decision.intentLabel}] ${replyText}`,
          status: "ok",
        });
      } catch (sendErr) {
        const sErr =
          sendErr instanceof Error ? sendErr.message : "Lỗi gửi tin trả lời";
        db.prepare(
          `UPDATE bot_channels SET last_error = ?, updated_at = ? WHERE id = ?`
        ).run(sErr.slice(0, 300), new Date().toISOString(), channel.id);
        appendBotLog({
          channelId: channel.id,
          direction: "error",
          externalChatId: chatId,
          senderName: channel.name,
          preview: `Gửi trả lời thất bại: ${sErr}`,
          status: "error",
        });
      }
    } else {
      appendBotLog({
        channelId: channel.id,
        direction: "out",
        externalChatId: chatId,
        senderName: `${channel.name} (Mô phỏng)`,
        preview: `[${decision.assistantName} · ${decision.intentLabel}] ${replyText}`,
        status: "simulated",
      });
    }

    return {
      handled: true,
      replyText,
      conversationId: session.conversationId,
      routing: routingMeta,
    };
  });
}

/* ===========================
 * Background Long-Polling Loops (Telegram & Zalo Bot Platform)
 * =========================== */

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true }
    );
  });
}

async function runTelegramPollingLoop(channelId: string, state: BotWorkerState): Promise<void> {
  const db = getDb();
  let backoffMs = 2000;

  // Delete any stale webhook so getUpdates long-polling receives messages cleanly
  const firstRow = getRawChannel(channelId);
  if (firstRow?.token) {
    await telegramApi(firstRow.token, "deleteWebhook", {
      drop_pending_updates: false,
    }).catch(() => undefined);
  }

  while (!state.abortController.signal.aborted) {
    const channel = getRawChannel(channelId);
    if (!channel || channel.enabled !== 1 || !channel.token.trim()) {
      break;
    }

    try {
      const offset = channel.last_update_id > 0 ? channel.last_update_id + 1 : undefined;
      const updates = await telegramApi<
        Array<{
          update_id: number;
          message?: {
            chat?: { id: number | string; title?: string };
            from?: { first_name?: string; last_name?: string; username?: string };
            text?: string;
            caption?: string;
          };
        }>
      >(
        channel.token,
        "getUpdates",
        {
          ...(offset ? { offset } : {}),
          timeout: 20,
          allowed_updates: ["message"],
        },
        state.abortController.signal
      );

      backoffMs = 2000;
      const now = new Date().toISOString();
      if (channel.last_error) {
        db.prepare(
          `UPDATE bot_channels SET last_error = '', last_connected_at = ? WHERE id = ?`
        ).run(now, channelId);
      } else if (!channel.last_connected_at) {
        db.prepare(`UPDATE bot_channels SET last_connected_at = ? WHERE id = ?`).run(
          now,
          channelId
        );
      }

      for (const upd of updates || []) {
        if (typeof upd.update_id === "number") {
          db.prepare(
            `UPDATE bot_channels SET last_update_id = ? WHERE id = ?`
          ).run(upd.update_id, channelId);
        }
        const msg = upd.message;
        const text = (msg?.text || msg?.caption || "").trim();
        const chatId = msg?.chat?.id !== undefined ? String(msg.chat.id) : "";
        if (!text || !chatId) continue;

        const senderName =
          [msg?.from?.first_name, msg?.from?.last_name].filter(Boolean).join(" ") ||
          (msg?.from?.username ? `@${msg.from.username}` : "") ||
          msg?.chat?.title ||
          chatId;

        // Handle message asynchronously so polling loop keeps advancing
        handleIncomingBotMessage({
          channelId,
          externalChatId: chatId,
          senderName,
          text,
          sendReplyExternally: true,
        }).catch(() => undefined);
      }
    } catch (err) {
      if (state.abortController.signal.aborted) break;
      const errMsg = err instanceof Error ? err.message : "Lỗi polling Telegram";
      db.prepare(
        `UPDATE bot_channels SET last_error = ?, updated_at = ? WHERE id = ?`
      ).run(errMsg.slice(0, 300), new Date().toISOString(), channelId);
      await sleep(backoffMs, state.abortController.signal);
      backoffMs = Math.min(30_000, backoffMs * 2);
    }
  }

  state.running = false;
  const rt = getRuntime();
  if (rt.workers.get(channelId) === state) {
    rt.workers.delete(channelId);
  }
}

async function runZaloBotPollingLoop(channelId: string, state: BotWorkerState): Promise<void> {
  const db = getDb();
  let backoffMs = 2500;

  const firstRow = getRawChannel(channelId);
  if (firstRow?.token) {
    const firstExtra = parseExtraConfig(firstRow.extra_config_json);
    await zaloBotApi(firstRow.token, firstExtra, "deleteWebhook", {}).catch(
      () => undefined
    );
  }

  while (!state.abortController.signal.aborted) {
    const channel = getRawChannel(channelId);
    if (!channel || channel.enabled !== 1 || !channel.token.trim()) {
      break;
    }
    const extra = parseExtraConfig(channel.extra_config_json);

    try {
      const result = await zaloBotApi<unknown>(
        channel.token,
        extra,
        "getUpdates",
        { timeout: "20" },
        state.abortController.signal
      );

      backoffMs = 2500;
      const now = new Date().toISOString();
      if (channel.last_error || !channel.last_connected_at) {
        db.prepare(
          `UPDATE bot_channels SET last_error = '', last_connected_at = ? WHERE id = ?`
        ).run(now, channelId);
      }

      // Zalo Bot API may return either an array of updates OR a single update object
      const list: Array<Record<string, unknown>> = Array.isArray(result)
        ? (result as Array<Record<string, unknown>>)
        : result && typeof result === "object"
        ? [result as Record<string, unknown>]
        : [];

      for (const item of list) {
        const msgObj = (item.message || item) as Record<string, unknown>;
        const text = typeof msgObj.text === "string" ? msgObj.text.trim() : "";
        const chatObj = msgObj.chat as { id?: string | number } | undefined;
        const fromObj = msgObj.from as
          | { id?: string | number; display_name?: string; name?: string }
          | undefined;
        const chatId = String(
          chatObj?.id || fromObj?.id || msgObj.chat_id || ""
        ).trim();

        if (!text || !chatId) continue;

        const senderName =
          fromObj?.display_name || fromObj?.name || `Zalo ${chatId.slice(-6)}`;

        handleIncomingBotMessage({
          channelId,
          externalChatId: chatId,
          senderName,
          text,
          sendReplyExternally: true,
        }).catch(() => undefined);
      }
    } catch (err) {
      if (state.abortController.signal.aborted) break;
      const errMsg = err instanceof Error ? err.message : "Lỗi polling Zalo Bot";
      // Timeout with no updates on some Zalo Bot gateways returns HTTP 408 / timeout text -> normal idle poll
      if (/timeout|408|no updates/i.test(errMsg)) {
        await sleep(800, state.abortController.signal);
        continue;
      }
      db.prepare(
        `UPDATE bot_channels SET last_error = ?, updated_at = ? WHERE id = ?`
      ).run(errMsg.slice(0, 300), new Date().toISOString(), channelId);
      await sleep(backoffMs, state.abortController.signal);
      backoffMs = Math.min(30_000, backoffMs * 2);
    }
  }

  state.running = false;
  const rt = getRuntime();
  if (rt.workers.get(channelId) === state) {
    rt.workers.delete(channelId);
  }
}

export function startBotWorker(channelId: string): void {
  const channel = getRawChannel(channelId);
  if (!channel || channel.enabled !== 1 || !channel.token.trim()) return;
  if (channel.platform === "zalo_oa") {
    // Zalo OA receives messages via webhook POST /api/bots/zalo/webhook
    return;
  }

  const rt = getRuntime();
  const existing = rt.workers.get(channelId);
  if (existing?.running) return;

  const state: BotWorkerState = {
    channelId,
    platform: channel.platform as BotPlatform,
    running: true,
    abortController: new AbortController(),
    startedAt: Date.now(),
  };
  rt.workers.set(channelId, state);

  appendBotLog({
    channelId,
    direction: "system",
    preview: `Đã bật lắng nghe tin nhắn trực tiếp (${channel.platform === "telegram" ? "Telegram Long Polling" : "Zalo Bot Polling"}).`,
  });

  if (channel.platform === "telegram") {
    void runTelegramPollingLoop(channelId, state);
  } else if (channel.platform === "zalo_bot") {
    void runZaloBotPollingLoop(channelId, state);
  }
}

export function stopBotWorker(channelId: string): void {
  const rt = getRuntime();
  const existing = rt.workers.get(channelId);
  if (existing) {
    existing.running = false;
    existing.abortController.abort();
    rt.workers.delete(channelId);
    appendBotLog({
      channelId,
      direction: "system",
      preview: "Đã tạm dừng bot.",
    });
  }
}

export function ensureBotsAutoStarted(): void {
  const rt = getRuntime();
  const db = getDb();
  const enabledRows = db
    .prepare(
      `SELECT id, platform, token FROM bot_channels WHERE enabled = 1 AND token != ''`
    )
    .all() as Array<{ id: string; platform: string; token: string }>;

  for (const row of enabledRows) {
    if (
      (row.platform === "telegram" || row.platform === "zalo_bot") &&
      !rt.workers.get(row.id)?.running
    ) {
      startBotWorker(row.id);
    }
  }
  // Register background delivery handler for scheduled & recurring Zalo/Bot messages
  registerScheduledDeliveryHandler(async (job) => {
    if (job.targetKind === "zalo_personal") {
      const sent = await sendManualZaloPersonalMessage({
        accountId: job.accountId,
        threadId: job.threadId,
        threadType: job.threadType,
        text: job.messageText,
      });
      // Send a brief delivery receipt back to bạn on Bot Zalo/Telegram
      if (job.channelId && job.notifyChatId) {
        const ch = getRawChannel(job.channelId);
        if (ch) {
          const receipt =
            `⏰ [Lịch ${job.shortCode}] Đã gửi tự động thành công!\n` +
            `• Từ nick: ${sent.accountName || "Zalo Cá Nhân"}\n` +
            `• Đến: ${job.targetLabel}\n` +
            `• Nội dung: "${job.messageText}"` +
            (job.scheduleType !== "once" ? `\n• Tần suất: ${job.scheduleLabel}` : "");
          await sendTextToExternalChat(ch, job.notifyChatId, receipt).catch(() => undefined);
          appendBotLog({
            channelId: ch.id,
            direction: "out",
            externalChatId: job.notifyChatId,
            senderName: `${ch.name} (Lịch ${job.shortCode})`,
            preview: receipt,
          });
        }
      }
      return;
    }

    // targetKind === "bot_chat": send reminder/report directly to bạn on Bot Zalo / Telegram
    const ch = job.channelId ? getRawChannel(job.channelId) : null;
    if (!ch) {
      throw new Error("Không tìm thấy kênh Bot để gửi thông báo lịch.");
    }
    const text =
      `⏰ [NHẮC LỊCH ${job.shortCode}]\n\n${job.messageText}` +
      (job.scheduleType !== "once" ? `\n\n(${job.scheduleLabel})` : "");
    await sendTextToExternalChat(ch, job.threadId, text);
    appendBotLog({
      channelId: ch.id,
      direction: "out",
      externalChatId: job.threadId,
      senderName: `${ch.name} (Lịch ${job.shortCode})`,
      preview: text,
    });
  });

  rt.booted = true;
}

/* ===========================
 * Zalo OA Webhook Handler
 * =========================== */

export async function handleZaloOaWebhookEvent(
  payload: Record<string, unknown>,
  queryChannelId?: string | null
): Promise<{ accepted: boolean; reason?: string; channelId?: string }> {
  const db = getDb();
  const eventName = String(payload.event_name || "");
  if (eventName !== "user_send_text") {
    return { accepted: true, reason: `Bỏ qua sự kiện ${eventName || "unknown"}` };
  }

  const oaId = String(payload.oa_id || (payload.recipient as { id?: string } | undefined)?.id || "").trim();
  const senderId = String((payload.sender as { id?: string } | undefined)?.id || "").trim();
  const text = String((payload.message as { text?: string } | undefined)?.text || "").trim();

  if (!senderId || !text) {
    return { accepted: false, reason: "Thiếu sender.id hoặc message.text" };
  }

  // Match the right Zalo OA channel by ?channelId=... or by oaId or first enabled zalo_oa
  let target: RawBotChannelRow | undefined;
  if (queryChannelId) {
    target = getRawChannel(queryChannelId) || undefined;
  }
  if (!target) {
    const oaChannels = db
      .prepare(`SELECT * FROM bot_channels WHERE platform = 'zalo_oa' AND enabled = 1`)
      .all() as unknown as RawBotChannelRow[];
    if (oaId) {
      target = oaChannels.find((c) => {
        const ex = parseExtraConfig(c.extra_config_json);
        return ex.oaId === oaId;
      });
    }
    if (!target) target = oaChannels[0];
  }

  if (!target) {
    return { accepted: false, reason: "Chưa có kênh Zalo OA nào đang bật trên Potato OS." };
  }

  // Process asynchronously so Zalo Webhook gets HTTP 200 within < 2 seconds
  void handleIncomingBotMessage({
    channelId: target.id,
    externalChatId: senderId,
    senderName: `Khách Zalo ${senderId.slice(-6)}`,
    text,
    sendReplyExternally: true,
  }).catch(() => undefined);

  return { accepted: true, channelId: target.id };
}
