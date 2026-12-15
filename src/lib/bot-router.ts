import { getDb } from "./db";
import { listDynamicAssistants, listProjects, resolveDynamicAssistant } from "./projects";
import { isImageGenerationRequest } from "./image-intent";
import { searchZaloDirectory } from "./zalo-search";
import {
  parseVietnameseSchedule,
  type ParsedScheduleSpec,
} from "./zalo-scheduler";
import {
  findStaffByMention,
  listStaffContacts,
  type StaffContact,
  type TaskPriority,
} from "./tasks";

export const ADHOC_PROJECT_ID = "adhoc";
export const ADHOC_PROJECT_LABEL = "Ngoài luồng";

export type BotIntentType =
  | "schedule_message"
  | "send_zalo_message"
  | "assign_task"
  | "complete_task"
  | "reassign_task_project"
  | "task_report"
  | "save_knowledge"
  | "create_image"
  | "market_briefing"
  | "general_chat"
  | "lookup_advise";

export interface ZaloSendCandidate {
  accountId: string;
  threadId: string;
  threadType: 0 | 1;
  title: string;
  aliasName: string;
  phoneNumber: string;
  score: number;
  matchKind: "exact_alias" | "exact_name" | "fuzzy";
}

export interface BotRoutingDecision {
  intent: BotIntentType;
  intentLabel: string;
  assistantId: string;
  assistantName: string;
  projectId: string;
  matchedProjects: string[];
  preferredEngine: "default" | "muse" | "image";
  reason: string;
  /** Extracted fields when intent === 'schedule_message' */
  scheduleDraft?: {
    targetKind: "zalo_personal" | "bot_chat";
    recipientQuery: string;
    messageText: string;
    isGroupTarget: boolean;
    ambiguousSelfVsGroup?: boolean;
    schedule: ParsedScheduleSpec;
    candidates: ZaloSendCandidate[];
  };
  /** Extracted fields when intent === 'send_zalo_message' */
  zaloSendDraft?: {
    recipientQuery: string;
    messageText: string;
    isGroupTarget: boolean;
    isPrivateTarget?: boolean;
    candidates: ZaloSendCandidate[];
    multiTargets?: Array<{
      recipientQuery: string;
      isGroupTarget: boolean;
      candidates: ZaloSendCandidate[];
    }>;
  };
  /** Extracted fields when intent === 'assign_task' */
  taskDraft?: {
    title: string;
    assignee: StaffContact | null;
    assigneeName: string;
    dueText: string;
    priority: TaskPriority;
  };
  /** Extracted fields when intent === 'save_knowledge' */
  knowledgeDraft?: {
    title: string;
    content: string;
    visibility: "public" | "internal";
    ruleScope: "free" | "project" | "master" | "all";
    isFounderRule: boolean;
  };
  /** Extracted fields when intent === 'complete_task' */
  completeQuery?: string;
  /** Extracted fields when intent === 'reassign_task_project' */
  reassignDraft?: {
    taskQuery: string;
    targetQuery: string;
  };
}

