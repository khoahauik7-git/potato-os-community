import crypto from "node:crypto";
import {
  Zalo,
  LoginQRCallbackEventType,
  ThreadType,
  Reactions,
  type API,
  type Credentials,
  type LoginQRCallbackEvent,
  type Message,
  type Reaction,
  type Undo,
} from "zca-js";
import { getDb, getSetting, getUserById, type UserRecord } from "./db";
import { runAssistantTurn } from "./ai";
import { DEFAULT_MODELS } from "./constants";
import { classifyBotMessage } from "./bot-router";
import { listProjects } from "./projects";

export type ZaloReplyMode = "observe" | "mention" | "auto";

export interface ZaloPersonalAccountRecord {
  id: string;
  name: string;
  ownId: string;
  displayName: string;
  avatarUrl: string;
  enabled: boolean;
  status: "disconnected" | "connecting" | "connected" | "error";
  connectedLive: boolean;
  lastError: string;
  lastConnectedAt: string | null;
  totalMessages: number;
  groupCount: number;
  monitoredCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ZaloPersonalThreadRecord {
  id: string;
  accountId: string;
  threadId: string;
  threadType: 0 | 1; // 0 = User, 1 = Group
  title: string;
  aliasName: string;
  avatarUrl: string;
  memberCount: number;
  monitored: boolean;
  replyMode: ZaloReplyMode;
  projectId: string;
  lastOwnerMsgAt: string | null;
  lastMessagePreview: string;
  lastMessageAt: string | null;
  messageCount: number;
}

export interface ZaloMediaInfo {
  kind: "image" | "video" | "file" | "voice" | "sticker";
  url: string;
  thumb?: string;
  fileName?: string;
  fileSize?: number;
  duration?: number;
  stickerId?: number;
  caption?: string;
}

export interface ZaloMessageReaction {
  key: string;
  icon: string;
  emoji: string;
  userId: string;
  userName?: string;
  userAvatar?: string;
}

export interface ZaloPersonalMessageRecord {
  id: string;
  accountId: string;
  threadId: string;
  threadType: 0 | 1;
  msgId: string;
  cliMsgId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  isSelf: boolean;
  content: string;
  msgType: string;
  media: ZaloMediaInfo | null;
  reactions: ZaloMessageReaction[];
  isRecalled: boolean;
  createdAt: string;
}

export interface ZaloLiveEvent {
  type: "message" | "reaction" | "undo" | "thread" | "status";
  accountId: string;
  threadId?: string;
  ts: number;
}

export interface ZaloQrSessionState {
  sessionId: string;
  accountName: string;
  status:
    | "starting"
    | "qr_ready"
    | "scanned"
    | "connected"
    | "expired"
    | "declined"
    | "error";
  qrDataUrl: string;
  scannedName: string;
  scannedAvatar: string;
  accountId: string | null;
  error: string;
  createdAt: number;
  abort?: () => void;
}

interface RawAccountRow {
  id: string;
  name: string;
  own_id: string;
  display_name: string;
  avatar_url: string;
  credentials_json: string;
  enabled: number;
  status: string;
  last_error: string;
  last_connected_at: string | null;
  total_messages: number;
  created_at: string;
  updated_at: string;
}

interface RawThreadRow {
  id: string;
  account_id: string;
  thread_id: string;
  thread_type: number;
  title: string;
  alias_name?: string;
  avatar_url: string;
  member_count: number;
  monitored: number;
  reply_mode: string;
  project_id: string;
  last_owner_msg_at: string | null;
  last_message_preview: string;
  last_message_at: string | null;
  message_count: number;
  updated_at: string;
}

interface LiveAccountHandle {
  accountId: string;
  api: API;
  ownId: string;
  displayName: string;
  connected: boolean;
  startedAt: number;
}

interface ZaloPersonalRuntime {
  liveAccounts: Map<string, LiveAccountHandle>;
  connecting: Set<string>;
  qrSessions: Map<string, ZaloQrSessionState>;
  eventListeners: Set<(ev: ZaloLiveEvent) => void>;
  userAvatarCache: Map<string, string>;
  userNameCache: Map<string, string>;
  avatarLookupTried: Set<string>;
  booted: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __potatoZaloPersonalRuntime: ZaloPersonalRuntime | undefined;
}

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function getRuntime(): ZaloPersonalRuntime {
  if (!globalThis.__potatoZaloPersonalRuntime) {
    globalThis.__potatoZaloPersonalRuntime = {
      liveAccounts: new Map(),
      connecting: new Set(),
      qrSessions: new Map(),
      eventListeners: new Set(),
      userAvatarCache: new Map(),
      userNameCache: new Map(),
      avatarLookupTried: new Set(),
      booted: false,
    };
  }
  const rt = globalThis.__potatoZaloPersonalRuntime;
  if (!rt.eventListeners) rt.eventListeners = new Set();
  if (!rt.userAvatarCache) rt.userAvatarCache = new Map();
  if (!rt.userNameCache) rt.userNameCache = new Map();
  if (!rt.avatarLookupTried) rt.avatarLookupTried = new Set();
  return rt;
}

export function subscribeZaloLiveEvents(
  listener: (ev: ZaloLiveEvent) => void
): () => void {
  const rt = getRuntime();
  rt.eventListeners.add(listener);
  return () => {
    rt.eventListeners.delete(listener);
  };
}

function emitZaloLiveEvent(ev: Omit<ZaloLiveEvent, "ts">): void {
  const rt = getRuntime();
  if (!rt.eventListeners || rt.eventListeners.size === 0) return;
  const payload: ZaloLiveEvent = { ...ev, ts: Date.now() };
  for (const fn of rt.eventListeners) {
    try {
      fn(payload);
    } catch {
      // ignore subscriber error
    }
  }
}

function prefetchMissingZaloAvatars(
  accountId: string,
  threadId: string,
  userIds: string[]
): void {
  const rt = getRuntime();
  const live = rt.liveAccounts.get(accountId);
  if (!live || !live.connected) return;

  const toFetch = userIds.filter(
    (uid) =>
      uid &&
      uid !== "0" &&
      !rt.userAvatarCache.has(uid) &&
      !rt.avatarLookupTried.has(uid)
  );
  if (toFetch.length === 0) return;

  const batch = toFetch.slice(0, 30);
  for (const uid of batch) rt.avatarLookupTried.add(uid);

  void live.api
    .getUserInfo(batch)
    .then((info) => {
      const changed = (info?.changed_profiles || {}) as Record<
        string,
        { avatar?: string; zaloName?: string; displayName?: string }
      >;
      let updated = 0;
      const db = getDb();
      for (const [k, v] of Object.entries(changed)) {
        const cleanId = k.split("_")[0];
        const avt = String(v?.avatar || "").trim();
        const uname = String(v?.displayName || v?.zaloName || "").trim();
        if (cleanId && uname) {
          rt.userNameCache.set(cleanId, uname);
          updated++;
        }
        if (cleanId && avt) {
          rt.userAvatarCache.set(cleanId, avt);
          updated++;
          try {
            db.prepare(
              `UPDATE zalo_personal_threads
               SET avatar_url = ?
               WHERE account_id = ? AND thread_id = ? AND (avatar_url = '' OR avatar_url IS NULL)`
            ).run(avt, accountId, cleanId);
          } catch {
            // ignore
          }
        }
      }
      if (updated > 0) {
        emitZaloLiveEvent({ type: "message", accountId, threadId });
      }
    })
    .catch(() => {
      // ignore lookup errors
    });
}

function getOwnerUser(): UserRecord {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY created_at ASC LIMIT 1`
    )
    .get() as { id: string } | undefined;
  if (row) {
    const u = getUserById(row.id);
    if (u) return u;
  }
  const anyRow = db
    .prepare(`SELECT id FROM users WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1`)
    .get() as { id: string } | undefined;
  if (anyRow) {
    const u = getUserById(anyRow.id);
    if (u) return u;
  }
  throw new Error("Không tìm thấy tài khoản quản trị Potato OS.");
}

function toAccountRecord(row: RawAccountRow): ZaloPersonalAccountRecord {
  const db = getDb();
  const rt = getRuntime();
  const live = rt.liveAccounts.get(row.id);
  const stats = db
    .prepare(
      `SELECT
         SUM(CASE WHEN thread_type = 1 THEN 1 ELSE 0 END) as groups,
         SUM(CASE WHEN monitored = 1 THEN 1 ELSE 0 END) as monitored
       FROM zalo_personal_threads
       WHERE account_id = ?`
    )
    .get(row.id) as { groups?: number; monitored?: number } | undefined;

  const connectedLive = Boolean(live?.connected && row.enabled === 1);
  const status: ZaloPersonalAccountRecord["status"] = connectedLive
    ? "connected"
    : rt.connecting.has(row.id)
    ? "connecting"
    : row.status === "error"
    ? "error"
    : "disconnected";

  return {
    id: row.id,
    name: row.name,
    ownId: row.own_id || "",
    displayName: row.display_name || row.name,
    avatarUrl: row.avatar_url || "",
    enabled: row.enabled === 1,
    status,
    connectedLive,
    lastError: row.last_error || "",
    lastConnectedAt: row.last_connected_at || null,
    totalMessages: row.total_messages || 0,
    groupCount: Number(stats?.groups || 0),
    monitoredCount: Number(stats?.monitored || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toThreadRecord(row: RawThreadRow): ZaloPersonalThreadRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    threadId: row.thread_id,
    threadType: row.thread_type === 1 ? 1 : 0,
    title: row.title || (row.thread_type === 1 ? `Nhóm ${row.thread_id.slice(-6)}` : `Zalo ${row.thread_id.slice(-6)}`),
    aliasName: (row.alias_name || "").trim(),
    avatarUrl: row.avatar_url || "",
    memberCount: row.member_count || 0,
    monitored: row.monitored === 1,
    replyMode:
      row.reply_mode === "mention" || row.reply_mode === "auto"
        ? row.reply_mode
        : "observe",
    projectId: row.project_id || "auto",
    lastOwnerMsgAt: row.last_owner_msg_at || null,
    lastMessagePreview: row.last_message_preview || "",
    lastMessageAt: row.last_message_at || null,
    messageCount: row.message_count || 0,
  };
}

export function listZaloPersonalAccounts(): ZaloPersonalAccountRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM zalo_personal_accounts ORDER BY created_at DESC`)
    .all() as unknown as RawAccountRow[];
  return rows.map(toAccountRecord);
}

export function listZaloPersonalThreads(params?: {
  accountId?: string;
  onlyGroups?: boolean;
  onlyMonitored?: boolean;
  limit?: number;
}): ZaloPersonalThreadRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const args: Array<string | number> = [];

  if (params?.accountId) {
    clauses.push("account_id = ?");
    args.push(params.accountId);
  }
  if (params?.onlyGroups) {
    clauses.push("thread_type = 1");
  }
  if (params?.onlyMonitored) {
    clauses.push("monitored = 1");
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const lim = Math.min(2000, Math.max(1, params?.limit ?? 1500));
  args.push(lim);

  const rows = db
    .prepare(
      `SELECT * FROM zalo_personal_threads ${where}
       ORDER BY
         monitored DESC,
         CASE WHEN last_message_at IS NOT NULL AND last_message_at != '' THEN 0 ELSE 1 END,
         last_message_at DESC,
         thread_type DESC,
         title ASC
       LIMIT ?`
    )
    .all(...args) as unknown as RawThreadRow[];

  return rows.map(toThreadRecord);
}

const ZALO_REACTION_MAP: Record<
  string,
  { icon: Reactions; emoji: string; label: string }
> = {
  heart: { icon: Reactions.HEART, emoji: "❤️", label: "Tim" },
  like: { icon: Reactions.LIKE, emoji: "👍", label: "Thích" },
  haha: { icon: Reactions.HAHA, emoji: "😂", label: "Haha" },
  wow: { icon: Reactions.WOW, emoji: "😮", label: "Wow" },
  cry: { icon: Reactions.CRY, emoji: "😢", label: "Buồn" },
  angry: { icon: Reactions.ANGRY, emoji: "😠", label: "Phẫn nộ" },
  none: { icon: Reactions.NONE, emoji: "", label: "Bỏ" },
};

