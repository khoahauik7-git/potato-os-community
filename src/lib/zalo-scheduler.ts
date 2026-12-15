import crypto from "node:crypto";
import { getDb } from "./db";
import { normalizeVnText } from "./zalo-search";

export type ScheduleType = "once" | "daily" | "weekly" | "interval";
export type ScheduleTargetKind = "zalo_personal" | "bot_chat";

export interface ScheduledMessageRecord {
  id: string;
  shortCode: string;
  targetKind: ScheduleTargetKind;
  accountId: string;
  channelId: string;
  notifyChatId: string;
  threadId: string;
  threadType: 0 | 1;
  targetLabel: string;
  messageText: string;
  scheduleType: ScheduleType;
  scheduleLabel: string;
  timeOfDay: string;
  daysOfWeek: number[];
  intervalMinutes: number;
  nextRunAt: string;
  lastRunAt: string | null;
  runCount: number;
  enabled: boolean;
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

interface RawScheduledRow {
  id: string;
  short_code: string;
  target_kind: string;
  account_id: string;
  channel_id: string;
  notify_chat_id: string;
  thread_id: string;
  thread_type: number;
  target_label: string;
  message_text: string;
  schedule_type: string;
  schedule_label: string;
  time_of_day: string;
  days_of_week: string;
  interval_minutes: number;
  next_run_at: string;
  last_run_at: string | null;
  run_count: number;
  enabled: number;
  last_error: string;
  created_at: string;
  updated_at: string;
}

export interface ParsedScheduleSpec {
  scheduleType: ScheduleType;
  scheduleLabel: string;
  timeOfDay: string; // "HH:MM"
  daysOfWeek: number[]; // JS getDay(): 0=CN, 1=T2 ... 6=T7
  intervalMinutes: number;
  nextRunAt: string; // ISO UTC
  matchedPhrase: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatVnDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())} ngày ${pad2(d.getDate())}/${pad2(
    d.getMonth() + 1
  )}/${d.getFullYear()}`;
}

function dayNumToVnLabel(day: number): string {
  if (day === 0) return "CN";
  return `T${day + 1}`;
}

function parseTimeOfDay(rawNorm: string): {
  hour: number;
  minute: number;
  matched: string;
} | null {
  // Match "6h sáng", "6h02 phút mỗi sáng", "6h30", "08:15", "8 giờ 30 tối", "14h", "7g30"
  const m = rawNorm.match(
    /\b(\d{1,2})\s*(?:h|g|gio|:)\s*(\d{1,2})?\s*(?:phut|p)?\s*(?:moi\s+)?(sang|trua|chieu|toi|dem|am|pm)?\b/i
  );
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const period = (m[3] || "").toLowerCase();
  if (Number.isNaN(hour) || Number.isNaN(minute) || hour > 23 || minute > 59) {
    return null;
  }
  if ((period === "chieu" || period === "toi" || period === "pm") && hour >= 1 && hour <= 11) {
    hour += 12;
  } else if (period === "trua" && hour >= 1 && hour <= 3) {
    hour += 12;
  } else if ((period === "sang" || period === "am" || period === "dem") && hour === 12) {
    hour = 0;
  }
  return { hour, minute, matched: m[0] };
}

function parseDaysOfWeek(rawNorm: string): number[] {
  const days = new Set<number>();

  // Range: "thứ 2 đến thứ 6" / "t2-t6" / "ngay trong tuan"
  if (/(?:thu\s*2\s*(?:den|toi|-)\s*thu\s*6|t2\s*-\s*t6|ngay\s+trong\s+tuan|ngay\s+lam\s+viec)/i.test(rawNorm)) {
    [1, 2, 3, 4, 5].forEach((d) => days.add(d));
  }
  if (/(?:cuoi\s+tuan)/i.test(rawNorm)) {
    days.add(6);
    days.add(0);
  }

  // Individual weekdays: "thứ 2", "t2", "thứ hai"..."thứ 7", "chủ nhật", "cn"
  const numMatches = rawNorm.matchAll(/\b(?:thu\s*|t)([2-7])\b/gi);
  for (const m of numMatches) {
    const vnNum = Number(m[1]); // 2..7 -> JS 1..6
    if (vnNum >= 2 && vnNum <= 7) days.add(vnNum - 1);
  }
  if (/\bthu\s+hai\b/i.test(rawNorm)) days.add(1);
  if (/\bthu\s+ba\b/i.test(rawNorm)) days.add(2);
  if (/\bthu\s+tu\b/i.test(rawNorm)) days.add(3);
  if (/\bthu\s+nam\b/i.test(rawNorm)) days.add(4);
  if (/\bthu\s+sau\b/i.test(rawNorm)) days.add(5);
  if (/\bthu\s+bay\b/i.test(rawNorm)) days.add(6);
  if (/\b(?:chu\s+nhat|cn)\b/i.test(rawNorm)) days.add(0);

  return Array.from(days).sort((a, b) => a - b);
}

/**
 * Computes the next firing Date (local machine timezone = VN UTC+7) strictly after `fromDate`.
 */
export function computeNextRunDate(params: {
  scheduleType: ScheduleType;
  timeOfDay: string;
  daysOfWeek: number[];
  intervalMinutes: number;
  fromDate?: Date;
}): Date {
  const now = params.fromDate ? new Date(params.fromDate.getTime()) : new Date();

  if (params.scheduleType === "interval") {
    const mins = Math.max(1, params.intervalMinutes || 60);
    return new Date(now.getTime() + mins * 60 * 1000);
  }

  const [hhStr, mmStr] = (params.timeOfDay || "08:00").split(":");
  const hh = Math.min(23, Math.max(0, Number(hhStr) || 8));
  const mm = Math.min(59, Math.max(0, Number(mmStr) || 0));

  if (params.scheduleType === "weekly" && params.daysOfWeek.length > 0) {
    for (let offset = 0; offset <= 7; offset++) {
      const cand = new Date(now.getTime());
      cand.setDate(cand.getDate() + offset);
      cand.setHours(hh, mm, 0, 0);
      if (params.daysOfWeek.includes(cand.getDay()) && cand.getTime() > now.getTime() + 5000) {
        return cand;
      }
    }
  }

  // Daily or next upcoming occurrence of HH:MM
  const cand = new Date(now.getTime());
  cand.setHours(hh, mm, 0, 0);
  if (cand.getTime() <= now.getTime() + 5000) {
    cand.setDate(cand.getDate() + 1);
  }
  return cand;
}

/**
 * Parses Vietnamese schedule & recurrence expressions into a concrete ParsedScheduleSpec.
 * Returns null if the text does not contain a recognizable schedule/timer expression.
 */
export function parseVietnameseSchedule(
  rawText: string,
  nowDate = new Date()
): ParsedScheduleSpec | null {
  const norm = normalizeVnText(rawText);
  if (!norm) return null;

  // 1. Recurring interval: "mỗi 30 phút", "cứ 2 tiếng", "lặp lại 1 giờ 1 lần", "mỗi 2h"
  const intervalMatch =
    norm.match(
      /(?:moi|cu|lap\s+lai\s+(?:moi\s+)?)\s*(\d{1,3})\s*(phut|p|tieng|gio|h)\b(?:\s*(?:1|mot)\s*lan)?/i
    ) ||
    norm.match(/\b(\d{1,3})\s*(phut|tieng|gio)\s*(?:1|mot)\s*lan\b/i);
  if (intervalMatch) {
    const qty = Math.max(1, Number(intervalMatch[1]));
    const unit = intervalMatch[2].toLowerCase();
    const isHours = unit === "tieng" || unit === "gio" || unit === "h";
    const intervalMinutes = isHours ? qty * 60 : qty;
    if (intervalMinutes >= 1 && intervalMinutes <= 7 * 24 * 60) {
      const next = new Date(nowDate.getTime() + intervalMinutes * 60 * 1000);
      return {
        scheduleType: "interval",
        scheduleLabel: isHours
          ? `Lặp lại mỗi ${qty} giờ`
          : `Lặp lại mỗi ${qty} phút`,
        timeOfDay: "",
        daysOfWeek: [],
        intervalMinutes,
        nextRunAt: next.toISOString(),
        matchedPhrase: intervalMatch[0],
      };
    }
  }

  // 2. Relative one-shot offset: "sau 15 phút", "30 phút nữa", "sau 2 tiếng", "1 giờ nữa"
  const relMatch =
    norm.match(/\bsau\s+(\d{1,3})\s*(phut|p|tieng|gio|h)\b/i) ||
    norm.match(/\b(\d{1,3})\s*(phut|tieng|gio)\s+nua\b/i);
  if (relMatch) {
    const qty = Math.max(1, Number(relMatch[1]));
    const unit = relMatch[2].toLowerCase();
    const isHours = unit === "tieng" || unit === "gio" || unit === "h";
    const mins = isHours ? qty * 60 : qty;
    const next = new Date(nowDate.getTime() + mins * 60 * 1000);
    return {
      scheduleType: "once",
      scheduleLabel: `1 lần lúc ${formatVnDateTime(next.toISOString())}`,
      timeOfDay: `${pad2(next.getHours())}:${pad2(next.getMinutes())}`,
      daysOfWeek: [],
      intervalMinutes: 0,
      nextRunAt: next.toISOString(),
      matchedPhrase: relMatch[0],
    };
  }

  // 3. Weekly recurring: "mỗi thứ 2 lúc 8h30", "hàng tuần thứ 2, 4, 6 lúc 9h", "thứ 2 đến thứ 6 lúc 8h"
  const days = parseDaysOfWeek(norm);
  const isRecurringHint =
    /(?:moi\s+(?:ngay|sang|trua|chieu|toi|tuan|thu|chu\s+nhat|cuoi\s+tuan)|hang\s+(?:ngay|tuan)|dinh\s+ky|lap\s+lai|thu\s*2\s*(?:den|toi|-)\s*thu\s*6|t2\s*-\s*t6)/i.test(
      norm
    );
  const tod = parseTimeOfDay(norm);

  if (days.length > 0 && (isRecurringHint || tod)) {
    const hour = tod?.hour ?? 8;
    const minute = tod?.minute ?? 0;
    const timeOfDay = `${pad2(hour)}:${pad2(minute)}`;
    const schedType: ScheduleType = isRecurringHint || days.length > 1 ? "weekly" : "once";
    const next = computeNextRunDate({
      scheduleType: "weekly",
      timeOfDay,
      daysOfWeek: days,
      intervalMinutes: 0,
      fromDate: nowDate,
    });
    const daysText =
      days.length === 5 && days.join(",") === "1,2,3,4,5"
        ? "T2–T6"
        : days.map(dayNumToVnLabel).join(", ");
    return {
      scheduleType: schedType,
      scheduleLabel:
        schedType === "weekly"
          ? `Lặp lại hàng tuần (${daysText}) lúc ${timeOfDay}`
          : `1 lần lúc ${formatVnDateTime(next.toISOString())}`,
      timeOfDay,
      daysOfWeek: days,
      intervalMinutes: 0,
      nextRunAt: next.toISOString(),
      matchedPhrase: tod?.matched || daysText,
    };
  }

  // 4. Daily recurring: "mỗi ngày lúc 6h", "6h sáng mỗi ngày", "hàng ngày 8h30", "mỗi sáng 6h"
  const isDaily =
    /(?:moi\s+(?:ngay|sang|trua|chieu|toi)|hang\s+ngay|ngay\s+nao\s+cung)/i.test(norm);
  if (isDaily) {
    let hour = tod?.hour ?? 8;
    const minute = tod?.minute ?? 0;
    if (!tod) {
      if (norm.includes("moi sang")) hour = 7;
      else if (norm.includes("moi trua")) hour = 12;
      else if (norm.includes("moi chieu")) hour = 17;
      else if (norm.includes("moi toi")) hour = 20;
    }
    const timeOfDay = `${pad2(hour)}:${pad2(minute)}`;
    const next = computeNextRunDate({
      scheduleType: "daily",
      timeOfDay,
      daysOfWeek: [],
      intervalMinutes: 0,
      fromDate: nowDate,
    });
    return {
      scheduleType: "daily",
      scheduleLabel: `Lặp lại mỗi ngày lúc ${timeOfDay}`,
      timeOfDay,
      daysOfWeek: [],
      intervalMinutes: 0,
      nextRunAt: next.toISOString(),
      matchedPhrase: tod?.matched || "mỗi ngày",
    };
  }

  // 5. Specific date or time one-shot: "6h sáng mai", "8h ngày 15/12", "14h30 hôm nay", "lúc 20h"
  const dateMatch = norm.match(/\b(?:ngay\s+)?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  const mentionsTomorrow = /\b(?:ngay\s+mai|sang\s+mai|trua\s+mai|chieu\s+mai|toi\s+mai|mai)\b/i.test(
    norm
  );
  const mentionsDayAfter = /\b(?:ngay\s+kia|mot)\b/i.test(norm);
  const mentionsToday = /\b(?:hom\s+nay|sang\s+nay|trua\s+nay|chieu\s+nay|toi\s+nay|dem\s+nay)\b/i.test(
    norm
  );

  if (tod || dateMatch) {
    const hour = tod?.hour ?? 8;
    const minute = tod?.minute ?? 0;
    const timeOfDay = `${pad2(hour)}:${pad2(minute)}`;
    const target = new Date(nowDate.getTime());

    if (dateMatch) {
      const dd = Number(dateMatch[1]);
      const mm = Number(dateMatch[2]);
      let yyyy = dateMatch[3] ? Number(dateMatch[3]) : nowDate.getFullYear();
      if (yyyy < 100) yyyy += 2000;
      if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
        target.setFullYear(yyyy, mm - 1, dd);
        target.setHours(hour, minute, 0, 0);
        if (!dateMatch[3] && target.getTime() <= nowDate.getTime()) {
          target.setFullYear(yyyy + 1);
        }
      }
    } else if (mentionsDayAfter) {
      target.setDate(target.getDate() + 2);
      target.setHours(hour, minute, 0, 0);
    } else if (mentionsTomorrow) {
      target.setDate(target.getDate() + 1);
      target.setHours(hour, minute, 0, 0);
    } else if (mentionsToday) {
      target.setHours(hour, minute, 0, 0);
      if (target.getTime() <= nowDate.getTime() + 5000) {
        // Requested time today already passed -> advance to tomorrow
        target.setDate(target.getDate() + 1);
      }
    } else {
      // Bare time like "lúc 6h" -> next upcoming 06:00
      target.setHours(hour, minute, 0, 0);
      if (target.getTime() <= nowDate.getTime() + 5000) {
        target.setDate(target.getDate() + 1);
      }
    }

    return {
      scheduleType: "once",
      scheduleLabel: `1 lần lúc ${formatVnDateTime(target.toISOString())}`,
      timeOfDay,
      daysOfWeek: [],
      intervalMinutes: 0,
      nextRunAt: target.toISOString(),
      matchedPhrase: [tod?.matched, dateMatch?.[0]].filter(Boolean).join(" ") || timeOfDay,
    };
  }

  return null;
}

/* ===========================
 * SQLite CRUD for Scheduled Messages
 * =========================== */

function mapRow(r: RawScheduledRow): ScheduledMessageRecord {
  return {
    id: r.id,
    shortCode: r.short_code,
    targetKind: (r.target_kind === "bot_chat" ? "bot_chat" : "zalo_personal") as ScheduleTargetKind,
    accountId: r.account_id,
    channelId: r.channel_id,
    notifyChatId: r.notify_chat_id,
    threadId: r.thread_id,
    threadType: (r.thread_type === 1 ? 1 : 0) as 0 | 1,
    targetLabel: r.target_label,
    messageText: r.message_text,
    scheduleType: (r.schedule_type as ScheduleType) || "once",
    scheduleLabel: r.schedule_label,
    timeOfDay: r.time_of_day,
    daysOfWeek: (r.days_of_week || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number)
      .filter((n) => !Number.isNaN(n)),
    intervalMinutes: Number(r.interval_minutes || 0),
    nextRunAt: r.next_run_at,
    lastRunAt: r.last_run_at,
    runCount: Number(r.run_count || 0),
    enabled: r.enabled === 1,
    lastError: r.last_error || "",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function generateNextScheduleCode(): string {
  const db = getDb();
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM scheduled_messages`)
    .get() as { c: number };
  const nextNum = Number(row?.c || 0) + 1;
  return `L-${String(nextNum).padStart(2, "0")}`;
}

