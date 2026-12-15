import crypto from "node:crypto";
import { getDb, type UserRecord } from "./db";
import {
  appendActionPlaybookEntry,
  readActionPlaybookForContext,
  removeActionPlaybookEntry,
  type PlaybookCategory,
  type PlaybookScope,
} from "./agent-playbook";
import type { ZaloSendCandidate } from "./bot-router";
import { searchZaloDirectory } from "./zalo-search";
import {
  ensureZaloPersonalAutoStarted,
  listZaloPersonalAccounts,
  sendLocalFileViaZaloPersonal,
  sendManualZaloPersonalMessage,
} from "./zalo-personal";
import {
  listConversationAttachments,
  resolveAttachmentLocalFiles,
  type ChatAttachmentMeta,
} from "./attachments";
import {
  computeNextRunDate,
  createScheduledMessage,
  deleteScheduledMessage,
  findScheduledMessageByCodeOrQuery,
  formatVnDateTime,
  listScheduledMessages,
  runScheduledMessageNow,
  toggleScheduledMessage,
  updateScheduledMessageTarget,
  type ScheduleType,
} from "./zalo-scheduler";
import { createTask, type TaskPriority } from "./tasks";

export interface AgentToolExecutionResult {
  hadActions: boolean;
  finalReply: string;
  executedTools: string[];
}

export interface AgentPendingSaver {
  savePending: (params: {
    actionType: "send_zalo_message" | "send_zalo_multi" | "schedule_message";
    payload: Record<string, unknown>;
    summaryText: string;
  }) => void;
  defaultBotReceipt?: () => { channelId: string; notifyChatId: string };
}

function fmtTarget(c: ZaloSendCandidate): string {
  const icon = c.threadType === 1 ? "👥 Nhóm" : "👤";
  const nameStr =
    c.aliasName && c.aliasName !== c.title
      ? `${c.aliasName} (Tên gốc: ${c.title})`
      : c.title;
  return `${icon} ${nameStr}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function mapDirectoryHits(
  query: string,
  onlyType?: 0 | 1,
  limit = 5
): ZaloSendCandidate[] {
  return searchZaloDirectory({
    query,
    onlyType,
    limit,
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
}

function collectDynamicContactHints(
  userMessage: string,
  history: Array<{ role: string; content: string }>,
  playbookContent: string
): string[] {
  const combinedTexts = [
    userMessage,
    ...history.slice(-4).map((m) => m.content),
  ];
  const seen = new Map<string, string>();

  const addHit = (c: ZaloSendCandidate) => {
    const key = `${c.threadType}:${c.threadId}`;
    if (!seen.has(key)) {
      seen.set(key, fmtTarget(c));
    }
  };

  // 1. Search candidate phrases from the user's recent messages
  for (const txt of combinedTexts) {
    if (!txt) continue;
    const cleaned = txt.replace(/https?:\/\/[^\s<>]+/gi, " ").trim();
    if (!cleaned) continue;
    // Direct search on the message (zalo-search strips Vietnamese stopwords automatically)
    for (const h of mapDirectoryHits(cleaned.slice(0, 160), undefined, 4)) {
      if (h.score >= 7) addHit(h);
    }
    // Also search phrases after "cho/vào/nhóm/anh/chị/với/và"
    const subMatches = cleaned.matchAll(
      /(?:cho|vào|tới|đến|sang|nhóm|với|và)\s+([^\n,.;:!?]{2,36})/gi
    );
    for (const sm of subMatches) {
      const part = sm[1].trim();
      if (part.length >= 2) {
        for (const h of mapDirectoryHits(part, undefined, 2)) {
          if (h.score >= 7) addHit(h);
        }
      }
    }
  }

  // 2. Also include contacts/groups explicitly mentioned inside the taught Playbook
  if (playbookContent) {
    const quotedNames = playbookContent.matchAll(/["'“”`]([^"'“”`\n]{2,40})["'“”`]/g);
    for (const qm of quotedNames) {
      const q = qm[1].trim();
      if (q.length >= 2) {
        for (const h of mapDirectoryHits(q, undefined, 2)) {
          if (h.score >= 8) addHit(h);
        }
      }
    }
  }

  // 3. Also show monitored groups (labeled strictly as reference only)
  try {
    const db = getDb();
    const mon = db
      .prepare(
        `SELECT account_id, thread_id, thread_type, title, COALESCE(alias_name, '') as alias_name, COALESCE(phone_number, '') as phone_number
         FROM zalo_personal_threads
         WHERE monitored = 1
         ORDER BY last_message_at DESC LIMIT 3`
      )
      .all() as Array<{
      account_id: string;
      thread_id: string;
      thread_type: number;
      title: string;
      alias_name: string;
      phone_number: string;
    }>;
    for (const r of mon) {
      addHit({
        accountId: r.account_id,
        threadId: r.thread_id,
        threadType: (r.thread_type === 1 ? 1 : 0) as 0 | 1,
        title: r.title,
        aliasName: r.alias_name || "",
        phoneNumber: r.phone_number || "",
        score: 10,
        matchKind: "exact_name",
      });
    }
  } catch {
    // ignore
  }

  return Array.from(seen.values()).slice(0, 12);
}

/**
 * Builds the compact, teachable Agent Playbook + Tool-Calling prompt section
 * injected into `generateAiReply` so ANY connected AI model (Codex, AGY Gemini 4 Neon,
 * Claude, Muse, API) can read bạn's taught rules AND execute real Potato OS actions!
 */
