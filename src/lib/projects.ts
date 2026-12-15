import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { getDb } from "./db";
import type { AssistantDef } from "./constants";

export const MASTER_PROJECT_ID = "00-ecosystem";
export const FREE_ASSISTANT_ID = "free";

export type ProjectKind = "master" | "business" | "research";

export interface ProjectRecord {
  id: string;
  code: string;
  name: string;
  shortName: string;
  kind: ProjectKind;
  tagline: string;
  accent: string;
  assistantId: string;
  systemFocus: string;
  starterPrompts: string[];
  /**
   * 1-WAY READ-ONLY links:
   * This project pulls read-only knowledge & Working Memory FROM these project IDs.
   * Those target projects NEVER pull anything back from this project!
   */
  linkedProjects: string[];
  sortOrder: number;
  createdAt: string;
}

export interface DynamicAssistantDef extends AssistantDef {
  kind: ProjectKind | "free";
  projectId: string | null;
  linkedProjects: string[];
  accent: string;
}

interface ProjectRow {
  id: string;
  code: string;
  name: string;
  short_name: string;
  kind: ProjectKind;
  tagline: string;
  accent: string;
  assistant_id: string;
  system_focus: string;
  starter_prompts_json: string;
  linked_projects_json: string;
  sort_order: number;
  created_at: string;
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function rowToProject(r: ProjectRow): ProjectRecord {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    shortName: r.short_name,
    kind: r.kind,
    tagline: r.tagline,
    accent: r.accent,
    assistantId: r.assistant_id,
    systemFocus: r.system_focus,
    starterPrompts: parseJsonStringArray(r.starter_prompts_json),
    linkedProjects: parseJsonStringArray(r.linked_projects_json),
    sortOrder: r.sort_order,
    createdAt: r.created_at,
  };
}

export function listProjects(): ProjectRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, code, name, short_name, kind, tagline, accent,
              assistant_id, system_focus, starter_prompts_json,
              linked_projects_json, sort_order, created_at
       FROM projects
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all() as unknown as ProjectRow[];
  return rows.map(rowToProject);
}

export function getProjectMap(): Record<string, ProjectRecord> {
  const map: Record<string, ProjectRecord> = {};
  for (const p of listProjects()) {
    map[p.id] = p;
  }
  return map;
}