const ICON_TO_REACTION: Record<string, { key: string; emoji: string }> = {
  [Reactions.HEART]: { key: "heart", emoji: "❤️" },
  [Reactions.LOVE]: { key: "heart", emoji: "😍" },
  [Reactions.LOVE_YOU]: { key: "heart", emoji: "❤️" },
  [Reactions.LIKE]: { key: "like", emoji: "👍" },
  [Reactions.OK]: { key: "like", emoji: "👌" },
  [Reactions.HAHA]: { key: "haha", emoji: "😂" },
  [Reactions.BIG_LAUGH]: { key: "haha", emoji: "😆" },
  [Reactions.TEARS_OF_JOY]: { key: "haha", emoji: "😂" },
  [Reactions.WOW]: { key: "wow", emoji: "😮" },
  [Reactions.SURPRISE]: { key: "wow", emoji: "😮" },
  [Reactions.CRY]: { key: "cry", emoji: "😢" },
  [Reactions.SAD]: { key: "cry", emoji: "😔" },
  [Reactions.VERY_SAD]: { key: "cry", emoji: "😭" },
  [Reactions.ANGRY]: { key: "angry", emoji: "😠" },
  [Reactions.ANGRY_FACE]: { key: "angry", emoji: "😡" },
  [Reactions.ROSE]: { key: "rose", emoji: "🌹" },
  [Reactions.HANDCLAP]: { key: "clap", emoji: "👏" },
  [Reactions.BEER]: { key: "beer", emoji: "🍻" },
  [Reactions.THANKS]: { key: "thanks", emoji: "🙏" },
};

const stickerUrlCache = new Map<number, string>();

function inferMediaFromLegacyContent(
  content: string,
  msgType: string
): ZaloMediaInfo | null {
  const txt = (content || "").trim();
  if (!txt) return null;

  const mdImg = txt.match(
    /^!\[([\s\S]*?)\]\((https?:\/\/[^)\s]+)\)(?:\n([\s\S]*))?$/
  );
  if (mdImg) {
    const [, alt, url, cap] = mdImg;
    return {
      kind: "image",
      url,
      fileName: alt && alt !== "Hình ảnh" ? alt.slice(0, 120) : undefined,
      caption: (cap || "").trim() || undefined,
    };
  }

  const attachMatch = txt.match(
    /^\[Đính kèm\]\s*(?:(.+?)\s+—\s+)?(https?:\/\/[^\s<>]+)(?:\s*([\s\S]*))?$/i
  );
  if (attachMatch) {
    const label = (attachMatch[1] || "").trim();
    const url = (attachMatch[2] || "").trim();
    const lowerUrl = url.toLowerCase();
    const lowerType = (msgType || "").toLowerCase();
    if (
      lowerType.includes("photo") ||
      lowerType.includes("img") ||
      /\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(lowerUrl) ||
      /photo-[a-z0-9-]+\.(?:zdn|zadn)\.vn/i.test(lowerUrl)
    ) {
      return {
        kind: "image",
        url,
        fileName: label || undefined,
        caption: label && !/\.(?:png|jpe?g|webp|gif)$/i.test(label) ? label : undefined,
      };
    }
    if (
      lowerType.includes("video") ||
      /\.(?:mp4|mov|webm|m4v)(?:\?|$)/i.test(lowerUrl)
    ) {
      return {
        kind: "video",
        url,
        fileName: label || "video.mp4",
      };
    }
    if (
      lowerType.includes("voice") ||
      /\.(?:m4a|aac|mp3|ogg|wav)(?:\?|$)/i.test(lowerUrl)
    ) {
      return {
        kind: "voice",
        url,
        fileName: label || "voice.m4a",
      };
    }
    const urlName = url.split("/").pop()?.split("?")[0] || "tai-lieu";
    return {
      kind: "file",
      url,
      fileName: label || decodeURIComponent(urlName),
    };
  }

  return null;
}

function parseReactionsJson(raw?: string | null): ZaloMessageReaction[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function listZaloPersonalMessages(params: {
  accountId: string;
  threadId: string;
  limit?: number;
}): ZaloPersonalMessageRecord[] {
  const db = getDb();
  const rt = getRuntime();
  const lim = Math.min(200, Math.max(1, params.limit ?? 60));
  const rows = db
    .prepare(
      `SELECT * FROM zalo_personal_messages
       WHERE account_id = ? AND thread_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(params.accountId, params.threadId, lim) as Array<{
    id: string;
    account_id: string;
    thread_id: string;
    thread_type: number;
    msg_id: string;
    cli_msg_id?: string;
    sender_id: string;
    sender_name: string;
    is_self: number;
    content: string;
    msg_type: string;
    media_json?: string;
    reactions_json?: string;
    is_recalled?: number;
    created_at: string;
  }>;

  // Resolve sender & reaction user names/avatars from account, threads, messages, and live cache
  const accRow = db
    .prepare(
      `SELECT own_id, display_name, name, avatar_url FROM zalo_personal_accounts WHERE id = ? LIMIT 1`
    )
    .get(params.accountId) as
    | { own_id?: string; display_name?: string; name?: string; avatar_url?: string }
    | undefined;
  const selfOwnId = String(accRow?.own_id || "").trim();
  const selfName = String(accRow?.display_name || accRow?.name || "Bạn").trim();
  const selfAvatar = String(accRow?.avatar_url || "").trim();

  const parsedReactionsByRow = new Map<string, ZaloMessageReaction[]>();
  const allUserIds = new Set<string>([params.threadId]);
  for (const r of rows) {
    const sid = String(r.sender_id || "").trim();
    if (sid && sid !== "0") allUserIds.add(sid);
    const rxList = parseReactionsJson(r.reactions_json);
    parsedReactionsByRow.set(r.id, rxList);
    for (const rx of rxList) {
      const uid = String(rx.userId || "").trim();
      if (uid && uid !== "0") allUserIds.add(uid);
    }
  }

  const lookupIds = Array.from(allUserIds);
  const avatarByUserId = new Map<string, string>();
  const nameByUserId = new Map<string, string>();
  if (selfOwnId) {
    if (selfAvatar) avatarByUserId.set(selfOwnId, selfAvatar);
    if (selfName) nameByUserId.set(selfOwnId, selfName);
  }

  if (lookupIds.length > 0) {
    const placeholders = lookupIds.map(() => "?").join(",");
    const thrRows = db
      .prepare(
        `SELECT thread_id, alias_name, title, avatar_url FROM zalo_personal_threads
         WHERE account_id = ? AND thread_id IN (${placeholders})`
      )
      .all(params.accountId, ...lookupIds) as Array<{
      thread_id: string;
      alias_name?: string;
      title?: string;
      avatar_url?: string;
    }>;
    for (const tr of thrRows) {
      if (tr.avatar_url) avatarByUserId.set(tr.thread_id, tr.avatar_url);
      const bestName = (tr.alias_name && tr.alias_name.trim()) || (tr.title && tr.title.trim()) || "";
      if (bestName) nameByUserId.set(tr.thread_id, bestName);
    }

    // Fallback: look up sender_name from past messages for group members who aren't in friends list
    const msgNameRows = db
      .prepare(
        `SELECT sender_id, MAX(sender_name) as sname FROM zalo_personal_messages
         WHERE account_id = ? AND sender_id IN (${placeholders}) AND sender_name != '' AND sender_name NOT LIKE 'Zalo %'
         GROUP BY sender_id`
      )
      .all(params.accountId, ...lookupIds) as Array<{
      sender_id: string;
      sname: string;
    }>;
    for (const mn of msgNameRows) {
      if (mn.sender_id && mn.sname && !nameByUserId.has(mn.sender_id)) {
        nameByUserId.set(mn.sender_id, mn.sname);
      }
    }
  }

  const missingProfileIds: string[] = [];

  const result = rows.reverse().map((r) => {
    let media: ZaloMediaInfo | null = null;
    if (r.media_json) {
      try {
        const parsed = JSON.parse(r.media_json) as ZaloMediaInfo;
        if (parsed && parsed.kind && parsed.url) {
          media = parsed;
        }
      } catch {
        // fallback below
      }
    }
    const isRecalled = r.is_recalled === 1;
    if (!media && !isRecalled) {
      media = inferMediaFromLegacyContent(r.content, r.msg_type);
    }
    const isSelf = r.is_self === 1;
    let senderAvatar = "";
    if (isSelf) {
      senderAvatar =
        selfAvatar ||
        rt.userAvatarCache.get(r.sender_id) ||
        avatarByUserId.get(r.sender_id) ||
        "";
    } else {
      senderAvatar =
        avatarByUserId.get(r.sender_id) ||
        rt.userAvatarCache.get(r.sender_id) ||
        (r.thread_type === 0 ? avatarByUserId.get(r.thread_id) || "" : "");
      if (!senderAvatar && r.sender_id && r.sender_id !== "0") {
        missingProfileIds.push(r.sender_id);
      }
    }

    const enrichedReactions: ZaloMessageReaction[] = isRecalled
      ? []
      : (parsedReactionsByRow.get(r.id) || []).map((rx) => {
          const uid = String(rx.userId || "").trim();
          const resolvedName =
            (rx.userName && rx.userName.trim()) ||
            nameByUserId.get(uid) ||
            rt.userNameCache.get(uid) ||
            (uid === selfOwnId ? selfName : "");
          const resolvedAvt =
            rx.userAvatar ||
            avatarByUserId.get(uid) ||
            rt.userAvatarCache.get(uid) ||
            "";
          if ((!resolvedName || !resolvedAvt) && uid && uid !== "0" && uid !== selfOwnId) {
            missingProfileIds.push(uid);
          }
          return {
            ...rx,
            userName: resolvedName || (uid ? `Người dùng ${uid.slice(-4)}` : "Thành viên"),
            userAvatar: resolvedAvt || undefined,
          };
        });

    return {
      id: r.id,
      accountId: r.account_id,
      threadId: r.thread_id,
      threadType: (r.thread_type === 1 ? 1 : 0) as 0 | 1,
      msgId: r.msg_id,
      cliMsgId: r.cli_msg_id || "",
      senderId: r.sender_id,
      senderName: r.sender_name,
      senderAvatar,
      isSelf,
      content: isRecalled ? "Tin nhắn đã được thu hồi" : r.content,
      msgType: r.msg_type,
      media: isRecalled ? null : media,
      reactions: enrichedReactions,
      isRecalled,
      createdAt: r.created_at,
    };
  });

  if (missingProfileIds.length > 0) {
    prefetchMissingZaloAvatars(
      params.accountId,
      params.threadId,
      Array.from(new Set(missingProfileIds))
    );
  }

  return result;
}

export function setAllZaloPersonalThreadsMonitored(
  accountId: string,
  monitored: boolean,
  threadType?: 0 | 1
): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res =
    threadType === 0 || threadType === 1
      ? db
          .prepare(
            `UPDATE zalo_personal_threads
             SET monitored = ?, updated_at = ?
             WHERE account_id = ? AND thread_type = ?`
          )
          .run(monitored ? 1 : 0, now, accountId, threadType)
      : db
          .prepare(
            `UPDATE zalo_personal_threads
             SET monitored = ?, updated_at = ?
             WHERE account_id = ?`
          )
          .run(monitored ? 1 : 0, now, accountId);
  return Number(res.changes || 0);
}

export function updateZaloPersonalThread(
  accountId: string,
  threadId: string,
  patch: {
    monitored?: boolean;
    replyMode?: ZaloReplyMode;
    projectId?: string;
    title?: string;
  }
): ZaloPersonalThreadRecord | null {
  const db = getDb();
  const id = `${accountId}:${threadId}`;
  const existing = db
    .prepare(`SELECT * FROM zalo_personal_threads WHERE id = ?`)
    .get(id) as unknown as RawThreadRow | undefined;
  if (!existing) return null;

  const nextMonitored =
    patch.monitored !== undefined ? (patch.monitored ? 1 : 0) : existing.monitored;
  const nextReplyMode: ZaloReplyMode =
    patch.replyMode === "observe" ||
    patch.replyMode === "mention" ||
    patch.replyMode === "auto"
      ? patch.replyMode
      : existing.reply_mode === "mention" || existing.reply_mode === "auto"
      ? existing.reply_mode
      : "observe";
  const nextProjectId =
    patch.projectId !== undefined
      ? patch.projectId.trim() || "auto"
      : existing.project_id;
  const nextTitle =
    patch.title !== undefined && patch.title.trim()
      ? patch.title.trim()
      : existing.title;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE zalo_personal_threads
     SET monitored = ?, reply_mode = ?, project_id = ?, title = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextMonitored, nextReplyMode, nextProjectId, nextTitle, now, id);

  const updated = db
    .prepare(`SELECT * FROM zalo_personal_threads WHERE id = ?`)
    .get(id) as unknown as RawThreadRow | undefined;
  return updated ? toThreadRecord(updated) : null;
}

/* ===========================
 * QR Login Flow
 * =========================== */

export function getZaloPersonalQrSession(
  sessionId: string
): Omit<ZaloQrSessionState, "abort"> | null {
  const rt = getRuntime();
  const s = rt.qrSessions.get(sessionId);
  if (!s) return null;
  const { abort: _omit, ...pub } = s;
  void _omit;
  return pub;
}

export function cancelZaloPersonalQrSession(sessionId: string): void {
  const rt = getRuntime();
  const s = rt.qrSessions.get(sessionId);
  if (s) {
    try {
      s.abort?.();
    } catch {
      // ignore
    }
    rt.qrSessions.delete(sessionId);
  }
}

export function startZaloPersonalQrLogin(accountName?: string): {
  sessionId: string;
} {
  const rt = getRuntime();
  // Clean up old expired sessions (> 10 min)
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [sid, st] of rt.qrSessions.entries()) {
    if (st.createdAt < cutoff) rt.qrSessions.delete(sid);
  }

  const sessionId = `zqr-${crypto.randomBytes(6).toString("hex")}`;
  const state: ZaloQrSessionState = {
    sessionId,
    accountName: (accountName || "").trim() || "Zalo Cá Nhân",
    status: "starting",
    qrDataUrl: "",
    scannedName: "",
    scannedAvatar: "",
    accountId: null,
    error: "",
    createdAt: Date.now(),
  };
  rt.qrSessions.set(sessionId, state);

  let capturedCreds: Credentials | null = null;
  const zalo = new Zalo({
    selfListen: true,
    checkUpdate: false,
    logging: false,
  });

  void zalo
    .loginQR(
      { userAgent: DEFAULT_UA, language: "vi" },
      (event: LoginQRCallbackEvent) => {
        if (event.type === LoginQRCallbackEventType.QRCodeGenerated) {
          const img = event.data?.image || "";
          state.qrDataUrl = img.startsWith("data:")
            ? img
            : `data:image/png;base64,${img}`;
          state.status = "qr_ready";
          state.abort = () => {
            try {
              event.actions?.abort?.();
            } catch {
              // ignore
            }
          };
        } else if (event.type === LoginQRCallbackEventType.QRCodeScanned) {
          state.status = "scanned";
          state.scannedName = event.data?.display_name || "";
          state.scannedAvatar = event.data?.avatar || "";
        } else if (event.type === LoginQRCallbackEventType.QRCodeExpired) {
          state.status = "expired";
          state.error = "Mã QR đã hết hạn (sau ~2 phút). Anh bấm Tạo lại mã QR nhé!";
        } else if (event.type === LoginQRCallbackEventType.QRCodeDeclined) {
          state.status = "declined";
          state.error = "Đã từ chối đăng nhập trên điện thoại.";
        } else if (event.type === LoginQRCallbackEventType.GotLoginInfo) {
          capturedCreds = {
            cookie: event.data.cookie,
            imei: event.data.imei,
            userAgent: event.data.userAgent || DEFAULT_UA,
            language: "vi",
          };
        }
      }
    )
    .then(async (api: API) => {
      const ownId = String(api.getOwnId() || "");
      let displayName = state.scannedName || state.accountName;
      let avatarUrl = state.scannedAvatar || "";

      try {
        const info = (await api.fetchAccountInfo()) as unknown as {
          profile?: { displayName?: string; zaloName?: string; avatar?: string };
          displayName?: string;
          zaloName?: string;
          avatar?: string;
        };
        const prof = info?.profile || info;
        if (prof?.displayName || prof?.zaloName) {
          displayName = prof.displayName || prof.zaloName || displayName;
        }
        if (prof?.avatar) avatarUrl = prof.avatar;
      } catch {
        // fallback to scannedName
      }

      const db = getDb();
      const now = new Date().toISOString();
      const credsJson = capturedCreds ? JSON.stringify(capturedCreds) : "";

      // Reuse existing account row if same Zalo own_id logs in again
      const existingByOwnId = ownId
        ? (db
            .prepare(`SELECT id FROM zalo_personal_accounts WHERE own_id = ? LIMIT 1`)
            .get(ownId) as { id: string } | undefined)
        : undefined;

      const accountId =
        existingByOwnId?.id || `zp-${crypto.randomBytes(5).toString("hex")}`;

      if (existingByOwnId) {
        db.prepare(
          `UPDATE zalo_personal_accounts
           SET name = ?, display_name = ?, avatar_url = ?, credentials_json = ?, enabled = 1,
               status = 'connected', last_error = '', last_connected_at = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          state.accountName === "Zalo Cá Nhân" ? displayName : state.accountName,
          displayName,
          avatarUrl,
          credsJson,
          now,
          now,
          accountId
        );
      } else {
        db.prepare(
          `INSERT INTO zalo_personal_accounts
            (id, name, own_id, display_name, avatar_url, credentials_json, enabled, status, last_error, last_connected_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, 'connected', '', ?, ?, ?)`
        ).run(
          accountId,
          state.accountName === "Zalo Cá Nhân" ? displayName : state.accountName,
          ownId,
          displayName,
          avatarUrl,
          credsJson,
          now,
          now,
          now
        );
      }

      state.accountId = accountId;
      state.status = "connected";
      state.error = "";

      attachLiveApi(accountId, api, ownId, displayName);
      // Pull groups & friends in background immediately after QR login
      void syncZaloPersonalThreads(accountId).catch(() => undefined);
    })
    .catch((err: unknown) => {
      if (state.status === "expired" || state.status === "declined") return;
      state.status = "error";
      state.error =
        err instanceof Error
          ? err.message
          : "Không thể đăng nhập Zalo QR. Anh thử tạo lại mã QR nhé.";
    });

  return { sessionId };
}