export function createScheduledMessage(input: {
  targetKind: ScheduleTargetKind;
  accountId?: string;
  channelId?: string;
  notifyChatId?: string;
  threadId: string;
  threadType?: 0 | 1;
  targetLabel: string;
  messageText: string;
  scheduleType: ScheduleType;
  scheduleLabel: string;
  timeOfDay?: string;
  daysOfWeek?: number[];
  intervalMinutes?: number;
  nextRunAt: string;
}): ScheduledMessageRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const trimmedMsg = input.messageText.trim();
  const daysStr = (input.daysOfWeek || []).join(",");
  const todStr = input.timeOfDay || "";

  // Deduplicate identical active schedules so repeating the same command never creates duplicate sends
  const existing = db
    .prepare(
      `SELECT id FROM scheduled_messages
       WHERE enabled = 1
         AND target_kind = ?
         AND thread_id = ?
         AND schedule_type = ?
         AND time_of_day = ?
         AND days_of_week = ?
         AND interval_minutes = ?
         AND message_text = ?
       LIMIT 1`
    )
    .get(
      input.targetKind,
      input.threadId,
      input.scheduleType,
      todStr,
      daysStr,
      Number(input.intervalMinutes || 0),
      trimmedMsg
    ) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE scheduled_messages
       SET account_id = ?, channel_id = ?, notify_chat_id = ?, target_label = ?,
           schedule_label = ?, next_run_at = ?, last_error = '', updated_at = ?
       WHERE id = ?`
    ).run(
      input.accountId || "",
      input.channelId || "",
      input.notifyChatId || "",
      input.targetLabel,
      input.scheduleLabel,
      input.nextRunAt,
      now,
      existing.id
    );
    ensureScheduledMessagesRunnerStarted();
    return getScheduledMessageById(existing.id)!;
  }

  const id = `sched-${crypto.randomBytes(5).toString("hex")}`;
  const shortCode = generateNextScheduleCode();

  db.prepare(
    `INSERT INTO scheduled_messages
      (id, short_code, target_kind, account_id, channel_id, notify_chat_id, thread_id, thread_type,
       target_label, message_text, schedule_type, schedule_label, time_of_day, days_of_week,
       interval_minutes, next_run_at, enabled, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '', ?, ?)`
  ).run(
    id,
    shortCode,
    input.targetKind,
    input.accountId || "",
    input.channelId || "",
    input.notifyChatId || "",
    input.threadId,
    input.threadType === 1 ? 1 : 0,
    input.targetLabel,
    trimmedMsg,
    input.scheduleType,
    input.scheduleLabel,
    todStr,
    daysStr,
    Number(input.intervalMinutes || 0),
    input.nextRunAt,
    now,
    now
  );

  ensureScheduledMessagesRunnerStarted();
  return getScheduledMessageById(id)!;
}

export function getScheduledMessageById(id: string): ScheduledMessageRecord | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM scheduled_messages WHERE id = ?`)
    .get(id) as unknown as RawScheduledRow | undefined;
  return row ? mapRow(row) : null;
}