export function getProjectById(id: string): ProjectRecord | null {
  if (!id) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, code, name, short_name, kind, tagline, accent,
              assistant_id, system_focus, starter_prompts_json,
              linked_projects_json, sort_order, created_at
       FROM projects WHERE id = ?`
    )
    .get(id) as ProjectRow | undefined;
  return row ? rowToProject(row) : null;
}

export const FREE_ASSISTANT: DynamicAssistantDef = {
  id: FREE_ASSISTANT_ID,
  name: "Chat Tự Do (Ngoài lề)",
  roleLabel: "Tách sạch khỏi não các dự án",
  focusBu: null,
  projectId: null,
  kind: "free",
  linkedProjects: [],
  accent: "#57534E",
  description:
    "Hỏi bất kỳ chuyện gì ngoài lề hoặc cá nhân — không bơm tài liệu dự án và không ghi rác vào Não chung.",
  systemFocus:
    "Bạn là trợ lý AI đa năng, trả lời tự nhiên, ngắn gọn, chính xác và thực tế cho người dùng. Không cần gượng ép liên hệ về bất kỳ dự án kinh doanh nào trừ khi người dùng chủ động hỏi.",
  starterPrompts: [
    "Tóm tắt nhanh một chủ đề hoặc bài viết tôi sắp dán vào",
    "Dịch và viết lại đoạn tin nhắn này cho tự nhiên hơn",
  ],
};

export function listDynamicAssistants(): DynamicAssistantDef[] {
  const projects = listProjects();
  const out: DynamicAssistantDef[] = [];

  for (const p of projects) {
    const isMaster = p.kind === "master" || p.id === MASTER_PROJECT_ID;
    out.push({
      id: p.assistantId,
      name: isMaster ? "Não Tổng" : p.shortName,
      roleLabel: isMaster
        ? "Quy tắc Founder & Tổng hợp toàn bộ dự án"
        : p.kind === "research"
        ? `Nghiên cứu · ${p.tagline || p.name}`
        : p.tagline || p.name,
      focusBu: isMaster ? null : p.id,
      projectId: p.id,
      kind: p.kind,
      linkedProjects: p.linkedProjects,
      accent: p.accent,
      description:
        p.tagline ||
        (isMaster
          ? "Nắm quy tắc chung (MEMORY.md) và tổng hợp chéo toàn bộ các dự án."
          : `Bộ não độc lập của dự án ${p.name}.`),
      systemFocus:
        p.systemFocus ||
        `Bạn là Trợ lý chuyên trách dự án "${p.name}". Hãy ưu tiên dựa trên tài liệu .md của dự án này và các nguồn được liên kết 1 chiều.`,
      starterPrompts:
        p.starterPrompts.length > 0
          ? p.starterPrompts
          : [
              `Tóm tắt các tài liệu hiện có trong dự án ${p.shortName}`,
              `Lập dàn ý kế hoạch hành động cho ${p.shortName}`,
            ],
    });
  }

  out.push(FREE_ASSISTANT);
  return out;
}

export function resolveDynamicAssistant(assistantId?: string): DynamicAssistantDef {
  if (assistantId === FREE_ASSISTANT_ID) return FREE_ASSISTANT;
  const all = listDynamicAssistants();
  if (!assistantId) return all[0];
  return (
    all.find((a) => a.id === assistantId || a.projectId === assistantId) ||
    all[0]
  );
}

export function slugifyProjectId(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return base || `du-an-${Date.now().toString(36)}`;
}

function makeShortCode(name: string): string {
  const words = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return words
      .slice(0, 4)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
  }
  return (words[0] || "PRJ").slice(0, 4).toUpperCase();
}

export interface CreateProjectInput {
  name: string;
  shortName?: string;
  code?: string;
  kind?: "business" | "research";
  tagline?: string;
  accent?: string;
  linkedProjects?: string[];
  starterMode?: "blank" | "starter";
  creatorUserId?: string;
}

export function createProject(input: CreateProjectInput): ProjectRecord {
  const db = getDb();
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error("Vui lòng nhập tên dự án hoặc chủ đề.");
  }

  const baseSlug = slugifyProjectId(cleanName);
  const existingMap = getProjectMap();
  let id = baseSlug;
  let suffix = 2;
  while (
    existingMap[id] ||
    id === "99-personal" ||
    id === MASTER_PROJECT_ID ||
    id === FREE_ASSISTANT_ID ||
    id.startsWith(".")
  ) {
    id = `${baseSlug}-${suffix++}`;
  }

  const shortName = (input.shortName || cleanName).trim().slice(0, 28);
  const code = (input.code || makeShortCode(shortName))
    .trim()
    .toUpperCase()
    .slice(0, 6);
  const kind: ProjectKind =
    input.kind === "research" ? "research" : "business";
  const tagline = (
    input.tagline ||
    (kind === "research"
      ? "Không gian nghiên cứu & ghi chép .md độc lập"
      : "Dự án kinh doanh với bộ não .md độc lập")
  ).trim();
  const accent = (input.accent || (kind === "research" ? "#0369A1" : "#B45309")).trim();

  // Strictly validate 1-way linked source projects
  const linkedProjects = Array.from(
    new Set(
      (input.linkedProjects || []).filter(
        (pid) => pid && pid !== id && pid !== MASTER_PROJECT_ID && Boolean(existingMap[pid])
      )
    )
  );

  const maxSortRow = db
    .prepare("SELECT COALESCE(MAX(sort_order), 50) as m FROM projects")
    .get() as { m: number };
  const sortOrder = (maxSortRow?.m ?? 50) + 10;
  const now = new Date().toISOString();

  const systemFocus =
    kind === "research"
      ? `Bạn là Trợ lý nghiên cứu riêng cho chủ đề "${cleanName}". Tập trung phân tích, tổng hợp, ghi chú rõ ràng dựa trên các file .md trong dự án này và các nguồn dự án đã liên kết 1 chiều (nếu có).`
      : `Bạn là Trợ lý chuyên trách dự án "${cleanName}". Tập trung trả lời chính xác dựa trên tài liệu .md của dự án này và các nguồn đã liên kết 1 chiều (nếu có). Không tự bịa số liệu.`;

  const starterPrompts =
    kind === "research"
      ? [
          `Lập khung nghiên cứu và các câu hỏi cốt lõi cho chủ đề ${shortName}`,
          `Tóm tắt những gì tôi đã ghi chép trong các file .md của ${shortName}`,
        ]
      : [
          `Xây dựng kế hoạch triển khai bước đầu cho dự án ${shortName}`,
          `Tóm tắt toàn bộ thông tin hiện có trong tài liệu của ${shortName}`,
        ];

  db.prepare(
    `INSERT INTO projects (
       id, code, name, short_name, kind, tagline, accent,
       assistant_id, system_focus, starter_prompts_json, linked_projects_json, sort_order, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    code,
    cleanName,
    shortName,
    kind,
    tagline,
    accent,
    id, // assistant_id = project id for new projects
    systemFocus,
    JSON.stringify(starterPrompts),
    JSON.stringify(linkedProjects),
    sortOrder,
    now
  );

  // Auto-grant access to all admins + creator
  const adminIds = (
    db.prepare("SELECT id FROM users WHERE role = 'admin'").all() as {
      id: string;
    }[]
  ).map((u) => u.id);
  const grantSet = new Set<string>(adminIds);
  if (input.creatorUserId) grantSet.add(input.creatorUserId);
  const insBu = db.prepare(
    "INSERT OR IGNORE INTO user_bus (user_id, bu_id) VALUES (?, ?)"
  );
  for (const uid of grantSet) {
    insBu.run(uid, id);
  }

  // Create vault folder & starter .md file(s)
  const vaultRoot = path.join(process.cwd(), "vault");
  const pubDir = path.join(vaultRoot, id, "public");
  const intDir = path.join(vaultRoot, id, "internal");
  fs.mkdirSync(pubDir, { recursive: true });
  fs.mkdirSync(intDir, { recursive: true });

  const linkedMdBlock =
    linkedProjects.length > 0
      ? `\n## Nguồn não liên kết 1 chiều (chỉ đọc về cho dự án này)\n${linkedProjects
          .map((pid) => {
            const target = existingMap[pid];
            return `- **${target?.name || pid}** (\`${pid}\`) — dự án này chỉ kéo tri thức về tham chiếu, không làm nhiễu ngược sang dự án gốc.`;
          })
          .join("\n")}\n`
      : "";

  const overviewRel = `${id}/public/00-tong-quan.md`;
  const overviewContent =
    input.starterMode === "blank"
      ? `# ${cleanName}\n\n> File Markdown khởi tạo trống — anh có thể bắt đầu viết trực tiếp hoặc chèn liên kết \`[[du-an-khac/file.md]]\` tại đây.\n${linkedMdBlock}`
      : `# ${cleanName} — Tổng quan\n\n> Loại: ${
          kind === "research" ? "Nghiên cứu & Tìm hiểu" : "Dự án kinh doanh"
        } · Thư mục độc lập: \`vault/${id}/\`\n\n## 1. Mục tiêu chính\n- (Ghi mục tiêu cốt lõi của ${cleanName} tại đây)\n\n## 2. Phạm vi & Nội dung trọng tâm\n- \n\n## 3. Ghi chú & Câu hỏi mở\n- \n${linkedMdBlock}`;

  fs.writeFileSync(path.join(vaultRoot, overviewRel), overviewContent, "utf8");

  if (input.starterMode !== "blank") {
    const internalRel = `${id}/internal/ghi-chu-noi-bo.md`;
    const internalContent = `# ${cleanName} — Ghi chú nội bộ\n\n> Chỉ Admin và nhân sự được gán vào dự án **${shortName}** mới đọc được file trong thư mục \`internal/\`.\n\n## Chi phí / Số liệu / Lưu ý nội bộ\n- \n`;
    fs.writeFileSync(path.join(vaultRoot, internalRel), internalContent, "utf8");
  }

  // Best-effort git add & commit
  try {
    if (fs.existsSync(path.join(process.cwd(), ".git"))) {
      execFileSync("git", ["add", path.join("vault", id)], {
        cwd: process.cwd(),
        stdio: "ignore",
      });
      execFileSync("git", ["commit", "-m", `vault: init project ${id}`], {
        cwd: process.cwd(),
        stdio: "ignore",
      });
    }
  } catch {
    // ignore
  }

  return getProjectById(id)!;
}