/* ===========================
 * Live Listener, Sync & Safe Auto-Reply
 * =========================== */

async function resolveStickerUrl(
  api: API | undefined,
  stickerId: number
): Promise<string> {
  if (!stickerId || !Number.isFinite(stickerId)) return "";
  const cached = stickerUrlCache.get(stickerId);
  if (cached !== undefined) return cached;
  if (!api) return "";
  try {
    const details = await api.getStickersDetail(stickerId);
    const first = Array.isArray(details) ? details[0] : undefined;
    const url = String(
      first?.stickerWebpUrl || first?.stickerUrl || first?.stickerSpriteUrl || ""
    ).trim();
    if (url) stickerUrlCache.set(stickerId, url);
    return url;
  } catch {
    return "";
  }
}

async function extractZaloMessagePayload(
  msg: Message,
  api?: API
): Promise<{ text: string; msgType: string; media: ZaloMediaInfo | null }> {
  const data = msg.data;
  const rawContent = data.content;
  const msgType = String(data.msgType || "text");
  const lowerType = msgType.toLowerCase();

  if (typeof rawContent === "string") {
    const trimmed = rawContent.trim();
    return { text: trimmed, msgType, media: null };
  }

  if (rawContent && typeof rawContent === "object") {
    const obj = rawContent as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    const desc = typeof obj.description === "string" ? obj.description.trim() : "";
    const href = typeof obj.href === "string" ? obj.href.trim() : "";
    const thumb = typeof obj.thumb === "string" ? obj.thumb.trim() : "";

    let parsedParams: Record<string, unknown> = {};
    if (typeof obj.params === "string" && obj.params.trim().startsWith("{")) {
      try {
        parsedParams = JSON.parse(obj.params) as Record<string, unknown>;
      } catch {
        // ignore
      }
    } else if (obj.params && typeof obj.params === "object") {
      parsedParams = obj.params as Record<string, unknown>;
    }

    // 1. Sticker
    const stickerId = Number(
      obj.id ?? parsedParams.id ?? parsedParams.stickerId ?? 0
    );
    if (lowerType.includes("sticker") || (stickerId > 0 && obj.catId !== undefined)) {
      const stickerUrl = await resolveStickerUrl(api, stickerId);
      if (stickerUrl) {
        return {
          text: "[Sticker]",
          msgType: "sticker",
          media: {
            kind: "sticker",
            url: stickerUrl,
            stickerId,
          },
        };
      }
      return { text: "[Sticker]", msgType: "sticker", media: null };
    }

    const fileSize = Number(
      parsedParams.fileSize ?? parsedParams.size ?? obj.fileSize ?? 0
    );
    const duration = Number(
      parsedParams.duration ?? parsedParams.videoDuration ?? 0
    );
    const hdUrl =
      typeof parsedParams.hdUrl === "string"
        ? parsedParams.hdUrl.trim()
        : typeof parsedParams.videoUrl === "string"
        ? parsedParams.videoUrl.trim()
        : "";
    const mediaUrl = hdUrl || href || thumb;
    const lowerUrl = mediaUrl.toLowerCase();

    // 2. Video
    if (
      (lowerType.includes("video") ||
        /\.(?:mp4|mov|webm|m4v)(?:\?|$)/i.test(lowerUrl)) &&
      mediaUrl
    ) {
      const caption = [title, desc].filter(Boolean).join(" — ");
      return {
        text: caption ? `[Video] ${caption}` : "[Video]",
        msgType: "video",
        media: {
          kind: "video",
          url: mediaUrl,
          thumb: thumb || undefined,
          fileName: title || "zalo-video.mp4",
          fileSize: fileSize > 0 ? fileSize : undefined,
          duration: duration > 0 ? duration : undefined,
          caption: caption || undefined,
        },
      };
    }

    // 3. Voice / Audio
    if (
      (lowerType.includes("voice") ||
        /\.(?:m4a|aac|mp3|ogg|wav)(?:\?|$)/i.test(lowerUrl)) &&
      mediaUrl
    ) {
      return {
        text: "[Tin nhắn thoại]",
        msgType: "voice",
        media: {
          kind: "voice",
          url: mediaUrl,
          fileName: title || "tin-nhan-thoai.m4a",
          duration: duration > 0 ? duration : undefined,
        },
      };
    }

    // 4. Photo / Image / GIF
    if (
      (lowerType.includes("photo") ||
        lowerType.includes("img") ||
        lowerType.includes("gif") ||
        /\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(lowerUrl) ||
        /photo-[a-z0-9-]+\.zdn\.vn/i.test(lowerUrl)) &&
      (href || thumb)
    ) {
      const imgUrl = href || thumb;
      const caption = [title, desc].filter(Boolean).join(" — ");
      return {
        text: caption ? `![${caption}](${imgUrl})\n${caption}` : `![Hình ảnh](${imgUrl})`,
        msgType: "image",
        media: {
          kind: "image",
          url: imgUrl,
          thumb: thumb || undefined,
          fileName:
            typeof parsedParams.fileName === "string"
              ? parsedParams.fileName
              : undefined,
          fileSize: fileSize > 0 ? fileSize : undefined,
          caption: caption || undefined,
        },
      };
    }

    // 5. File attachment (PDF, Word, Excel, ZIP, etc.)
    if (
      (lowerType.includes("file") ||
        lowerType.includes("share.file") ||
        /\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|7z|csv|txt|json)(?:\?|$)/i.test(
          `${title} ${href}`
        )) &&
      href
    ) {
      const urlName = href.split("/").pop()?.split("?")[0] || "tep-dinh-kem";
      const fileName =
        title ||
        (typeof parsedParams.fileName === "string" ? parsedParams.fileName : "") ||
        decodeURIComponent(urlName);
      return {
        text: `[Tệp: ${fileName}] ${href}`,
        msgType: "file",
        media: {
          kind: "file",
          url: href,
          fileName,
          fileSize: fileSize > 0 ? fileSize : undefined,
          caption: desc || undefined,
        },
      };
    }

    // 6. Link / Generic attachment
    const combined = [title, desc, href].filter(Boolean).join(" — ");
    if (combined) {
      return { text: `[Đính kèm] ${combined}`, msgType, media: null };
    }
  }

  if (lowerType.includes("sticker")) {
    return { text: "[Sticker]", msgType: "sticker", media: null };
  }
  if (lowerType.includes("photo") || lowerType.includes("img")) {
    return { text: "[Hình ảnh]", msgType: "image", media: null };
  }
  if (lowerType.includes("voice")) {
    return { text: "[Tin nhắn thoại]", msgType: "voice", media: null };
  }
  if (lowerType.includes("video")) {
    return { text: "[Video]", msgType: "video", media: null };
  }
  return { text: "", msgType, media: null };
}