function normalizeVn(text: string): string {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

// Dynamic project keyword map — Potato OS automatically learns keywords from
// each project's name, code, tagline, and connected websites!
const BUILTIN_PROJECT_KEYWORDS: Record<string, string[]> = {};

const INTENT_LABELS: Record<BotIntentType, string> = {
  schedule_message: "Đặt lịch / Gửi định kỳ",
  send_zalo_message: "Gửi tin nhắn Zalo",
  assign_task: "Giao việc nhân sự",
  complete_task: "Báo hoàn thành việc",
  reassign_task_project: "Đổi dự án công việc",
  task_report: "Báo cáo tiến độ việc",
  save_knowledge: "Lưu tri thức vào Brain",
  create_image: "Tạo ảnh AI (0đ)",
  market_briefing: "Tin thị trường & Web",
  general_chat: "Chat tự do (Ngoài lề)",
  lookup_advise: "Tra cứu & Tư vấn",
};

/**
 * Resolves a short project name typed by the user (e.g. "mobility", "stay", "não tổng", "ngoài luồng", or custom project)
 * into a concrete { projectId, assistantId, label } target.
 */
export function resolveProjectTargetByText(query: string): {
  projectId: string;
  assistantId: string;
  label: string;
} | null {
  const norm = normalizeVn(query);
  if (!norm) return null;

  if (
    /^(?:ngoai\s*luong|ngoai\s*le|tu\s*do|chat\s*tu\s*do|adhoc|viec\s*vat|ca\s*nhan|free)$/i.test(norm) ||
    norm.includes("ngoai luong") ||
    norm.includes("ngoai le")
  ) {
    return {
      projectId: ADHOC_PROJECT_ID,
      assistantId: "free",
      label: ADHOC_PROJECT_LABEL,
    };
  }

  if (/^(?:tat\s*ca|all|ca\s*hai|toan\s*bo)$/i.test(norm)) {
    return {
      projectId: "all",
      assistantId: "ecosystem",
      label: "Tất cả (Não Tổng + Ngoài lề)",
    };
  }

  if (/^(?:nao\s*tong|master|ecosystem|tong|chung)$/i.test(norm)) {
    return {
      projectId: "00-ecosystem",
      assistantId: "ecosystem",
      label: "Não Tổng",
    };
  }

  const projects = listProjects();
  for (const p of projects) {
    const cands = [
      normalizeVn(p.id),
      normalizeVn(p.assistantId),
      normalizeVn(p.shortName),
      normalizeVn(p.code),
      normalizeVn(p.name),
    ];
    if (
      cands.some((c) => {
        if (c === norm) return true;
        if (norm.length < 3) return false;
        // Match whole token/word boundary only (never middle of word like "huy" inside "chuyen")
        const tokens = c.split(/[^a-z0-9&]+/).filter(Boolean);
        return tokens.some((tk) => tk === norm || tk.startsWith(norm));
      })
    ) {
      return {
        projectId: p.id,
        assistantId: p.assistantId,
        label: p.shortName || p.name,
      };
    }
  }
  return null;
}

function extractExternalAssignee(rawText: string): string {
  // Match patterns like "giao cho anh Tuấn thợ điện kiểm tra...", "nhờ chị Hoa kế toán gửi...", "nhờ bên vận chuyển giao..."
  const m = rawText.match(
    /(?:giao\s+việc\s+cho|giao\s+cho|nhờ|phân\s+công\s+cho|phân\s+công|nhắc)\s+((?:anh|chị|em|bạn|chú|cô|bên|đội|team)\s+[A-ZĐÀ-Ỹa-zđà-ỹ0-9]+(?:\s+[a-zđà-ỹA-ZĐÀ-Ỹ]+){0,2}?)(?=\s+(?:làm|kiểm\s+tra|cập\s+nhật|gửi|chuẩn\s+bị|xử\s+lý|liên\s+hệ|qua|đến|mua|sửa|giao|đặt|đón|gọi|mang|chở|báo|viết|thiết\s+kế|dọn|trả|đóng|nộp|về|giúp|hộ|trước|trong|chiều|tối|sáng|ngày)\b|[,.:;]|$)/i
  );
  if (m?.[1]) {
    const cleaned = m[1].trim();
    if (
      cleaned.length >= 3 &&
      !/^(?:anh|em|mình|tôi)$/i.test(cleaned)
    ) {
      return `${cleaned.charAt(0).toUpperCase() + cleaned.slice(1)} (Ngoài team)`;
    }
  }
  return "";
}

function detectMatchedProjects(text: string): Array<{ projectId: string; assistantId: string; score: number }> {
  const norm = normalizeVn(text);
  const compactNorm = norm.replace(/[^a-z0-9]+/g, "");
  const projects = listProjects();
  const hits: Array<{ projectId: string; assistantId: string; score: number }> = [];

  // Load connected websites dynamically so queries like "example" or "mybusiness" ALWAYS map to the right project!
  const websitesByProject = new Map<string, string[]>();
  try {
    const db = getDb();
    const wRows = db
      .prepare(`SELECT project_id, name, url FROM project_websites`)
      .all() as Array<{ project_id: string; name: string; url: string }>;
    for (const w of wRows) {
      const tokens: string[] = [];
      const cleanName = normalizeVn(w.name).replace(/^web\s+/, "");
      if (cleanName.length >= 3) tokens.push(cleanName);
      try {
        const host = new URL(w.url).hostname.replace(/^www\./, "").toLowerCase();
        const root = host.split(".")[0] || "";
        if (root.length >= 3) {
          tokens.push(root);
          tokens.push(root.replace(/[^a-z0-9]+/g, ""));
          // Also prefix before "group" / "official" (e.g. "example-site" -> "example")
          const stripped = root
            .replace(/(?:group|vn|vietnam|danang|hanoi|official\d*)$/i, "")
            .replace(/[^a-z0-9]+/g, "");
          if (stripped.length >= 4) tokens.push(stripped);
        }
      } catch {
        // ignore invalid url
      }
      const prev = websitesByProject.get(w.project_id) || [];
      websitesByProject.set(w.project_id, Array.from(new Set([...prev, ...tokens])));
    }
  } catch {
    // ignore
  }

  for (const proj of projects) {
    if (proj.kind === "master") continue;
    let score = 0;

    // 1. Check dynamic project name / shortName / code / tagline keywords
    const nameTokens = [
      normalizeVn(proj.name),
      normalizeVn(proj.shortName),
      normalizeVn(proj.code),
    ].filter((x) => x.length >= 2);
    for (const tk of nameTokens) {
      const re = new RegExp(`(?:^|[\\s,.!?#/])${tk.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s,.!?;:])`, "i");
      if (re.test(norm)) score += 6;
    }

    // Tagline meaningful words
    const tagWords = normalizeVn(proj.tagline)
      .split(/[\s,&/·-]+/)
      .filter((w) => w.length >= 4);
    for (const w of tagWords) {
      if (norm.includes(w)) score += 2;
    }

    // 2. Built-in domain keywords
    const kws = BUILTIN_PROJECT_KEYWORDS[proj.id] || [];
    for (const kw of kws) {
      if (
        kw === "phong" &&
        /(?:du\s+phong|phong\s+(?:core|he\s+thong|ban|ke\s+toan|nhan\s+su|kinh\s+doanh|ky\s+thuat|giao\s+dich|it|cntt))/i.test(
          norm
        )
      ) {
        continue;
      }
      if (norm.includes(kw)) {
        score += kw.includes(" ") ? 5 : 3;
      }
    }

    // 3. Connected websites of this project (e.g. "example" -> Stay, "mybusiness" -> Mobility)
    const siteTokens = websitesByProject.get(proj.id) || [];
    for (const st of siteTokens) {
      if (st.length >= 4 && (norm.includes(st) || compactNorm.includes(st))) {
        score += 7;
      }
    }

    if (score >= 3) {
      hits.push({
        projectId: proj.id,
        assistantId: proj.assistantId,
        score,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits;
}

function detectMentionedZaloGroup(text: string): {
  threadId: string;
  title: string;
  projectId: string;
  monitored: boolean;
} | null {
  const norm = normalizeVn(text);
  if (!norm) return null;
  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT thread_id, title, project_id, monitored
         FROM zalo_personal_threads
         WHERE thread_type = 1
         ORDER BY monitored DESC, message_count DESC
         LIMIT 250`
      )
      .all() as Array<{
      thread_id: string;
      title: string;
      project_id: string;
      monitored: number;
    }>;

    let best: {
      row: (typeof rows)[number];
      score: number;
    } | null = null;

    const hasGroupHint = /(?:nhom|group|zalo|hoi\s+nhom)/i.test(norm);
    const genericGroupWords = new Set([
      "nhom",
      "group",
      "chat",
      "team",
      "va",
      "cua",
      "trao",
      "doi",
      "van",
      "hanh",
      "ho",
      "tro",
      "cong",
      "viec",
      "thong",
      "bao",
      "chung",
    ]);

    for (const r of rows) {
      const tNorm = normalizeVn(r.title);
      if (!tNorm || tNorm.length < 3) continue;
      let score = 0;
      if (norm.includes(tNorm)) {
        score += 20;
      } else {
        const words = tNorm
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 2 && !["nhom", "group", "chat", "team", "va", "cua"].includes(w));
        let matchedWords = 0;
        let matchedDistinctive = 0;
        for (const w of words) {
          if (new RegExp(`(?:^|[^a-z0-9])${w}(?=$|[^a-z0-9])`, "i").test(norm)) {
            matchedWords++;
            score += w.length >= 3 ? 4 : 2;
            if (w.length >= 3 && !genericGroupWords.has(w)) {
              matchedDistinctive++;
            }
          }
        }
        const allowSingleMonitoredHit =
          r.monitored === 1 && hasGroupHint && matchedDistinctive >= 1;
        if (
          matchedWords < 2 &&
          !(words.length === 1 && matchedWords === 1) &&
          !allowSingleMonitoredHit
        ) {
          score = 0;
        }
      }
      if (score > 0 && r.monitored === 1) score += 5;
      if (score >= 6 && (!best || score > best.score)) {
        best = { row: r, score };
      }
    }

    if (best) {
      return {
        threadId: best.row.thread_id,
        title: best.row.title,
        projectId: best.row.project_id || "auto",
        monitored: best.row.monitored === 1,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function detectMentionedZaloContact(text: string): {
  threadId: string;
  title: string;
  aliasName: string;
} | null {
  const norm = normalizeVn(text);
  if (!norm) return null;
  const looksLikeContactQuery =
    /(?:tim|co\s+thay|kiem\s+tra|danh\s+ba|ban\s+be|zalo|ten\s+goi\s+nho|biet\s+danh|ai\s+la|la\s+ai|lien\s+he|sdt|so\s+dien\s+thoai|go\s+ten|tuong\s+doi\s+sat|gan\s+dung)/i.test(
      norm
    ) || /^(?:a|anh|c|chi|e|em|chu|co|bac|thay)\s+[a-z0-9]/i.test(norm);
  if (!looksLikeContactQuery) return null;

  try {
    const res = searchZaloDirectory({ query: text, onlyType: 0, limit: 3 });
    const top = res.hits[0];
    if (top && (top.matchKind !== "fuzzy" || top.score >= 8)) {
      return {
        threadId: top.row.thread_id,
        title: top.row.title,
        aliasName: top.row.alias_name || "",
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function polishZaloOutgoingText(rawMsg: string): string {
  const trimmed = (rawMsg || "").trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  if (!trimmed) return "";
  // Preserve multi-line messages and URLs verbatim!
  if (trimmed.includes("\n") || /https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  let clean = trimmed
    .replace(/\s+(?:đi|nhé|nha|giúp\s+anh|hộ\s+anh|dùm\s+anh|ngay|luôn|với|ạ)[.!?]*$/i, "")
    .trim();
  if (!clean) return "";
  // Capitalize first letter nicely
  clean = clean.charAt(0).toUpperCase() + clean.slice(1);
  // Make bare greeting intents sound natural
  const norm = normalizeVn(clean);
  if (/^chuc\s+ngu\s+ngon$/i.test(norm)) {
    return "Chúc ngủ ngon nhé!";
  }
  if (/^chuc\s+buoi\s+sang\s+tot\s+lanh$/i.test(norm) || /^chao\s+buoi\s+sang$/i.test(norm)) {
    return `${clean} nhé!`;
  }
  return clean;
}

function extractRecentSendPayloadFromHistory(
  recentHistory?: Array<{ role: string; content: string }>
): { lastUrls: string[]; lastSentText: string } {
  const urls: string[] = [];
  let lastSentText = "";
  if (!recentHistory || recentHistory.length === 0) {
    return { lastUrls: [], lastSentText: "" };
  }
  const recent = [...recentHistory].reverse().slice(0, 8);
  for (const m of recent) {
    const content = String(m.content || "");
    if (!lastSentText) {
      // Extract exact sent body from a previous "✅ Đã gửi tin nhắn Zalo..." confirmation!
      const sentBlock = content.match(
        /(?:\*\*Nội dung(?:\s+sẽ\s+gửi)?:\*\*|Nội dung(?:\s+sẽ\s+gửi)?:)\s*\n([\s\S]+?)(?:\n\n👉|\n\n💡|$)/i
      );
      if (sentBlock?.[1]) {
        lastSentText = sentBlock[1]
          .trim()
          .replace(/^"+|"+$/g, "")
          .replace(
            /^(?:Gửi|Nhắn)\s+(?:ngay\s+|luôn\s+|riêng\s+)?(?:vào|cho|tới|đến|sang|lên)\s+[^:\n]+:\s*/i,
            ""
          )
          .trim();
      } else {
        // Or a quoted draft block (> ...)
        const quoted = content.match(/>\s*([^\n]+(?:\n>\s*[^\n]+)*)/);
        if (quoted?.[1]) {
          lastSentText = quoted[1]
            .replace(/\n>\s*/g, "\n")
            .replace(
              /^(?:Gửi|Nhắn)\s+(?:ngay\s+|luôn\s+|riêng\s+)?(?:vào|cho|tới|đến|sang|lên)\s+[^:\n]+:\s*/i,
              ""
            )
            .trim();
        }
      }
    }
    const foundUrls = content.match(/https?:\/\/[^\s<>)\]]+/gi) || [];
    for (const u of foundUrls) {
      if (!urls.includes(u)) urls.push(u);
    }
  }
  return { lastUrls: urls, lastSentText };
}

function cleanTrailingRecipientFillers(rec: string): string {
  return (rec || "")
    .trim()
    .replace(
      /(?:^|\s)(?:cơ\s+mà|ấy|này|nữa\s+nhé|nữa\s+nha|nữa\s+đi|nữa|thêm\s+nhé|thêm|cho\s+anh|cho\s+a|giúp\s+anh|giúp\s+a|hộ\s+anh|hộ\s+a|dùm\s+anh|đi|nhé|nha|nhá|ngay|luôn|ạ)(?=$|[\s.!?,])/gi,
      " "
    )
    .replace(/\s+với\s*$/i, "")
    .replace(/[.!?,:\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitMultiRecipients(rawQuery: string, isPrivateTarget: boolean): string[] {
  const cleaned = cleanTrailingRecipientFillers(rawQuery);
  if (!cleaned) return [];
  const hasGroupWord = /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(cleaned);
  // If it's a single group name (unless explicitly naming multiple groups like "nhóm A và nhóm B"), keep intact
  if (
    hasGroupWord &&
    !isPrivateTarget &&
    !/(?:\bvà\b|\bvới\b|,)\s*(?:nhóm|group|hội\s+nhóm)\b/i.test(cleaned)
  ) {
    return [cleaned];
  }
  if (!/(?:\s+(?:với|và|cùng\s+với|cùng|&)\s+|,\s*)/i.test(cleaned)) {
    return [cleaned];
  }
  const parts = cleaned
    .split(/\s*(?:,\s*(?:và\s+|với\s+)?|\s+cùng\s+với\s+|\s+cùng\s+|\s+và\s+|\s+với\s+|\s*&\s*)\s*/i)
    .map((p) => cleanTrailingRecipientFillers(p))
    .filter((p) => p.length >= 2 && !/^(?:anh|a|em|e|mình|tôi)$/i.test(p));
  return parts.length >= 2 ? parts : [cleaned];
}

function parseZaloSendRequest(
  rawText: string,
  recentHistory?: Array<{ role: string; content: string }>
): BotRoutingDecision["zaloSendDraft"] | null {
  const raw = (rawText || "").trim();
  if (!raw) return null;

  let recipientQuery = "";
  let messageText = "";

  // Pattern 0: Slash command "/nhan <tên> | <nội dung>" or "/guitin <tên> : <nội dung>"
  const slashM = raw.match(/^\/(?:nhan|nhantin|guitin|zalo)\s+([^|:\n]+?)\s*[|:]\s*([\s\S]+)$/i);
  if (slashM) {
    recipientQuery = slashM[1].trim();
    messageText = slashM[2].trim();
  }

  // Pattern 0.4: Contextual reference to previous link/message ("gửi link trên nhắc riêng cho anh Nam nữa nhé", "gửi tin trên cho Minh Đức nữa", "chuyển tiếp cho ...")
  if (!recipientQuery) {
    const refM = raw.match(
      /^(?:hãy\s+|em\s+|e\s+)?(?:gửi|nhắn|chuyển\s+tiếp|chuyển|share|chia\s+sẻ|forward)\s+(?:tiếp\s+|thêm\s+|lại\s+|ngay\s+|luôn\s+)?(?:(?:cái\s+)?(?:link|đường\s+dẫn|đường\s+link|form|tin\s+nhắn|tin|nội\s+dung|bài|cái)\s*(?:trên|vừa\s+rồi|vừa\s+gửi|đó|này|lúc\s+nãy|ở\s+trên)?)\s*(.*?)\s*(?:vào|lên|cho|tới|đến|sang)\s+(.+)$/i
    );
    if (refM) {
      const middleNote = (refM[1] || "").trim();
      const recRaw = cleanTrailingRecipientFillers(refM[2]);
      const refsHistory =
        /(?:trên|vừa\s+rồi|vừa\s+gửi|đó|lúc\s+nãy|chuyển\s+tiếp|forward|nữa|thêm)/i.test(
          raw
        ) && !(raw.match(/https?:\/\/[^\s<>]+/gi)?.length);
      if (
        refsHistory &&
        recRaw &&
        !/^(?:anh|a|em|mình|tôi)$/i.test(recRaw)
      ) {
        const hist = extractRecentSendPayloadFromHistory(recentHistory);
        if (hist.lastSentText || hist.lastUrls.length > 0) {
          recipientQuery = recRaw;
          if (hist.lastSentText) {
            messageText = hist.lastSentText;
          } else {
            const note = middleNote
              .replace(/^(?:nhắc\s+riêng|nhắc|bảo|kèm)\s*/i, "")
              .trim();
            messageText = [
              note ? `${note.charAt(0).toUpperCase() + note.slice(1)} nhé:` : "",
              ...hist.lastUrls,
            ]
              .filter(Boolean)
              .join("\n");
          }
        }
      }
    }
  }

  // Pattern 0.45: Contextual follow-up reusing last sent text/link from recentHistory
  // Handles: "gửi riêng luôn cho anh Tuấn với anh Nam nhé", "nhắn thêm cho Minh Đức nữa nhé",
  // "vậy gửi vào nhóm Dự án đi", "gửi vào nhóm Dự án ấy", "gửi đến Nhóm Dự án cơ mà"
  // MUST run before Pattern 1 so modifiers ("riêng", "luôn", "thêm") aren't treated as the message body!
  if (!recipientQuery && recentHistory && recentHistory.length > 0 && !raw.includes(":") && !raw.includes("\n")) {
    const moreM = raw.match(
      /^(?:(?:vậy\s+thì|thế\s+thì|vậy|thế|ok|hãy|em|e)\s+)*(?:gửi|nhắn|chuyển\s+tiếp|chuyển|nhắc)\s*(?:(?:riêng|thêm|tiếp|lại|luôn|ngay|nhanh)\s*)*(?:vào|cho|tới|đến|sang|lên)\s+(.+)$/i
    );
    if (moreM?.[1]) {
      const recRaw = cleanTrailingRecipientFillers(moreM[1]);
      // Guard: only treat as contextual follow-up if the remainder looks like recipient(s), not a new explicit message body with colon/verb
      const looksLikeNewBody =
        /\b(?:rằng|là|nội\s+dung|hỏi|chúc|bảo|nhắc\s+ae|nhắc\s+anh\s+em|nhắc\s+mọi\s+người)\b/i.test(
          moreM[1]
        );
      if (
        !looksLikeNewBody &&
        recRaw &&
        recRaw.length <= 90 &&
        !/^(?:anh|a|em|mình|tôi)$/i.test(recRaw)
      ) {
        const hist = extractRecentSendPayloadFromHistory(recentHistory);
        if (hist.lastSentText || hist.lastUrls.length > 0) {
          recipientQuery = recRaw;
          messageText = hist.lastSentText || hist.lastUrls.join("\n");
        }
      }
    }
  }

  // Pattern 0.5: Link pasted on separate line(s) + instruction ("<url>\ngửi link này vào nhóm Dự án nhắc ae làm khảo sát...")
  if (!recipientQuery) {
    const urls = raw.match(/https?:\/\/[^\s<>]+/gi) || [];
    if (urls.length > 0) {
      const textWithoutUrls = raw
        .replace(/https?:\/\/[^\s<>]+/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
      const linkCmd = textWithoutUrls.match(
        /(?:^|\s)(?:hãy\s+|em\s+|e\s+)?(?:gửi|nhắn|share|chia\s+sẻ|chuyển)\s+(?:ngay\s+|luôn\s+)?(?:(?:cái\s+)?(?:link|đường\s+dẫn|đường\s+link|url|form|bài|ảnh|tin)\s*(?:này|trên|dưới|sau)?\s*)?(?:vào|lên|cho|tới|đến|sang)\s+(.+)$/i
      );
      if (linkCmd?.[1]) {
        const afterTarget = linkCmd[1].trim();
        // Split target group/person from trailing message ("nhóm Dự án nhắc ae làm khảo sát đi tham dự YEP khối cho anh nhé")
        const splitM = afterTarget.match(
          /^(.+?)\s*(?::|\||—|-|\b(?:nhắc|bảo|nói|hỏi|chúc|rằng|là|với\s+nội\s+dung|nội\s+dung|kèm\s+lời\s+nhắn)\b)\s*(.+)$/i
        );
        if (splitM) {
          recipientQuery = splitM[1].trim();
          const noteClean = splitM[2]
            .trim()
            .replace(
              /\s+(?:cho\s+anh|cho\s+a|giúp\s+anh|giúp\s+a|hộ\s+anh|hộ\s+a|dùm\s+anh)\s*(?:đi|nhé|nha|ạ)?[.!?]*$/i,
              ""
            )
            .replace(/\s+(?:đi|nhé|nha|ạ)[.!?:]*$/i, "")
            .replace(/[:\s]+$/g, "")
            .trim();
          const prettyNote = noteClean
            ? `${noteClean.charAt(0).toUpperCase() + noteClean.slice(1)} nhé:`
            : "";
          messageText = [prettyNote, ...urls].filter(Boolean).join("\n");
        } else {
          recipientQuery = afterTarget
            .replace(
              /\s+(?:cho\s+anh|cho\s+a|giúp\s+anh|giúp\s+a|hộ\s+anh|hộ\s+a|dùm\s+anh|đi|nhé|nha|ngay|luôn|ạ)[.!?]*$/i,
              ""
            )
            .trim();
          messageText = urls.join("\n");
        }
      }
    }
  }

  // Pattern 0.6: Multiline text-first send ("<nội dung báo cáo>\n\ngửi báo cáo này vào nhóm ... cho anh nhé")
  if (!recipientQuery && raw.includes("\n")) {
    const blocks = raw
      .split(/\n\s*\n+/)
      .map((b) => b.trim())
      .filter(Boolean);
    const tailBlock = blocks.length >= 2 ? blocks[blocks.length - 1] : raw.slice(raw.lastIndexOf("\n") + 1).trim();
    const bodyAbove =
      blocks.length >= 2
        ? blocks.slice(0, -1).join("\n\n").trim()
        : raw.slice(0, raw.lastIndexOf("\n")).trim();
    const tailFlat = tailBlock.replace(/\s+/g, " ").trim();
    const tailCmd = tailFlat.match(
      /^(?:hãy\s+|em\s+|e\s+)?(?:gửi|nhắn|chuyển|share|chia\s+sẻ|báo)\s+(?:ngay\s+|luôn\s+)?(?:(?:cái\s+)?(?:báo\s+cáo|tin\s+nhắn|tin|nội\s+dung|thông\s+báo|đoạn|văn\s+bản|bài)\s*(?:này|trên|ở\s+trên)?\s*)?(?:vào|lên|cho|tới|đến|sang)\s+(.+)$/i
    );
    if (bodyAbove && tailCmd?.[1]) {
      const cleanedRec = cleanTrailingRecipientFillers(
        tailCmd[1].replace(/,\s*(?:không|tránh|đừng)\s+[\s\S]*$/i, "").trim()
      );
      if (cleanedRec && !/^(?:anh|a|em|e|mình|tôi)$/i.test(cleanedRec)) {
        recipientQuery = cleanedRec;
        messageText = bodyAbove;
      }
    }
  }

  // Pattern 1: "Gửi tin nhắn <nội dung> cho <người/nhóm> [đi/nhé]"
  // or "Nhắn tin <nội dung> cho <người/nhóm> [đi/nhé]"
  if (!recipientQuery) {
    const p1 = raw.match(
      /^(?:hãy\s+|em\s+)?(?:gửi\s+tin\s+nhắn|gửi\s+tin|gửi\s+zalo|nhắn\s+tin\s+zalo|nhắn\s+zalo|nhắn\s+tin|nhắn)\s+(?:zalo\s+)?(.+?)\s+(?:cho|tới|đến|sang|vào)\s+(.+)$/i
    );
    if (p1 && !/^(?:cho|tới|đến|sang|vào)\b/i.test(p1[1].trim())) {
      const candidateMsg = p1[1].trim();
      const candidateRec = p1[2]
        .trim()
        .replace(/\s+(?:đi|nhé|nha|giúp\s+anh|hộ\s+anh|dùm\s+anh|ngay|luôn|với|ạ)[.!?]*$/i, "")
        .trim();
      // Guard: avoid matching "gửi cho anh báo cáo PDF" (self-report request!)
      if (
        candidateRec &&
        !/^(?:anh|em|mình|tôi)$/i.test(candidateRec) &&
        !/^(?:file\s+pdf|báo\s+cáo|ảnh)/i.test(candidateMsg)
      ) {
        messageText = candidateMsg;
        recipientQuery = candidateRec;
      }
    }
  }

  // Pattern 2: "Nhắn [tin] [zalo] cho <người/nhóm> [: / là / rằng / bảo / nội dung] <nội dung>"
  // or "Gửi [tin nhắn] [zalo] cho <người/nhóm> [: / là / rằng / nội dung] <nội dung>"
  if (!recipientQuery) {
    const p2 = raw.match(
      /^(?:hãy\s+|em\s+|e\s+)?(?:gửi\s+tin\s+nhắn|gửi\s+tin|gửi\s+zalo|gửi|nhắn\s+tin\s+zalo|nhắn\s+zalo|nhắn\s+tin|nhắn|báo)\s+(?:ngay\s+|luôn\s+)?(?:zalo\s+)?(?:cho|tới|đến|sang|vào|lên)\s+([^\n:]+?)(?:\s*(?::|\n|\||—|-|\b(?:là|rằng|nội\s+dung|bảo|hỏi|chúc|nhắc|nói)\b)\s*)([\s\S]+)$/i
    );
    if (p2) {
      recipientQuery = p2[1].trim();
      // Preserve action verb like "chúc", "hỏi", "nhắc" inside the message when matched as delimiter
      const delimCheck = raw.slice(
        raw.toLowerCase().indexOf(p2[1].toLowerCase()) + p2[1].length
      );
      const keepVerb = delimCheck.match(/^\s*(chúc|hỏi)\b/i);
      messageText = keepVerb ? `${keepVerb[1]} ${p2[2].trim()}` : p2[2].trim();
    }
  }

  if (!recipientQuery || !messageText) return null;

  // Don't hijack PDF/image self-requests like "gửi cho anh ảnh..."
  if (/^(?:anh|em|mình|tôi)\s*$/i.test(recipientQuery)) return null;

  const isPrivateTarget =
    /(?:^|\s)(?:gửi|nhắn|nhắc)\s+riêng(?=$|\s)/i.test(raw) &&
    !/(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(recipientQuery);
  const isGroupTarget =
    !isPrivateTarget && /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(recipientQuery);

  const mapHits = (q: string, onlyType?: 0 | 1): ZaloSendCandidate[] =>
    searchZaloDirectory({
      query: q,
      onlyType,
      limit: 5,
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

  const splitParts = splitMultiRecipients(recipientQuery, isPrivateTarget);
  if (splitParts.length >= 2) {
    const multiTargets = splitParts.map((part) => {
      const partIsGroup =
        !isPrivateTarget && /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(part);
      const onlyType: 0 | 1 | undefined = isPrivateTarget
        ? 0
        : partIsGroup
        ? 1
        : undefined;
      return {
        recipientQuery: part,
        isGroupTarget: partIsGroup,
        candidates: mapHits(part, onlyType),
      };
    });
    const combinedCandidates = multiTargets.flatMap((t) =>
      t.candidates[0] ? [t.candidates[0]] : []
    );
    return {
      recipientQuery,
      messageText: polishZaloOutgoingText(messageText),
      isGroupTarget: false,
      isPrivateTarget,
      candidates: combinedCandidates,
      multiTargets,
    };
  }

  const candidates = mapHits(
    recipientQuery,
    isPrivateTarget ? 0 : isGroupTarget ? 1 : undefined
  );

  return {
    recipientQuery,
    messageText: polishZaloOutgoingText(messageText),
    isGroupTarget,
    isPrivateTarget,
    candidates,
  };
}

function cleanScheduleRecipient(rawRec: string): string {
  // Note: avoid JS \b around Vietnamese accented characters (nhé, này, đi, ạ) because \b treats accented chars as \W!
  return (rawRec || "")
    .replace(/,\s*(?:không|tránh|đừng)\s+(?:gửi|nhắn|báo)\s+trùng[\s\S]*$/i, "")
    .replace(/(?:^|\s)(?:không|tránh|đừng)\s+(?:gửi|nhắn|báo)\s+trùng(?:\s+tin)?(?=$|[\s,.;:!?-])/gi, " ")
    .replace(
      /(?:^|\s)(?:tin\s+nhắn\s+này|tin\s+nhắn|tin\s+này|báo\s+cáo\s+này|báo\s+cáo|tin|nội\s+dung\s+này|nội\s+dung|nhé|nha|đi|ạ|nhá|với|cho\s+anh|cho\s+a|giúp\s+anh|giúp\s+a|hộ\s+anh|hộ\s+a|dùm\s+anh|dùm\s+a|lúc\s+\d{1,2}(?:h|g|:)\d{0,2}\s*(?:phút|p)?\s*(?:sáng|trưa|chiều|tối)?|mỗi\s+(?:ngày|sáng|trưa|chiều|tối|tuần|thứ\s*[2-7]|\d+\s*(?:phút|p|tiếng|giờ|h))|hàng\s+(?:ngày|tuần)|sáng\s+mai|ngày\s+mai|hôm\s+nay|tối\s+nay|chiều\s+nay|định\s+kỳ|lặp\s+lại)(?=$|[\s,.;:!?-])/gi,
      " "
    )
    .replace(/[,.;:!?-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function listMonitoredZaloGroupCandidates(limit = 3): ZaloSendCandidate[] {
  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT account_id, thread_id, thread_type, title, COALESCE(alias_name, '') as alias_name, COALESCE(phone_number, '') as phone_number
         FROM zalo_personal_threads
         WHERE monitored = 1 AND thread_type = 1
         ORDER BY last_message_at DESC, title ASC
         LIMIT ?`
      )
      .all(limit) as Array<{
      account_id: string;
      thread_id: string;
      thread_type: number;
      title: string;
      alias_name: string;
      phone_number: string;
    }>;
    return rows.map((r) => ({
      accountId: r.account_id,
      threadId: r.thread_id,
      threadType: 1 as const,
      title: r.title,
      aliasName: r.alias_name || "",
      phoneNumber: r.phone_number || "",
      score: 20,
      matchKind: "exact_name" as const,
    }));
  } catch {
    return [];
  }
}

function isSelfRecipient(rec: string): boolean {
  const n = normalizeVn(rec);
  return (
    !n ||
    /^(?:a|anh|founder|e|em|minh|toi|cho\s+a|cho\s+anh|ban\s+than)$/.test(n)
  );
}

function parseScheduledMessageRequest(
  rawText: string
): BotRoutingDecision["scheduleDraft"] | null {
  const raw = (rawText || "").trim();
  if (!raw) return null;

  // Pattern 0: Slash command "/hen <lịch> | <người/nhóm hoặc anh> | <nội dung>"
  const slashM = raw.match(/^\/(?:hen|hengio|datlich|lichgui)\s+([^|\n]+)\|([^|\n]+)\|([\s\S]+)$/i);
  if (slashM) {
    const sched = parseVietnameseSchedule(slashM[1].trim());
    const recRaw = slashM[2].trim();
    const msg = slashM[3].trim();
    if (sched && msg) {
      const self = isSelfRecipient(recRaw);
      const isGroupTarget = !self && /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(recRaw);
      const candidates: ZaloSendCandidate[] = self
        ? []
        : searchZaloDirectory({
            query: recRaw,
            onlyType: isGroupTarget ? 1 : undefined,
            limit: 5,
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
      return {
        targetKind: self ? "bot_chat" : "zalo_personal",
        recipientQuery: self ? "Founder (Bot trực tiếp)" : recRaw,
        messageText: msg,
        isGroupTarget,
        schedule: sched,
        candidates,
      };
    }
  }

  // Must look like a scheduling / timed-send / timed-reminder instruction
  const normAll = normalizeVn(raw);
  const hasScheduleActionVerb =
    /(?:dat\s+lich|hen\s+gio|lap\s+lich|len\s+lich|giao\s+lich|tao\s+lich|gui\s+(?:link|duong\s+dan|form|tin|bao\s+cao|noi\s+dung|thong\s+bao|van\s+ban|doan|zalo|vao|len|cho|tu\s+dong|dinh\s+ky)|nhan\s+(?:tin|zalo|cho|vao|len)|bao\s+(?:cho|giup|gium|ho|lai|vao|len|tin)|nhac\s+(?:anh|a|cho|vao|nhom|lich)|tu\s+dong\s+(?:gui|nhan|bao)|lap\s+lai)/i.test(
      normAll
    );
  if (!hasScheduleActionVerb) return null;

  // Pattern 0.5: Link pasted + time/recurrence + group/person ("<url>\n8h sáng mai gửi link này vào nhóm Dự án nhắc ae...")
  const urlsInSched = raw.match(/https?:\/\/[^\s<>]+/gi) || [];
  if (urlsInSched.length > 0) {
    const noUrlText = raw
      .replace(/https?:\/\/[^\s<>]+/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const schedFromLink = parseVietnameseSchedule(noUrlText);
    if (schedFromLink) {
      const linkCmd = noUrlText.match(
        /(?:^|\s)(?:gửi|nhắn|share|chia\s+sẻ|chuyển|báo)\s+(?:ngay\s+|luôn\s+)?(?:(?:cái\s+)?(?:link|đường\s+dẫn|đường\s+link|url|form|bài|tin)\s*(?:này|trên|dưới|sau)?\s*)?(?:vào|lên|cho|tới|đến|sang)\s+(.+)$/i
      );
      if (linkCmd?.[1]) {
        const afterTarget = linkCmd[1].trim();
        const splitM = afterTarget.match(
          /^(.+?)\s*(?::|\||—|-|\b(?:nhắc|bảo|nói|hỏi|chúc|rằng|là|với\s+nội\s+dung|nội\s+dung)\b)\s*(.+)$/i
        );
        const recRaw = cleanScheduleRecipient(splitM ? splitM[1] : afterTarget);
        const noteClean = splitM
          ? splitM[2]
              .trim()
              .replace(
                /\s+(?:cho\s+anh|cho\s+a|giúp\s+anh|giúp\s+a|hộ\s+anh|hộ\s+a|dùm\s+anh)\s*(?:đi|nhé|nha|ạ)?[.!?]*$/i,
                ""
              )
              .replace(/\s+(?:đi|nhé|nha|ạ)[.!?:]*$/i, "")
              .replace(/[:\s]+$/g, "")
              .trim()
          : "";
        const prettyNote = noteClean
          ? `${noteClean.charAt(0).toUpperCase() + noteClean.slice(1)} nhé:`
          : "";
        const msg = [prettyNote, ...urlsInSched].filter(Boolean).join("\n");
        const self = isSelfRecipient(recRaw);
        const isGroupTarget =
          !self && /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(recRaw);
        const candidates: ZaloSendCandidate[] = self
          ? []
          : searchZaloDirectory({
              query: recRaw,
              onlyType: isGroupTarget ? 1 : undefined,
              limit: 5,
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
        return {
          targetKind: self ? "bot_chat" : "zalo_personal",
          recipientQuery: self ? "Founder (Bot trực tiếp)" : recRaw,
          messageText: msg,
          isGroupTarget,
          schedule: schedFromLink,
          candidates,
        };
      }
    }
  }

  let header = "";
  let messageText = "";

  // Pattern 1: Header + ":" (or newline) + Message body, OR Message body first + blank line/newline + Schedule instruction at bottom!
  // E.g. "6h sáng mai báo cho a tin này nhé: Mobile App hoạt động bình thường..."
  // Or:  "Mobile App hoạt động bình thường.\nT24 Web Browser truy cập bình thường ạ.\n\ngửi báo cáo này vào 6h02 phút mỗi sáng thứ 3, chủ nhật, thứ 2 hàng tuần vào nhóm Nhóm Vận hành cho anh nhé"
  // Note: avoid splitting on "HH:MM" time colons by requiring ":" NOT between two digits!
  const colonIdx = raw.search(/(?<!\d):(?!\d)/);
  if (colonIdx > 4 && colonIdx < raw.length - 1) {
    const maybeHeader = raw.slice(0, colonIdx).trim();
    const maybeBody = raw.slice(colonIdx + 1).trim();
    if (parseVietnameseSchedule(maybeHeader)) {
      header = maybeHeader;
      messageText = maybeBody;
    }
  }
  if (!header && raw.includes("\n")) {
    const blocks = raw
      .split(/\n\s*\n+/)
      .map((b) => b.trim())
      .filter(Boolean);
    // Check bottom paragraph first if it is an explicit schedule instruction referencing the text above
    if (blocks.length >= 2) {
      const bottomBlock = blocks[blocks.length - 1];
      const topBody = blocks.slice(0, -1).join("\n\n").trim();
      const bottomFlat = bottomBlock.replace(/\s+/g, " ").trim();
      if (
        topBody &&
        parseVietnameseSchedule(bottomFlat) &&
        /(?:dat\s+lich|hen\s+gio|len\s+lich|gui|nhan|bao|nhac|tu\s+dong)/i.test(
          normalizeVn(bottomFlat)
        )
      ) {
        header = bottomFlat;
        messageText = topBody;
      }
    }
    // Check single-newline bottom line (e.g. "Mobile App...\ngửi báo cáo này lúc 6h...")
    if (!header) {
      const lastNl = raw.lastIndexOf("\n");
      const lastLine = raw.slice(lastNl + 1).trim();
      const aboveLines = raw.slice(0, lastNl).trim();
      const firstNl = raw.indexOf("\n");
      const firstLine = raw.slice(0, firstNl).trim();
      const belowLines = raw.slice(firstNl + 1).trim();

      if (firstLine && belowLines && parseVietnameseSchedule(firstLine)) {
        header = firstLine;
        messageText = belowLines;
      } else if (
        aboveLines &&
        lastLine &&
        parseVietnameseSchedule(lastLine) &&
        /(?:dat\s+lich|hen\s+gio|len\s+lich|gui|nhan|bao|nhac|tu\s+dong)/i.test(
          normalizeVn(lastLine)
        )
      ) {
        header = lastLine;
        messageText = aboveLines;
      }
    }
  }

  // Pattern 2: Single-line without ":" (e.g. "8h sáng mỗi ngày nhắn cho nhóm Vận hành chúc cả nhà ngày mới vui vẻ" or "sau 15 phút nhắc anh gọi khách")
  if (!header) {
    const p2 = raw.match(
      /^(.+?\b(?:nhắn|gửi|báo|nhắc)\b(?:\s+tin(?:\s+nhắn)?)?(?:\s+zalo)?\s+(?:vào\s+nhóm\s+[^,.;]+?|cho\s+nhóm\s+[^,.;]+?|cho\s+(?:anh|a|chị|em|bạn)\s+\S+(?:\s+\S+)?|cho\s+\S+|anh|a))\s+(?:là\s+|rằng\s+|nội\s+dung\s+|bảo\s+)?(.+)$/i
    );
    if (p2) {
      header = p2[1].trim();
      messageText = p2[2].trim();
    }
  }

  if (!header || !messageText) return null;

  const sched = parseVietnameseSchedule(header);
  if (!sched) return null;

  // Determine target recipient from header (check explicit group/recipient ANYWHERE in header!)
  let recipientRaw = "";
  const groupM = header.match(
    /(?:vào|lên|ra|cho|tới|đến|sang)\s+((?:nhóm|group|hội\s+nhóm)\s+.+?)(?=\s+(?:lúc|mỗi|hàng|ngày|sáng|trưa|chiều|tối|thứ|t[2-7]|chủ\s+nhật|định\s+kỳ|lặp\s+lại|tin\s+này|tin\s+nhắn|nội\s+dung)\b|$)/i
  );
  if (groupM) {
    recipientRaw = cleanScheduleRecipient(groupM[1]);
  } else {
    const recM = header.match(
      /(?:vào|lên|ra|cho|tới|đến|sang)\s+(.+?)(?=\s+(?:lúc|mỗi|hàng|định\s+kỳ|lặp\s+lại)\b|$)/i
    );
    if (recM) {
      recipientRaw = cleanScheduleRecipient(recM[1]);
    }
  }

  const self = isSelfRecipient(recipientRaw);
  const isExplicitSelfReminder =
    /\b(?:nhac\s+(?:anh|a|toi|minh)|bao\s+lai\s+cho\s+(?:anh|a)|nhac\s+lich\s+cho\s+(?:anh|a))\b/i.test(
      normalizeVn(header)
    );
  const isGroupTarget =
    !self && /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(recipientRaw);

  let candidates: ZaloSendCandidate[] = [];
  let ambiguousSelfVsGroup = false;

  if (!self) {
    candidates = searchZaloDirectory({
      query: recipientRaw,
      onlyType: isGroupTarget ? 1 : undefined,
      limit: 5,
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
  } else if (!isExplicitSelfReminder) {
    // Vietnamese nuance: "6h sáng mai báo cho a tin này nhé: ..." often means "report ON MY BEHALF to my active Zalo group!"
    // Offer active monitored Zalo groups as Option 1 (default) and personal Bot reminder as Option 2!
    const monitoredGroups = listMonitoredZaloGroupCandidates(3);
    if (monitoredGroups.length > 0) {
      candidates = monitoredGroups;
      ambiguousSelfVsGroup = true;
    }
  }

  // Clean trailing politeness only if message is very short and doesn't end with punctuation
  const finalMsg = messageText.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  if (!finalMsg) return null;

  return {
    targetKind:
      !self || ambiguousSelfVsGroup ? "zalo_personal" : "bot_chat",
    recipientQuery: ambiguousSelfVsGroup
      ? candidates[0].title
      : self
      ? "Founder (Bot trực tiếp)"
      : recipientRaw,
    messageText: finalMsg,
    isGroupTarget: isGroupTarget || ambiguousSelfVsGroup,
    ambiguousSelfVsGroup,
    schedule: sched,
    candidates,
  };
}

function extractDueText(rawText: string): string {
  const patterns = [
    /(trước\s+\d{1,2}h(?:\d{2})?(?:\s+(?:hôm\s+nay|ngày\s+mai|chiều\s+nay|tối\s+nay|sáng\s+mai))?)/i,
    /(trong\s+(?:hôm\s+nay|chiều\s+nay|tối\s+nay|tuần\s+này|ngày\s+mai))/i,
    /(hạn\s*:?\s*[^.,;\n]{3,40})/i,
    /(deadline\s*:?\s*[^.,;\n]{3,40})/i,
    /(chiều\s+nay|tối\s+nay|sáng\s+mai|ngày\s+mai|cuối\s+tuần\s+này|thứ\s+[2-7])/i,
  ];
  for (const re of patterns) {
    const m = rawText.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return "";
}

function cleanTaskTitle(rawText: string, assignee: StaffContact | null): string {
  let s = rawText.trim();
  s = s.replace(/^\/(?:giaoviec|task)\s*/i, "");
  s = s.replace(
    /^(?:hãy\s+)?(?:giao\s+việc\s+cho|giao\s+cho|nhờ|phân\s+công\s+cho|phân\s+công|tạo\s+việc\s+cho|tạo\s+task\s+cho|tạo\s+việc|tạo\s+task|nhắc)\s+/i,
    ""
  );
  if (assignee) {
    const firstWord = assignee.name.split(/[\s(]+/)[0];
    if (firstWord && firstWord.length >= 2) {
      s = s.replace(new RegExp(`^${firstWord}\\b[,:\\s-]*`, "i"), "");
    }
  }
  s = s.replace(/\s+/g, " ").trim();
  if (s.length < 4) return rawText.trim().slice(0, 140);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Classifies an incoming Telegram / Zalo message across 3 dimensions:
 * 1) Intent (assign task / complete task / task report / save knowledge / create image / market briefing / general chat / lookup)
 * 2) Project / Brain scope (exact project vs Não Tổng cross-project vs Chat Tự Do)
 * 3) Best AI engine (Muse vs Codex/Antigravity vs Image)
 */
export function classifyBotMessage(params: {
  text: string;
  routingMode: "auto" | "pinned" | "public_only";
  defaultAssistantId: string;
  sessionAssistantId?: string;
  recentHistory?: Array<{ role: string; content: string }>;
}): BotRoutingDecision {
  const raw = (params.text || "").trim();
  const norm = normalizeVn(raw);

  // Detect matched projects across the whole ecosystem
  const projectHits = detectMatchedProjects(raw);
  const matchedProjects = projectHits.map((h) => h.projectId);

  // 1. Detect Intent first
  let intent: BotIntentType = "lookup_advise";
  let preferredEngine: BotRoutingDecision["preferredEngine"] = "default";
  let reason = "Tra cứu & tư vấn bằng Second Brain";

  let scheduleDraft: BotRoutingDecision["scheduleDraft"];
  let zaloSendDraft: BotRoutingDecision["zaloSendDraft"];
  let taskDraft: BotRoutingDecision["taskDraft"];
  let knowledgeDraft: BotRoutingDecision["knowledgeDraft"];
  let completeQuery: string | undefined;
  let reassignDraft: BotRoutingDecision["reassignDraft"];

  // A000. Scheduled / Recurring Message request ("6h sáng mai báo cho a...", "8h mỗi ngày gửi vào nhóm Vận hành: ...")
  const parsedSchedule =
    params.routingMode !== "public_only" ? parseScheduledMessageRequest(raw) : null;

  // A00. Direct Zalo message send request ("Gửi tin nhắn chúc ngủ ngon cho Tuấn Anh đi", "gửi link trên nhắc riêng cho anh Nam nữa nhé")
  const parsedZaloSend =
    !parsedSchedule && params.routingMode !== "public_only"
      ? parseZaloSendRequest(raw, params.recentHistory)
      : null;

  // A0. Reassign task project (/doipj T-01 mobility, "đổi dự án T-01 sang mobility")
  const reassignMatch =
    raw.match(/^\/(?:doipj|doiduan|chuyenpj)\s+(T-?\d+)\s+(.+)$/i) ||
    raw.match(
      /^(?:đổi|chuyển)\s+(?:dự\s+án|phân\s+loại)\s+(?:việc\s+|task\s+)?(T-?\d+)\s+(?:sang|về|thành)\s+(.+)$/i
    );

  // A. Task completion (/xong, "em xong việc...", "hoàn thành T-01")
  const isComplete =
    !reassignMatch &&
    (/^\/(?:xong|done)\b/i.test(raw) ||
      /(?:em|minh|toi|da)\s+(?:lam\s+)?xong\s+(?:viec|task|t-?\d+)/i.test(norm) ||
      /(?:hoan\s+thanh|bao\s+xong)\s+(?:viec|task|t-?\d+)/i.test(norm));

  // B. Task report (/viec, "xem việc", "tiến độ việc", "Linh làm xong chưa")
  const isTaskReport =
    !reassignMatch &&
    (/^\/(?:viec|tasks?)\b/i.test(raw) ||
      /(?:xem|bao\s+cao|liet\s+ke|tong\s+hop|tinh\s+hinh|tien\s+do)\s+(?:cac\s+)?(?:cong\s+viec|viec|task)/i.test(
        norm
      ) ||
      /(?:co\s+viec\s+gi|viec\s+hom\s+nay|lam\s+xong\s+chua|con\s+bao\s+nhieu\s+viec)/i.test(
        norm
      ));

  // C. Assign task (/giaoviec, "giao cho Linh...", "nhờ anh Tuấn...", "nhắc anh 16h...", "tạo việc...")
  const isSelfReminder =
    /^(?:hay\s+)?(?:nhac\s+anh|nho\s+giup\s+anh|tao\s+viec\s+cho\s+anh|nhac\s+viec\s+cho\s+anh|viec\s+ca\s+nhan)\b/i.test(
      norm
    );
  const isExternalDelegate =
    /^(?:hay\s+)?(?:giao\s+cho|giao\s+viec\s+cho|nho\s+(?:anh|chi|em|ban|chu|co|ben|doi|team)\s+\S+|nhac\s+(?:anh|chi|em|ban)\s+\S+)/i.test(
      norm
    );
  const isAssignTask =
    !reassignMatch &&
    (/^\/(?:giaoviec|assign)\b/i.test(raw) ||
      /^(?:hay\s+)?(?:giao\s+viec|giao\s+cho|phan\s+cong|tao\s+viec|tao\s+task)\b/i.test(
        norm
      ) ||
      isSelfReminder ||
      isExternalDelegate ||
      (/(?:giao\s+cho|nho\s+\S+\s+(?:lam|kiem\s+tra|cap\s+nhat|gui|chuan\s+bi|xu\s+ly|lien\s+he|mua|dat|don|sua)|nhac\s+\S+\s+(?:lam|kiem\s+tra|gui|goi|dong))/i.test(
        norm
      ) &&
        Boolean(findStaffByMention(raw))));

  // Pre-detect any mentioned Zalo group so rule routing knows if user is talking about an off-topic group!
  const mentionedZaloGroup = detectMentionedZaloGroup(raw);

  // D. Save knowledge OR explicit vault rules (/ghinho, /luunao, "ghi nhớ...", "lưu vào não...")
  // Note: conversational teaching/aliases/corrections ("từ sau anh nói X là Y", "lần sau đừng...", "dạy brain...")
  // are routed to the Teachable AI Agent (`teach_brain` tool -> ACTION-PLAYBOOK.md / FREE-ACTION-PLAYBOOK.md)
  // so the AI can learn in 1 step AND chain actions (e.g. teach alias + send immediately in the same turn)!
  const isActionPlaybookTeaching =
    /(?:day\s+brain|so\s+tay|goi\s+tat|biet\s+danh|mau\s+(?:tin|bao\s+cao)|tu\s+sau\s+(?:anh|a)\s+(?:noi|goi|bao|nhan|gui)|lan\s+sau\s+(?:dung|khong|hay|nho|anh|a)|y\s+(?:anh|a)\s+la)/i.test(
      norm
    );
  const isFounderRuleCoaching =
    !isActionPlaybookTeaching &&
    (/^(?:anh\s+dan|dan\s+em|nho\s+la\s+tu\s+gio|tu\s+gio\s+ve\s+sau|quy\s+tac\s+moi|quy\s+tac\s+chung)\b/i.test(
      norm
    ) ||
      /(?:anh\s+dan\s+em\s+|dan\s+bot\s+|ra\s+quy\s+tac)/i.test(norm));
  const isSaveKnowledge =
    !reassignMatch &&
    !isActionPlaybookTeaching &&
    (/^\/(?:ghinho|luunao|remember)\b/i.test(raw) ||
      /^(?:hay\s+)?(?:ghi\s+nho|luu\s+(?:lai\s+)?(?:vao\s+nao|quy\s+dinh|chinh\s+sach|tri\s+thuc|tai\s+lieu)|cap\s+nhat\s+(?:quy\s+dinh|chinh\s+sach|bang\s+gia)\s+(?:moi|vao\s+nao))/i.test(
        norm
      ) ||
      isFounderRuleCoaching);

  // E. Image generation
  const isImage = isImageGenerationRequest(raw);

  // F. Market / News / Web SEO research
  const isMarket =
    /(?:ban\s+tin|tin\s+tuc|tin\s+hom\s+nay|tin\s+moi|xu\s+huong|thi\s+truong|soi\s+doi\s+thu|doi\s+thu|seo\s+web|quet\s+web|facebook\s+group|nhom\s+facebook)/i.test(
      norm
    );

  // G. Off-topic general chat (only when NO business project keywords matched)
  const isOffTopic =
    projectHits.length === 0 &&
    !/(?:combo|he\s+sinh\s+thai|digital\s+nomad|nomad|potato|khach\s+hang|bao\s+gia|doanh\s+thu|nhan\s+su|sop|quy\s+trinh|website|web)/i.test(
      norm
    ) &&
    /(?:thoi\s+tiet|ke\s+chuyen\s+cuoi|dich\s+cau|toan\s+hoc|bong\s+da|chung\s+khoan|gia\s+vang|hom\s+nay\s+an\s+gi|cong\s+thuc\s+nau|phim\s+hay|bai\s+hat|tap\s+gym|suc\s+khoe)/i.test(
      norm
    );

  if (parsedSchedule) {
    intent = "schedule_message";
    scheduleDraft = parsedSchedule;
    reason = `Đặt lịch ${parsedSchedule.schedule.scheduleLabel} → ${parsedSchedule.recipientQuery}`;
  } else if (parsedZaloSend) {
    intent = "send_zalo_message";
    zaloSendDraft = parsedZaloSend;
    reason = `Gửi tin nhắn Zalo tới "${parsedZaloSend.recipientQuery}" (cần anh xác nhận OK)`;
  } else if (reassignMatch && params.routingMode !== "public_only") {
    intent = "reassign_task_project";
    reassignDraft = {
      taskQuery: reassignMatch[1].trim(),
      targetQuery: reassignMatch[2].trim(),
    };
    reason = "Đổi dự án phân loại cho công việc";
  } else if (isComplete) {
    intent = "complete_task";
    completeQuery = raw
      .replace(/^\/(?:xong|done)\s*/i, "")
      .replace(/^(?:em|mình|tôi)\s+(?:đã\s+)?(?:làm\s+)?(?:xong|hoàn\s+thành)\s+(?:việc|task)?\s*/i, "")
      .trim();
    reason = "Cập nhật trạng thái hoàn thành công việc";
  } else if (isTaskReport) {
    intent = "task_report";
    reason = "Tổng hợp danh sách & tiến độ công việc";
  } else if (isAssignTask && params.routingMode !== "public_only") {
    intent = "assign_task";
    let assignee = findStaffByMention(raw);
    let assigneeName = assignee?.name || "";

    if (!assignee && isSelfReminder) {
      const founder =
        listStaffContacts().find((s) => s.role === "admin") || null;
      assignee = founder;
      assigneeName = founder?.name || "Founder (Admin)";
    } else if (!assignee) {
      assigneeName = extractExternalAssignee(raw) || "Chưa gán người nhận";
    }

    const dueText = extractDueText(raw);
    const priority: TaskPriority = /(?:gấp|khẩn|ngay\s+lập\s+tức|urgent|ưu\s+tiên\s+cao)/i.test(
      raw
    )
      ? "high"
      : "normal";
    taskDraft = {
      title: cleanTaskTitle(raw, assignee),
      assignee,
      assigneeName,
      dueText,
      priority,
    };
    reason = assignee
      ? `Tạo phiếu giao việc cho ${assignee.name}`
      : `Tạo phiếu giao việc (${assigneeName})`;
  } else if (isSaveKnowledge && params.routingMode !== "public_only") {
    intent = "save_knowledge";
    const bodyClean = raw
      .replace(/^\/(?:ghinho|luunao|remember)\s*/i, "")
      .replace(
        /^(?:hãy\s+)?(?:ghi\s+nhớ|lưu\s+(?:lại\s+)?(?:vào\s+não|quy\s+định|chính\s+sách|tri\s+thức|tài\s+liệu)|cập\s+nhật\s+(?:quy\s+định|chính\s+sách|bảng\s+giá))\s*(?:cho\s+\S+)?\s*[:,-]?\s*/i,
        ""
      )
      .trim();
    const isInternal = /(?:nội\s+bộ|internal|giá\s+vốn|bí\s+mật|riêng\s+team)/i.test(raw);
    const asksGlobalRule =
      /(?:quy\s+tắc\s+chung|áp\s+dụng\s+chung|não\s+tổng|toàn\s+hệ\s+sinh\s+thái|tất\s+cả\s+dự\s+án)/i.test(
        raw
      );
    const asksOffTopicRule =
      /(?:ngoài\s+lề|chat\s+tự\s+do|cá\s+nhân|bạn\s+bè\s+zalo)/i.test(raw) ||
      Boolean(
        mentionedZaloGroup &&
          (mentionedZaloGroup.projectId === "auto" ||
            mentionedZaloGroup.projectId === "free")
      );
    const sessionAsst = params.sessionAssistantId
      ? resolveDynamicAssistant(params.sessionAssistantId)
      : null;

    // Context-aware 3-tier rule scope:
    // 1. Explicit "quy tắc chung / não tổng" -> master (MEMORY.md)
    // 2. Explicit project mentioned -> project (<projectId>/internal/quy-tac-founder.md)
    // 3. Explicit off-topic / Vận hành group / currently talking in Chat Tự Do -> free (FREE-RULES.md)
    // 4. Currently talking in a specific Nomad project -> project (<projectId>/internal/quy-tac-founder.md)
    // 5. Fallback -> master (MEMORY.md)
    let ruleScope: "free" | "project" | "master" | "all" = "master";
    if (asksGlobalRule) {
      ruleScope = "master";
    } else if (projectHits.length >= 1) {
      ruleScope = "project";
    } else if (asksOffTopicRule || sessionAsst?.kind === "free") {
      ruleScope = "free";
    } else if (sessionAsst && sessionAsst.kind !== "master") {
      ruleScope = "project";
    } else {
      ruleScope = "master";
    }

    const shortTitle =
      (bodyClean || raw).split(/[.!?\n]/)[0].trim().slice(0, 70) ||
      "Quy tắc Founder dặn thêm";
    knowledgeDraft = {
      title: shortTitle.charAt(0).toUpperCase() + shortTitle.slice(1),
      content: isFounderRuleCoaching
        ? bodyClean || raw
        : `# ${shortTitle.charAt(0).toUpperCase() + shortTitle.slice(1)}\n\n> Ghi nhận nhanh qua Bot ngày ${new Date().toLocaleDateString("vi-VN")}.\n\n${bodyClean || raw}\n`,
      visibility: isInternal ? "internal" : "public",
      ruleScope,
      isFounderRule: isFounderRuleCoaching,
    };
    reason =
      ruleScope === "free"
        ? "Ghi quy tắc riêng cho Chat Tự Do / Ngoài lề (FREE-RULES.md)"
        : ruleScope === "project"
        ? "Ghi quy tắc / tri thức riêng cho dự án đang trao đổi"
        : "Ghi quy tắc chung của Founder vào Não Tổng (MEMORY.md)";
  } else if (isImage) {
    intent = "create_image";
    preferredEngine = "image";
    reason = "Yêu cầu vẽ / tạo ảnh trực tiếp (0đ ChatGPT Image)";
  } else if (isMarket) {
    intent = "market_briefing";
    preferredEngine = "muse";
    reason = "Nghiên cứu thị trường, bản tin & đối thủ (ưu tiên Muse AI)";
  } else if (isOffTopic) {
    intent = "general_chat";
    reason = "Câu hỏi ngoài lề — tách sang Chat Tự Do để không nhiễu não dự án";
  }

  // 2. Choose Target Assistant / Brain
  let targetAssistantId =
    params.defaultAssistantId || "ecosystem";
  let isAdhocTask = false;

  if (params.routingMode === "pinned" || params.routingMode === "public_only") {
    targetAssistantId = params.defaultAssistantId || "ecosystem";
  } else {
    // Auto-Router mode!
    const allAssts = listDynamicAssistants();
    const masterAsst = allAssts.find((a) => a.kind === "master") || allAssts[0];
    const freeAsst = allAssts.find((a) => a.kind === "free");

    if (
      (intent === "general_chat" ||
        intent === "send_zalo_message" ||
        intent === "schedule_message") &&
      freeAsst
    ) {
      targetAssistantId = freeAsst.id;
    } else if (intent === "save_knowledge" && knowledgeDraft) {
      if (knowledgeDraft.ruleScope === "free" && freeAsst) {
        targetAssistantId = freeAsst.id;
      } else if (knowledgeDraft.ruleScope === "project") {
        targetAssistantId =
          projectHits[0]?.assistantId ||
          params.sessionAssistantId ||
          masterAsst.id;
      } else {
        targetAssistantId = masterAsst.id;
      }
    } else if (
      projectHits.length === 0 &&
      (/(?:ban\s+be\s+zalo|danh\s+sach\s+ban\s+be|danh\s+ba\s+zalo|ten\s+goi\s+nho|zalo\s+ca\s+nhan)/i.test(
        norm
      ) ||
        Boolean(detectMentionedZaloContact(raw))) &&
      freeAsst
    ) {
      targetAssistantId = freeAsst.id;
      intent = "general_chat";
      reason = "Tra cứu danh bạ & tên gợi nhớ Zalo Cá Nhân";
    } else if (mentionedZaloGroup && projectHits.length === 0) {
      // User is asking about a specific monitored Zalo group (e.g. "Nhóm Vận hành")!
      if (
        mentionedZaloGroup.projectId &&
        mentionedZaloGroup.projectId !== "auto" &&
        mentionedZaloGroup.projectId !== "free"
      ) {
        const mapped = allAssts.find(
          (a) => a.projectId === mentionedZaloGroup.projectId
        );
        targetAssistantId = mapped?.id || masterAsst.id;
      } else if (freeAsst) {
        // Off-topic / external group not belonging to any of the 5 Doanh nghiệp BUs -> Chat Tự Do!
        targetAssistantId = freeAsst.id;
        intent = "general_chat";
        reason = `Nhóm Zalo ngoài lề "${mentionedZaloGroup.title}" → tách sang Chat Tự Do để không nhiễu não dự án`;
      } else {
        targetAssistantId = masterAsst.id;
      }
    } else if (
      projectHits.length >= 2 &&
      projectHits[1].score >= 3 &&
      projectHits[0].score - projectHits[1].score <= 5
    ) {
      // Multi-domain / cross-sell / multi-website request -> Master Brain!
      targetAssistantId = masterAsst.id;
      reason = `Liên quan nhiều mảng (${projectHits
        .slice(0, 3)
        .map((h) => h.projectId)
        .join(" + ")}) → dùng Não Tổng phối hợp`;
    } else if (projectHits.length >= 1) {
      targetAssistantId = projectHits[0].assistantId;
    } else if (
      /(?:combo|tổng\s+hợp|toàn\s+bộ\s+hệ\s+sinh\s+thái|não\s+tổng|tất\s+cả\s+dự\s+án|điểm\s+seo|trang\s+web|website)/i.test(
        raw
      )
    ) {
      targetAssistantId = masterAsst.id;
    } else if (intent === "assign_task") {
      // Off-track / ad-hoc / personal errand that doesn't match any of the business projects!
      isAdhocTask = true;
      targetAssistantId = freeAsst?.id || masterAsst.id;
      reason = "Việc ngoài luồng / cá nhân (không trộn vào não các dự án)";
    } else {
      // Do NOT stay blindly stuck on a specific BU (like Mobility) when the new question is general!
      // Only keep previous BU for very short follow-ups ("giá sao?", "chi tiết hơn đi").
      const isShortFollowUp =
        raw.length <= 42 &&
        Boolean(params.sessionAssistantId) &&
        !/(?:nhóm|group|zalo|web|trang|seo|báo\s+cáo)/i.test(raw);
      targetAssistantId = isShortFollowUp
        ? params.sessionAssistantId!
        : masterAsst.id;
    }
  }

  const resolved = resolveDynamicAssistant(targetAssistantId);

  return {
    intent,
    intentLabel: INTENT_LABELS[intent],
    assistantId: resolved.id,
    assistantName: isAdhocTask ? ADHOC_PROJECT_LABEL : resolved.name,
    projectId: isAdhocTask ? ADHOC_PROJECT_ID : resolved.projectId || "00-ecosystem",
    matchedProjects,
    preferredEngine,
    reason,
    scheduleDraft,
    zaloSendDraft,
    taskDraft,
    knowledgeDraft,
    completeQuery,
    reassignDraft,
  };
}
