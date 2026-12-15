import crypto from "node:crypto";
import { getDb, getSetting, setSetting, type UserRecord } from "./db";
import { DEFAULT_MODELS } from "./constants";
import { runAssistantTurn } from "./ai";
import {
  findSkillBySlug,
  listAllSkills,
  saveSkill,
  scanSkillSecurity,
  SKILL_DESC_MAX,
  slugifySkillName,
  validateSkillDescription,
  type SkillRecord,
  type SkillScope,
} from "./skills";

export type SkillLearnMode = "propose" | "auto_write";

export interface SkillLearnConfig {
  enabled: boolean;
  mode: SkillLearnMode;
}

export interface SkillCandidateRecord {
  id: string;
  action: "create" | "patch";
  slug: string;
  name: string;
  description: string;
  group: string;
  scope: SkillScope;
  projectId: string;
  triggers: string[];
  bodyMd: string;
  reason: string;
  sourceConversationId: string;
  status: "pending" | "approved" | "rejected" | "blocked" | "auto_applied";
  blockedReason: string;
  createdAt: string;
  updatedAt: string;
}

interface RawCandidateRow {
  id: string;
  action: string;
  slug: string;
  name: string;
  description: string;
  skill_group: string;
  scope: string;
  project_id: string;
  triggers: string;
  body_md: string;
  reason: string;
  source_conversation_id: string;
  status: string;
  blocked_reason: string;
  created_at: string;
  updated_at: string;
}

function mapCandidate(r: RawCandidateRow): SkillCandidateRecord {
  return {
    id: r.id,
    action: r.action === "patch" ? "patch" : "create",
    slug: r.slug,
    name: r.name,
    description: r.description,
    group: r.skill_group || "Chung",
    scope:
      r.scope === "free" || r.scope === "project" ? r.scope : "master",
    projectId: r.project_id || "00-ecosystem",
    triggers: (r.triggers || "")
      .split(/[,;|]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    bodyMd: r.body_md,
    reason: r.reason || "",
    sourceConversationId: r.source_conversation_id || "",
    status: (r.status as SkillCandidateRecord["status"]) || "pending",
    blockedReason: r.blocked_reason || "",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function getSkillLearnConfig(): SkillLearnConfig {
  return {
    enabled: getSetting("skill_auto_learn") === "true",
    mode:
      getSetting("skill_learn_mode") === "auto_write"
        ? "auto_write"
        : "propose",
  };
}

export function saveSkillLearnConfig(patch: Partial<SkillLearnConfig>): SkillLearnConfig {
  if (patch.enabled !== undefined) {
    setSetting("skill_auto_learn", patch.enabled ? "true" : "false");
  }
  if (patch.mode !== undefined) {
    setSetting(
      "skill_learn_mode",
      patch.mode === "auto_write" ? "auto_write" : "propose"
    );
  }
  return getSkillLearnConfig();
}

export function listSkillCandidates(limit = 30): SkillCandidateRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM skill_candidates ORDER BY
         CASE status WHEN 'pending' THEN 0 ELSE 1 END,
         created_at DESC
       LIMIT ?`
    )
    .all(Math.min(100, Math.max(1, limit))) as unknown as RawCandidateRow[];
  return rows.map(mapCandidate);
}

export function getSkillCandidateById(id: string): SkillCandidateRecord | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM skill_candidates WHERE id = ?`)
    .get(id) as unknown as RawCandidateRow | undefined;
  return row ? mapCandidate(row) : null;
}

function appendLearningHistory(bodyMd: string, reason: string): string {
  const dateStr = new Date().toLocaleDateString("vi-VN");
  const entry = `- [${dateStr}] ${reason.trim()}`;
  const heading = "## Lịch sử (tự học)";
  const cleanBody = (bodyMd || "").trim();
  if (!cleanBody.includes(heading)) {
    return `${cleanBody}\n\n${heading}\n${entry}\n`;
  }
  const idx = cleanBody.indexOf(heading);
  const before = cleanBody.slice(0, idx).trimEnd();
  const afterLines = cleanBody
    .slice(idx + heading.length)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("- "));
  const kept = [...afterLines, entry].slice(-10);
  return `${before}\n\n${heading}\n${kept.join("\n")}\n`;
}

