import fs from "node:fs";
import path from "node:path";
import type { UserRecord } from "./db";
import {
  FREE_PLAYBOOK_REL_PATH,
  MASTER_PLAYBOOK_REL_PATH,
  VAULT_ROOT,
  canUserReadPath,
  writeVaultFileAuthorized,
} from "./vault";

export type PlaybookScope = "free" | "master" | "project";
export type PlaybookCategory = "alias" | "template" | "rule";

const SECTION_HEADINGS: Record<PlaybookCategory, string> = {
  alias: "## 1. Biệt danh & Nhóm gọi tắt",
  template: "## 2. Mẫu tin & Quy trình lặp",
  rule: "## 3. Quy tắc hành động & Sửa sai từ Founder",
};

const MASTER_SEED = `# ACTION-PLAYBOOK.md — Sổ tay Dạy Brain (Não Tổng & Dự án)

File này lưu các biệt danh gọi tắt, mẫu tin nhắn và quy tắc hành động mà Founder dạy trực tiếp cho AI của Potato OS.
AI sẽ đọc sổ tay này **trước mỗi hành động** (gửi Zalo, đặt lịch, giao việc, tra cứu) — anh có thể dạy bằng chat (VD: \`/day ...\`, hoặc nhắn tự nhiên *"từ sau anh nói..."*) hoặc sửa trực tiếp tại đây.

${SECTION_HEADINGS.alias}
- (Chưa có biệt danh dự án — anh nhắn VD: "Từ sau anh nói 'nhóm xe điện' là nhóm Zalo ...")

${SECTION_HEADINGS.template}
- (Chưa có mẫu tin dự án — anh nhắn VD: "Nhớ mẫu báo cáo cuối ngày của Mobility là: ...")

${SECTION_HEADINGS.rule}
- Luôn kiểm tra đúng tên người nhận / nhóm Zalo trước khi gửi; tuyệt đối không tự mặc định gửi sang nhóm khác nếu chưa rõ đích.
`;

const FREE_SEED = `# FREE-ACTION-PLAYBOOK.md — Sổ tay Dạy Brain (Ngoài lề / Chat Tự Do)

File này tách riêng hoàn toàn khỏi các dự án Doanh nghiệp — chuyên lưu biệt danh, nhóm Zalo cá nhân/công việc ngoài lề (Vận hành, anh em, gia đình...), mẫu báo cáo và quy tắc sửa sai mà bạn dạy cho AI.

${SECTION_HEADINGS.alias}
- (Anh có thể dạy VD: "Từ sau anh nói 'nhóm anh em' là nhóm Zalo Nhóm Dự án" hoặc "Anh gọi 'sếp Thắng' là Nam Trần")

${SECTION_HEADINGS.template}
- (Anh có thể dạy VD: "Nhớ mẫu báo cáo Vận hành là: Mobile App hoạt động bình thường. CK có thông báo biến động số dư. T24 Web Browser truy cập bình thường ạ.")

${SECTION_HEADINGS.rule}
- Tuyệt đối không tự gửi mặc định sang nhóm theo dõi nếu anh không gọi đúng tên hoặc chưa dạy từ gọi tắt trong sổ tay này.
- Khi anh nói "gửi riêng" / "nhắn riêng" thì chỉ gửi vào tài khoản Zalo cá nhân, không gửi vào hội nhóm.
`;

export function ensureActionPlaybooksSeeded(): void {
  const targets: Array<{ relPath: string; seed: string }> = [
    { relPath: MASTER_PLAYBOOK_REL_PATH, seed: MASTER_SEED },
    { relPath: FREE_PLAYBOOK_REL_PATH, seed: FREE_SEED },
  ];
  for (const t of targets) {
    const abs = path.join(VAULT_ROOT, t.relPath);
    if (!fs.existsSync(abs)) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, t.seed, "utf8");
    }
  }
}

export function resolvePlaybookRelPath(params: {
  scope: PlaybookScope;
  projectId?: string;
}): { relPath: string; scopeLabel: string } {
  if (params.scope === "free") {
    return {
      relPath: FREE_PLAYBOOK_REL_PATH,
      scopeLabel: "Sổ tay Ngoài lề (Chat Tự Do — không nhiễu các dự án kinh doanh)",
    };
  }
  if (
    params.scope === "project" &&
    params.projectId &&
    params.projectId !== "00-ecosystem" &&
    params.projectId !== "free"
  ) {
    return {
      relPath: `${params.projectId}/internal/ACTION-PLAYBOOK.md`,
      scopeLabel: `Sổ tay riêng dự án ${params.projectId}`,
    };
  }
  return {
    relPath: MASTER_PLAYBOOK_REL_PATH,
    scopeLabel: "Sổ tay Não Tổng (Nomad & Quy tắc chung)",
  };
}