export function findScheduledMessageByCodeOrQuery(
  query: string
): ScheduledMessageRecord | null {
  const q = (query || "").trim();
  if (!q) return null;
  const db = getDb();

  // Direct short_code match (e.g. L-01, l1, L01)
  const codeM = q.match(/^l-?(\d+)$/i);
  if (codeM) {
    const normalizedCode = `L-${String(Number(codeM[1])).padStart(2, "0")}`;
    const byCode = db
      .prepare(`SELECT * FROM scheduled_messages WHERE upper(short_code) = ? LIMIT 1`)
      .get(normalizedCode) as unknown as RawScheduledRow | undefined;
    if (byCode) return mapRow(byCode);
  }

  const normQ = normalizeVnText(q);
  const all = listScheduledMessages({ onlyEnabled: false, limit: 100 });
  return (
    all.find(
      (s) =>
        normalizeVnText(s.shortCode) === normQ ||
        normalizeVnText(s.targetLabel).includes(normQ) ||
        normalizeVnText(s.messageText).includes(normQ)
    ) || null
  );
}

export function listScheduledMessages(opts?: {
  onlyEnabled?: boolean;
  limit?: number;
}): ScheduledMessageRecord[] {
  const db = getDb();
  const limit = Math.min(200, Math.max(1, opts?.limit ?? 50));
  const sql = opts?.onlyEnabled
    ? `SELECT * FROM scheduled_messages WHERE enabled = 1 ORDER BY next_run_at ASC LIMIT ?`
    : `SELECT * FROM scheduled_messages ORDER BY enabled DESC, next_run_at ASC LIMIT ?`;
  const rows = db.prepare(sql).all(limit) as unknown as RawScheduledRow[];
  return rows.map(mapRow);
}