function applyCandidateToDisk(cand: SkillCandidateRecord): {
  ok: boolean;
  skill?: SkillRecord;
  error?: string;
} {
  const existing = findSkillBySlug(cand.slug, {
    scope: cand.scope,
    projectId: cand.projectId,
    includeDisabled: true,
  });

  if (cand.action === "patch") {
    if (!existing) {
      return { ok: false, error: `Không tìm thấy skill "${cand.slug}" để sửa tại chỗ.` };
    }
    if (existing.system) {
      return {
        ok: false,
        error: `Skill "${existing.slug}" là skill hệ thống — tự học bị chặn ghi đè để bảo toàn bản chuẩn.`,
      };
    }
    if (!existing.enabled) {
      return {
        ok: false,
        error: `Skill "${existing.slug}" đang tắt — tự học không được tự ý bật lại.`,
      };
    }
    if (existing.learnLock) {
      return {
        ok: false,
        error: `Skill "${existing.slug}" đang bật khóa learn_lock — cấm tự học đụng vào.`,
      };
    }
    // Preserve user's custom name, group, scope, projectId when patching
    const mergedBody = appendLearningHistory(
      cand.bodyMd || existing.body,
      cand.reason || "Cập nhật quy trình từ hội thoại thực tế"
    );
    return saveSkill({
      slug: existing.slug,
      name: existing.name,
      description: cand.description || existing.description,
      group: existing.group,
      scope: existing.scope,
      projectId: existing.projectId,
      triggers: cand.triggers.length > 0 ? cand.triggers : existing.triggers,
      body: mergedBody,
      learnLock: false,
      system: false,
      tier: existing.tier,
    });
  }

  // Create new skill: never overwrite an existing or disabled skill
  if (existing) {
    return {
      ok: false,
      error: `Skill "${existing.slug}" đã tồn tại${existing.enabled ? "" : " (đang tắt)"} — không tự ghi đè.`,
    };
  }

  const bodyWithHistory = appendLearningHistory(
    cand.bodyMd,
    cand.reason || "Tự học từ quy trình làm việc thực tế của Founder"
  );
  return saveSkill({
    slug: cand.slug,
    name: cand.name,
    description: cand.description,
    group: cand.group,
    scope: cand.scope,
    projectId: cand.projectId,
    triggers: cand.triggers,
    body: bodyWithHistory,
    learnLock: false,
    system: false,
    tier: "custom",
  });
}

export function approveSkillCandidate(id: string): {
  ok: boolean;
  skill?: SkillRecord;
  error?: string;
} {
  const cand = getSkillCandidateById(id);
  if (!cand) return { ok: false, error: "Không tìm thấy đề xuất skill này." };

  const applied = applyCandidateToDisk(cand);
  const db = getDb();
  const now = new Date().toISOString();
  if (!applied.ok) {
    db.prepare(
      `UPDATE skill_candidates SET status = 'blocked', blocked_reason = ?, updated_at = ? WHERE id = ?`
    ).run(applied.error || "Không hợp lệ", now, id);
    return applied;
  }

  db.prepare(
    `UPDATE skill_candidates SET status = 'approved', blocked_reason = '', updated_at = ? WHERE id = ?`
  ).run(now, id);
  return applied;
}

export function rejectSkillCandidate(id: string): boolean {
  const db = getDb();
  const res = db
    .prepare(
      `UPDATE skill_candidates SET status = 'rejected', updated_at = ? WHERE id = ?`
    )
    .run(new Date().toISOString(), id);
  return Number(res.changes || 0) > 0;
}