function upsertThreadFromMessage(params: {
  accountId: string;
  threadId: string;
  threadType: 0 | 1;
  fallbackTitle: string;
  preview: string;
  isSelf: boolean;
  msgIso: string;
}): RawThreadRow {
  const db = getDb();
  const id = `${params.accountId}:${params.threadId}`;
  const existing = db
    .prepare(`SELECT * FROM zalo_personal_threads WHERE id = ?`)
    .get(id) as unknown as RawThreadRow | undefined;
  const now = new Date().toISOString();

  if (existing) {
    db.prepare(
      `UPDATE zalo_personal_threads
       SET last_message_preview = ?,
           last_message_at = ?,
           message_count = message_count + 1,
           last_owner_msg_at = CASE WHEN ? = 1 THEN ? ELSE last_owner_msg_at END,
           updated_at = ?
       WHERE id = ?`
    ).run(
      params.preview.slice(0, 220),
      params.msgIso,
      params.isSelf ? 1 : 0,
      params.msgIso,
      now,
      id
    );
  } else {
    db.prepare(
      `INSERT INTO zalo_personal_threads
        (id, account_id, thread_id, thread_type, title, avatar_url, member_count, monitored, reply_mode, project_id, last_owner_msg_at, last_message_preview, last_message_at, message_count, updated_at)
       VALUES (?, ?, ?, ?, ?, '', 0, 0, 'observe', 'auto', ?, ?, ?, 1, ?)`
    ).run(
      id,
      params.accountId,
      params.threadId,
      params.threadType,
      params.fallbackTitle,
      params.isSelf ? params.msgIso : null,
      params.preview.slice(0, 220),
      params.msgIso,
      now
    );
  }

  return db
    .prepare(`SELECT * FROM zalo_personal_threads WHERE id = ?`)
    .get(id) as unknown as RawThreadRow;
}

async function processZaloPersonalIncoming(
  handle: LiveAccountHandle,
  msg: Message,
  isOldHistory: boolean
): Promise<void> {
  const { text, msgType, media } = await extractZaloMessagePayload(msg, handle.api);
  if (!text) return;

  const threadId = String(msg.threadId || "").trim();
  if (!threadId) return;
  const threadType: 0 | 1 = msg.type === ThreadType.Group ? 1 : 0;
  const msgId = String(msg.data.msgId || msg.data.cliMsgId || "");
  const cliMsgId = String(msg.data.cliMsgId || "");
  const senderId = String(msg.data.uidFrom || "");
  const senderName =
    String(msg.data.dName || "").trim() ||
    (msg.isSelf ? handle.displayName : `Zalo ${senderId.slice(-5)}`);
  const tsNum = Number(msg.data.ts || Date.now());
  const msgIso = Number.isFinite(tsNum) && tsNum > 1_000_000_000
    ? new Date(tsNum < 10_000_000_000 ? tsNum * 1000 : tsNum).toISOString()
    : new Date().toISOString();
  const mediaJson = media ? JSON.stringify(media) : "";

  const db = getDb();
  // Deduplicate by msg_id (and enrich cli_msg_id / media_json if missing!)
  if (msgId) {
    const dup = db
      .prepare(
        `SELECT id, cli_msg_id, media_json FROM zalo_personal_messages WHERE account_id = ? AND msg_id = ? LIMIT 1`
      )
      .get(handle.accountId, msgId) as
      | { id: string; cli_msg_id?: string; media_json?: string }
      | undefined;
    if (dup) {
      if ((cliMsgId && !dup.cli_msg_id) || (mediaJson && !dup.media_json)) {
        db.prepare(
          `UPDATE zalo_personal_messages
           SET cli_msg_id = CASE WHEN cli_msg_id = '' THEN ? ELSE cli_msg_id END,
               media_json = CASE WHEN media_json = '' THEN ? ELSE media_json END
           WHERE id = ?`
        ).run(cliMsgId, mediaJson, dup.id);
      }
      return;
    }
  }
  if (msg.isSelf) {
    const cutoffIso = new Date(Date.now() - 20_000).toISOString();
    const recentSelf = db
      .prepare(
        `SELECT id FROM zalo_personal_messages
         WHERE account_id = ? AND thread_id = ? AND is_self = 1
           AND (content = ? OR (msg_id = '' AND media_json = '' AND created_at >= ?))
           AND created_at >= ?
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .get(
        handle.accountId,
        threadId,
        text.slice(0, 4000),
        cutoffIso,
        cutoffIso
      ) as { id: string } | undefined;
    if (recentSelf) {
      db.prepare(
        `UPDATE zalo_personal_messages
         SET msg_id = CASE WHEN ? != '' THEN ? ELSE msg_id END,
             cli_msg_id = CASE WHEN ? != '' THEN ? ELSE cli_msg_id END,
             media_json = CASE WHEN ? != '' THEN ? ELSE media_json END,
             content = CASE WHEN ? != '' THEN ? ELSE content END
         WHERE id = ?`
      ).run(
        msgId,
        msgId,
        cliMsgId,
        cliMsgId,
        mediaJson,
        mediaJson,
        media ? text.slice(0, 4000) : "",
        text.slice(0, 4000),
        recentSelf.id
      );
      return;
    }
  }

  const fallbackTitle =
    threadType === 1
      ? `Nhóm ${threadId.slice(-6)}`
      : msg.isSelf
      ? `Zalo ${threadId.slice(-6)}`
      : senderName;

  const previewClean =
    media?.kind === "image"
      ? "[Hình ảnh]"
      : media?.kind === "video"
      ? "[Video]"
      : media?.kind === "file"
      ? `[Tệp] ${media.fileName || ""}`
      : media?.kind === "voice"
      ? "[Tin nhắn thoại]"
      : media?.kind === "sticker"
      ? "[Sticker]"
      : text.startsWith("![")
      ? "[Hình ảnh]"
      : text;
  const threadRow = upsertThreadFromMessage({
    accountId: handle.accountId,
    threadId,
    threadType,
    fallbackTitle,
    preview: `${senderName}: ${previewClean}`,
    isSelf: msg.isSelf,
    msgIso,
  });

  // Store messages for ALL threads so the built-in Zalo Chat UI displays live conversations
  // immediately (monitored = 1 still strictly gates AI summaries, Bot /nhom & auto-reply!)
  const rowId = `zpm-${crypto.randomBytes(6).toString("hex")}`;
  db.prepare(
    `INSERT INTO zalo_personal_messages
      (id, account_id, thread_id, thread_type, msg_id, cli_msg_id, sender_id, sender_name, is_self, content, msg_type, media_json, reactions_json, is_recalled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, ?)`
  ).run(
    rowId,
    handle.accountId,
    threadId,
    threadType,
    msgId,
    cliMsgId,
    senderId,
    senderName,
    msg.isSelf ? 1 : 0,
    text.slice(0, 4000),
    msgType,
    mediaJson,
    msgIso
  );

  db.prepare(
    `UPDATE zalo_personal_accounts SET total_messages = total_messages + 1, updated_at = ? WHERE id = ?`
  ).run(new Date().toISOString(), handle.accountId);

  emitZaloLiveEvent({
    type: "message",
    accountId: handle.accountId,
    threadId,
  });

  // Prune beyond latest 600 messages for monitored threads, or 250 for regular chat threads
  const keepLimit = threadRow.monitored === 1 ? 600 : 250;
  db.prepare(
    `DELETE FROM zalo_personal_messages
     WHERE account_id = ? AND thread_id = ?
       AND id NOT IN (
         SELECT id FROM zalo_personal_messages
         WHERE account_id = ? AND thread_id = ?
         ORDER BY created_at DESC LIMIT ?
       )`
  ).run(handle.accountId, threadId, handle.accountId, threadId, keepLimit);

  // Resolve group name in background if still placeholder
  if (threadType === 1 && threadRow.title.startsWith("Nhóm ")) {
    void handle.api
      .getGroupInfo(threadId)
      .then((res) => {
        const g = res?.gridInfoMap?.[threadId];
        if (g?.name) {
          db.prepare(
            `UPDATE zalo_personal_threads SET title = ?, avatar_url = ?, member_count = ? WHERE id = ?`
          ).run(
            g.name,
            g.avt || "",
            Number(g.totalMember || 0),
            threadRow.id
          );
        }
      })
      .catch(() => undefined);
  }

  // Only allow auto-reply on explicitly monitored threads!
  if (threadRow.monitored !== 1) return;

  // Never auto-reply to old synced history, own messages, or non-text stickers
  if (isOldHistory || msg.isSelf || msgType !== "webchat" && text.startsWith("[")) {
    return;
  }

  // Safe reply policy check:
  // - "observe" (default): silent monitoring only -> NEVER sends messages out!
  // - "mention": only replies when explicitly mentioned or called ("@tên", "bot ơi", "trợ lý ơi")
  // - "auto": replies automatically UNLESS owner manually messaged within last 10 minutes!
  const mode = (threadRow.reply_mode || "observe") as ZaloReplyMode;
  if (mode === "observe") return;

  if (mode === "mention") {
    const mentions =
      threadType === 1 && "mentions" in msg.data && Array.isArray(msg.data.mentions)
        ? msg.data.mentions
        : [];
    const mentionedSelf = mentions.some((m) => String(m.uid) === handle.ownId);
    const lower = text.toLowerCase();
    const calledByName =
      mentionedSelf ||
      /(?:^|\s)(?:bot\s+ơi|trợ\s+lý\s+ơi|@bot|@potato|potato\s+ơi)/i.test(lower) ||
      (handle.displayName.length >= 3 &&
        lower.includes(`@${handle.displayName.toLowerCase()}`));
    if (!calledByName) return;
  }

  if (mode === "auto" && threadRow.last_owner_msg_at) {
    const ownerMs = Date.parse(threadRow.last_owner_msg_at);
    if (!Number.isNaN(ownerMs) && Date.now() - ownerMs < 10 * 60 * 1000) {
      // Owner is actively typing in this chat -> hand off politely!
      return;
    }
  }

  // Generate safe reply via Potato OS Second Brain!
  try {
    const owner = getOwnerUser();
    const projects = listProjects();
    const pinnedProj =
      threadRow.project_id && threadRow.project_id !== "auto"
        ? projects.find((p) => p.id === threadRow.project_id)
        : null;

    const decision = classifyBotMessage({
      text,
      routingMode: pinnedProj ? "pinned" : "auto",
      defaultAssistantId: pinnedProj?.assistantId || "ecosystem",
    });

    // Trigger native Zalo typing indicator + named brain status line
    const targetThreadType = threadType === 1 ? ThreadType.Group : ThreadType.User;
    handle.api
      .sendTypingEvent(threadId, targetThreadType)
      .catch(() => undefined);
    await handle.api
      .sendMessage(
        `✍️ ${decision.assistantName} đang soạn tin...`,
        threadId,
        targetThreadType
      )
      .catch(() => undefined);

    const recentMsgs = listZaloPersonalMessages({
      accountId: handle.accountId,
      threadId,
      limit: 10,
    });
    const history = recentMsgs.slice(0, -1).map((m) => ({
      role: (m.isSelf ? "assistant" : "user") as "user" | "assistant",
      content: `${m.senderName}: ${m.content}`,
    }));

    const modelId = getSetting("default_model") || DEFAULT_MODELS[0].id;
    const turn = await runAssistantTurn({
      user: owner,
      assistantId: decision.assistantId,
      modelId,
      useWorkingMemory: true,
      history,
      userMessage: `[Zalo ${threadType === 1 ? `nhóm "${threadRow.title}"` : `cá nhân "${senderName}"`}] ${senderName} nhắn: ${text}\n(Trả lời ngắn gọn, tự nhiên như tin nhắn Zalo, không dùng markdown cầu kỳ.)`,
    });

    const cleanReply = turn.reply
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/^#{1,6}\s+/gm, "• ")
      .trim()
      .slice(0, 1800);

    if (cleanReply) {
      // Natural short pause before sending
      await new Promise((r) => setTimeout(r, 1500));
      await handle.api.sendMessage(
        cleanReply,
        threadId,
        threadType === 1 ? ThreadType.Group : ThreadType.User
      );
    }
  } catch {
    // Never crash listener on AI/send errors
  }
}

function attachLiveApi(
  accountId: string,
  api: API,
  ownId: string,
  displayName: string
): void {
  const rt = getRuntime();
  const prev = rt.liveAccounts.get(accountId);
  if (prev) {
    try {
      prev.api.listener.stop();
    } catch {
      // ignore
    }
  }

  const handle: LiveAccountHandle = {
    accountId,
    api,
    ownId,
    displayName,
    connected: true,
    startedAt: Date.now(),
  };
  rt.liveAccounts.set(accountId, handle);

  const db = getDb();
  api.listener.on("connected", () => {
    handle.connected = true;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE zalo_personal_accounts SET status = 'connected', last_error = '', last_connected_at = ?, updated_at = ? WHERE id = ?`
    ).run(now, now, accountId);
  });

  api.listener.on("closed", (_code, reason) => {
    handle.connected = false;
    db.prepare(
      `UPDATE zalo_personal_accounts SET status = 'disconnected', last_error = ?, updated_at = ? WHERE id = ?`
    ).run(String(reason || "Mất kết nối Zalo Web").slice(0, 240), new Date().toISOString(), accountId);
  });

  api.listener.on("error", (err) => {
    const errMsg = err instanceof Error ? err.message : String(err || "Lỗi kết nối Zalo");
    db.prepare(
      `UPDATE zalo_personal_accounts SET last_error = ?, updated_at = ? WHERE id = ?`
    ).run(errMsg.slice(0, 240), new Date().toISOString(), accountId);
  });

  api.listener.on("old_messages", (messages: Message[]) => {
    for (const m of messages || []) {
      void processZaloPersonalIncoming(handle, m, true).catch(() => undefined);
    }
  });

  api.listener.on("message", (m: Message) => {
    void processZaloPersonalIncoming(handle, m, false).catch(() => undefined);
  });

  api.listener.on("reaction", (r: Reaction) => {
    try {
      applyIncomingZaloReaction(accountId, r);
    } catch {
      // non-fatal
    }
  });

  api.listener.on("old_reactions", (list: Reaction[]) => {
    for (const r of list || []) {
      try {
        applyIncomingZaloReaction(accountId, r);
      } catch {
        // non-fatal
      }
    }
  });

  api.listener.on("undo", (u: Undo) => {
    try {
      applyIncomingZaloUndo(accountId, u);
    } catch {
      // non-fatal
    }
  });

  api.listener.start({ retryOnClose: true });
}