export function readActionPlaybookForContext(
  user: UserRecord,
  options: { assistantId: string; projectId?: string }
): { relPath: string; content: string } {
  ensureActionPlaybooksSeeded();

  if (options.assistantId === "free") {
    if (!canUserReadPath(user, FREE_PLAYBOOK_REL_PATH)) {
      return { relPath: FREE_PLAYBOOK_REL_PATH, content: "" };
    }
    const abs = path.join(VAULT_ROOT, FREE_PLAYBOOK_REL_PATH);
    return {
      relPath: FREE_PLAYBOOK_REL_PATH,
      content: fs.existsSync(abs) ? fs.readFileSync(abs, "utf8").slice(0, 3200) : "",
    };
  }

  const parts: string[] = [];
  if (canUserReadPath(user, MASTER_PLAYBOOK_REL_PATH)) {
    const masterAbs = path.join(VAULT_ROOT, MASTER_PLAYBOOK_REL_PATH);
    if (fs.existsSync(masterAbs)) {
      parts.push(fs.readFileSync(masterAbs, "utf8").slice(0, 2200));
    }
  }
  if (
    options.projectId &&
    options.projectId !== "00-ecosystem" &&
    options.projectId !== "free"
  ) {
    const projRel = `${options.projectId}/internal/ACTION-PLAYBOOK.md`;
    if (canUserReadPath(user, projRel)) {
      const projAbs = path.join(VAULT_ROOT, projRel);
      if (fs.existsSync(projAbs)) {
        parts.push(fs.readFileSync(projAbs, "utf8").slice(0, 1400));
      }
    }
  }
  return {
    relPath: MASTER_PLAYBOOK_REL_PATH,
    content: parts.join("\n\n---\n\n"),
  };
}

function normalizeForDedup(s: string): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function appendActionPlaybookEntry(params: {
  scope: PlaybookScope;
  projectId?: string;
  category: PlaybookCategory;
  entry: string;
}): {
  relPath: string;
  scopeLabel: string;
  entry: string;
  alreadyExisted: boolean;
} {
  ensureActionPlaybooksSeeded();
  const cleanEntry = String(params.entry || "")
    .replace(/^[-*•]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanEntry) {
    throw new Error("Nội dung dạy Brain đang bị trống.");
  }

  const { relPath, scopeLabel } = resolvePlaybookRelPath({
    scope: params.scope,
    projectId: params.projectId,
  });
  const abs = path.join(VAULT_ROOT, relPath);
  let md = fs.existsSync(abs)
    ? fs.readFileSync(abs, "utf8")
    : params.scope === "free"
    ? FREE_SEED
    : `# ACTION-PLAYBOOK.md — ${scopeLabel}\n\n${SECTION_HEADINGS.alias}\n\n${SECTION_HEADINGS.template}\n\n${SECTION_HEADINGS.rule}\n`;

  // Deduplicate existing lines
  const normNew = normalizeForDedup(cleanEntry);
  const existingLines = md.split(/\r?\n/);
  for (const line of existingLines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("- ")) {
      const body = trimmed.replace(/^-\s*(?:\[\d{1,2}\/\d{1,2}\/\d{4}\]\s*)?/, "");
      if (normalizeForDedup(body) === normNew) {
        return {
          relPath,
          scopeLabel,
          entry: cleanEntry,
          alreadyExisted: true,
        };
      }
    }
  }

  const dateStr = new Date().toLocaleDateString("vi-VN");
  const bullet = `- [${dateStr}] ${cleanEntry}`;
  const heading = SECTION_HEADINGS[params.category] || SECTION_HEADINGS.rule;

  const headingIdx = md.indexOf(heading);
  if (headingIdx >= 0) {
    const afterHeading = headingIdx + heading.length;
    const nextSectionIdx = md.indexOf("\n## ", afterHeading);
    if (nextSectionIdx >= 0) {
      const before = md.slice(0, nextSectionIdx).trimEnd();
      const after = md.slice(nextSectionIdx);
      md = `${before}\n${bullet}\n${after}`;
    } else {
      md = `${md.trimEnd()}\n${bullet}\n`;
    }
  } else {
    md = `${md.trimEnd()}\n\n${heading}\n${bullet}\n`;
  }

  writeVaultFileAuthorized(relPath, md, `playbook: teach ${params.category}`);
  return {
    relPath,
    scopeLabel,
    entry: cleanEntry,
    alreadyExisted: false,
  };
}

export function removeActionPlaybookEntry(params: {
  scope: PlaybookScope;
  projectId?: string;
  query?: string;
}): { removed: string | null; relPath: string } {
  ensureActionPlaybooksSeeded();
  const { relPath } = resolvePlaybookRelPath({
    scope: params.scope,
    projectId: params.projectId,
  });
  const abs = path.join(VAULT_ROOT, relPath);
  if (!fs.existsSync(abs)) return { removed: null, relPath };

  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
  const normQ = normalizeForDedup(params.query || "");
  let removeIdx = -1;

  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("- [")) continue; // only delete taught dated bullets, keep starter hints
    if (!normQ || normalizeForDedup(trimmed).includes(normQ)) {
      removeIdx = i;
      break;
    }
  }

  if (removeIdx < 0) return { removed: null, relPath };
  const removedLine = lines[removeIdx].trim();
  lines.splice(removeIdx, 1);
  writeVaultFileAuthorized(
    relPath,
    lines.join("\n"),
    `playbook: remove entry`
  );
  return { removed: removedLine, relPath };
}

export function listTaughtPlaybookLines(params: {
  scope: PlaybookScope;
  projectId?: string;
}): { relPath: string; scopeLabel: string; lines: string[] } {
  ensureActionPlaybooksSeeded();
  const { relPath, scopeLabel } = resolvePlaybookRelPath({
    scope: params.scope,
    projectId: params.projectId,
  });
  const abs = path.join(VAULT_ROOT, relPath);
  if (!fs.existsSync(abs)) return { relPath, scopeLabel, lines: [] };
  const raw = fs.readFileSync(abs, "utf8");
  const taught = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("- ["));
  return { relPath, scopeLabel, lines: taught };
}
