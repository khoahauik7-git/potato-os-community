import crypto from "node:crypto";
import { getDb, getUserById, type UserRecord } from "./db";
import type { Role } from "./constants";

export type TaskPriority = "low" | "normal" | "high";
export type TaskStatus = "todo" | "in_progress" | "done" | "cancelled";

export interface TaskRecord {
  id: string;
  shortCode: string;
  title: string;
  description: string;
  projectId: string;
  assigneeUserId: string | null;
  assigneeName: string;
  createdByUserId: string;
  sourceChannelId: string;
  sourceChatId: string;
  priority: TaskPriority;
  dueText: string;
  status: TaskStatus;
  completionNote: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface StaffContact {
  id: string;
  name: string;
  email: string;
  role: Role;
  bus: string[];
  telegramChatId: string;
  zaloChatId: string;
}

interface RawTaskRow {
  id: string;
  short_code: string;
  title: string;
  description: string;
  project_id: string;
  assignee_user_id: string | null;
  assignee_name: string;
  created_by_user_id: string;
  source_channel_id: string;
  source_chat_id: string;
  priority: string;
  due_text: string;
  status: string;
  completion_note: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

function toTaskRecord(row: RawTaskRow): TaskRecord {
  return {
    id: row.id,
    shortCode: row.short_code || row.id.slice(-4).toUpperCase(),
    title: row.title,
    description: row.description || "",
    projectId: row.project_id || "00-ecosystem",
    assigneeUserId: row.assignee_user_id || null,
    assigneeName: row.assignee_name || "",
    createdByUserId: row.created_by_user_id || "",
    sourceChannelId: row.source_channel_id || "",
    sourceChatId: row.source_chat_id || "",
    priority:
      row.priority === "high" || row.priority === "low" ? row.priority : "normal",
    dueText: row.due_text || "",
    status:
      row.status === "in_progress" ||
      row.status === "done" ||
      row.status === "cancelled"
        ? row.status
        : "todo",
    completionNote: row.completion_note || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || null,
  };
}

function normalizeVn(text: string): string {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .trim();
}

export function listStaffContacts(): StaffContact[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, email, role, telegram_chat_id, zalo_chat_id
       FROM users
       WHERE is_active = 1
       ORDER BY created_at ASC`
    )
    .all() as Array<{
    id: string;
    name: string;
    email: string;
    role: Role;
    telegram_chat_id: string;
    zalo_chat_id: string;
  }>;

  const buStmt = db.prepare(
    `SELECT bu_id FROM user_bus WHERE user_id = ? ORDER BY bu_id`
  );

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    role: r.role,
    bus: (buStmt.all(r.id) as Array<{ bu_id: string }>).map((b) => b.bu_id),
    telegramChatId: (r.telegram_chat_id || "").trim(),
    zaloChatId: (r.zalo_chat_id || "").trim(),
  }));
}

export function findStaffByBotChatId(
  platform: "telegram" | "zalo_bot" | "zalo_oa",
  chatId: string
): UserRecord | null {
  const clean = (chatId || "").trim();
  if (!clean) return null;
  const db = getDb();
  const col = platform === "telegram" ? "telegram_chat_id" : "zalo_chat_id";
  const row = db
    .prepare(
      `SELECT id FROM users WHERE is_active = 1 AND ${col} = ? LIMIT 1`
    )
    .get(clean) as { id: string } | undefined;
  return row ? getUserById(row.id) : null;
}

export function findStaffByMention(text: string): StaffContact | null {
  const normText = normalizeVn(text);
  if (!normText) return null;
  const staff = listStaffContacts();

  // Score each staff member by first name / full name / email prefix match
  let best: { member: StaffContact; score: number } | null = null;
  for (const m of staff) {
    const cleanFull = normalizeVn(m.name.replace(/\([^)]*\)/g, " ").trim());
    const tokens = cleanFull
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !["anh", "chi", "em", "founder"].includes(t));
    const emailPrefix = normalizeVn(m.email.split("@")[0] || "");

    let score = 0;
    if (cleanFull && normText.includes(cleanFull)) score += 10;
    for (const tok of tokens) {
      const re = new RegExp(`(?:^|[\\s,.!?@])${tok}(?=$|[\\s,.!?;:])`, "i");
      if (re.test(normText)) score += 6;
    }
    if (emailPrefix.length >= 3 && normText.includes(emailPrefix)) score += 4;

    if (score > 0 && (!best || score > best.score)) {
      best = { member: m, score };
    }
  }
  return best?.member || null;
}

function nextShortCode(): string {
  const db = getDb();
  const row = db.prepare(`SELECT COUNT(*) as c FROM tasks`).get() as {
    c: number;
  };
  const num = (row?.c || 0) + 1;
  return `T-${String(num).padStart(2, "0")}`;
}

export function createTask(input: {
  title: string;
  description?: string;
  projectId?: string;
  assigneeUserId?: string | null;
  assigneeName?: string;
  createdByUserId?: string;
  sourceChannelId?: string;
  sourceChatId?: string;
  priority?: TaskPriority;
  dueText?: string;
}): TaskRecord {
  const db = getDb();
  const id = `task-${crypto.randomBytes(5).toString("hex")}`;
  const shortCode = nextShortCode();
  const now = new Date().toISOString();

  let assigneeUserId = input.assigneeUserId || null;
  let assigneeName = (input.assigneeName || "").trim();

  if (assigneeUserId && !assigneeName) {
    const u = getUserById(assigneeUserId);
    if (u) assigneeName = u.name;
  } else if (!assigneeUserId && assigneeName) {
    const matched = findStaffByMention(assigneeName);
    if (matched) {
      assigneeUserId = matched.id;
      assigneeName = matched.name;
    }
  }

  db.prepare(
    `INSERT INTO tasks
      (id, short_code, title, description, project_id, assignee_user_id, assignee_name, created_by_user_id, source_channel_id, source_chat_id, priority, due_text, status, completion_note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo', '', ?, ?)`
  ).run(
    id,
    shortCode,
    input.title.trim().slice(0, 220),
    (input.description || "").trim().slice(0, 2000),
    (input.projectId || "00-ecosystem").trim() || "00-ecosystem",
    assigneeUserId,
    assigneeName,
    input.createdByUserId || "",
    input.sourceChannelId || "",
    input.sourceChatId || "",
    input.priority === "high" || input.priority === "low"
      ? input.priority
      : "normal",
    (input.dueText || "").trim().slice(0, 120),
    now,
    now
  );

  return getTask(id)!;
}

export function getTask(id: string): TaskRecord | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM tasks WHERE id = ?`)
    .get(id) as RawTaskRow | undefined;
  return row ? toTaskRecord(row) : null;
}

export function findTaskByCodeOrQuery(
  query: string,
  assigneeUserId?: string | null
): TaskRecord | null {
  const db = getDb();
  const clean = (query || "").trim();

  // 1. Exact short code like T-01, T01, #01
  const codeMatch = clean.match(/\bT-?(\d{1,4})\b/i);
  if (codeMatch) {
    const code = `T-${codeMatch[1].padStart(2, "0")}`;
    const row = db
      .prepare(`SELECT * FROM tasks WHERE UPPER(short_code) = ? LIMIT 1`)
      .get(code.toUpperCase()) as RawTaskRow | undefined;
    if (row) return toTaskRecord(row);
  }

  // 2. Match open tasks by keyword or assignee
  const openTasks = listTasks({ onlyOpen: true, limit: 40 });
  if (assigneeUserId) {
    const mine = openTasks.filter((t) => t.assigneeUserId === assigneeUserId);
    if (mine.length === 1) return mine[0];
    if (mine.length > 0 && clean) {
      const normQ = normalizeVn(clean);
      const hit = mine.find((t) => normalizeVn(t.title).includes(normQ));
      if (hit) return hit;
    }
    if (mine.length > 0) return mine[0];
  }

  if (clean) {
    const normQ = normalizeVn(clean);
    const hit = openTasks.find(
      (t) =>
        normalizeVn(t.shortCode) === normQ ||
        normalizeVn(t.title).includes(normQ)
    );
    if (hit) return hit;
  }

  return openTasks[0] || null;
}

export function listTasks(filter?: {
  projectId?: string;
  status?: TaskStatus;
  onlyOpen?: boolean;
  assigneeUserId?: string;
  limit?: number;
}): TaskRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filter?.projectId && filter.projectId !== "all") {
    clauses.push("project_id = ?");
    params.push(filter.projectId);
  }
  if (filter?.status) {
    clauses.push("status = ?");
    params.push(filter.status);
  } else if (filter?.onlyOpen) {
    clauses.push("status IN ('todo', 'in_progress')");
  }
  if (filter?.assigneeUserId) {
    clauses.push("assignee_user_id = ?");
    params.push(filter.assigneeUserId);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const lim = Math.min(200, Math.max(1, filter?.limit ?? 80));
  params.push(lim);

  const rows = db
    .prepare(
      `SELECT * FROM tasks ${where}
       ORDER BY
         CASE status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 WHEN 'done' THEN 2 ELSE 3 END,
         CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
         created_at DESC
       LIMIT ?`
    )
    .all(...params) as unknown as RawTaskRow[];

  return rows.map(toTaskRecord);
}

export function updateTask(
  id: string,
  patch: {
    title?: string;
    description?: string;
    projectId?: string;
    assigneeUserId?: string | null;
    assigneeName?: string;
    priority?: TaskPriority;
    dueText?: string;
    status?: TaskStatus;
    completionNote?: string;
  }
): TaskRecord | null {
  const existing = getTask(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextStatus = patch.status || existing.status;
  const completedAt =
    nextStatus === "done"
      ? existing.completedAt || now
      : nextStatus === "todo" || nextStatus === "in_progress"
      ? null
      : existing.completedAt;

  let assigneeUserId =
    patch.assigneeUserId !== undefined
      ? patch.assigneeUserId
      : existing.assigneeUserId;
  let assigneeName =
    patch.assigneeName !== undefined
      ? patch.assigneeName.trim()
      : existing.assigneeName;
  if (assigneeUserId && patch.assigneeName === undefined) {
    const u = getUserById(assigneeUserId);
    if (u) assigneeName = u.name;
  }

  const db = getDb();
  db.prepare(
    `UPDATE tasks
     SET title = ?, description = ?, project_id = ?, assignee_user_id = ?, assignee_name = ?,
         priority = ?, due_text = ?, status = ?, completion_note = ?, updated_at = ?, completed_at = ?
     WHERE id = ?`
  ).run(
    patch.title !== undefined && patch.title.trim()
      ? patch.title.trim().slice(0, 220)
      : existing.title,
    patch.description !== undefined
      ? patch.description.trim().slice(0, 2000)
      : existing.description,
    patch.projectId !== undefined
      ? patch.projectId.trim() || existing.projectId
      : existing.projectId,
    assigneeUserId,
    assigneeName,
    patch.priority || existing.priority,
    patch.dueText !== undefined ? patch.dueText.trim().slice(0, 120) : existing.dueText,
    nextStatus,
    patch.completionNote !== undefined
      ? patch.completionNote.trim().slice(0, 600)
      : existing.completionNote,
    now,
    completedAt,
    id
  );

  return getTask(id);
}

export function deleteTask(id: string): boolean {
  const db = getDb();
  const res = db.prepare(`DELETE FROM tasks WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function countOpenTasks(): number {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) as c FROM tasks WHERE status IN ('todo', 'in_progress')`
    )
    .get() as { c: number };
  return row?.c || 0;
}