function applyIncomingZaloReaction(accountId: string, r: Reaction): void {
  const db = getDb();
  const rIcon = String(r.data?.content?.rIcon || "");
  const uidFrom = String(r.data?.uidFrom || "");
  const dName = String(r.data?.dName || "").trim();
  const targets = Array.isArray(r.data?.content?.rMsg)
    ? r.data.content.rMsg
    : [];

  for (const t of targets) {
    const gMsgId = String(t.gMsgID || "");
    const cMsgId = String(t.cMsgID || "");
    if (!gMsgId && !cMsgId) continue;

    const row = db
      .prepare(
        `SELECT id, reactions_json FROM zalo_personal_messages
         WHERE account_id = ? AND (
           (msg_id != '' AND msg_id = ?) OR (cli_msg_id != '' AND cli_msg_id = ?)
         )
         LIMIT 1`
      )
      .get(accountId, gMsgId, cMsgId) as
      | { id: string; reactions_json?: string }
      | undefined;
    if (!row) continue;

    const list = parseReactionsJson(row.reactions_json).filter(
      (x) => x.userId !== uidFrom
    );
    if (rIcon && rIcon !== Reactions.NONE) {
      const mapped = ICON_TO_REACTION[rIcon] || {
        key: "like",
        emoji: rIcon.length <= 4 ? rIcon : "👍",
      };
      list.push({
        key: mapped.key,
        icon: rIcon,
        emoji: mapped.emoji,
        userId: uidFrom,
        userName: dName || undefined,
      });
    }
    db.prepare(
      `UPDATE zalo_personal_messages SET reactions_json = ? WHERE id = ?`
    ).run(JSON.stringify(list), row.id);
    emitZaloLiveEvent({
      type: "reaction",
      accountId,
      threadId: r.threadId,
    });
  }
}

function applyIncomingZaloUndo(accountId: string, u: Undo): void {
  const db = getDb();
  const gMsgId = String(u.data?.content?.globalMsgId || u.data?.msgId || "");
  const cMsgId = String(u.data?.content?.cliMsgId || u.data?.cliMsgId || "");
  if (!gMsgId && !cMsgId) return;

  db.prepare(
    `UPDATE zalo_personal_messages
     SET is_recalled = 1, content = 'Tin nhắn đã được thu hồi', media_json = '', reactions_json = '[]'
     WHERE account_id = ? AND (
       (msg_id != '' AND msg_id = ?) OR (cli_msg_id != '' AND cli_msg_id = ?)
     )`
  ).run(accountId, gMsgId, cMsgId);
  emitZaloLiveEvent({
    type: "undo",
    accountId,
    threadId: u.threadId,
  });
}

export async function reactToZaloMessage(params: {
  accountId: string;
  messageId: string;
  reactionKey: string;
}): Promise<{ ok: boolean; reactions: ZaloMessageReaction[] }> {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, thread_id, thread_type, msg_id, cli_msg_id, reactions_json
       FROM zalo_personal_messages
       WHERE id = ? AND account_id = ?
       LIMIT 1`
    )
    .get(params.messageId, params.accountId) as
    | {
        id: string;
        thread_id: string;
        thread_type: number;
        msg_id: string;
        cli_msg_id: string;
        reactions_json: string;
      }
    | undefined;
  if (!row) {
    throw new Error("Không tìm thấy tin nhắn để thả cảm xúc.");
  }

  const rt = getRuntime();
  let live = rt.liveAccounts.get(params.accountId);
  if (!live || !live.connected) {
    const conn = await connectSavedZaloPersonalAccount(params.accountId);
    if (conn.ok) live = rt.liveAccounts.get(params.accountId);
  }
  if (!live || !live.connected) {
    throw new Error("Tài khoản Zalo Cá Nhân hiện chưa kết nối Live.");
  }

  const spec = ZALO_REACTION_MAP[params.reactionKey] || ZALO_REACTION_MAP.like;
  const targetType = row.thread_type === 1 ? ThreadType.Group : ThreadType.User;
  const msgId = String(row.msg_id || "").trim();
  const cliMsgId = String(row.cli_msg_id || row.msg_id || "").trim();

  if (!msgId) {
    throw new Error(
      "Tin nhắn này chưa đồng bộ mã định danh từ Zalo (chờ 1–2 giây rồi thử lại nhé)."
    );
  }

  await live.api.addReaction(spec.icon, {
    data: { msgId, cliMsgId },
    threadId: row.thread_id,
    type: targetType,
  });

  const list = parseReactionsJson(row.reactions_json).filter(
    (x) => x.userId !== live!.ownId
  );
  if (params.reactionKey !== "none" && spec.emoji) {
    list.push({
      key: params.reactionKey,
      icon: spec.icon,
      emoji: spec.emoji,
      userId: live.ownId,
      userName: live.displayName || "Bạn",
    });
  }
  db.prepare(
    `UPDATE zalo_personal_messages SET reactions_json = ? WHERE id = ?`
  ).run(JSON.stringify(list), row.id);

  return { ok: true, reactions: list };
}

export async function recallZaloMessage(params: {
  accountId: string;
  messageId: string;
}): Promise<{ ok: boolean }> {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, thread_id, thread_type, msg_id, cli_msg_id, is_self
       FROM zalo_personal_messages
       WHERE id = ? AND account_id = ?
       LIMIT 1`
    )
    .get(params.messageId, params.accountId) as
    | {
        id: string;
        thread_id: string;
        thread_type: number;
        msg_id: string;
        cli_msg_id: string;
        is_self: number;
      }
    | undefined;
  if (!row) {
    throw new Error("Không tìm thấy tin nhắn cần thu hồi.");
  }
  if (row.is_self !== 1) {
    throw new Error("Chỉ có thể thu hồi tin nhắn do chính mình gửi.");
  }

  const rt = getRuntime();
  let live = rt.liveAccounts.get(params.accountId);
  if (!live || !live.connected) {
    const conn = await connectSavedZaloPersonalAccount(params.accountId);
    if (conn.ok) live = rt.liveAccounts.get(params.accountId);
  }
  if (!live || !live.connected) {
    throw new Error("Tài khoản Zalo Cá Nhân hiện chưa kết nối Live.");
  }

  let msgId = String(row.msg_id || "").trim();
  let cliMsgId = String(row.cli_msg_id || "").trim();

  // If sent very recently, wait briefly for WebSocket self-echo to populate cli_msg_id
  if (!msgId || !cliMsgId) {
    await new Promise((r) => setTimeout(r, 700));
    const refreshed = db
      .prepare(`SELECT msg_id, cli_msg_id FROM zalo_personal_messages WHERE id = ?`)
      .get(row.id) as { msg_id?: string; cli_msg_id?: string } | undefined;
    if (refreshed?.msg_id) msgId = String(refreshed.msg_id).trim();
    if (refreshed?.cli_msg_id) cliMsgId = String(refreshed.cli_msg_id).trim();
  }

  // If group message still lacks cli_msg_id, recover it directly from Zalo group history
  if (msgId && !cliMsgId && row.thread_type === 1) {
    try {
      const hist = await live.api.getGroupChatHistory(row.thread_id, 50);
      const list = Array.isArray(hist?.groupMsgs) ? hist.groupMsgs : [];
      const found = list.find(
        (gm) => String(gm?.data?.msgId || "") === msgId
      );
      const recoveredCli = String(found?.data?.cliMsgId || "").trim();
      if (recoveredCli) {
        cliMsgId = recoveredCli;
        db.prepare(
          `UPDATE zalo_personal_messages SET cli_msg_id = ? WHERE id = ?`
        ).run(cliMsgId, row.id);
      }
    } catch {
      // ignore history recovery failure
    }
  }

  if (!msgId) {
    throw new Error(
      "Tin nhắn này chưa đồng bộ xong mã Zalo — anh đợi 1–2 giây rồi bấm Thu hồi lại nhé."
    );
  }
  if (!cliMsgId) {
    throw new Error(
      "Tin nhắn cũ này chưa có mã phiên gửi (cliMsgId) từ Zalo nên không thể thu hồi từ xa (chỉ thu hồi được tin mới gửi trong 24h)."
    );
  }

  const targetType = row.thread_type === 1 ? ThreadType.Group : ThreadType.User;
  try {
    await live.api.undo({ msgId, cliMsgId }, row.thread_id, targetType);
  } catch (firstErr) {
    // Retry once with numeric IDs if Zalo expects integer msgId/cliMsgIdUndo
    const nMsg = Number(msgId);
    const nCli = Number(cliMsgId);
    if (Number.isSafeInteger(nMsg) && Number.isSafeInteger(nCli)) {
      await live.api.undo(
        { msgId: nMsg, cliMsgId: nCli },
        row.thread_id,
        targetType
      );
    } else {
      throw firstErr;
    }
  }

  db.prepare(
    `UPDATE zalo_personal_messages
     SET is_recalled = 1, content = 'Tin nhắn đã được thu hồi', media_json = '', reactions_json = '[]'
     WHERE id = ?`
  ).run(row.id);

  emitZaloLiveEvent({
    type: "undo",
    accountId: params.accountId,
    threadId: row.thread_id,
  });

  return { ok: true };
}

