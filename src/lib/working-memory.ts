import crypto from "node:crypto";
import { getDb } from "./db";
import {
  getProjectMap,
  MASTER_PROJECT_ID,
  resolveDynamicAssistant,
} from "./projects";
import { normalizeText } from "./vault";

export interface WorkingMemoryItem {
  id: string;
  user_id: string;
  conversation_id: string;
  assistant_id: string;
  assistant_name: string;
  bu_id: string;
  bu_label: string;
  model_id: string;
  topic: string;
  summary: string;
  created_at: string;
}

const RETENTION_HOURS = 72;
const MAX_ITEMS_PER_USER = 40;

function cleanSnippet(raw: string, maxLen: number): string {
  return raw
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/^>.*$/gm, "")
    .replace(/[#*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function recordWorkingMemory(params: {
  userId: string;
  conversationId: string;
  assistantId: string;
  modelId: string;
  userMessage: string;
  assistantReply: string;
}): void {
  const assistant = resolveDynamicAssistant(params.assistantId);
  // Never pollute Working Memory with Free / Off-topic chats
  if (assistant.kind === "free") return;

  const db = getDb();
  const buId = assistant.projectId || assistant.focusBu || MASTER_PROJECT_ID;

  const topic = cleanSnippet(params.userMessage, 110);
  const summary = cleanSnippet(params.assistantReply, 380);
  if (!topic || !summary) return;

  const id = `wm-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO working_memory (id, user_id, conversation_id, assistant_id, bu_id, model_id, topic, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.conversationId,
    assistant.id,
    buId,
    params.modelId,
    topic,
    summary,
    now
  );

  // Prune older than 72h & cap total entries per user
  const cutoffIso = new Date(
    Date.now() - RETENTION_HOURS * 3600 * 1000
  ).toISOString();
  db.prepare(
    "DELETE FROM working_memory WHERE user_id = ? AND created_at < ?"
  ).run(params.userId, cutoffIso);

  db.prepare(
    `DELETE FROM working_memory
     WHERE user_id = ? AND id NOT IN (
       SELECT id FROM working_memory
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?
     )`
  ).run(params.userId, params.userId, MAX_ITEMS_PER_USER);
}

export function listWorkingMemory(
  userId: string,
  limit = 20
): WorkingMemoryItem[] {
  const db = getDb();
  const cutoffIso = new Date(
    Date.now() - RETENTION_HOURS * 3600 * 1000
  ).toISOString();

  const rows = db
    .prepare(
      `SELECT id, user_id, conversation_id, assistant_id, bu_id, model_id, topic, summary, created_at
       FROM working_memory
       WHERE user_id = ? AND created_at >= ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, cutoffIso, limit) as Array<{
    id: string;
    user_id: string;
    conversation_id: string;
    assistant_id: string;
    bu_id: string;
    model_id: string;
    topic: string;
    summary: string;
    created_at: string;
  }>;

  const projMap = getProjectMap();

  return rows.map((r) => {
    const asst = resolveDynamicAssistant(r.assistant_id);
    const proj = projMap[r.bu_id];
    return {
      ...r,
      assistant_name: asst?.name || r.assistant_id,
      bu_label: proj?.shortName || r.bu_id,
    };
  });
}

/**
 * Retrieve top relevant + recent Working Memory entries from OTHER panes/conversations
 * respecting STRICT 1-WAY project boundaries:
 * - allowedProjectIds === null (Não Tổng): reads across ALL projects
 * - allowedProjectIds === [...] (Project A with 1-way links [B, C]): ONLY reads from [A, B, C, 00-ecosystem]
 */
export function selectCrossPaneWorkingMemory(params: {
  userId: string;
  excludeConversationId?: string;
  allowedProjectIds?: string[] | null;
  query: string;
  maxItems?: number;
}): WorkingMemoryItem[] {
  const {
    userId,
    excludeConversationId,
    allowedProjectIds = null,
    query,
    maxItems = 6,
  } = params;

  const allowedSet =
    Array.isArray(allowedProjectIds) && allowedProjectIds.length > 0
      ? new Set(allowedProjectIds)
      : null;

  const all = listWorkingMemory(userId, 30).filter((item) => {
    if (excludeConversationId && item.conversation_id === excludeConversationId) {
      return false;
    }
    if (allowedSet && !allowedSet.has(item.bu_id)) {
      return false;
    }
    return true;
  });

  if (all.length === 0) return [];

  const qTerms = normalizeText(query)
    .split(" ")
    .filter((t) => t.length >= 2);

  const scored = all.map((item, idx) => {
    const hay = normalizeText(
      `${item.bu_label} ${item.assistant_name} ${item.model_id} ${item.topic} ${item.summary}`
    );
    let score = Math.max(0, 12 - idx);
    for (const term of qTerms) {
      if (hay.includes(term)) score += 4;
    }
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const picked: WorkingMemoryItem[] = [];
  const perConv = new Map<string, number>();
  for (const s of scored) {
    const c = perConv.get(s.item.conversation_id) || 0;
    if (c >= 2) continue;
    perConv.set(s.item.conversation_id, c + 1);
    picked.push(s.item);
    if (picked.length >= maxItems) break;
  }

  return picked;
}

export function deleteWorkingMemoryItem(userId: string, id?: string): void {
  const db = getDb();
  if (id) {
    db.prepare(
      "DELETE FROM working_memory WHERE user_id = ? AND id = ?"
    ).run(userId, id);
  } else {
    db.prepare("DELETE FROM working_memory WHERE user_id = ?").run(userId);
  }
}