export function buildAgentToolPromptSection(params: {
  user: UserRecord;
  assistantId: string;
  projectId?: string;
  conversationId?: string;
  userMessage: string;
  history: Array<{ role: string; content: string }>;
  attachments?: ChatAttachmentMeta[];
}): string {
  const playbook = readActionPlaybookForContext(params.user, {
    assistantId: params.assistantId,
    projectId: params.projectId,
  });

  const activeSchedules = listScheduledMessages({ onlyEnabled: true, limit: 8 });
  const schedSummary =
    activeSchedules.length > 0
      ? activeSchedules
          .map(
            (s) =>
              `- [${s.shortCode}] ${s.targetLabel} | ${s.scheduleLabel} | Kế tiếp: ${formatVnDateTime(
                s.nextRunAt
              )} | "${s.messageText.slice(0, 70)}"`
          )
          .join("\n")
      : "(Chưa có lịch gửi tự động nào đang bật)";

  const contactHints = collectDynamicContactHints(
    params.userMessage,
    params.history,
    playbook.content
  );
  const zaloAccounts = listZaloPersonalAccounts();
  const nowVn = new Date();
  const vnTimeStr = `${pad2(nowVn.getHours())}:${pad2(nowVn.getMinutes())} ngày ${pad2(
    nowVn.getDate()
  )}/${pad2(nowVn.getMonth() + 1)}/${nowVn.getFullYear()} (Thứ ${
    nowVn.getDay() === 0 ? "Chủ Nhật (0)" : `${nowVn.getDay() + 1} (JS=${nowVn.getDay()})`
  })`;

  const defaultScope: PlaybookScope =
    params.assistantId === "free"
      ? "free"
      : params.projectId && params.projectId !== "00-ecosystem"
      ? "project"
      : "master";

  const currentAtts = Array.isArray(params.attachments) ? params.attachments : [];
  const convAtts =
    currentAtts.length === 0 && params.conversationId
      ? listConversationAttachments(params.conversationId, params.user.id).slice(0, 3)
      : [];
  const attNotice =
    currentAtts.length > 0
      ? `TỆP ĐÍNH KÈM TRONG TIN NHẮN NÀY: ${currentAtts
          .map((a) => `${a.fileName} (${a.kind})`)
          .join(", ")}. (Nếu anh yêu cầu gửi ảnh/file này sang Zalo -> đặt "sendAttachments": true trong tool send_zalo; TUYỆT ĐỐI KHÔNG lấy tin nhắn chữ cũ trong lịch sử để gửi thay tệp đính kèm!)`
      : convAtts.length > 0
      ? `Tệp đính kèm gần đây trong đoạn chat này: ${convAtts
          .map((a) => `${a.fileName} (${a.kind})`)
          .join(", ")}. (Nếu anh nhắc "gửi ảnh/file vừa đính kèm" -> đặt "sendAttachments": true trong send_zalo!)`
      : "";

  return [
    `=== SỔ TAY DẠY BRAIN (${playbook.relPath}) ===`,
    playbook.content || "(Chưa có ghi chú dạy thêm)",
    "",
    `=== CÔNG CỤ THỰC THI THẬT CỦA POTATO OS (TOOL-CALLING) ===`,
    `Thời gian hiện tại (VN): ${vnTimeStr}. Zalo Cá Nhân đang nối: ${
      zaloAccounts.length > 0 ? zaloAccounts[0].displayName : "CHƯA NỐI"
    }.`,
    attNotice,
    `Lịch gửi tự động đang bật:\n${schedSummary}`,
    contactHints.length > 0
      ? `Danh bạ Zalo liên quan (chỉ tham khảo tên chính xác — TUYỆT ĐỐI KHÔNG tự gửi vào nhóm khác nếu anh không yêu cầu):\n${contactHints
          .map((c) => `- ${c}`)
          .join("\n")}`
      : "",
    "",
    `QUY TẮC BẮT BUỘC KHI THỰC THI HÀNH ĐỘNG:`,
    `1. Em CÓ ĐỦ QUYỀN thực thi thật (gửi Zalo, đặt lịch, quản lý lịch, dạy/lưu Sổ tay Brain, giao việc) bằng cách đặt 1 hoặc nhiều thẻ <potato_action>{...JSON hợp lệ...}</potato_action> ở cuối câu trả lời. Hệ thống Potato OS sẽ TỰ ĐỘNG chạy thẻ đó ngay và báo kết quả thật cho bạn.`,
    `2. TUYỆT ĐỐI KHÔNG nói "em chưa có kết nối gửi tin", "em không gửi được", hay bảo anh copy lệnh dán lại — HÃY xuất thẳng thẻ <potato_action> để hệ thống thực thi!`,
    `3. TUYỆT ĐỐI KHÔNG tự bịa câu "em đã gửi thành công" nếu không xuất thẻ <potato_action>.`,
    `4. AN TOÀN CHỐNG GỬI NHẦM: Chỉ xuất send_zalo / schedule_zalo khi xác định được đích gửi từ yêu cầu của anh HOẶC từ Sổ tay Dạy Brain ở trên. Nếu anh chưa nói gửi cho ai/nhóm nào (và Sổ tay cũng không quy định), HỎI LẠI RÕ RÀNG — KHÔNG BAO GIỜ tự mặc định gửi vào nhóm theo dõi.`,
    `5. TỰ HỌC & SỬA SAI TẠI CHỖ: Hễ bạn dạy biệt danh gọi tắt ("từ sau anh nói X là Y"), dạy mẫu báo cáo/tin nhắn ("nhớ mẫu X là..."), hoặc nhắc sửa sai ("lần sau đừng...", "ý anh là...", "dạy brain..."), HÃY gọi ngay tool "teach_brain" để lưu vĩnh viễn vào Sổ tay Brain (scope mặc định phiên này: "${defaultScope}"). Nếu anh vừa dạy vừa ra lệnh gửi luôn, em CÓ THỂ xuất cả 2 thẻ <potato_action> trong cùng 1 lượt!`,
    `6. Nếu anh chỉ hỏi chuyện/tư vấn bình thường (không yêu cầu hành động, không dạy quy tắc), KHÔNG cần xuất thẻ <potato_action>.`,
    "",
    `DANH SÁCH TOOL HỢP LỆ TRONG <potato_action>...</potato_action>:`,
    `- Gửi Zalo ngay (1 hoặc nhiều người/nhóm — hỗ trợ cả gửi tệp/ảnh đính kèm!):`,
    `  {"tool":"send_zalo","recipients":["Tên nhóm hoặc tên gợi nhớ"],"onlyType":"group"|"person"|"any","message":"Nội dung hoặc chú thích ảnh (có thể để trống nếu chỉ gửi ảnh)","sendAttachments":false,"needsConfirmation":false}`,
    `  (Đặt "sendAttachments": true khi anh muốn gửi ảnh/video/file đang đính kèm hoặc vừa đính kèm trong đoạn chat! Dùng "person" khi gửi riêng; dùng "group" khi gửi nhóm.)`,
    `- Đặt lịch gửi Zalo / nhắc định kỳ:`,
    `  {"tool":"schedule_zalo","recipient":"Tên nhóm/người hoặc self","onlyType":"group"|"person"|"self","message":"Nội dung cần gửi","scheduleType":"once"|"daily"|"weekly"|"interval","timeOfDay":"06:02","daysOfWeek":[0,1,2],"intervalMinutes":0,"runAtDate":"YYYY-MM-DD"}`,
    `  (daysOfWeek dùng chuẩn JS: 0=Chủ Nhật, 1=Thứ 2, 2=Thứ 3, 3=Thứ 4, 4=Thứ 5, 5=Thứ 6, 6=Thứ 7.)`,
    `- Quản lý lịch đang có (xem/tắt/xóa/chạy thử/đổi nhóm):`,
    `  {"tool":"manage_schedule","operation":"list"|"cancel"|"delete"|"run_now"|"redirect","scheduleQuery":"L-01","newRecipient":"Tên nhóm mới nếu redirect"}`,
    `- Dạy Brain nhớ vĩnh viễn (biệt danh / mẫu tin / quy tắc sửa sai):`,
    `  {"tool":"teach_brain","scope":"${defaultScope}","category":"alias"|"template"|"rule","entry":"Mô tả ngắn gọn, rõ ràng 1 dòng để Brain áp dụng mọi lần sau"}`,
    `- Xóa dòng đã dạy trong Sổ tay Brain:`,
    `  {"tool":"forget_brain","scope":"${defaultScope}","query":"từ khóa cần xóa hoặc để trống để xóa dòng mới nhất"}`,
    `- Tạo / giao việc vào danh sách Tasks:`,
    `  {"tool":"create_task","title":"Tên việc","assigneeName":"Tên người nhận","dueText":"Hạn chót nếu có","priority":"normal"|"high"}`,
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

function parseJsonTolerant(rawJson: string): Record<string, unknown> | null {
  const cleaned = rawJson
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .replace(/,\s*([}\]])/g, "$1")
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Try extracting outermost {...}
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        const parsed = JSON.parse(cleaned.slice(first, last + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function formatWeeklyDaysVn(days: number[]): string {
  const sorted = Array.from(new Set(days)).sort((a, b) => a - b);
  if (sorted.length === 5 && sorted.join(",") === "1,2,3,4,5") return "T2–T6";
  return sorted.map((d) => (d === 0 ? "CN" : `T${d + 1}`)).join(", ");
}

/**
 * Extracts `<potato_action>{...}</potato_action>` tags from any AI reply,
 * strips raw tags from user-visible text, executes every valid tool safely via
 * Potato OS's real engines, and appends verified receipts / confirmation gates!
 */
export async function executeAgentActionsFromReply(params: {
  reply: string;
  user: UserRecord;
  assistantId: string;
  projectId?: string;
  conversationId?: string;
  attachments?: ChatAttachmentMeta[];
  pendingSaver?: AgentPendingSaver;
  simulateExternalSend?: boolean;
}): Promise<AgentToolExecutionResult> {
  const rawReply = String(params.reply || "");
  const actionMatches = Array.from(
    rawReply.matchAll(/<potato_action>\s*([\s\S]*?)\s*<\/potato_action>/gi)
  );
  if (actionMatches.length === 0) {
    return { hadActions: false, finalReply: rawReply, executedTools: [] };
  }

  // Remove raw XML tags from visible text
  const cleanProse = rawReply
    .replace(/<potato_action>\s*[\s\S]*?\s*<\/potato_action>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const receipts: string[] = [];
  const executedTools: string[] = [];

  for (const match of actionMatches.slice(0, 4)) {
    const action = parseJsonTolerant(match[1]);
    if (!action || typeof action.tool !== "string") continue;
    const tool = action.tool.trim().toLowerCase();

    // ---------------------------------------------------------
    // TOOL 1: teach_brain — Teach alias / template / rule into Playbook .md
    // ---------------------------------------------------------
    if (tool === "teach_brain") {
      const entry = String(action.entry || "").trim();
      if (!entry) continue;
      const defaultScope: PlaybookScope =
        params.assistantId === "free"
          ? "free"
          : params.projectId && params.projectId !== "00-ecosystem"
          ? "project"
          : "master";
      const rawScope = String(action.scope || defaultScope).toLowerCase();
      const scope: PlaybookScope =
        rawScope === "free" || rawScope === "master" || rawScope === "project"
          ? rawScope
          : defaultScope;
      const rawCat = String(action.category || "rule").toLowerCase();
      const category: PlaybookCategory =
        rawCat === "alias" || rawCat === "template" || rawCat === "rule"
          ? rawCat
          : "rule";

      try {
        const saved = appendActionPlaybookEntry({
          scope,
          projectId: params.projectId,
          category,
          entry,
        });
        executedTools.push("teach_brain");
        const catLabel =
          category === "alias"
            ? "Biệt danh / Gọi tắt"
            : category === "template"
            ? "Mẫu tin / Quy trình"
            : "Quy tắc hành động";
        receipts.push(
          saved.alreadyExisted
            ? `🧠 **Brain đã nhớ sẵn quy tắc này rồi ạ** (\`${saved.relPath}\`):\n• **${catLabel}:** ${saved.entry}`
            : `🧠 **Đã dạy & lưu vĩnh viễn vào Sổ tay Brain!**\n• **Nơi lưu:** ${saved.scopeLabel} (\`${saved.relPath}\`)\n• **Loại:** ${catLabel}\n• **Nội dung đã học:** ${saved.entry}\n\n💡 Từ lượt sau AI sẽ tự đọc và áp dụng đúng như anh dạy (gõ \`/so\` để xem hoặc sửa trong **Second Brain**).`
        );
      } catch (err) {
        receipts.push(
          `⚠️ Chưa lưu được vào Sổ tay Brain: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      continue;
    }

    // ---------------------------------------------------------
    // TOOL 2: forget_brain — Remove a taught rule from Playbook .md
    // ---------------------------------------------------------
    if (tool === "forget_brain") {
      const defaultScope: PlaybookScope =
        params.assistantId === "free"
          ? "free"
          : params.projectId && params.projectId !== "00-ecosystem"
          ? "project"
          : "master";
      const rawScope = String(action.scope || defaultScope).toLowerCase();
      const scope: PlaybookScope =
        rawScope === "free" || rawScope === "master" || rawScope === "project"
          ? rawScope
          : defaultScope;
      const query = String(action.query || "").trim();
      const res = removeActionPlaybookEntry({
        scope,
        projectId: params.projectId,
        query,
      });
      executedTools.push("forget_brain");
      receipts.push(
        res.removed
          ? `🗑️ **Đã xóa dòng đã dạy khỏi Sổ tay Brain** (\`${res.relPath}\`):\n${res.removed}`
          : `ℹ️ Không tìm thấy dòng quy tắc nào khớp "${query || "gần nhất"}" trong \`${res.relPath}\`.`
      );
      continue;
    }

    // ---------------------------------------------------------
    // TOOL 3: send_zalo — Send real Zalo message(s) with ironclad anti-misrouting safety!
    // ---------------------------------------------------------
    if (tool === "send_zalo") {
      const accounts = listZaloPersonalAccounts();
      if (accounts.length === 0) {
        receipts.push(
          "⚠️ Chưa kết nối **Zalo Cá Nhân (QR)** trên Potato OS. Anh vào tab **Bot Zalo / Tele** để quét mã QR nhé!"
        );
        continue;
      }
      const senderAccName = accounts[0]?.displayName || "Zalo Cá Nhân";
      const rawRecipients = Array.isArray(action.recipients)
        ? action.recipients.map((r) => String(r || "").trim()).filter(Boolean)
        : typeof action.recipient === "string" && action.recipient.trim()
        ? [action.recipient.trim()]
        : [];
      const messageText = String(action.message || "").trim();
      const wantsAttachments =
        Boolean(action.sendAttachments) ||
        Boolean(params.attachments && params.attachments.length > 0);
      let attFiles =
        params.attachments && params.attachments.length > 0
          ? resolveAttachmentLocalFiles(
              params.attachments.map((a) => a.id),
              params.user.id
            )
          : [];
      if (wantsAttachments && attFiles.length === 0 && params.conversationId) {
        const latestConvAtts = listConversationAttachments(
          params.conversationId,
          params.user.id
        ).slice(0, 1);
        attFiles = resolveAttachmentLocalFiles(
          latestConvAtts.map((a) => a.id),
          params.user.id
        );
      }

      const onlyTypeStr = String(action.onlyType || "any").toLowerCase();
      const onlyType: 0 | 1 | undefined =
        onlyTypeStr === "person" ? 0 : onlyTypeStr === "group" ? 1 : undefined;
      const forceConfirm = Boolean(action.needsConfirmation);

      if (rawRecipients.length === 0 || (!messageText && attFiles.length === 0)) {
        receipts.push(
          "⚠️ Thiếu tên người/nhóm nhận hoặc nội dung/tệp đính kèm nên em chưa gửi (không tự chọn nhóm mặc định để tránh gửi nhầm)."
        );
        continue;
      }

      const resolvedGroups = rawRecipients.map((q) => {
        const isExplicitGroup =
          onlyType === 1 || /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(q);
        const tFilter: 0 | 1 | undefined =
          onlyType === 0 ? 0 : isExplicitGroup ? 1 : undefined;
        return {
          query: q,
          candidates: mapDirectoryHits(q, tFilter, 4),
        };
      });

      const missing = resolvedGroups.filter((g) => g.candidates.length === 0);
      if (missing.length === resolvedGroups.length) {
        receipts.push(
          `⚠️ Em chưa tìm thấy nhóm hoặc liên hệ Zalo nào khớp **${rawRecipients
            .map((r) => `"${r}"`)
            .join(", ")}** trong danh bạ đã đồng bộ.`
        );
        continue;
      }

      // Single recipient path
      if (resolvedGroups.length === 1) {
        const g = resolvedGroups[0];
        const top = g.candidates[0];
        const second = g.candidates[1];
        const hasMultipleClose =
          Boolean(second) &&
          (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

        if (
          !forceConfirm &&
          !hasMultipleClose &&
          (top.matchKind !== "fuzzy" || g.candidates.length === 1)
        ) {
          ensureZaloPersonalAutoStarted();
          const disp =
            top.aliasName && top.aliasName !== top.title
              ? `${top.aliasName} (Tên gốc: ${top.title})`
              : top.title;
          executedTools.push("send_zalo");
          if (params.simulateExternalSend) {
            receipts.push(
              `✅ [Mô phỏng AI Agent] Đã gửi ${
                attFiles.length > 0 ? `${attFiles.length} tệp đính kèm` : "ngay"
              } vào Zalo!\n• Từ nick: ${senderAccName}\n• Đến: ${
                top.threadType === 1 ? "👥 Nhóm" : "👤"
              } ${disp}` +
                (attFiles.length > 0
                  ? `\n• Tệp đã gửi: ${attFiles.map((f) => f.fileName).join(", ")}`
                  : "") +
                (messageText ? `\n• Nội dung:\n${messageText}` : "")
            );
          } else {
            try {
              if (attFiles.length > 0) {
                let accName = senderAccName;
                for (let idx = 0; idx < attFiles.length; idx++) {
                  const f = attFiles[idx];
                  const sentFile = await sendLocalFileViaZaloPersonal({
                    localPath: f.localPath,
                    fileName: f.fileName,
                    caption: idx === 0 ? messageText : "",
                    accountId: top.accountId,
                    threadId: top.threadId,
                    threadType: top.threadType,
                  });
                  if (!sentFile.delivered) {
                    throw new Error(sentFile.reason || "Không thể gửi tệp đính kèm");
                  }
                  if (sentFile.accountName) accName = sentFile.accountName;
                }
                receipts.push(
                  `✅ **Đã gửi ${attFiles.length} tệp đính kèm vào Zalo ngay lập tức!**\n• **Từ nick:** ${accName}\n• **Đến:** ${
                    top.threadType === 1 ? "👥 Nhóm" : "👤"
                  } ${disp}\n• **Tệp đã gửi:** ${attFiles.map((f) => f.fileName).join(", ")}` +
                    (messageText ? `\n• **Chú thích:**\n${messageText}` : "")
                );
              } else {
                const sent = await sendManualZaloPersonalMessage({
                  accountId: top.accountId,
                  threadId: top.threadId,
                  threadType: top.threadType,
                  text: messageText,
                });
                receipts.push(
                  `✅ **Đã gửi tin nhắn Zalo ngay lập tức!**\n• **Từ nick:** ${
                    sent.accountName || senderAccName
                  }\n• **Đến:** ${
                    top.threadType === 1 ? "👥 Nhóm" : "👤"
                  } ${disp}\n• **Nội dung:**\n${messageText}`
                );
              }
            } catch (err) {
              receipts.push(
                `⚠️ Chưa gửi được tới ${disp}: ${
                  err instanceof Error ? err.message : String(err)
                }`
              );
            }
          }
        } else {
          const summaryText = hasMultipleClose
            ? `📨 **XÁC NHẬN GỬI TIN NHẮN ZALO** (qua nick ${senderAccName})\n` +
              `Có ${Math.min(g.candidates.length, 4)} đích khớp "${g.query}":\n` +
              g.candidates
                .slice(0, 4)
                .map((c, idx) => `${idx + 1}. ${fmtTarget(c)}`)
                .join("\n") +
              `\n• **Nội dung sẽ gửi:**\n${messageText}\n\n` +
              `👉 Anh trả lời **OK 1** hoặc **OK 2** để gửi ngay, hoặc **Hủy**.`
            : `📨 **XÁC NHẬN GỬI TIN NHẮN ZALO** (qua nick ${senderAccName})\n` +
              `• **Người nhận:** ${fmtTarget(top)}\n` +
              `• **Nội dung sẽ gửi:**\n${messageText}\n\n` +
              `👉 Anh trả lời **OK** (hoặc **đúng rồi**) để gửi ngay lập tức, hoặc **Hủy**.`;
          params.pendingSaver?.savePending({
            actionType: "send_zalo_message",
            payload: {
              recipientQuery: g.query,
              messageText,
              candidates: g.candidates.slice(0, 4),
              attachmentIds: attFiles.map((f) => f.id),
            },
            summaryText,
          });
          executedTools.push("send_zalo:confirm");
          receipts.push(summaryText);
        }
        continue;
      }

      // Multi-recipient path
      const chosenTargets: ZaloSendCandidate[] = [];
      const ambiguousNotes: string[] = [];
      for (const g of resolvedGroups) {
        if (g.candidates.length === 0) {
          ambiguousNotes.push(`• "${g.query}": chưa tìm thấy trong danh bạ`);
          continue;
        }
        const top = g.candidates[0];
        const second = g.candidates[1];
        const close =
          Boolean(second) &&
          (second.matchKind !== "fuzzy" || top.score - second.score <= 8);
        chosenTargets.push(top);
        if (close) {
          ambiguousNotes.push(
            `• "${g.query}" → gần nhất: ${fmtTarget(top)} (còn có: ${fmtTarget(second)})`
          );
        }
      }

      if (!forceConfirm && missing.length === 0 && ambiguousNotes.length === 0) {
        ensureZaloPersonalAutoStarted();
        const sentLines: string[] = [];
        const errLines: string[] = [];
        for (const t of chosenTargets) {
          if (params.simulateExternalSend) {
            sentLines.push(`• ${fmtTarget(t)}`);
          } else {
            try {
              if (attFiles.length > 0) {
                for (let idx = 0; idx < attFiles.length; idx++) {
                  const f = attFiles[idx];
                  const r = await sendLocalFileViaZaloPersonal({
                    localPath: f.localPath,
                    fileName: f.fileName,
                    caption: idx === 0 ? messageText : "",
                    accountId: t.accountId,
                    threadId: t.threadId,
                    threadType: t.threadType,
                  });
                  if (!r.delivered) throw new Error(r.reason || "Không thể gửi tệp đính kèm");
                }
              } else {
                await sendManualZaloPersonalMessage({
                  accountId: t.accountId,
                  threadId: t.threadId,
                  threadType: t.threadType,
                  text: messageText,
                });
              }
              sentLines.push(`• ${fmtTarget(t)}`);
            } catch (err) {
              errLines.push(
                `• ${fmtTarget(t)}: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }
        executedTools.push("send_zalo");
        receipts.push(
          (params.simulateExternalSend
            ? `✅ [Mô phỏng AI Agent] Đã gửi ngay vào Zalo cho ${sentLines.length} người/nhóm!\n`
            : `✅ **Đã gửi tin nhắn Zalo ngay lập tức cho ${sentLines.length}/${chosenTargets.length} người/nhóm!**\n`) +
            `• **Từ nick:** ${senderAccName}\n` +
            `• **Đến:**\n${sentLines.join("\n")}\n` +
            (errLines.length > 0 ? `• **Chưa gửi được:**\n${errLines.join("\n")}\n` : "") +
            `• **Nội dung:**\n${messageText}`
        );
      } else {
        const summaryText =
          `📨 **XÁC NHẬN GỬI TIN NHẮN ZALO CHO ${chosenTargets.length} NGƯỜI/NHÓM** (qua nick ${senderAccName})\n` +
          `• **Danh sách sẽ gửi:**\n` +
          chosenTargets.map((t, i) => `${i + 1}. ${fmtTarget(t)}`).join("\n") +
          (ambiguousNotes.length > 0 ? `\n\n⚠️ Lưu ý:\n${ambiguousNotes.join("\n")}` : "") +
          `\n\n• **Nội dung sẽ gửi:**\n${messageText}\n\n` +
          `👉 Anh trả lời **OK** (hoặc **đúng rồi**) để gửi ngay cho danh sách trên, hoặc **Hủy**.`;
        params.pendingSaver?.savePending({
          actionType: "send_zalo_multi",
          payload: {
            messageText,
            targets: chosenTargets,
          },
          summaryText,
        });
        executedTools.push("send_zalo_multi:confirm");
        receipts.push(summaryText);
      }
      continue;
    }

    // ---------------------------------------------------------
    // TOOL 4: schedule_zalo — Create a one-shot or recurring schedule
    // ---------------------------------------------------------
    if (tool === "schedule_zalo") {
      const recipientRaw = String(action.recipient || "").trim();
      const messageText = String(action.message || "").trim();
      const onlyTypeStr = String(action.onlyType || "any").toLowerCase();
      const rawType = String(action.scheduleType || "once").toLowerCase();
      const scheduleType: ScheduleType =
        rawType === "daily" ||
        rawType === "weekly" ||
        rawType === "interval" ||
        rawType === "once"
          ? rawType
          : "once";
      const timeOfDay = /^\d{1,2}:\d{2}$/.test(String(action.timeOfDay || "").trim())
        ? String(action.timeOfDay)
            .trim()
            .split(":")
            .map((x) => pad2(Number(x)))
            .join(":")
        : "08:00";
      const daysOfWeek = Array.isArray(action.daysOfWeek)
        ? action.daysOfWeek
            .map(Number)
            .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
        : [];
      const intervalMinutes = Math.max(0, Number(action.intervalMinutes || 0));
      const runAtDateStr = String(action.runAtDate || "").trim();

      if (!recipientRaw || !messageText) {
        receipts.push("⚠️ Thiếu đích gửi hoặc nội dung báo cáo để đặt lịch.");
        continue;
      }

      // Compute exact nextRunAt
      let nextDate = computeNextRunDate({
        scheduleType,
        timeOfDay,
        daysOfWeek,
        intervalMinutes,
      });
      if (scheduleType === "once" && /^\d{4}-\d{2}-\d{2}$/.test(runAtDateStr)) {
        const [yy, mm, dd] = runAtDateStr.split("-").map(Number);
        const [hh, mi] = timeOfDay.split(":").map(Number);
        const specific = new Date(yy, mm - 1, dd, hh, mi, 0, 0);
        if (!Number.isNaN(specific.getTime()) && specific.getTime() > Date.now() + 5000) {
          nextDate = specific;
        }
      }
      const nextRunAt = nextDate.toISOString();
      const scheduleLabel =
        scheduleType === "interval"
          ? intervalMinutes % 60 === 0 && intervalMinutes >= 60
            ? `Lặp lại mỗi ${intervalMinutes / 60} giờ`
            : `Lặp lại mỗi ${intervalMinutes || 60} phút`
          : scheduleType === "weekly" && daysOfWeek.length > 0
          ? `Lặp lại hàng tuần (${formatWeeklyDaysVn(daysOfWeek)}) lúc ${timeOfDay}`
          : scheduleType === "daily"
          ? `Lặp lại mỗi ngày lúc ${timeOfDay}`
          : `1 lần lúc ${formatVnDateTime(nextRunAt)}`;

      const isSelf =
        onlyTypeStr === "self" || /^(?:self|anh|founder|bot)$/i.test(recipientRaw);
      const receiptTarget = params.pendingSaver?.defaultBotReceipt?.() || {
        channelId: "",
        notifyChatId: "",
      };

      if (isSelf) {
        const created = createScheduledMessage({
          targetKind: "bot_chat",
          channelId: receiptTarget.channelId,
          notifyChatId: receiptTarget.notifyChatId,
          threadId: receiptTarget.notifyChatId || "founder-web",
          threadType: 0,
          targetLabel: "🤖 Nhắc trực tiếp Founder",
          messageText,
          scheduleType,
          scheduleLabel,
          timeOfDay,
          daysOfWeek,
          intervalMinutes,
          nextRunAt,
        });
        executedTools.push("schedule_zalo");
        receipts.push(
          `✅ **Đã đặt lịch nhắc tự động [${created.shortCode}]!**\n• **Lịch chạy:** ${created.scheduleLabel}\n• **Lần tới:** ${formatVnDateTime(
            created.nextRunAt
          )}\n• **Nội dung:**\n${created.messageText}`
        );
        continue;
      }

      const accounts = listZaloPersonalAccounts();
      if (accounts.length === 0) {
        receipts.push(
          "⚠️ Chưa kết nối **Zalo Cá Nhân (QR)** nên chưa thể đặt lịch gửi vào Zalo."
        );
        continue;
      }
      const isGrp =
        onlyTypeStr === "group" ||
        /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(recipientRaw);
      const tFilter: 0 | 1 | undefined =
        onlyTypeStr === "person" ? 0 : isGrp ? 1 : undefined;
      const candidates = mapDirectoryHits(recipientRaw, tFilter, 4);
      if (candidates.length === 0) {
        receipts.push(
          `⚠️ Em chưa tìm thấy nhóm hoặc liên hệ Zalo nào khớp **"${recipientRaw}"** để đặt lịch gửi.`
        );
        continue;
      }

      const top = candidates[0];
      const second = candidates[1];
      const hasMultipleClose =
        Boolean(second) &&
        (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

      if (!hasMultipleClose) {
        const created = createScheduledMessage({
          targetKind: "zalo_personal",
          accountId: top.accountId,
          channelId: receiptTarget.channelId,
          notifyChatId: receiptTarget.notifyChatId,
          threadId: top.threadId,
          threadType: top.threadType,
          targetLabel: fmtTarget(top),
          messageText,
          scheduleType,
          scheduleLabel,
          timeOfDay,
          daysOfWeek,
          intervalMinutes,
          nextRunAt,
        });
        executedTools.push("schedule_zalo");
        receipts.push(
          `✅ **Đã đặt lịch gửi Zalo tự động [${created.shortCode}] ngay!**\n• **Từ nick:** ${
            accounts[0]?.displayName || "Zalo Cá Nhân"
          }\n• **Nơi gửi:** ${created.targetLabel}\n• **Lịch chạy:** ${
            created.scheduleLabel
          }\n• **Lần gửi tới:** ${formatVnDateTime(
            created.nextRunAt
          )}\n• **Nội dung:**\n${created.messageText}\n\n💡 Quản lý nhanh: \`/lich\` · \`/chaylich ${
            created.shortCode
          }\` · \`/huylich ${created.shortCode}\``
        );
      } else {
        const summaryText =
          `⏰ **XÁC NHẬN ĐẶT LỊCH GỬI ZALO**\n` +
          `Có ${Math.min(candidates.length, 4)} đích khớp "${recipientRaw}":\n` +
          candidates
            .slice(0, 4)
            .map((c, idx) => `${idx + 1}. ${fmtTarget(c)}`)
            .join("\n") +
          `\n• **Lịch chạy:** ${scheduleLabel}\n• **Nội dung:**\n${messageText}\n\n👉 Anh trả lời **OK 1** hoặc **OK 2** để lưu lịch, hoặc **Hủy**.`;
        params.pendingSaver?.savePending({
          actionType: "schedule_message",
          payload: {
            targetKind: "zalo_personal",
            messageText,
            schedule: {
              scheduleType,
              scheduleLabel,
              timeOfDay,
              daysOfWeek,
              intervalMinutes,
              nextRunAt,
              matchedPhrase: scheduleLabel,
            },
            candidates: candidates.slice(0, 4),
          },
          summaryText,
        });
        executedTools.push("schedule_zalo:confirm");
        receipts.push(summaryText);
      }
      continue;
    }

    // ---------------------------------------------------------
    // TOOL 5: manage_schedule — List / cancel / delete / run_now / redirect
    // ---------------------------------------------------------
    if (tool === "manage_schedule") {
      const op = String(action.operation || "list").toLowerCase();
      const q = String(action.scheduleQuery || "").trim();
      if (op === "list") {
        const active = listScheduledMessages({ onlyEnabled: true, limit: 20 });
        executedTools.push("manage_schedule");
        receipts.push(
          active.length === 0
            ? "⏰ Hiện chưa có lịch gửi tự động nào đang bật ạ."
            : `⏰ **DANH SÁCH LỊCH ĐANG CHẠY (${active.length})**\n` +
                active
                  .map(
                    (s) =>
                      `• **[${s.shortCode}]** ${s.targetLabel} · ${s.scheduleLabel} (kế tiếp ${formatVnDateTime(
                        s.nextRunAt
                      )})`
                  )
                  .join("\n")
        );
        continue;
      }
      const found = findScheduledMessageByCodeOrQuery(q);
      if (!found) {
        receipts.push(`⚠️ Không tìm thấy lịch nào khớp "${q}".`);
        continue;
      }
      if (op === "cancel") {
        toggleScheduledMessage(found.id, false);
        executedTools.push("manage_schedule");
        receipts.push(`✅ Đã tắt lịch **[${found.shortCode}]** (${found.targetLabel}).`);
      } else if (op === "delete") {
        deleteScheduledMessage(found.id);
        executedTools.push("manage_schedule");
        receipts.push(`🗑️ Đã xóa lịch **[${found.shortCode}]** (${found.targetLabel}).`);
      } else if (op === "run_now") {
        executedTools.push("manage_schedule");
        if (params.simulateExternalSend) {
          receipts.push(`✅ [Mô phỏng AI Agent] Đã chạy thử lịch **[${found.shortCode}]** → ${found.targetLabel}!`);
        } else {
          const r = await runScheduledMessageNow(found.id, false);
          receipts.push(
            r.ok
              ? `✅ Đã chạy thử lịch **[${found.shortCode}]** → ${found.targetLabel} thành công!`
              : `⚠️ Chạy thử lịch [${found.shortCode}] lỗi: ${r.error}`
          );
        }
      } else if (op === "redirect") {
        const newRec = String(action.newRecipient || "").trim();
        const isGrp = /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(newRec);
        const hits = mapDirectoryHits(newRec, isGrp ? 1 : undefined, 1);
        if (!hits[0]) {
          receipts.push(`⚠️ Không tìm thấy đích mới khớp "${newRec}".`);
        } else {
          const t = hits[0];
          const updated = updateScheduledMessageTarget({
            id: found.id,
            targetKind: "zalo_personal",
            accountId: t.accountId,
            threadId: t.threadId,
            threadType: t.threadType,
            targetLabel: fmtTarget(t),
            reenable: true,
          });
          executedTools.push("manage_schedule");
          receipts.push(
            `✅ Đã chuyển lịch **[${found.shortCode}]** sang **${fmtTarget(t)}** (lần kế tiếp: ${
              updated ? formatVnDateTime(updated.nextRunAt) : ""
            }).`
          );
        }
      }
      continue;
    }

    // ---------------------------------------------------------
    // TOOL 6: create_task — Create task in Potato OS Tasks
    // ---------------------------------------------------------
    if (tool === "create_task") {
      const title = String(action.title || "").trim();
      if (!title) continue;
      const assigneeName = String(action.assigneeName || "Founder (Admin)").trim();
      const dueText = String(action.dueText || "").trim();
      const priority: TaskPriority =
        String(action.priority || "").toLowerCase() === "high" ? "high" : "normal";
      const taskProj =
        String(action.projectId || "").trim() ||
        (params.assistantId === "free"
          ? "adhoc"
          : params.projectId || "00-ecosystem");
      const created = createTask({
        title,
        assigneeName,
        projectId: taskProj,
        priority,
        dueText,
        sourceChannelId: "ai-agent",
        createdByUserId: params.user.id,
      });
      executedTools.push("create_task");
      receipts.push(
        `✅ **Đã tạo công việc [${created.shortCode}]!**\n• **Nội dung:** ${created.title}\n• **Phụ trách:** ${created.assigneeName}${
          created.dueText ? `\n• **Hạn:** ${created.dueText}` : ""
        }`
      );
      continue;
    }
  }

  if (receipts.length === 0) {
    return {
      hadActions: false,
      finalReply: cleanProse || rawReply,
      executedTools: [],
    };
  }

  // If AI only wrote filler like "Để em gửi ngay ạ" alongside a receipt, keep it super crisp
  const finalReply = cleanProse
    ? `${cleanProse}\n\n${receipts.join("\n\n")}`
    : receipts.join("\n\n");

  return {
    hadActions: true,
    finalReply,
    executedTools,
  };
}

/**
 * Helper to create a safe id if needed elsewhere.
 */
export function makeAgentTraceId(): string {
  return crypto.randomBytes(4).toString("hex");
}