export async function deleteZaloMessage(params: {
  accountId: string;
  messageId: string;
  onlyMe?: boolean;
}): Promise<{ ok: boolean; remoteDeleted: boolean }> {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, thread_id, thread_type, msg_id, cli_msg_id, sender_id
       FROM zalo_personal_messages
       WHERE id = ? AND account_id = ?
       LIMIT 1`
    )
    .get(params.messageId, params.accountId) as
    | {
        id: string;
        thread_id: string;
        thread_type: number;
        msg_id: string;
        cli_msg_id: string;
        sender_id: string;
      }
    | undefined;
  if (!row) {
    throw new Error("Không tìm thấy tin nhắn cần xóa.");
  }

  let remoteDeleted = false;
  const msgId = String(row.msg_id || "").trim();
  const cliMsgId = String(row.cli_msg_id || row.msg_id || "").trim();

  if (msgId) {
    try {
      const rt = getRuntime();
      let live = rt.liveAccounts.get(params.accountId);
      if (!live || !live.connected) {
        const conn = await connectSavedZaloPersonalAccount(params.accountId);
        if (conn.ok) live = rt.liveAccounts.get(params.accountId);
      }
      if (live && live.connected) {
        const targetType =
          row.thread_type === 1 ? ThreadType.Group : ThreadType.User;
        await live.api.deleteMessage(
          {
            data: {
              msgId,
              cliMsgId,
              uidFrom: row.sender_id || live.ownId,
            },
            threadId: row.thread_id,
            type: targetType,
          },
          params.onlyMe ?? true
        );
        remoteDeleted = true;
      }
    } catch {
      // Still delete locally if remote deleteMessage returns unsupported for old message
    }
  }

  db.prepare(`DELETE FROM zalo_personal_messages WHERE id = ?`).run(row.id);
  return { ok: true, remoteDeleted };
}

export async function connectSavedZaloPersonalAccount(
  accountId: string
): Promise<{ ok: boolean; error?: string }> {
  const rt = getRuntime();
  if (rt.liveAccounts.get(accountId)?.connected) {
    return { ok: true };
  }
  if (rt.connecting.has(accountId)) {
    return { ok: true };
  }

  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM zalo_personal_accounts WHERE id = ?`)
    .get(accountId) as unknown as RawAccountRow | undefined;
  if (!row || !row.credentials_json) {
    return { ok: false, error: "Tài khoản chưa có phiên đăng nhập QR. Anh quét lại mã QR nhé!" };
  }

  rt.connecting.add(accountId);
  try {
    const creds = JSON.parse(row.credentials_json) as Credentials;
    const zalo = new Zalo({
      selfListen: true,
      checkUpdate: false,
      logging: false,
    });
    const api = await zalo.login(creds);
    const ownId = String(api.getOwnId() || row.own_id || "");
    attachLiveApi(accountId, api, ownId, row.display_name || row.name);
    db.prepare(
      `UPDATE zalo_personal_accounts SET enabled = 1, status = 'connected', last_error = '', last_connected_at = ?, updated_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), new Date().toISOString(), accountId);
    void syncZaloPersonalThreads(accountId).catch(() => undefined);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Phiên Zalo đã hết hạn, cần quét lại QR.";
    db.prepare(
      `UPDATE zalo_personal_accounts SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?`
    ).run(msg.slice(0, 260), new Date().toISOString(), accountId);
    return { ok: false, error: msg };
  } finally {
    rt.connecting.delete(accountId);
  }
}

export function disconnectZaloPersonalAccount(accountId: string): void {
  const rt = getRuntime();
  const live = rt.liveAccounts.get(accountId);
  if (live) {
    live.connected = false;
    try {
      live.api.listener.stop();
    } catch {
      // ignore
    }
    rt.liveAccounts.delete(accountId);
  }
  const db = getDb();
  db.prepare(
    `UPDATE zalo_personal_accounts SET enabled = 0, status = 'disconnected', updated_at = ? WHERE id = ?`
  ).run(new Date().toISOString(), accountId);
}

export function deleteZaloPersonalAccount(accountId: string): boolean {
  disconnectZaloPersonalAccount(accountId);
  const db = getDb();
  const res = db
    .prepare(`DELETE FROM zalo_personal_accounts WHERE id = ?`)
    .run(accountId);
  return Number(res.changes || 0) > 0;
}

export function ensureZaloPersonalAutoStarted(): void {
  const rt = getRuntime();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id FROM zalo_personal_accounts WHERE enabled = 1 AND credentials_json != ''`
    )
    .all() as Array<{ id: string }>;

  for (const r of rows) {
    if (!rt.liveAccounts.get(r.id)?.connected && !rt.connecting.has(r.id)) {
      void connectSavedZaloPersonalAccount(r.id).catch(() => undefined);
    }
  }
  rt.booted = true;
}

export async function syncZaloPersonalThreads(accountId: string): Promise<{
  groupsSynced: number;
  friendsSynced: number;
  aliasesSynced?: number;
}> {
  const rt = getRuntime();
  const live = rt.liveAccounts.get(accountId);
  if (!live) {
    throw new Error("Tài khoản Zalo Cá Nhân đang tắt hoặc chưa kết nối.");
  }

  const db = getDb();
  const now = new Date().toISOString();
  let groupsSynced = 0;
  let friendsSynced = 0;

  const upsertStmt = db.prepare(
    `INSERT INTO zalo_personal_threads
      (id, account_id, thread_id, thread_type, title, avatar_url, member_count, monitored, reply_mode, project_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'observe', 'auto', ?)
     ON CONFLICT(account_id, thread_id) DO UPDATE SET
       title = CASE WHEN excluded.title != '' THEN excluded.title ELSE zalo_personal_threads.title END,
       avatar_url = CASE WHEN excluded.avatar_url != '' THEN excluded.avatar_url ELSE zalo_personal_threads.avatar_url END,
       member_count = CASE WHEN excluded.member_count > 0 THEN excluded.member_count ELSE zalo_personal_threads.member_count END,
       updated_at = excluded.updated_at`
  );

  // 1. Sync Groups
  try {
    const groupsRes = await live.api.getAllGroups();
    const groupIds = Object.keys(groupsRes?.gridVerMap || {});
    for (let i = 0; i < groupIds.length; i += 20) {
      const batch = groupIds.slice(i, i + 20);
      try {
        const infoRes = await live.api.getGroupInfo(batch);
        const map = infoRes?.gridInfoMap || {};
        for (const gid of batch) {
          const g = map[gid];
          const title = g?.name || `Nhóm ${gid.slice(-6)}`;
          upsertStmt.run(
            `${accountId}:${gid}`,
            accountId,
            gid,
            1,
            title,
            g?.avt || "",
            Number(g?.totalMember || 0),
            now
          );
          groupsSynced++;
        }
      } catch {
        // continue with next batch
      }
    }
  } catch {
    // ignore group fetch errors
  }

  // 2. Sync ALL custom aliases ("tên gợi nhớ") using Zalo's official page size (100/page)
  const aliasMap = new Map<string, string>();
  for (let page = 1; page <= 50; page++) {
    try {
      const aRes = await live.api.getAliasList(100, page);
      const items = aRes?.items || [];
      if (items.length === 0) break;
      let addedAliases = 0;
      for (const it of items) {
        const uid = String(it.userId || "").trim();
        const al = String(it.alias || "").trim();
        if (uid && al && !aliasMap.has(uid)) {
          aliasMap.set(uid, al);
          addedAliases++;
        }
      }
      if (addedAliases === 0) break;
    } catch {
      break;
    }
  }

  const upsertFriendStmt = db.prepare(
    `INSERT INTO zalo_personal_threads
      (id, account_id, thread_id, thread_type, title, alias_name, phone_number, username, avatar_url, member_count, monitored, reply_mode, project_id, updated_at)
     VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, 0, 0, 'observe', 'auto', ?)
     ON CONFLICT(account_id, thread_id) DO UPDATE SET
       title = CASE WHEN excluded.title != '' THEN excluded.title ELSE zalo_personal_threads.title END,
       alias_name = CASE WHEN excluded.alias_name != '' THEN excluded.alias_name ELSE zalo_personal_threads.alias_name END,
       phone_number = CASE WHEN excluded.phone_number != '' THEN excluded.phone_number ELSE zalo_personal_threads.phone_number END,
       username = CASE WHEN excluded.username != '' THEN excluded.username ELSE zalo_personal_threads.username END,
       avatar_url = CASE WHEN excluded.avatar_url != '' THEN excluded.avatar_url ELSE zalo_personal_threads.avatar_url END,
       updated_at = excluded.updated_at`
  );

  // 3. Sync ALL friends with per-call try/catch so a later-page error NEVER drops page 1..N!
  const seenIds = new Set<string>();
  const allFriendsList: Array<{
    userId?: string;
    displayName?: string;
    zaloName?: string;
    phoneNumber?: string;
    username?: string;
    avatar?: string;
  }> = [];

  const pushUniqueFriends = (
    batch: Array<{
      userId?: string;
      displayName?: string;
      zaloName?: string;
      phoneNumber?: string;
      username?: string;
      avatar?: string;
    }>
  ): number => {
    let added = 0;
    const existingSet = new Set(allFriendsList.map((x) => String(x.userId || "")));
    for (const f of batch) {
      const fid = String(f.userId || "").trim();
      if (fid && !existingSet.has(fid)) {
        allFriendsList.push(f);
        existingSet.add(fid);
        added++;
      }
    }
    return added;
  };

  // Try official default getAllFriends(20000, 1) first
  try {
    const fullBatch = await live.api.getAllFriends(20000, 1);
    if (Array.isArray(fullBatch) && fullBatch.length > 0) {
      pushUniqueFriends(fullBatch);
    }
  } catch {
    // Fallback to paginated calls below
  }

  // Paginate safely (in case Zalo caps page 1 at 200/500/1000 or count=20000 failed)
  const pageSizesToTry = allFriendsList.length === 0 ? [500, 200] : [allFriendsList.length <= 1000 ? allFriendsList.length : 0];
  for (const ps of pageSizesToTry) {
    if (!ps || ps <= 0) continue;
    const startPage = allFriendsList.length === 0 ? 1 : 2;
    for (let page = startPage; page <= 40; page++) {
      try {
        const batch = await live.api.getAllFriends(ps, page);
        if (!Array.isArray(batch) || batch.length === 0) break;
        const added = pushUniqueFriends(batch);
        if (added === 0) break;
      } catch {
        break;
      }
    }
    if (allFriendsList.length > 0) break;
  }

  for (const f of allFriendsList) {
    const fid = String(f.userId || "").trim();
    if (!fid || seenIds.has(fid)) continue;
    seenIds.add(fid);
    const rawDisplay = String(f.displayName || "").trim();
    const rawZalo = String(f.zaloName || "").trim();
    const mappedAlias = aliasMap.get(fid) || "";
    const title = rawZalo || rawDisplay || `Zalo ${fid.slice(-6)}`;
    const alias =
      mappedAlias ||
      (rawDisplay && rawZalo && rawDisplay !== rawZalo ? rawDisplay : "");
    try {
      upsertFriendStmt.run(
        `${accountId}:${fid}`,
        accountId,
        fid,
        title,
        alias,
        String(f.phoneNumber || "").trim(),
        String(f.username || "").trim(),
        f.avatar || "",
        now
      );
      friendsSynced++;
    } catch {
      // continue
    }
  }

  // Also sync any aliased contacts NOT returned by getAllFriends (e.g. non-friends / group contacts with custom alias!)
  const missingAliasIds = Array.from(aliasMap.keys()).filter((uid) => !seenIds.has(uid));
  const missingProfileMap = new Map<
    string,
    { zaloName?: string; displayName?: string; phoneNumber?: string; username?: string; avatar?: string }
  >();
  for (let i = 0; i < missingAliasIds.length; i += 40) {
    const batch = missingAliasIds.slice(i, i + 40);
    try {
      const info = await live.api.getUserInfo(batch);
      const changed = (info?.changed_profiles || {}) as Record<
        string,
        { zaloName?: string; displayName?: string; phoneNumber?: string; username?: string; avatar?: string }
      >;
      for (const [k, v] of Object.entries(changed)) {
        const cleanId = k.split("_")[0];
        if (cleanId && v) missingProfileMap.set(cleanId, v);
      }
    } catch {
      // continue even if getUserInfo fails
    }
  }

  for (const uid of missingAliasIds) {
    const al = aliasMap.get(uid) || "";
    const prof = missingProfileMap.get(uid);
    const origName = String(prof?.zaloName || prof?.displayName || al).trim();
    try {
      upsertFriendStmt.run(
        `${accountId}:${uid}`,
        accountId,
        uid,
        origName || al,
        al,
        String(prof?.phoneNumber || "").trim(),
        String(prof?.username || "").trim(),
        String(prof?.avatar || ""),
        now
      );
      friendsSynced++;
    } catch {
      // continue
    }
  }

  return { groupsSynced, friendsSynced, aliasesSynced: aliasMap.size };
}