export function toggleScheduledMessage(
  id: string,
  enabled: boolean
): ScheduledMessageRecord | null {
  const existing = getScheduledMessageById(id);
  if (!existing) return null;
  const db = getDb();
  const now = new Date();
  let nextRunAt = existing.nextRunAt;
  if (enabled && Date.parse(nextRunAt) <= now.getTime()) {
    nextRunAt = computeNextRunDate({
      scheduleType: existing.scheduleType,
      timeOfDay: existing.timeOfDay,
      daysOfWeek: existing.daysOfWeek,
      intervalMinutes: existing.intervalMinutes,
      fromDate: now,
    }).toISOString();
  }
  db.prepare(
    `UPDATE scheduled_messages SET enabled = ?, next_run_at = ?, last_error = '', updated_at = ? WHERE id = ?`
  ).run(enabled ? 1 : 0, nextRunAt, now.toISOString(), id);
  return getScheduledMessageById(id);
}

export function deleteScheduledMessage(id: string): boolean {
  const db = getDb();
  const res = db.prepare(`DELETE FROM scheduled_messages WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function updateScheduledMessageTarget(params: {
  id: string;
  targetKind: ScheduleTargetKind;
  accountId?: string;
  threadId: string;
  threadType: 0 | 1;
  targetLabel: string;
  reenable?: boolean;
}): ScheduledMessageRecord | null {
  const existing = getScheduledMessageById(params.id);
  if (!existing) return null;
  const db = getDb();
  const now = new Date();
  let nextRunAt = existing.nextRunAt;
  if (params.reenable && Date.parse(nextRunAt) <= now.getTime()) {
    nextRunAt = computeNextRunDate({
      scheduleType: existing.scheduleType,
      timeOfDay: existing.timeOfDay,
      daysOfWeek: existing.daysOfWeek,
      intervalMinutes: existing.intervalMinutes,
      fromDate: now,
    }).toISOString();
  }
  db.prepare(
    `UPDATE scheduled_messages
     SET target_kind = ?, account_id = ?, thread_id = ?, thread_type = ?, target_label = ?,
         enabled = CASE WHEN ? = 1 THEN 1 ELSE enabled END,
         next_run_at = ?, last_error = '', updated_at = ?
     WHERE id = ?`
  ).run(
    params.targetKind,
    params.accountId || "",
    params.threadId,
    params.threadType,
    params.targetLabel,
    params.reenable ? 1 : 0,
    nextRunAt,
    now.toISOString(),
    params.id
  );
  return getScheduledMessageById(params.id);
}

/* ===========================
 * Background Runner (15s tick)
 * =========================== */

type DeliveryHandler = (job: ScheduledMessageRecord) => Promise<void>;

interface SchedulerRuntime {
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  inFlight: Set<string>;
  handler: DeliveryHandler | null;
}

const SCHED_KEY = "__potatoScheduledMessagesRuntime__";

function getSchedulerRuntime(): SchedulerRuntime {
  const g = globalThis as unknown as Record<string, SchedulerRuntime | undefined>;
  if (!g[SCHED_KEY]) {
    g[SCHED_KEY] = {
      started: false,
      timer: null,
      inFlight: new Set(),
      handler: null,
    };
  }
  return g[SCHED_KEY]!;
}

export function registerScheduledDeliveryHandler(handler: DeliveryHandler): void {
  const rt = getSchedulerRuntime();
  rt.handler = handler;
  ensureScheduledMessagesRunnerStarted();
}

export async function runScheduledMessageNow(
  id: string,
  advanceSchedule = true
): Promise<{ ok: boolean; error?: string }> {
  const rt = getSchedulerRuntime();
  const job = getScheduledMessageById(id);
  if (!job) return { ok: false, error: "Không tìm thấy lịch gửi tin này." };
  if (!rt.handler) {
    return { ok: false, error: "Bộ gửi lịch nền chưa khởi tạo xong." };
  }
  if (rt.inFlight.has(id)) {
    return { ok: false, error: "Lịch này đang được xử lý." };
  }

  rt.inFlight.add(id);
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  // Advance or disable BEFORE sending so a crash/restart never double-sends
  if (advanceSchedule) {
    if (job.scheduleType === "once") {
      db.prepare(
        `UPDATE scheduled_messages SET enabled = 0, last_run_at = ?, run_count = run_count + 1, updated_at = ? WHERE id = ?`
      ).run(nowIso, nowIso, id);
    } else {
      const next = computeNextRunDate({
        scheduleType: job.scheduleType,
        timeOfDay: job.timeOfDay,
        daysOfWeek: job.daysOfWeek,
        intervalMinutes: job.intervalMinutes,
        fromDate: now,
      });
      db.prepare(
        `UPDATE scheduled_messages SET next_run_at = ?, last_run_at = ?, run_count = run_count + 1, updated_at = ? WHERE id = ?`
      ).run(next.toISOString(), nowIso, nowIso, id);
    }
  }

  try {
    await rt.handler(job);
    db.prepare(
      `UPDATE scheduled_messages SET last_error = '', updated_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), id);
    return { ok: true };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    db.prepare(
      `UPDATE scheduled_messages SET last_error = ?, updated_at = ? WHERE id = ?`
    ).run(errMsg.slice(0, 300), new Date().toISOString(), id);
    return { ok: false, error: errMsg };
  } finally {
    rt.inFlight.delete(id);
  }
}