export interface UpdateProjectPatch {
  name?: string;
  shortName?: string;
  code?: string;
  kind?: "business" | "research";
  tagline?: string;
  accent?: string;
  systemFocus?: string;
  linkedProjects?: string[];
}

export function updateProject(
  id: string,
  patch: UpdateProjectPatch
): ProjectRecord {
  const existing = getProjectById(id);
  if (!existing) {
    throw new Error("Không tìm thấy dự án.");
  }

  const db = getDb();
  const allMap = getProjectMap();

  const nextName =
    typeof patch.name === "string" && patch.name.trim()
      ? patch.name.trim()
      : existing.name;
  const nextShort =
    typeof patch.shortName === "string" && patch.shortName.trim()
      ? patch.shortName.trim().slice(0, 28)
      : existing.shortName;
  const nextCode =
    typeof patch.code === "string" && patch.code.trim()
      ? patch.code.trim().toUpperCase().slice(0, 6)
      : existing.code;
  const nextKind: ProjectKind =
    existing.id === MASTER_PROJECT_ID
      ? "master"
      : patch.kind === "research" || patch.kind === "business"
      ? patch.kind
      : existing.kind;
  const nextTagline =
    typeof patch.tagline === "string" ? patch.tagline.trim() : existing.tagline;
  const nextAccent =
    typeof patch.accent === "string" && patch.accent.trim()
      ? patch.accent.trim()
      : existing.accent;
  const nextFocus =
    typeof patch.systemFocus === "string"
      ? patch.systemFocus.trim()
      : existing.systemFocus;

  // Strictly 1-way linked source projects: ONLY updates this project's outbound pull list
  let nextLinked = existing.linkedProjects;
  if (Array.isArray(patch.linkedProjects)) {
    nextLinked = Array.from(
      new Set(
        patch.linkedProjects.filter(
          (pid) =>
            pid &&
            pid !== id &&
            pid !== MASTER_PROJECT_ID &&
            Boolean(allMap[pid])
        )
      )
    );
  }

  db.prepare(
    `UPDATE projects
     SET name = ?, short_name = ?, code = ?, kind = ?, tagline = ?,
         accent = ?, system_focus = ?, linked_projects_json = ?
     WHERE id = ?`
  ).run(
    nextName,
    nextShort,
    nextCode,
    nextKind,
    nextTagline,
    nextAccent,
    nextFocus,
    JSON.stringify(nextLinked),
    id
  );

  return getProjectById(id)!;
}