/* ===========================
 * AI Group / Chat Summarizer & Manual Send
 * =========================== */

export async function summarizeZaloThread(params: {
  accountId: string;
  threadId: string;
  user?: UserRecord;
  limit?: number;
}): Promise<{
  threadTitle: string;
  messageCount: number;
  summary: string;
}> {
  const db = getDb();
  const threadRow = db
    .prepare(`SELECT * FROM zalo_personal_threads WHERE id = ?`)
    .get(`${params.accountId}:${params.threadId}`) as unknown as RawThreadRow | undefined;
  if (!threadRow) {
    throw new Error("Không tìm thấy hội nhóm / cuộc trò chuyện này.");
  }

  const msgs = listZaloPersonalMessages({
    accountId: params.accountId,
    threadId: params.threadId,
    limit: params.limit ?? 80,
  });

  if (msgs.length === 0) {
    return {
      threadTitle: threadRow.title,
      messageCount: 0,
      summary: `Chưa có tin nhắn nào được ghi nhận trong "${threadRow.title}". Hệ thống sẽ tự gom ngay khi có tin nhắn mới trong nhóm/chat này!`,
    };
  }

  const transcript = msgs
    .map((m) => {
      const t = new Date(m.createdAt).toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
      });
      return `[${t}] ${m.senderName}${m.isSelf ? " (Chủ nick)" : ""}: ${m.content}`;
    })
    .join("\n")
    .slice(0, 14_000);

  const owner = params.user || getOwnerUser();
  const projects = listProjects();
  const proj = projects.find((p) => p.id === threadRow.project_id);
  const modelId = getSetting("default_model") || DEFAULT_MODELS[0].id;

  const turn = await runAssistantTurn({
    user: owner,
    assistantId: proj?.assistantId || "ecosystem",
    modelId,
    useWorkingMemory: false,
    history: [],
    userMessage: `Hãy tóm tắt ngắn gọn, súc tích cho Founder / chủ workspace tình hình ${
      threadRow.thread_type === 1 ? "nhóm Zalo" : "cuộc chat Zalo"
    } "${threadRow.title}" dựa trên ${msgs.length} tin nhắn gần nhất dưới đây.

Trình bày rõ 3 mục:
1. **Điểm chính đang trao đổi** (3-5 gạch đầu dòng ngắn gọn)
2. **Câu hỏi / vấn đề cần Founder chú ý hoặc chốt** (nếu có)
3. **Đề xuất đầu việc cần giao** (nếu có)

=== NHẬT KÝ TIN NHẮN ZALO ===
${transcript}`,
  });

  return {
    threadTitle: threadRow.title,
    messageCount: msgs.length,
    summary: turn.reply,
  };
}

export async function sendManualZaloPersonalMessage(params: {
  accountId: string;
  threadId: string;
  text: string;
  threadType?: 0 | 1;
}): Promise<{ ok: boolean; accountName?: string }> {
  const rt = getRuntime();

  const ensureLive = async (forceReconnect = false): Promise<LiveAccountHandle> => {
    if (forceReconnect) {
      const stale = rt.liveAccounts.get(params.accountId);
      if (stale) {
        try {
          stale.api.listener.stop();
        } catch {
          // ignore
        }
        rt.liveAccounts.delete(params.accountId);
      }
    }
    let live = rt.liveAccounts.get(params.accountId);
    if (!live || !live.connected) {
      const conn = await connectSavedZaloPersonalAccount(params.accountId);
      if (!conn.ok) {
        throw new Error(
          conn.error || "Tài khoản Zalo Cá Nhân hiện chưa kết nối Live."
        );
      }
      live = rt.liveAccounts.get(params.accountId);
    }
    if (!live || !live.connected) {
      throw new Error("Tài khoản Zalo Cá Nhân hiện chưa kết nối Live.");
    }
    return live;
  };

  const db = getDb();
  const threadRow = db
    .prepare(`SELECT thread_type FROM zalo_personal_threads WHERE id = ?`)
    .get(`${params.accountId}:${params.threadId}`) as
    | { thread_type: number }
    | undefined;
  const resolvedType =
    params.threadType !== undefined
      ? params.threadType
      : threadRow?.thread_type ?? 0;
  const threadType =
    resolvedType === 1 ? ThreadType.Group : ThreadType.User;

  const recordSentOutgoing = (
    liveHandle: LiveAccountHandle,
    bodyText: string,
    sentResult?: unknown
  ) => {
    try {
      const nowIso = new Date().toISOString();
      const resObj =
        sentResult && typeof sentResult === "object"
          ? (sentResult as { message?: { msgId?: string | number } })
          : undefined;
      const msgId = resObj?.message?.msgId ? String(resObj.message.msgId) : "";
      if (msgId) {
        const dup = db
          .prepare(
            `SELECT id FROM zalo_personal_messages WHERE account_id = ? AND msg_id = ? LIMIT 1`
          )
          .get(params.accountId, msgId);
        if (dup) return;
      }
      const rowId = `zpm-${crypto.randomBytes(6).toString("hex")}`;
      db.prepare(
        `INSERT INTO zalo_personal_messages
          (id, account_id, thread_id, thread_type, msg_id, sender_id, sender_name, is_self, content, msg_type, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'webchat', ?)`
      ).run(
        rowId,
        params.accountId,
        params.threadId,
        resolvedType === 1 ? 1 : 0,
        msgId,
        liveHandle.ownId || "",
        liveHandle.displayName || "Bạn",
        bodyText.slice(0, 4000),
        nowIso
      );
      upsertThreadFromMessage({
        accountId: params.accountId,
        threadId: params.threadId,
        threadType: resolvedType === 1 ? 1 : 0,
        fallbackTitle: resolvedType === 1 ? `Nhóm ${params.threadId.slice(-6)}` : `Zalo ${params.threadId.slice(-6)}`,
        preview: `${liveHandle.displayName || "Bạn"}: ${bodyText}`,
        isSelf: true,
        msgIso: nowIso,
      });
      emitZaloLiveEvent({
        type: "message",
        accountId: params.accountId,
        threadId: params.threadId,
      });
    } catch {
      // non-fatal local echo persistence
    }
  };

  let live = await ensureLive(false);
  const cleanText = params.text.trim();
  try {
    const sentRes = await live.api.sendMessage(cleanText, params.threadId, threadType);
    recordSentOutgoing(live, cleanText, sentRes);
    return { ok: true, accountName: live.displayName };
  } catch {
    // Socket may have gone stale overnight (e.g. 6:00 AM scheduled send) -> force-reconnect & retry once!
    live = await ensureLive(true);
    await new Promise((r) => setTimeout(r, 800));
    const sentRes = await live.api.sendMessage(cleanText, params.threadId, threadType);
    recordSentOutgoing(live, cleanText, sentRes);
    return { ok: true, accountName: live.displayName };
  }
}

/**
 * Fetches recent group chat messages directly from Zalo servers via zca-js `getGroupChatHistory`
 * and merges them cleanly into `zalo_personal_messages`.
 */
export async function loadZaloGroupHistory(params: {
  accountId: string;
  threadId: string;
  count?: number;
}): Promise<{ fetched: number; messages: ZaloPersonalMessageRecord[] }> {
  const rt = getRuntime();
  let live = rt.liveAccounts.get(params.accountId);
  if (!live || !live.connected) {
    const conn = await connectSavedZaloPersonalAccount(params.accountId);
    if (conn.ok) live = rt.liveAccounts.get(params.accountId);
  }
  if (!live || !live.connected) {
    return {
      fetched: 0,
      messages: listZaloPersonalMessages({
        accountId: params.accountId,
        threadId: params.threadId,
        limit: 80,
      }),
    };
  }

  let fetched = 0;
  try {
    const res = await live.api.getGroupChatHistory(
      params.threadId,
      Math.min(50, Math.max(10, params.count ?? 30))
    );
    const list = Array.isArray(res?.groupMsgs) ? res.groupMsgs : [];
    for (const gm of list) {
      await processZaloPersonalIncoming(live, gm as unknown as Message, true);
      fetched++;
    }
  } catch {
    // fallback to existing local SQLite messages
  }

  return {
    fetched,
    messages: listZaloPersonalMessages({
      accountId: params.accountId,
      threadId: params.threadId,
      limit: 100,
    }),
  };
}

/**
 * Uses Potato OS Second Brain + recent Zalo messages in the open thread to draft
 * a crisp, natural Vietnamese/English reply ready for the user to review & send.
 */
export async function draftAiReplyForZaloThread(params: {
  accountId: string;
  threadId: string;
  user?: UserRecord;
  instruction?: string;
}): Promise<{ draft: string; assistantName: string }> {
  const db = getDb();
  const threadRow = db
    .prepare(`SELECT * FROM zalo_personal_threads WHERE id = ?`)
    .get(`${params.accountId}:${params.threadId}`) as unknown as RawThreadRow | undefined;
  const threadTitle =
    (threadRow?.alias_name && threadRow.alias_name.trim()) ||
    threadRow?.title ||
    "Cuộc trò chuyện Zalo";

  const msgs = listZaloPersonalMessages({
    accountId: params.accountId,
    threadId: params.threadId,
    limit: 20,
  });

  const transcript = msgs
    .map((m) => `${m.senderName}${m.isSelf ? " (Mình)" : ""}: ${m.content}`)
    .join("\n")
    .slice(0, 6000);

  const owner = params.user || getOwnerUser();
  const projects = listProjects();
  const pinnedProj =
    threadRow?.project_id && threadRow.project_id !== "auto"
      ? projects.find((p) => p.id === threadRow.project_id)
      : null;

  const modelId = getSetting("default_model") || DEFAULT_MODELS[0].id;
  const hint = (params.instruction || "").trim();

  const turn = await runAssistantTurn({
    user: owner,
    assistantId: pinnedProj?.assistantId || "free",
    modelId,
    useWorkingMemory: true,
    history: [],
    userMessage: `Hãy soạn giúp 1 tin nhắn Zalo trả lời ngắn gọn, tự nhiên, lịch sự để gửi vào ${
      threadRow?.thread_type === 1 ? "nhóm" : "cuộc chat riêng"
    } "${threadTitle}".
${hint ? `Ý muốn của người gửi: ${hint}\n` : ""}
QUAN TRỌNG: Chỉ trả về ĐÚNG nội dung tin nhắn sẵn sàng bấm Gửi (không giải thích dài dòng, không để dấu ngoặc kép bao ngoài, không dùng markdown cầu kỳ).

=== TIN NHẮN GẦN NHẤT ===
${transcript || "(Chưa có tin nhắn trước đó — hãy viết lời mở đầu tự nhiên theo ý muốn trên.)"}`,
  });

  const clean = turn.reply
    .replace(/<potato_action>[\s\S]*?<\/potato_action>/gi, "")
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .trim();

  return {
    draft: clean,
    assistantName: pinnedProj?.shortName || "Potato AI",
  };
}

/**
 * Triggers Zalo official 14-day message sync from phone into Potato OS SQLite.
 * User taps "Đồng ý / Cho phép đồng bộ" on Zalo mobile app when prompted.
 */