async function tickScheduledMessages(): Promise<void> {
  const rt = getSchedulerRuntime();
  if (!rt.handler) return;

  try {
    const db = getDb();
    const nowIso = new Date().toISOString();
    const dueRows = db
      .prepare(
        `SELECT * FROM scheduled_messages
         WHERE enabled = 1 AND next_run_at <= ?
         ORDER BY next_run_at ASC
         LIMIT 10`
      )
      .all(nowIso) as unknown as RawScheduledRow[];

    for (const r of dueRows) {
      if (rt.inFlight.has(r.id)) continue;
      await runScheduledMessageNow(r.id, true).catch(() => undefined);
    }
  } catch {
    // never crash background ticker
  }
}

export function ensureScheduledMessagesRunnerStarted(): void {
  const rt = getSchedulerRuntime();
  if (rt.started) return;
  rt.started = true;
  rt.timer = setInterval(() => {
    void tickScheduledMessages();
  }, 15_000);
  // Don't block process exit during build
  if (typeof rt.timer.unref === "function") {
    rt.timer.unref();
  }
  // Run a quick catch-up check 3 seconds after startup
  const bootTimer = setTimeout(() => {
    void tickScheduledMessages();
  }, 3000);
  if (typeof bootTimer.unref === "function") {
    bootTimer.unref();
  }
}