export function deleteProject(id: string): void {
  if (id === MASTER_PROJECT_ID) {
    throw new Error("Không thể xóa Não Tổng.");
  }
  const existing = getProjectById(id);
  if (!existing) {
    throw new Error("Không tìm thấy dự án.");
  }

  const db = getDb();
  db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  db.prepare("DELETE FROM user_bus WHERE bu_id = ?").run(id);

  // Remove stale references from other projects' linked_projects_json
  const others = listProjects();
  for (const p of others) {
    if (p.linkedProjects.includes(id)) {
      const cleaned = p.linkedProjects.filter((x) => x !== id);
      db.prepare("UPDATE projects SET linked_projects_json = ? WHERE id = ?").run(
        JSON.stringify(cleaned),
        p.id
      );
    }
  }

  // Archive vault folder safely instead of permanently deleting user .md files
  const srcDir = path.join(process.cwd(), "vault", id);
  if (fs.existsSync(srcDir)) {
    const archiveRoot = path.join(process.cwd(), "vault", ".archived");
    fs.mkdirSync(archiveRoot, { recursive: true });
    const destDir = path.join(archiveRoot, `${id}-${Date.now()}`);
    try {
      fs.renameSync(srcDir, destDir);
    } catch {
      // ignore if locked
    }
  }
}