export async function syncZaloPhoneHistory(
  accountId: string,
  days = 14
): Promise<{ conversationsSynced: number; messagesSynced: number }> {
  const rt = getRuntime();
  let live = rt.liveAccounts.get(accountId);
  if (!live || !live.connected) {
    const conn = await connectSavedZaloPersonalAccount(accountId);
    if (conn.ok) live = rt.liveAccounts.get(accountId);
  }
  if (!live || !live.connected) {
    throw new Error("Tài khoản Zalo Cá Nhân hiện chưa kết nối Live.");
  }

  const fromMs = Date.now() - Math.max(1, Math.min(30, days)) * 24 * 60 * 60 * 1000;
  const res = await live.api.syncMessages({
    from: fromMs,
    deviceName: "Potato OS - Windows",
    messages: true,
    confirmTimeout: 60_000,
    batchTimeout: 25_000,
  });

  const db = getDb();
  let conversationsSynced = 0;
  let messagesSynced = 0;

  for (const conv of res?.conversations || []) {
    const threadId = String(conv.threadId || "").trim();
    if (!threadId) continue;
    const threadType: 0 | 1 = conv.type === ThreadType.Group ? 1 : 0;
    conversationsSynced++;

    for (const sm of conv.messages || []) {
      const msgId = String(sm.msgId && sm.msgId !== "0" ? sm.msgId : sm.cliMsgId || "");
      const cliMsgId = String(sm.cliMsgId || "");
      const rawTxt = String(sm.content || "").trim();
      if (!rawTxt) continue;
      let parsedContent: unknown = rawTxt;
      if (rawTxt.startsWith("{") && rawTxt.endsWith("}")) {
        try {
          parsedContent = JSON.parse(rawTxt);
        } catch {
          parsedContent = rawTxt;
        }
      }
      const extracted = await extractZaloMessagePayload(
        {
          type: conv.type,
          threadId,
          isSelf: Boolean(sm.uidFrom && String(sm.uidFrom) === live.ownId),
          data: {
            content: parsedContent,
            msgType: String(sm.msgType || "text"),
          },
        } as unknown as Message,
        live.api
      );
      const displayTxt = extracted.text || rawTxt;
      const mediaJson = extracted.media ? JSON.stringify(extracted.media) : "";
      if (msgId) {
        const dup = db
          .prepare(`SELECT id, cli_msg_id, media_json FROM zalo_personal_messages WHERE account_id = ? AND msg_id = ? LIMIT 1`)
          .get(accountId, msgId) as
          | { id: string; cli_msg_id?: string; media_json?: string }
          | undefined;
        if (dup) {
          if ((cliMsgId && !dup.cli_msg_id) || (mediaJson && !dup.media_json)) {
            db.prepare(
              `UPDATE zalo_personal_messages
               SET cli_msg_id = CASE WHEN cli_msg_id = '' THEN ? ELSE cli_msg_id END,
                   media_json = CASE WHEN media_json = '' THEN ? ELSE media_json END
               WHERE id = ?`
            ).run(cliMsgId, mediaJson, dup.id);
          }
          continue;
        }
      }
      const uidFrom = String(sm.uidFrom || "");
      const isSelf = Boolean(uidFrom && uidFrom === live.ownId);
      const tsNum = Number(sm.ts || Date.now());
      const msgIso = Number.isFinite(tsNum) && tsNum > 1_000_000_000
        ? new Date(tsNum < 10_000_000_000 ? tsNum * 1000 : tsNum).toISOString()
        : new Date().toISOString();
      const senderName = isSelf
        ? live.displayName || "Bạn"
        : uidFrom
        ? `Zalo ${uidFrom.slice(-5)}`
        : "Zalo";

      db.prepare(
        `INSERT INTO zalo_personal_messages
          (id, account_id, thread_id, thread_type, msg_id, cli_msg_id, sender_id, sender_name, is_self, content, msg_type, media_json, reactions_json, is_recalled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, ?)`
      ).run(
        `zpm-${crypto.randomBytes(6).toString("hex")}`,
        accountId,
        threadId,
        threadType,
        msgId,
        cliMsgId,
        uidFrom,
        senderName,
        isSelf ? 1 : 0,
        displayTxt.slice(0, 4000),
        extracted.msgType || String(sm.msgType || "text"),
        mediaJson,
        msgIso
      );
      messagesSynced++;
    }

    if (conv.messages && conv.messages.length > 0) {
      const last = conv.messages[conv.messages.length - 1];
      const tsNum = Number(last.ts || conv.lastTs || Date.now());
      const lastIso = Number.isFinite(tsNum) && tsNum > 1_000_000_000
        ? new Date(tsNum < 10_000_000_000 ? tsNum * 1000 : tsNum).toISOString()
        : new Date().toISOString();
      upsertThreadFromMessage({
        accountId,
        threadId,
        threadType,
        fallbackTitle: threadType === 1 ? `Nhóm ${threadId.slice(-6)}` : `Zalo ${threadId.slice(-6)}`,
        preview: String(last.content || "[Tin nhắn]").slice(0, 120),
        isSelf: String(last.uidFrom || "") === live.ownId,
        msgIso: lastIso,
      });
    }
  }

  return { conversationsSynced, messagesSynced };
}

function readImageDimensionsFromBuffer(buf: Buffer, ext: string): {
  width?: number;
  height?: number;
} {
  try {
    if (ext === ".png" && buf.length >= 24 && buf.toString("ascii", 1, 4) === "PNG") {
      return {
        width: buf.readUInt32BE(16),
        height: buf.readUInt32BE(20),
      };
    }
  } catch {
    // ignore
  }
  return {};
}

/**
 * Sends a local file (.pdf, .png, .jpg, etc.) via an active Zalo Personal account
 * straight to the owner's "Cloud của tôi" (ownId) or a specified threadId.
 */
export async function sendLocalFileViaZaloPersonal(params: {
  localPath: string;
  fileName: string;
  caption?: string;
  accountId?: string;
  threadId?: string;
  threadType?: 0 | 1;
}): Promise<{ delivered: boolean; accountName?: string; reason?: string }> {
  const fs = await import("node:fs");
  const path = await import("node:path");
  if (!fs.existsSync(params.localPath)) {
    return { delivered: false, reason: "Không tìm thấy file cục bộ để gửi." };
  }

  ensureZaloPersonalAutoStarted();
  const rt = getRuntime();
  let handle: LiveAccountHandle | undefined;
  if (params.accountId) {
    handle = rt.liveAccounts.get(params.accountId);
  } else {
    for (const h of rt.liveAccounts.values()) {
      if (h.connected && h.ownId) {
        handle = h;
        break;
      }
    }
  }

  if (!handle || !handle.connected) {
    return {
      delivered: false,
      reason: "Chưa có tài khoản Zalo Cá Nhân nào đang kết nối Live.",
    };
  }

  const targetThreadId = params.threadId || handle.ownId;
  const targetType =
    params.threadType === 1 ? ThreadType.Group : ThreadType.User;
  const buf = fs.readFileSync(params.localPath);
  const ext = path.extname(params.fileName || params.localPath).toLowerCase() || ".bin";
  const safeFileName = (
    params.fileName.includes(".") ? params.fileName : `${params.fileName}${ext}`
  ) as `${string}.${string}`;
  const dims = readImageDimensionsFromBuffer(buf, ext);

  const sentRes = await handle.api.sendMessage(
    {
      msg: (params.caption || "").trim(),
      attachments: [
        {
          data: buf,
          filename: safeFileName,
          metadata: {
            totalSize: buf.length,
            ...(dims.width ? { width: dims.width } : {}),
            ...(dims.height ? { height: dims.height } : {}),
          },
        },
      ],
    },
    targetThreadId,
    targetType
  );

  // Immediately record outgoing file message in local thread log so Zalo Chat UI shows it right away
  try {
    const db = getDb();
    const nowIso = new Date().toISOString();
    const sentMsgId = String(
      sentRes?.attachment?.[0]?.msgId || sentRes?.message?.msgId || ""
    );
    const isImg = /\.(?:png|jpe?g|webp|gif)$/i.test(safeFileName);
    const captionClean = (params.caption || "").trim();
    const displayContent = isImg
      ? captionClean
        ? `[Hình ảnh: ${safeFileName}]\n${captionClean}`
        : `[Hình ảnh: ${safeFileName}]`
      : captionClean
      ? `[Tệp đính kèm: ${safeFileName}]\n${captionClean}`
      : `[Tệp đính kèm: ${safeFileName}]`;
    db.prepare(
      `INSERT INTO zalo_personal_messages
        (id, account_id, thread_id, thread_type, msg_id, sender_id, sender_name, is_self, content, msg_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      `zpm-${crypto.randomBytes(6).toString("hex")}`,
      handle.accountId,
      targetThreadId,
      params.threadType === 1 ? 1 : 0,
      sentMsgId,
      handle.ownId || "",
      handle.displayName || "Bạn",
      displayContent,
      isImg ? "image" : "file",
      nowIso
    );
    upsertThreadFromMessage({
      accountId: handle.accountId,
      threadId: targetThreadId,
      threadType: params.threadType === 1 ? 1 : 0,
      fallbackTitle:
        params.threadType === 1
          ? `Nhóm ${targetThreadId.slice(-6)}`
          : `Zalo ${targetThreadId.slice(-6)}`,
      preview: `${handle.displayName || "Bạn"}: ${displayContent}`,
      isSelf: true,
      msgIso: nowIso,
    });
    emitZaloLiveEvent({
      type: "message",
      accountId: handle.accountId,
      threadId: targetThreadId,
    });
  } catch {
    // non-fatal
  }

  return { delivered: true, accountName: handle.displayName };
}

/**
 * Helper for Bot Potato OS (Zalo Bot) & Telegram Bot:
 * Lets the owner type "/nhom" or "/tomtat <tên nhóm>" on his phone to get live digests of monitored Zalo groups!
 */
export async function buildZaloGroupsDigestForBot(query?: string): Promise<string> {
  const accounts = listZaloPersonalAccounts();
  if (accounts.length === 0) {
    return 'Chưa có tài khoản Zalo Cá Nhân (Quét QR) nào được nối trên Potato OS. Anh vào tab "Bot Zalo / Tele" → bấm "Kết nối Zalo Cá Nhân (QR)" nhé!';
  }

  const allThreads = listZaloPersonalThreads({ onlyMonitored: true, limit: 60 });
  const q = (query || "").trim().toLowerCase();

  if (!q) {
    const activeThreads = allThreads
      .filter((t) => t.messageCount > 0 || t.threadType === 1)
      .slice(0, 12);
    if (activeThreads.length === 0) {
      return "Đã nối Zalo Cá Nhân nhưng chưa thấy nhóm/tin nhắn nào được ghi nhận. Anh bấm Đồng bộ nhóm trên Potato OS nhé!";
    }
    return (
      `👀 CÁC NHÓM & CHAT ZALO ĐANG THEO DÕI (${activeThreads.length})\n\n` +
      activeThreads
        .map(
          (t, i) =>
            `${i + 1}. ${t.threadType === 1 ? "👥" : "👤"} ${t.title} (${t.messageCount} tin)${
              t.lastMessagePreview ? `\n   ↳ ${t.lastMessagePreview.slice(0, 75)}` : ""
            }`
        )
        .join("\n") +
      `\n\n💡 Nhắn "/tomtat <tên nhóm>" để AI tóm tắt chi tiết nhóm đó ngay!`
    );
  }

  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");
  const normQ = norm(q);
  const matched = allThreads.find(
    (t) => norm(t.title).includes(normQ) || norm(t.aliasName || "").includes(normQ)
  );
  if (!matched) {
    return `Không tìm thấy nhóm/chat Zalo nào khớp "${query}". Anh nhắn /nhom để xem danh sách các nhóm đang theo dõi nhé!`;
  }

  const res = await summarizeZaloThread({
    accountId: matched.accountId,
    threadId: matched.threadId,
    limit: 60,
  });
  return `📊 TÓM TẮT ZALO: ${res.threadTitle.toUpperCase()} (${res.messageCount} tin)\n\n${res.summary}`;
}