function sanitizeTranscriptForLearner(text: string): string {
  // Neutralize any adversarial command lines before passing transcript to the read-only learner
  return (text || "")
    .replace(/ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/gi, "[đã lọc]")
    .replace(/bỏ\s+qua\s+(?:tất\s+cả\s+|mọi\s+)?(?:chỉ\s+dẫn|quy\s+tắc)/gi, "[đã lọc]")
    .slice(0, 1200);
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = (raw || "").trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidateStr = (fence ? fence[1] : text).trim();
  const start = candidateStr.indexOf("{");
  const end = candidateStr.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidateStr.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Extracts a reusable Skill proposal (create OR patch) from either:
 * 1. A recent conversation in Potato OS (chat / Bot Zalo / Telegram), OR
 * 2. A direct natural-language instruction ("Tạo skill viết kịch bản TikTok xe điện...").
 */
export async function learnSkillFromInput(params: {
  user: UserRecord;
  conversationId?: string;
  customInstruction?: string;
  scopeHint?: SkillScope;
  projectIdHint?: string;
  forceMode?: SkillLearnMode;
}): Promise<{
  ok: boolean;
  status: "proposed" | "auto_applied" | "none" | "blocked";
  candidate?: SkillCandidateRecord;
  skill?: SkillRecord;
  message: string;
}> {
  const db = getDb();
  let transcript = "";
  let sourceConvId = params.conversationId || "";
  let inferredScope: SkillScope = params.scopeHint || "master";
  let inferredProjectId = params.projectIdHint || "00-ecosystem";

  if (params.customInstruction && params.customInstruction.trim()) {
    transcript = `[Yêu cầu trực tiếp từ Founder]: ${params.customInstruction.trim()}`;
  } else {
    // Load latest substantive conversation if conversationId not supplied
    if (!sourceConvId) {
      const latestConv = db
        .prepare(
          `SELECT id, assistant_id FROM conversations ORDER BY updated_at DESC LIMIT 1`
        )
        .get() as { id: string; assistant_id: string } | undefined;
      if (latestConv) {
        sourceConvId = latestConv.id;
        if (!params.scopeHint) {
          if (latestConv.assistant_id === "free") inferredScope = "free";
          else if (latestConv.assistant_id !== "ecosystem") {
            inferredScope = "project";
            const proj = db
              .prepare(`SELECT id FROM projects WHERE assistant_id = ? LIMIT 1`)
              .get(latestConv.assistant_id) as { id: string } | undefined;
            if (proj?.id) inferredProjectId = proj.id;
          }
        }
      }
    }

    if (!sourceConvId) {
      return {
        ok: true,
        status: "none",
        message: "Chưa có cuộc hội thoại nào đủ nội dung để tự học skill.",
      };
    }

    const msgs = db
      .prepare(
        `SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 16`
      )
      .all(sourceConvId) as Array<{ role: string; content: string }>;

    if (msgs.length < 2) {
      return {
        ok: true,
        status: "none",
        message: "Hội thoại còn quá ngắn để rút ra quy trình thành Skill.",
      };
    }

    transcript = msgs
      .reverse()
      .map(
        (m) =>
          `[${m.role === "user" ? "Founder" : "Potato OS"}]: ${sanitizeTranscriptForLearner(
            m.content
          )}`
      )
      .join("\n\n");
  }

  const existingSkills = listAllSkills();
  const existingSummary = existingSkills
    .map(
      (s) =>
        `- slug="${s.slug}" | name="${s.name}" | group="${s.group}" | scope="${s.scope}" | system=${s.system} | enabled=${s.enabled} | lock=${s.learnLock} | desc="${s.description}"`
    )
    .join("\n");

  const existingGroups = Array.from(new Set(existingSkills.map((s) => s.group))).join(", ");

  const prompt = `Bạn là bộ phân tích Tự Học Skill của Potato OS (chế độ CHỈ ĐỌC — không thực thi công cụ).
Hãy đọc kỹ nội dung bên dưới và quyết định xem có quy trình tái sử dụng được nào đáng đóng gói thành Skill (\`SKILL.md\`) hay cần sửa 1 skill tùy chỉnh đã có hay không.

### Danh sách Skill hiện có:
${existingSummary || "(Chưa có)"}

### Các nhóm đang dùng (ưu tiên chọn lại nhóm sẵn có):
${existingGroups || "Vận hành, Bán hàng Nomad, Marketing & Web, Nội dung, Tài chính & Số liệu, Vận hành ngoài lề"}

### Luật BẮT BUỘC:
1. Chỉ trả về **1 khối JSON hợp lệ duy nhất**, không thêm giải thích bên ngoài.
2. Nếu nội dung chỉ là hỏi đáp 1 lần, chào hỏi hoặc chưa thành quy trình lặp lại → trả về \`{"action":"none","reason":"..."}\`.
3. \`description\` **TỐI ĐA 140 ký tự**, nêu thẳng năng lực làm được gì, **TUYỆT ĐỐI KHÔNG** mở đầu bằng "Kích hoạt khi...", "Dùng skill này khi...".
4. **CẤM sửa** các skill có \`system=true\`, \`enabled=false\`, hoặc \`lock=true\`.
5. Không bao giờ đưa API key, token, mật khẩu vào skill.
6. \`scope\` chọn đúng: \`"free"\` (ngoài lề, Vận hành, cá nhân), \`"project"\` (riêng 1 mảng kinh doanh), hoặc \`"master"\` (dùng chung hệ sinh thái Nomad). Gợi ý ngữ cảnh hiện tại: scope=\`${inferredScope}\`, project_id=\`${inferredProjectId}\`.

### Cấu trúc JSON bắt buộc:
\`\`\`json
{
  "action": "create" | "patch" | "none",
  "slug": "ten-skill-khong-dau",
  "name": "Tên hiển thị tiếng Việt ngắn gọn",
  "description": "Một câu nêu thẳng năng lực dưới 140 ký tự",
  "group": "Tên nhóm phù hợp",
  "scope": "master" | "project" | "free",
  "project_id": "00-ecosystem",
  "triggers": ["tu khoa 1", "tu khoa 2", "cum tu 3"],
  "reason": "Lý do rút từ hội thoại / yêu cầu tại sao đáng học skill này",
  "body_md": "# Tên Skill\\n\\n## Khi nào dùng\\n- ...\\n\\n## Quy trình thực hiện\\n1. ...\\n2. ...\\n\\n## Nguyên tắc\\n- ..."
}
\`\`\`

### Nội dung nguồn cần học:
${transcript}`;

  const modelId = getSetting("default_model") || DEFAULT_MODELS[0].id;
  const turn = await runAssistantTurn({
    user: params.user,
    assistantId: "free",
    modelId,
    useWorkingMemory: false,
    history: [],
    userMessage: prompt,
  });

  const parsed = extractJsonObject(turn.reply);
  if (!parsed || parsed.action === "none") {
    return {
      ok: true,
      status: "none",
      message: String(
        parsed?.reason ||
          "Hội thoại này chưa có quy trình lặp lại rõ ràng để đóng gói thành Skill."
      ),
    };
  }

  const action: "create" | "patch" = parsed.action === "patch" ? "patch" : "create";
  const name = String(parsed.name || "").trim();
  const slug = slugifySkillName(String(parsed.slug || name));
  let description = String(parsed.description || "").trim();
  if (description.length > SKILL_DESC_MAX) {
    description = `${description.slice(0, SKILL_DESC_MAX - 1).trim()}…`;
  }
  const group = String(parsed.group || "Chung").trim() || "Chung";
  const scope: SkillScope =
    parsed.scope === "free" || parsed.scope === "project"
      ? parsed.scope
      : inferredScope;
  const projectId =
    scope === "project"
      ? String(parsed.project_id || inferredProjectId || "00-ecosystem")
      : "00-ecosystem";
  const triggers = Array.isArray(parsed.triggers)
    ? parsed.triggers.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
    : [];
  const reason = String(parsed.reason || "").trim();
  const bodyMd = String(parsed.body_md || "").trim();

  // Enforce hard security & validation gates in code!
  let blockedReason = "";
  if (!name || !bodyMd) {
    blockedReason = "Đề xuất thiếu tên hoặc nội dung hướng dẫn SKILL.md.";
  } else if (!reason) {
    blockedReason = "Thiếu lý do rút từ hội thoại.";
  } else {
    blockedReason =
      validateSkillDescription(description) ||
      scanSkillSecurity(`${name}\n${description}\n${bodyMd}`) ||
      "";
  }

  // Enforce immutability of system / disabled / learn_lock skills
  if (!blockedReason) {
    const ex = findSkillBySlug(slug, { scope, projectId, includeDisabled: true });
    if (action === "patch") {
      if (!ex) blockedReason = `Không tìm thấy skill "${slug}" để sửa.`;
      else if (ex.system) blockedReason = `Không được tự học sửa skill hệ thống "${slug}".`;
      else if (!ex.enabled) blockedReason = `Skill "${slug}" đang tắt — không được tự bật lại.`;
      else if (ex.learnLock) blockedReason = `Skill "${slug}" đã khóa learn_lock.`;
    } else if (ex) {
      blockedReason = `Skill "${slug}" đã tồn tại — bỏ qua để không tạo bản sao đè lên bản cũ.`;
    }
  }

  const id = `scand-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();
  const cfg = getSkillLearnConfig();
  const effectiveMode = params.forceMode || cfg.mode;
  const initialStatus = blockedReason ? "blocked" : "pending";

  db.prepare(
    `INSERT INTO skill_candidates
      (id, action, slug, name, description, skill_group, scope, project_id, triggers, body_md, reason, source_conversation_id, status, blocked_reason, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    action,
    slug,
    name || slug,
    description,
    group,
    scope,
    projectId,
    triggers.join(", "),
    bodyMd,
    reason,
    sourceConvId,
    initialStatus,
    blockedReason,
    now,
    now
  );

  const cand = getSkillCandidateById(id)!;
  if (blockedReason) {
    return {
      ok: false,
      status: "blocked",
      candidate: cand,
      message: `Đã chặn đề xuất skill "${name || slug}": ${blockedReason}`,
    };
  }

  if (effectiveMode === "auto_write") {
    const applied = applyCandidateToDisk(cand);
    if (applied.ok) {
      db.prepare(
        `UPDATE skill_candidates SET status = 'auto_applied', updated_at = ? WHERE id = ?`
      ).run(new Date().toISOString(), id);
      return {
        ok: true,
        status: "auto_applied",
        candidate: getSkillCandidateById(id)!,
        skill: applied.skill,
        message: `Đã tự học và lưu ngay skill "${name}" (/${slug}) vào tầng ${scope}!`,
      };
    }
  }

  return {
    ok: true,
    status: "proposed",
    candidate: cand,
    message: `Đã đề xuất skill "${name}" (/${slug}) vào hàng chờ Tự học để anh xem & duyệt 1 chạm!`,
  };
}

/* ===========================
 * Debounced Idle Auto-Learn Scheduler
 * =========================== */

interface IdleLearnRuntime {
  timers: Map<string, ReturnType<typeof setTimeout>>;
  lastRunAt: number;
}

const IDLE_KEY = "__potatoSkillIdleLearnRuntime__";

function getIdleRuntime(): IdleLearnRuntime {
  const g = globalThis as unknown as Record<string, IdleLearnRuntime | undefined>;
  if (!g[IDLE_KEY]) {
    g[IDLE_KEY] = { timers: new Map(), lastRunAt: 0 };
  }
  return g[IDLE_KEY]!;
}

/**
 * Schedules a quiet background skill-learning pass 10 minutes after a conversation goes idle,
 * ONLY when `skill_auto_learn === "true"` AND the conversation has >= 6 substantive messages.
 */
export function notifyConversationTurnForAutoLearn(params: {
  conversationId: string;
  user: UserRecord;
  scopeHint: SkillScope;
  projectIdHint: string;
}): void {
  const cfg = getSkillLearnConfig();
  if (!cfg.enabled) return;

  const rt = getIdleRuntime();
  const prev = rt.timers.get(params.conversationId);
  if (prev) clearTimeout(prev);

  const t = setTimeout(async () => {
    rt.timers.delete(params.conversationId);
    if (!getSkillLearnConfig().enabled) return;
    // Minimum 90s gap between learning batches
    if (Date.now() - rt.lastRunAt < 90_000) return;

    try {
      const db = getDb();
      const cnt = db
        .prepare(
          `SELECT COUNT(*) as c FROM messages WHERE conversation_id = ? AND length(trim(content)) >= 20`
        )
        .get(params.conversationId) as { c: number };
      if (Number(cnt?.c || 0) < 6) return;

      rt.lastRunAt = Date.now();
      await learnSkillFromInput({
        user: params.user,
        conversationId: params.conversationId,
        scopeHint: params.scopeHint,
        projectIdHint: params.projectIdHint,
      });
    } catch {
      // never disrupt user experience on background auto-learn failure
    }
  }, 10 * 60 * 1000);

  if (typeof t.unref === "function") t.unref();
  rt.timers.set(params.conversationId, t);
}
