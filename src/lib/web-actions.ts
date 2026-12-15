import crypto from "node:crypto";
import { getDb, type UserRecord } from "./db";
import {
  ADHOC_PROJECT_ID,
  classifyBotMessage,
  resolveProjectTargetByText,
  type ZaloSendCandidate,
} from "./bot-router";
import {
  createTask,
  findTaskByCodeOrQuery,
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
import {
  buildZaloGroupsDigestForBot,
  ensureZaloPersonalAutoStarted,
  listZaloPersonalAccounts,
  sendLocalFileViaZaloPersonal,
  sendManualZaloPersonalMessage,
} from "./zalo-personal";
import {
  resolveAttachmentLocalFiles,
  type ChatAttachmentMeta,
} from "./attachments";
import { searchZaloDirectory } from "./zalo-search";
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
  type ParsedScheduleSpec,
  type ScheduledMessageRecord,
} from "./zalo-scheduler";
import { ensureBotsAutoStarted } from "./bots";
import { listAllSkills, type SkillScope } from "./skills";
import {
  approveSkillCandidate,
  learnSkillFromInput,
  listSkillCandidates,
} from "./skill-learner";
import { resolveDynamicAssistant } from "./projects";
import {
  appendActionPlaybookEntry,
  listTaughtPlaybookLines,
  removeActionPlaybookEntry,
  type PlaybookCategory,
  type PlaybookScope,
} from "./agent-playbook";
import type { AgentPendingSaver } from "./agent-tools";

type WebPendingActionType =
  | "send_zalo_message"
  | "send_zalo_multi"
  | "schedule_message"
  | "assign_task"
  | "save_knowledge";

interface WebPendingRow {
  id: string;
  conversation_id: string;
  user_id: string;
  action_type: WebPendingActionType;
  payload_json: string;
  summary_text: string;
  expires_at: string;
  created_at: string;
}

function getLatestWebPending(conversationId: string): WebPendingRow | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT * FROM web_pending_actions
       WHERE conversation_id = ? AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(conversationId, new Date().toISOString()) as unknown as
    | WebPendingRow
    | undefined;
  return row || null;
}

function saveWebPending(params: {
  conversationId: string;
  userId: string;
  actionType: WebPendingActionType;
  payload: Record<string, unknown>;
  summaryText: string;
}): string {
  const db = getDb();
  db.prepare(`DELETE FROM web_pending_actions WHERE conversation_id = ?`).run(
    params.conversationId
  );
  const id = `wact-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date();
  const expires = new Date(now.getTime() + 15 * 60 * 1000);
  db.prepare(
    `INSERT INTO web_pending_actions
      (id, conversation_id, user_id, action_type, payload_json, summary_text, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.conversationId,
    params.userId,
    params.actionType,
    JSON.stringify(params.payload),
    params.summaryText,
    expires.toISOString(),
    now.toISOString()
  );
  return id;
}

function clearWebPending(id: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM web_pending_actions WHERE id = ?`).run(id);
}

function findDefaultFounderBotReceiptTarget(): {
  channelId: string;
  notifyChatId: string;
} {
  try {
    const db = getDb();
    // Pick the most recent active Zalo Bot or Telegram Bot session so Founder gets a receipt on his phone too!
    const sess = db
      .prepare(
        `SELECT s.channel_id, s.external_chat_id
         FROM bot_sessions s
         JOIN bot_channels c ON c.id = s.channel_id
         WHERE c.enabled = 1
         ORDER BY s.last_message_at DESC
         LIMIT 1`
      )
      .get() as { channel_id: string; external_chat_id: string } | undefined;
    if (sess?.channel_id && sess?.external_chat_id) {
      return {
        channelId: sess.channel_id,
        notifyChatId: sess.external_chat_id,
      };
    }
  } catch {
    // ignore
  }
  return { channelId: "", notifyChatId: "" };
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
  return `${base || "ghi-chu"}.md`;
}

function fmtTarget(c: ZaloSendCandidate): string {
  const icon = c.threadType === 1 ? "👥 Nhóm" : "👤";
  const nameStr =
    c.aliasName && c.aliasName !== c.title
      ? `${c.aliasName} (Tên gốc: ${c.title})`
      : c.title;
  return `${icon} ${nameStr}`;
}

export function createWebPendingSaver(
  conversationId: string,
  userId: string
): AgentPendingSaver {
  return {
    savePending: (p) => {
      saveWebPending({
        conversationId,
        userId,
        actionType: p.actionType,
        payload: p.payload,
        summaryText: p.summaryText,
      });
    },
    defaultBotReceipt: () => findDefaultFounderBotReceiptTarget(),
  };
}

/**
 * Intercepts & executes real Potato OS actions directly from the Web Chat (/api/chat):
 * - Send Zalo messages via connected Zalo Personal account (with 1-tap OK / OK 1 / OK <edit> / Hủy gate)
 * - Schedule one-shot & recurring Zalo/Bot messages + /lich, /huylich, /chaylich, /doilich
 * - Create/list/complete/reassign Tasks
 * - Save 3-tier Founder rules into .md + /quytac
 * - Zalo group digest (/nhom, /tomtat) & Skills (/skill, /hocskill, /duyetskill)
 *
 * Returns `{ handled: false }` for normal AI questions so they pass straight through to `runAssistantTurn`.
 */
export async function tryHandleWebChatAction(params: {
  user: UserRecord;
  conversationId: string;
  assistantId: string;
  text: string;
  history?: Array<{ role: string; content: string }>;
  attachments?: ChatAttachmentMeta[];
  simulateExternalSend?: boolean;
}): Promise<{ handled: boolean; replyText?: string }> {
  const incomingText = (params.text || "").trim();
  const currentAttachments = Array.isArray(params.attachments) ? params.attachments : [];
  if (!incomingText) return { handled: false };

  const lower = incomingText.toLowerCase();
  const db = getDb();

  // =================================================================
  // 0. PENDING CONFIRMATION GATE (OK / OK 1 / OK <sửa> / Hủy)
  // =================================================================
  const pending = getLatestWebPending(params.conversationId);
  if (pending) {
    const isCancel =
      /^(?:hủy|huy|không|khong|bỏ|bo|thôi|thoi|cancel|no|n)[.!?]*$/i.test(
        incomingText
      );
    if (isCancel) {
      clearWebPending(pending.id);
      return {
        handled: true,
        replyText:
          "Đã hủy thao tác vừa rồi nhé anh! Anh cần em hỗ trợ việc gì tiếp theo cứ nhắn ạ.",
      };
    }

    // 0A2. Pending Multi-Recipient Zalo Personal message send
    if (pending.action_type === "send_zalo_multi") {
      const startsConfirm =
        /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|gửi|gui|đúng\s*rồi|dung\s*roi|đúng|dung|chuẩn\s*rồi|chuan\s*roi|ừ|uh|có|co|yes|y|chuẩn|chuan)\b/i.test(
          incomingText
        );
      if (startsConfirm) {
        const payload = JSON.parse(pending.payload_json) as {
          messageText?: string;
          targets?: ZaloSendCandidate[];
          attachmentIds?: string[];
        };
        const targets = Array.isArray(payload.targets) ? payload.targets : [];
        const finalMsg = String(payload.messageText || "").trim();
        const attFiles = resolveAttachmentLocalFiles(
          Array.isArray(payload.attachmentIds) ? payload.attachmentIds : [],
          params.user.id
        );
        clearWebPending(pending.id);
        if (targets.length === 0 || (!finalMsg && attFiles.length === 0)) {
          return {
            handled: true,
            replyText: "Không tìm thấy người nhận hoặc nội dung/tệp để gửi. Anh nhắn lại giúp em nhé!",
          };
        }
        ensureZaloPersonalAutoStarted();
        const sentLines: string[] = [];
        const errLines: string[] = [];
        for (const t of targets) {
          const disp =
            t.aliasName && t.aliasName !== t.title
              ? `${t.aliasName} (Tên gốc: ${t.title})`
              : t.title;
          const icon = t.threadType === 1 ? "👥 Nhóm" : "👤";
          if (params.simulateExternalSend) {
            sentLines.push(`• ${icon} ${disp}`);
          } else {
            try {
              if (attFiles.length > 0) {
                for (let idx = 0; idx < attFiles.length; idx++) {
                  const f = attFiles[idx];
                  const r = await sendLocalFileViaZaloPersonal({
                    localPath: f.localPath,
                    fileName: f.fileName,
                    caption: idx === 0 ? finalMsg : "",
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
                  text: finalMsg,
                });
              }
              sentLines.push(`• ${icon} ${disp}`);
            } catch (err) {
              errLines.push(
                `• ${icon} ${disp}: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }
        const senderAccName =
          listZaloPersonalAccounts()[0]?.displayName || "Zalo Cá Nhân";
        return {
          handled: true,
          replyText:
            (params.simulateExternalSend
              ? `✅ [Mô phỏng Web Chat] Đã gửi đồng loạt cho ${sentLines.length} đích Zalo!\n`
              : `✅ **Đã gửi ${attFiles.length > 0 ? `${attFiles.length} tệp đính kèm` : "tin nhắn"} Zalo cho ${sentLines.length}/${targets.length} người/nhóm!**\n`) +
            `• **Từ nick:** ${senderAccName}\n` +
            `• **Đã gửi tới:**\n${sentLines.join("\n")}\n` +
            (attFiles.length > 0
              ? `• **Tệp đính kèm:** ${attFiles.map((f) => f.fileName).join(", ")}\n`
              : "") +
            (errLines.length > 0 ? `• **Chưa gửi được:**\n${errLines.join("\n")}\n` : "") +
            (finalMsg ? `• **Nội dung / Chú thích:**\n${finalMsg}` : ""),
        };
      }
    }

    // 0A. Pending Zalo Personal message send
    if (pending.action_type === "send_zalo_message") {
      const startsConfirm =
        /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|gửi|gui|đúng\s*rồi|dung\s*roi|đúng|dung|chuẩn\s*rồi|chuan\s*roi|ừ|uh|có|co|yes|y|chuẩn|chuan)\b/i.test(
          incomingText
        );
      const isPureNumber = /^\d+$/.test(incomingText);
      if (startsConfirm || isPureNumber) {
        const m = incomingText.match(
          /^(?:(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|gửi|gui|đúng\s*rồi|dung\s*roi|đúng|dung|chuẩn\s*rồi|chuan\s*roi|ừ|uh|có|co|yes|y|chuẩn|chuan)\b)?\s*(?:(\d+)\b)?\s*(?:[:|-]\s*)?([\s\S]*)$/i
        );
        const payload = JSON.parse(pending.payload_json) as {
          messageText?: string;
          candidates?: ZaloSendCandidate[];
          attachmentIds?: string[];
        };
        const candidates = Array.isArray(payload.candidates)
          ? payload.candidates
          : [];
        const attFiles = resolveAttachmentLocalFiles(
          Array.isArray(payload.attachmentIds) ? payload.attachmentIds : [],
          params.user.id
        );
        const chosenNum = m?.[1] ? Number(m[1]) : 1;
        const customText = (m?.[2] || "").trim();
        const chosen =
          candidates[
            Math.max(0, Math.min(Math.max(0, candidates.length - 1), chosenNum - 1))
          ];
        const finalMsg =
          customText &&
          !/^(?:đi|nhé|nha|ngay|luôn|ạ)[.!?]*$/i.test(customText)
            ? customText
            : String(payload.messageText || "").trim();

        clearWebPending(pending.id);
        if (!chosen || (!finalMsg && attFiles.length === 0)) {
          return {
            handled: true,
            replyText:
              "Không tìm thấy người nhận hoặc nội dung/tệp để gửi. Anh nhắn lại giúp em nhé!",
          };
        }

        ensureZaloPersonalAutoStarted();
        const targetDisplay =
          chosen.aliasName && chosen.aliasName !== chosen.title
            ? `${chosen.aliasName} (Tên gốc: ${chosen.title})`
            : chosen.title;

        if (params.simulateExternalSend) {
          return {
            handled: true,
            replyText:
              `✅ [Mô phỏng Web Chat] Sẵn sàng gửi ${attFiles.length > 0 ? `${attFiles.length} tệp đính kèm` : "tin nhắn"} Zalo thành công!\n` +
              `• Đến: ${chosen.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
              (attFiles.length > 0
                ? `• Tệp đính kèm: ${attFiles.map((f) => f.fileName).join(", ")}\n`
                : "") +
              (finalMsg ? `• Nội dung:\n${finalMsg}` : ""),
          };
        }

        try {
          if (attFiles.length > 0) {
            let accName = "Zalo Cá Nhân";
            for (let idx = 0; idx < attFiles.length; idx++) {
              const f = attFiles[idx];
              const sentFile = await sendLocalFileViaZaloPersonal({
                localPath: f.localPath,
                fileName: f.fileName,
                caption: idx === 0 ? finalMsg : "",
                accountId: chosen.accountId,
                threadId: chosen.threadId,
                threadType: chosen.threadType,
              });
              if (!sentFile.delivered) {
                throw new Error(sentFile.reason || "Không thể gửi tệp đính kèm");
              }
              if (sentFile.accountName) accName = sentFile.accountName;
            }
            return {
              handled: true,
              replyText:
                `✅ **Đã gửi ${attFiles.length} tệp đính kèm vào Zalo thành công!**\n` +
                `• **Từ nick:** ${accName}\n` +
                `• **Đến:** ${chosen.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
                `• **Tệp đã gửi:** ${attFiles.map((f) => f.fileName).join(", ")}` +
                (finalMsg ? `\n• **Chú thích:**\n${finalMsg}` : ""),
            };
          }
          const sent = await sendManualZaloPersonalMessage({
            accountId: chosen.accountId,
            threadId: chosen.threadId,
            threadType: chosen.threadType,
            text: finalMsg,
          });
          return {
            handled: true,
            replyText:
              `✅ **Đã gửi tin nhắn Zalo thành công!**\n` +
              `• **Từ nick:** ${sent.accountName || "Zalo Cá Nhân"}\n` +
              `• **Đến:** ${chosen.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
              `• **Nội dung:**\n${finalMsg}`,
          };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          return {
            handled: true,
            replyText: `⚠️ Chưa gửi được tin nhắn Zalo: ${errMsg}\nAnh kiểm tra lại kết nối **Zalo Cá Nhân (QR)** trong tab **Bot Zalo / Tele** nhé!`,
          };
        }
      }
    }

    // 0B. Pending Scheduled / Recurring Message
    if (pending.action_type === "schedule_message") {
      const startsConfirm =
        /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|đặt\s*lịch|dat\s*lich|lưu|luu|có|co|yes|y|chuẩn|chuan|gửi|gui)\b/i.test(
          incomingText
        );
      const isPureChoice = /^\d+$/.test(incomingText);
      if (startsConfirm || isPureChoice) {
        ensureBotsAutoStarted();
        ensureZaloPersonalAutoStarted();
        const payload = JSON.parse(pending.payload_json) as {
          targetKind: "zalo_personal" | "bot_chat";
          messageText: string;
          ambiguousSelfVsGroup?: boolean;
          schedule: ParsedScheduleSpec;
          candidates: ZaloSendCandidate[];
        };
        const cands = Array.isArray(payload.candidates) ? payload.candidates : [];
        const numM = incomingText.match(/\b(\d+)\b/);
        const chosenNum = numM ? Number(numM[1]) : 1;
        const lowerConfirm = incomingText.toLowerCase();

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

        clearWebPending(pending.id);
        const receipt = findDefaultFounderBotReceiptTarget();
        let created: ScheduledMessageRecord;

        if (effectiveTargetKind === "bot_chat") {
          if (!receipt.channelId || !receipt.notifyChatId) {
            return {
              handled: true,
              replyText:
                "Để bot gửi nhắc riêng về điện thoại, anh cần bật ít nhất 1 Bot Zalo hoặc Telegram và nhắn 1 tin với bot trước. Nếu muốn gửi vào nhóm Zalo, anh nhắn `OK nhóm <tên nhóm>` nhé!",
            };
          }
          created = createScheduledMessage({
            targetKind: "bot_chat",
            channelId: receipt.channelId,
            notifyChatId: receipt.notifyChatId,
            threadId: receipt.notifyChatId,
            threadType: 0,
            targetLabel: `🤖 Nhắc riêng cho ${params.user.name} (qua Bot)`,
            messageText: payload.messageText,
            scheduleType: schedType,
            scheduleLabel: schedLabel,
            timeOfDay,
            daysOfWeek,
            intervalMinutes,
            nextRunAt,
          });
        } else {
          const chosen =
            overriddenCandidate ||
            cands[Math.max(0, Math.min(Math.max(0, cands.length - 1), chosenNum - 1))];
          if (!chosen) {
            return {
              handled: true,
              replyText:
                "Không tìm thấy nhóm hoặc người nhận Zalo để đặt lịch. Anh nhắn lại kèm tên nhóm nhé!",
            };
          }
          const targetDisplay =
            chosen.aliasName && chosen.aliasName !== chosen.title
              ? `${chosen.threadType === 1 ? "👥" : "👤"} ${chosen.aliasName} (${chosen.title})`
              : `${chosen.threadType === 1 ? "👥" : "👤"} ${chosen.title}`;
          created = createScheduledMessage({
            targetKind: "zalo_personal",
            accountId: chosen.accountId,
            channelId: receipt.channelId,
            notifyChatId: receipt.notifyChatId,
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

        return {
          handled: true,
          replyText:
            `✅ **Đã đặt lịch gửi tự động [${created.shortCode}] thành công!**\n` +
            `• **Nơi gửi:** ${created.targetLabel}${created.targetKind === "zalo_personal" ? " (gửi thật qua Zalo Cá Nhân)" : ""}\n` +
            `• **Tần suất:** ${created.scheduleLabel}\n` +
            `• **Lần chạy kế tiếp:** ${formatVnDateTime(created.nextRunAt)}\n` +
            `• **Nội dung:**\n${created.messageText}\n\n` +
            `💡 Quản lý nhanh ngay tại đây: \`/lich\` · \`/chaylich ${created.shortCode}\` · \`/huylich ${created.shortCode}\``,
        };
      }
    }

    // 0C. Pending Task Assignment or Knowledge Save
    const isPlainConfirm =
      /^(?:ok|okay|duyệt|duyet|đồng\s*ý|dong\s*y|xác\s*nhận|xac\s*nhan|gửi\s*đi|gui\s*di|lưu\s*đi|luu\s*di|có|co|yes|y|chuẩn|chuan)[.!?]*$/i.test(
        incomingText
      );
    const overrideMatch = incomingText.match(
      /^(?:(?:ok|okay|duyệt|duyet|xác\s*nhận|đổi|doi|chuyển|chuyen|gán|gan)\s+(?:sang\s+|về\s+|cho\s+|dự\s+án\s+)?)?(.+)$/i
    );
    const overrideTarget =
      !isPlainConfirm && overrideMatch?.[1] && incomingText.length <= 42
        ? resolveProjectTargetByText(overrideMatch[1].trim())
        : null;

    if (isPlainConfirm || overrideTarget) {
      clearWebPending(pending.id);
      const payload = JSON.parse(pending.payload_json) as Record<string, unknown>;
      if (overrideTarget) {
        payload.projectId = overrideTarget.projectId;
        payload.assistantId = overrideTarget.assistantId;
        payload.assistantName = overrideTarget.label;
        if (pending.action_type === "save_knowledge") {
          if (overrideTarget.projectId === "all") payload.ruleScope = "all";
          else if (overrideTarget.projectId === ADHOC_PROJECT_ID) payload.ruleScope = "free";
          else if (overrideTarget.projectId === "00-ecosystem") payload.ruleScope = "master";
          else payload.ruleScope = "project";
        }
      }

      if (pending.action_type === "assign_task") {
        const created = createTask({
          title: String(payload.title || ""),
          projectId: String(payload.projectId || "00-ecosystem"),
          assigneeUserId: (payload.assigneeUserId as string | null) || null,
          assigneeName: String(payload.assigneeName || ""),
          createdByUserId: params.user.id,
          sourceChannelId: "web-chat",
          sourceChatId: params.conversationId,
          priority:
            payload.priority === "high" || payload.priority === "low"
              ? payload.priority
              : "normal",
          dueText: String(payload.dueText || ""),
        });
        return {
          handled: true,
          replyText:
            `✅ **Đã tạo phiếu việc [${created.shortCode}] thành công!**\n` +
            `• **Việc:** ${created.title}\n` +
            `• **Dự án:** ${String(payload.assistantName || created.projectId)}\n` +
            `• **Phụ trách:** ${created.assigneeName || "Chưa gán"}` +
            (created.dueText ? `\n• **Hạn:** ${created.dueText}` : ""),
        };
      }

      if (pending.action_type === "save_knowledge") {
        const projectId = String(payload.projectId || "00-ecosystem");
        const visibility = payload.visibility === "internal" ? "internal" : "public";
        const title = String(payload.title || "Ghi chú từ Web Chat");
        const content = String(payload.content || "").trim();
        const ruleScope = String(payload.ruleScope || "master") as
          | "free"
          | "project"
          | "master"
          | "all";
        const isFounderRule = Boolean(payload.isFounderRule);

        const appendRule = (
          targetRel: string,
          defaultHeader: string,
          sectionHeading: string
        ) => {
          const cur = readVaultFile(params.user, targetRel);
          const existingMd = cur?.content || `${defaultHeader}\n`;
          const dateStr = new Date().toLocaleDateString("vi-VN");
          const bullet = `- [${dateStr}] ${content}`;
          const nextMd = existingMd.includes(sectionHeading)
            ? `${existingMd.trimEnd()}\n${bullet}\n`
            : `${existingMd.trimEnd()}\n\n${sectionHeading}\n${bullet}\n`;
          writeVaultFileAuthorized(
            targetRel,
            nextMd,
            `web-chat: save founder rule into ${targetRel}`
          );
        };

        let savedNote = "";
        if (params.user.role === "admin") {
          if (ruleScope === "all") {
            appendRule(
              MASTER_MEMORY_REL_PATH,
              "# MEMORY.md — Quy tắc chung Não Tổng Potato OS",
              "## Quy tắc Founder dặn thêm"
            );
            appendRule(
              FREE_RULES_REL_PATH,
              "# FREE-RULES.md — Quy tắc riêng cho Chat Tự Do / Ngoài lề",
              "## Quy tắc Ngoài lề"
            );
            savedNote = `Đã ghi vào **CẢ 2** (\`${MASTER_MEMORY_REL_PATH}\` + \`${FREE_RULES_REL_PATH}\`).`;
          } else if (ruleScope === "free") {
            appendRule(
              FREE_RULES_REL_PATH,
              "# FREE-RULES.md — Quy tắc riêng cho Chat Tự Do / Ngoài lề",
              "## Quy tắc Ngoài lề"
            );
            savedNote = `Đã ghi riêng vào **Ngoài lề** (\`${FREE_RULES_REL_PATH}\`) — không làm nhiễu các dự án kinh doanh.`;
          } else if (ruleScope === "master" && isFounderRule) {
            appendRule(
              MASTER_MEMORY_REL_PATH,
              "# MEMORY.md — Quy tắc chung Não Tổng Potato OS",
              "## Quy tắc Founder dặn thêm"
            );
            savedNote = `Đã ghi vào **Não Tổng** (\`${MASTER_MEMORY_REL_PATH}\`).`;
          } else if (ruleScope === "project" && isFounderRule) {
            const projLabel = String(payload.assistantName || projectId);
            appendRule(
              `${projectId}/internal/quy-tac-founder.md`,
              `# Quy tắc riêng của Founder cho dự án ${projLabel}`,
              "## Quy tắc vận hành"
            );
            savedNote = `Đã ghi riêng vào **Dự án ${projLabel}** (\`${projectId}/internal/quy-tac-founder.md\`).`;
          } else {
            const relPath = `${projectId}/${visibility}/${slugifyFileName(title)}`;
            writeVaultFileAuthorized(relPath, content, `web-chat: save ${title}`);
            savedNote = `Đã ghi thẳng vào Second Brain: \`${relPath}\`.`;
          }
          return {
            handled: true,
            replyText: `✅ **Đã lưu quy tắc / tri thức thành công!**\n• ${savedNote}`,
          };
        }
      }
    }

    // Any completely unrelated message clears stale pending and continues normally
    clearWebPending(pending.id);
  }

  // =================================================================
  // 1. BUILT-IN SLASH COMMANDS ON WEB CHAT
  // =================================================================
  if (lower === "/so" || lower === "/sotay" || lower === "/playbook") {
    const asst = resolveDynamicAssistant(params.assistantId);
    const scope: PlaybookScope =
      asst.kind === "free"
        ? "free"
        : asst.kind === "master"
        ? "master"
        : "project";
    const freeList = listTaughtPlaybookLines({ scope: "free" });
    const masterList = listTaughtPlaybookLines({ scope: "master" });
    const projList =
      scope === "project" && asst.projectId
        ? listTaughtPlaybookLines({ scope: "project", projectId: asst.projectId })
        : null;
    const fmtLines = (arr: string[]) =>
      arr.length > 0 ? arr.join("\n") : "• *(Chưa có quy tắc nào anh dạy thêm)*";
    return {
      handled: true,
      replyText:
        `📘 **SỔ TAY DẠY BRAIN POTATO OS**\n` +
        `(AI đọc sổ tay này **trước mỗi hành động** — anh có thể dạy bằng chat tự nhiên, gõ \`/day <quy tắc>\`, hoặc mở tab **Second Brain** sửa trực tiếp!)\n\n` +
        `**1️⃣ NGOÀI LỀ / CHAT TỰ DO (\`${freeList.relPath}\`):**\n${fmtLines(freeList.lines)}\n\n` +
        `**2️⃣ NÃO TỔNG / NOMAD (\`${masterList.relPath}\`):**\n${fmtLines(masterList.lines)}` +
        (projList
          ? `\n\n**3️⃣ RIÊNG DỰ ÁN ${asst.name.toUpperCase()} (\`${projList.relPath}\`):**\n${fmtLines(
              projList.lines
            )}`
          : "") +
        `\n\n💡 Lệnh nhanh: \`/day <biệt danh hoặc quy tắc>\` · \`/xoasotay <từ khóa>\``,
    };
  }

  if (lower.startsWith("/day ") || lower.startsWith("/daybrain ")) {
    const entry = incomingText.replace(/^\/(?:daybrain|day)\s+/i, "").trim();
    if (!entry) {
      return {
        handled: true,
        replyText: `Anh nhập nội dung cần dạy sau lệnh \`/day\`, ví dụ:\n• \`/day Từ sau anh nói "nhóm anh em" là nhóm Zalo Nhóm Dự án\`\n• \`/day Khi anh bảo gửi riêng thì chỉ gửi cá nhân, không gửi nhóm\``,
      };
    }
    const asst = resolveDynamicAssistant(params.assistantId);
    const scope: PlaybookScope =
      asst.kind === "free"
        ? "free"
        : asst.kind === "master"
        ? "master"
        : "project";
    const cat: PlaybookCategory =
      /(?:là\s+nhóm|là\s+anh|là\s+chị|gọi\s+tắt|biệt\s+danh|nói\s+["'“”]?[^"'“”]+["'“”]?\s+là)/i.test(
        entry
      )
        ? "alias"
        : /(?:mẫu\s+(?:tin|báo\s+cáo)|form|nội\s+dung\s+mẫu)/i.test(entry)
        ? "template"
        : "rule";
    const saved = appendActionPlaybookEntry({
      scope,
      projectId: asst.projectId || undefined,
      category: cat,
      entry,
    });
    return {
      handled: true,
      replyText: saved.alreadyExisted
        ? `🧠 **Brain đã nhớ sẵn quy tắc này rồi ạ** (\`${saved.relPath}\`):\n• ${saved.entry}`
        : `🧠 **Đã dạy & lưu vĩnh viễn vào Sổ tay Brain!**\n• **Nơi lưu:** ${saved.scopeLabel} (\`${saved.relPath}\`)\n• **Nội dung:** ${saved.entry}\n\n💡 Từ lượt sau AI sẽ tự đọc và áp dụng đúng như anh dạy (gõ \`/so\` để xem tất cả).`,
    };
  }

  if (lower === "/xoasotay" || lower.startsWith("/xoasotay ")) {
    const q = incomingText.replace(/^\/xoasotay\s*/i, "").trim();
    const asst = resolveDynamicAssistant(params.assistantId);
    const scope: PlaybookScope =
      asst.kind === "free"
        ? "free"
        : asst.kind === "master"
        ? "master"
        : "project";
    const res = removeActionPlaybookEntry({
      scope,
      projectId: asst.projectId || undefined,
      query: q,
    });
    return {
      handled: true,
      replyText: res.removed
        ? `🗑️ **Đã xóa dòng đã dạy khỏi Sổ tay Brain** (\`${res.relPath}\`):\n${res.removed}`
        : `ℹ️ Chưa tìm thấy dòng quy tắc nào khớp "${q || "gần nhất"}" trong \`${res.relPath}\`.`,
    };
  }

  if (lower === "/quytac" || lower === "/rules") {
    const masterMd = readMasterMemoryRules(params.user);
    const freeMd = readFreeChatRules(params.user);
    return {
      handled: true,
      replyText:
        `📜 **QUY TẮC FOUNDER ĐANG ÁP DỤNG**\n\n` +
        `**1️⃣ NÃO TỔNG (Nomad · MEMORY.md):**\n${masterMd ? masterMd.slice(0, 750) : "(Chưa có)"}\n\n` +
        `**2️⃣ NGOÀI LỀ (Chat Tự Do · FREE-RULES.md):**\n${freeMd ? freeMd.slice(0, 750) : "(Chưa có quy tắc riêng ngoài lề)"}`,
    };
  }

  if (lower === "/nhom" || lower === "/zalo" || lower === "/groups") {
    return { handled: true, replyText: await buildZaloGroupsDigestForBot() };
  }

  if (lower.startsWith("/tomtat ")) {
    const q = incomingText.replace(/^\/tomtat\s*/i, "").trim();
    return { handled: true, replyText: await buildZaloGroupsDigestForBot(q) };
  }

  if (
    lower === "/lich" ||
    lower === "/schedules" ||
    /^(?:xem|danh\s+sách|liet\s+ke)\s+(?:các\s+)?lịch(?:\s+(?:gửi|nhắc|hẹn))?$/i.test(incomingText)
  ) {
    const active = listScheduledMessages({ onlyEnabled: false, limit: 20 }).filter(
      (s) => s.enabled
    );
    return {
      handled: true,
      replyText:
        active.length === 0
          ? `⏰ Hiện chưa có lịch gửi tin tự động nào đang bật.\n\nVí dụ đặt lịch nhanh ngay tại đây:\n• \`6h sáng mai gửi vào nhóm Vận hành: Mobile App hoạt động bình thường.\`\n• \`8h sáng mỗi ngày gửi vào nhóm Dự án: Chúc anh em ngày mới tốt lành!\``
          : `⏰ **DANH SÁCH LỊCH GỬI TIN ĐANG CHẠY (${active.length})**\n\n` +
            active
              .map(
                (s) =>
                  `• **[${s.shortCode}]** ${s.targetLabel}\n` +
                  `  ⏱ ${s.scheduleLabel} · Kế tiếp: ${formatVnDateTime(s.nextRunAt)}\n` +
                  `  💬 "${s.messageText.slice(0, 100)}${s.messageText.length > 100 ? "..." : ""}"`
              )
              .join("\n\n") +
            `\n\n💡 Nhắn \`/huylich L-01\` để tắt, \`/doilich L-01 nhóm Vận hành\` để đổi nhóm, hoặc \`/chaylich L-01\` để chạy thử ngay.`,
    };
  }

  const cancelSchedM =
    incomingText.match(/^\/(?:huylich|tatlich|xoalich)\s+(.+)$/i) ||
    incomingText.match(/^(?:hủy|tắt|xóa|dừng)\s+lịch\s+(L-?\d+|.+)$/i);
  if (cancelSchedM) {
    const found = findScheduledMessageByCodeOrQuery(cancelSchedM[1].trim());
    if (!found) {
      return {
        handled: true,
        replyText: `Không tìm thấy lịch nào khớp "${cancelSchedM[1].trim()}". Anh nhắn \`/lich\` để xem mã lịch nhé!`,
      };
    }
    if (/xóa|xoalich/i.test(incomingText)) deleteScheduledMessage(found.id);
    else toggleScheduledMessage(found.id, false);
    return {
      handled: true,
      replyText: `✅ Đã tắt lịch **[${found.shortCode}]** (${found.targetLabel} · ${found.scheduleLabel}).`,
    };
  }

  const runSchedM = incomingText.match(/^\/(?:chaylich|testlich)\s+(.+)$/i);
  if (runSchedM) {
    ensureBotsAutoStarted();
    ensureZaloPersonalAutoStarted();
    const found = findScheduledMessageByCodeOrQuery(runSchedM[1].trim());
    if (!found) {
      return {
        handled: true,
        replyText: `Không tìm thấy lịch nào khớp "${runSchedM[1].trim()}". Anh nhắn \`/lich\` để xem mã lịch nhé!`,
      };
    }
    const r = await runScheduledMessageNow(found.id, false);
    return {
      handled: true,
      replyText: r.ok
        ? `✅ Đã chạy thử lịch **[${found.shortCode}]** → ${found.targetLabel} thành công!`
        : `⚠️ Chạy thử lịch [${found.shortCode}] gặp lỗi: ${r.error}`,
    };
  }

  const redirectSchedM =
    incomingText.match(/^\/(?:doilich|chuyenlich)\s+(L-?\d+)\s+(.+)$/i) ||
    incomingText.match(/^(?:đổi|chuyển)\s+lịch\s+(L-?\d+)\s+(?:sang|vào|cho|tới)\s+(.+)$/i);
  if (redirectSchedM) {
    const found = findScheduledMessageByCodeOrQuery(redirectSchedM[1].trim());
    if (!found) {
      return { handled: true, replyText: `Không tìm thấy lịch "${redirectSchedM[1].trim()}".` };
    }
    const targetQ = redirectSchedM[2].trim();
    const isGrp = /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(targetQ);
    const dir = searchZaloDirectory({
      query: targetQ,
      onlyType: isGrp ? 1 : undefined,
      limit: 1,
    });
    if (!dir.hits[0]) {
      return {
        handled: true,
        replyText: `Chưa tìm thấy nhóm hoặc liên hệ Zalo nào khớp "${targetQ}".`,
      };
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
    return {
      handled: true,
      replyText:
        `✅ Đã chuyển đích gửi cho lịch **[${found.shortCode}]** thành công!\n` +
        `• **Nơi gửi mới:** ${targetLabel}\n` +
        `• **Lần chạy kế tiếp:** ${updated ? formatVnDateTime(updated.nextRunAt) : ""}`,
    };
  }

  if (lower === "/skill" || lower === "/skills") {
    const all = listAllSkills();
    const active = all.filter((s) => s.enabled);
    const fmt = (list: typeof active) =>
      list
        .map((s) => `• \`/${s.slug}\` — **${s.name}**${s.scope === "free" ? " *(Ngoài lề)*" : ""}`)
        .join("\n");
    return {
      handled: true,
      replyText:
        `🧩 **KHO SKILL POTATO OS (${active.length}/${all.length} đang bật)**\n\n` +
        `**⚡ Nhóm A:**\n${fmt(active.filter((s) => s.tier === "A"))}\n\n` +
        `**📊 Nhóm B:**\n${fmt(active.filter((s) => s.tier === "B"))}` +
        (active.some((s) => s.tier === "custom")
          ? `\n\n**✨ Tự tạo / Tự học:**\n${fmt(active.filter((s) => s.tier === "custom"))}`
          : "") +
        `\n\n💡 Gõ \`/<slug> <yêu cầu>\` để gọi ngay, hoặc \`/hocskill <mô tả>\` để tạo skill mới!`,
    };
  }

  if (lower === "/hocskill" || lower.startsWith("/hocskill ")) {
    if (params.user.role !== "admin") {
      return { handled: true, replyText: "Chỉ Founder/Admin mới kích hoạt Tự học Skill được ạ." };
    }
    const arg = incomingText.replace(/^\/hocskill\s*/i, "").trim();
    const asst = resolveDynamicAssistant(params.assistantId);
    const scopeHint: SkillScope =
      asst.kind === "free" ? "free" : asst.kind === "master" ? "master" : "project";
    const res = await learnSkillFromInput({
      user: params.user,
      conversationId: arg ? undefined : params.conversationId,
      customInstruction: arg || undefined,
      scopeHint,
      projectIdHint: asst.projectId || "00-ecosystem",
    });
    return {
      handled: true,
      replyText:
        res.status === "proposed" && res.candidate
          ? `🧠 **Đã đề xuất skill mới chờ duyệt!**\n• **Tên:** ${res.candidate.name} (\`/${res.candidate.slug}\`)\n• **Mô tả:** ${res.candidate.description}\n• **Lý do:** ${res.candidate.reason}\n\n👉 Nhắn \`/duyetskill\` hoặc mở tab **Skills & Tự học** để duyệt 1 chạm!`
          : `ℹ️ ${res.message}`,
    };
  }

  if (lower === "/duyetskill") {
    if (params.user.role !== "admin") {
      return { handled: true, replyText: "Chỉ Founder/Admin mới duyệt Skill được ạ." };
    }
    const pendingList = listSkillCandidates(10).filter((c) => c.status === "pending");
    if (pendingList.length === 0) {
      return { handled: true, replyText: "Hiện không có đề xuất Skill nào đang chờ duyệt ạ." };
    }
    const out = approveSkillCandidate(pendingList[0].id);
    return {
      handled: true,
      replyText:
        out.ok && out.skill
          ? `✅ Đã duyệt & kích hoạt skill **${out.skill.name}** (\`/${out.skill.slug}\`)!`
          : `⚠️ Không thể duyệt skill: ${out.error}`,
    };
  }

  // =================================================================
  // 1.9. ATTACHMENTS PRESENT — SEND ATTACHED FILES DIRECTLY TO ZALO (NEVER REUSE OLD TEXT FROM HISTORY!)
  // =================================================================
  if (currentAttachments.length > 0) {
    const attSendM = incomingText.match(
      /^(?:(?:vậy\s+thì|thế\s+thì|vậy|thế|hãy|em|e)\s+)*(?:gửi|chuyển\s+tiếp|chuyển|share|chia\s+sẻ|nhắn)\s*(?:(?:riêng|ngay|luôn|nhanh|thêm|tiếp)\s*)*(?:(?:cái\s+)?(?:ảnh|hình|hình\s+ảnh|video|file|tệp|tài\s+liệu|bài)\s*(?:đính\s*kèm|này|trên|ở\s+trên)?\s*)?(?:vào|lên|cho|tới|đến|sang)\s+(.+)$/i
    );
    if (attSendM?.[1]) {
      const afterTarget = attSendM[1].trim();
      const splitCap = afterTarget.match(
        /^(.+?)\s*(?::|\||—|-|\b(?:nhắc|bảo|nói|ghi|kèm\s+lời\s+nhắn|kèm\s+chú\s+thích|với\s+nội\s+dung|nội\s+dung)\b)\s*(.+)$/i
      );
      const rawTargetStr = (splitCap ? splitCap[1] : afterTarget)
        .replace(
          /(?:^|\s)(?:cho\s+anh|cho\s+a|giúp\s+anh|giúp\s+a|hộ\s+anh|hộ\s+a|dùm\s+anh|nữa|nhé|nha|đi|ngay|luôn|ạ)(?=$|[\s.!?,])/gi,
          " "
        )
        .replace(/[.!?,:\s]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      const captionText = splitCap
        ? splitCap[2]
            .trim()
            .replace(
              /\s+(?:cho\s+anh|cho\s+a|giúp\s+anh|giúp\s+a|hộ\s+anh|hộ\s+a|dùm\s+anh)\s*(?:đi|nhé|nha|ạ)?[.!?]*$/i,
              ""
            )
            .replace(/\s+(?:đi|nhé|nha|ạ)[.!?:]*$/i, "")
            .trim()
        : "";

      const attFiles = resolveAttachmentLocalFiles(
        currentAttachments.map((a) => a.id),
        params.user.id
      );
      if (rawTargetStr && attFiles.length > 0) {
        const accounts = listZaloPersonalAccounts();
        if (accounts.length === 0) {
          return {
            handled: true,
            replyText:
              'Chưa có tài khoản **Zalo Cá Nhân (QR)** nào được nối trên Potato OS. Anh vào tab **Bot Zalo / Tele** → bấm **Kết nối Zalo Cá Nhân (QR)** nhé!',
          };
        }
        const senderAccName = accounts[0]?.displayName || "Zalo Cá Nhân";
        const isPrivate =
          /(?:^|\s)(?:gửi|nhắn|nhắc)\s+riêng(?=$|\s)/i.test(incomingText) &&
          !/(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(rawTargetStr);
        const isGroup =
          !isPrivate && /(?:^|\s)(?:nhóm|group|hội\s+nhóm)\b/i.test(rawTargetStr);

        const candidates: ZaloSendCandidate[] = searchZaloDirectory({
          query: rawTargetStr,
          onlyType: isPrivate ? 0 : isGroup ? 1 : undefined,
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
          const top = candidates[0];
          const second = candidates[1];
          const hasMultipleClose =
            Boolean(second) &&
            (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

          if (!hasMultipleClose && (top.matchKind !== "fuzzy" || candidates.length === 1)) {
            ensureZaloPersonalAutoStarted();
            const targetDisplay =
              top.aliasName && top.aliasName !== top.title
                ? `${top.aliasName} (Tên gốc: ${top.title})`
                : top.title;
            if (params.simulateExternalSend) {
              return {
                handled: true,
                replyText:
                  `✅ [Mô phỏng Web Chat] Đã gửi ${attFiles.length} tệp đính kèm vào Zalo ngay lập tức!\n` +
                  `• Từ nick: ${senderAccName}\n` +
                  `• Đến: ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
                  `• Tệp đã gửi: ${attFiles.map((f) => f.fileName).join(", ")}` +
                  (captionText ? `\n• Chú thích:\n${captionText}` : ""),
              };
            }
            try {
              let accName = senderAccName;
              for (let idx = 0; idx < attFiles.length; idx++) {
                const f = attFiles[idx];
                const sentFile = await sendLocalFileViaZaloPersonal({
                  localPath: f.localPath,
                  fileName: f.fileName,
                  caption: idx === 0 ? captionText : "",
                  accountId: top.accountId,
                  threadId: top.threadId,
                  threadType: top.threadType,
                });
                if (!sentFile.delivered) {
                  throw new Error(sentFile.reason || "Không thể gửi tệp đính kèm");
                }
                if (sentFile.accountName) accName = sentFile.accountName;
              }
              return {
                handled: true,
                replyText:
                  `✅ **Đã gửi ${attFiles.length} tệp đính kèm vào Zalo ngay lập tức!**\n` +
                  `• **Từ nick:** ${accName}\n` +
                  `• **Đến:** ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
                  `• **Tệp đã gửi:** ${attFiles.map((f) => f.fileName).join(", ")}` +
                  (captionText ? `\n• **Chú thích:**\n${captionText}` : ""),
              };
            } catch (err) {
              return {
                handled: true,
                replyText: `⚠️ Chưa gửi được tệp đính kèm tới ${targetDisplay}: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              };
            }
          }

          const summaryText =
            `📎 **XÁC NHẬN GỬI ${attFiles.length} TỆP ĐÍNH KÈM VÀO ZALO** (qua nick ${senderAccName})\n` +
            `Có ${Math.min(candidates.length, 4)} đích khớp "${rawTargetStr}":\n` +
            candidates
              .slice(0, 4)
              .map((c, idx) => `${idx + 1}. ${fmtTarget(c)}`)
              .join("\n") +
            `\n• **Tệp sẽ gửi:** ${attFiles.map((f) => f.fileName).join(", ")}` +
            (captionText ? `\n• **Chú thích:** ${captionText}` : "") +
            `\n\n👉 Anh trả lời **OK 1** hoặc **OK 2** để gửi ngay, hoặc **Hủy**.`;
          saveWebPending({
            conversationId: params.conversationId,
            userId: params.user.id,
            actionType: "send_zalo_message",
            payload: {
              recipientQuery: rawTargetStr,
              messageText: captionText,
              candidates: candidates.slice(0, 4),
              attachmentIds: attFiles.map((f) => f.id),
            },
            summaryText,
          });
          return { handled: true, replyText: summaryText };
        }
      }
    }

    // CRITICAL SAFETY: When user attached image/video/file(s) and it wasn't handled above
    // (e.g. taught alias like "hú nhóm anh em xem ảnh này" or asking AI to read/analyze the file),
    // NEVER let text-only classifyBotMessage pull stale text from history! Pass straight to AI Agent!
    return { handled: false };
  }

  // =================================================================
  // 2. NATURAL-LANGUAGE ACTION ROUTER (Zalo Send / Schedule / Task / Rules)
  // =================================================================
  const decision = classifyBotMessage({
    text: incomingText,
    routingMode: "auto",
    defaultAssistantId: params.assistantId || "ecosystem",
    sessionAssistantId: params.assistantId || "ecosystem",
    recentHistory: params.history,
  });

  // 2A. Scheduled / Recurring message
  if (decision.intent === "schedule_message" && decision.scheduleDraft) {
    const sd = decision.scheduleDraft;
    const accounts = listZaloPersonalAccounts();
    if (sd.targetKind === "zalo_personal") {
      if (accounts.length === 0) {
        return {
          handled: true,
          replyText:
            'Chưa có tài khoản **Zalo Cá Nhân (QR)** nào được nối trên Potato OS. Anh vào tab **Bot Zalo / Tele** → bấm **Kết nối Zalo Cá Nhân (QR)** nhé!',
        };
      }
      if (sd.candidates.length === 0) {
        return {
          handled: true,
          replyText: `Em chưa tìm thấy nhóm hoặc liên hệ Zalo nào khớp **"${sd.recipientQuery}"** để đặt lịch gửi.`,
        };
      }
    }

    const senderAccName = accounts[0]?.displayName || "Zalo Cá Nhân";
    const top = sd.candidates[0];
    const second = sd.candidates[1];
    const hasMultipleClose =
      sd.targetKind === "zalo_personal" &&
      Boolean(second) &&
      (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

    // Execute immediately when destination & time are unambiguous (no extra OK needed!)
    if (!sd.ambiguousSelfVsGroup && !hasMultipleClose) {
      ensureBotsAutoStarted();
      ensureZaloPersonalAutoStarted();
      const receipt = findDefaultFounderBotReceiptTarget();
      if (sd.targetKind === "zalo_personal" && top) {
        const targetDisplay =
          top.aliasName && top.aliasName !== top.title
            ? `${top.threadType === 1 ? "👥" : "👤"} ${top.aliasName} (${top.title})`
            : `${top.threadType === 1 ? "👥" : "👤"} ${top.title}`;
        const created = createScheduledMessage({
          targetKind: "zalo_personal",
          accountId: top.accountId,
          channelId: receipt.channelId,
          notifyChatId: receipt.notifyChatId,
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
        return {
          handled: true,
          replyText:
            `✅ **Đã đặt lịch gửi Zalo tự động [${created.shortCode}] ngay!**\n` +
            `• **Từ nick:** ${senderAccName}\n` +
            `• **Nơi gửi:** ${created.targetLabel}\n` +
            `• **Lịch chạy:** ${created.scheduleLabel}\n` +
            `• **Lần gửi tới:** ${formatVnDateTime(created.nextRunAt)}\n` +
            `• **Nội dung:**\n${created.messageText}\n\n` +
            `💡 Quản lý nhanh: \`/lich\` · \`/chaylich ${created.shortCode}\` · \`/huylich ${created.shortCode}\``,
        };
      }
      if (sd.targetKind === "bot_chat" && receipt.channelId && receipt.notifyChatId) {
        const created = createScheduledMessage({
          targetKind: "bot_chat",
          channelId: receipt.channelId,
          notifyChatId: receipt.notifyChatId,
          threadId: receipt.notifyChatId,
          threadType: 0,
          targetLabel: `🤖 Nhắc riêng cho ${params.user.name} (qua Bot)`,
          messageText: sd.messageText,
          scheduleType: sd.schedule.scheduleType,
          scheduleLabel: sd.schedule.scheduleLabel,
          timeOfDay: sd.schedule.timeOfDay,
          daysOfWeek: sd.schedule.daysOfWeek,
          intervalMinutes: sd.schedule.intervalMinutes,
          nextRunAt: sd.schedule.nextRunAt,
        });
        return {
          handled: true,
          replyText:
            `✅ **Đã đặt lịch nhắc [${created.shortCode}] ngay!**\n` +
            `• **Lịch chạy:** ${created.scheduleLabel}\n` +
            `• **Lần báo tới:** ${formatVnDateTime(created.nextRunAt)}\n` +
            `• **Nội dung:**\n${created.messageText}\n\n` +
            `💡 Nếu muốn đổi sang gửi nhóm Zalo: nhắn \`/doilich ${created.shortCode} nhóm <tên nhóm>\` · Tắt lịch: \`/huylich ${created.shortCode}\``,
        };
      }
    }

    const summaryText =
      sd.ambiguousSelfVsGroup && sd.candidates.length > 0
        ? `⏰ **XÁC NHẬN ĐẶT LỊCH GỬI TIN (chọn nơi gửi)**\n` +
          `Anh chưa ghi rõ tên nhóm — em gợi ý sẵn nhóm đang theo dõi:\n` +
          sd.candidates
            .slice(0, 3)
            .map(
              (c, idx) =>
                `${idx + 1}. ${fmtTarget(c)} (qua nick ${senderAccName})${idx === 0 ? " ← Mặc định nếu nhắn **OK**" : ""}`
            )
            .join("\n") +
          `\n${Math.min(sd.candidates.length, 3) + 1}. 🤖 Nhắc riêng cho anh qua Bot\n` +
          `• **Lịch chạy:** ${sd.schedule.scheduleLabel}\n` +
          `• **Lần gửi tới:** ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
          `• **Nội dung:**\n${sd.messageText}\n\n` +
          `👉 Anh trả lời **OK** (gửi nhóm #1), **OK nhắc anh**, **OK <tên nhóm>**, hoặc **Hủy**.`
        : sd.targetKind === "bot_chat"
        ? `⏰ **XÁC NHẬN ĐẶT LỊCH NHẮC RIÊNG**\n` +
          `• **Lịch chạy:** ${sd.schedule.scheduleLabel}\n` +
          `• **Lần gửi tới:** ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
          `• **Nội dung:**\n${sd.messageText}\n\n` +
          `👉 Anh trả lời **OK**, **OK <tên nhóm Zalo>** (nếu muốn gửi vào nhóm), hoặc **Hủy**.`
        : hasMultipleClose
        ? `⏰ **XÁC NHẬN ĐẶT LỊCH GỬI ZALO** (qua nick ${senderAccName})\n` +
          `Có ${Math.min(sd.candidates.length, 4)} đích gửi khớp "${sd.recipientQuery}":\n` +
          sd.candidates
            .slice(0, 4)
            .map((c, idx) => `${idx + 1}. ${fmtTarget(c)}`)
            .join("\n") +
          `\n• **Lịch chạy:** ${sd.schedule.scheduleLabel}\n` +
          `• **Lần gửi tới:** ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
          `• **Nội dung:**\n${sd.messageText}\n\n` +
          `👉 Anh trả lời **OK 1** hoặc **OK 2** để chọn đúng nhóm, hoặc **Hủy**.`
        : `⏰ **XÁC NHẬN ĐẶT LỊCH GỬI ZALO** (qua nick ${senderAccName})\n` +
          `• **Nơi gửi:** ${fmtTarget(top)}\n` +
          `• **Lịch chạy:** ${sd.schedule.scheduleLabel}\n` +
          `• **Lần gửi tới:** ${formatVnDateTime(sd.schedule.nextRunAt)}\n` +
          `• **Nội dung:**\n${sd.messageText}\n\n` +
          `👉 Anh trả lời **OK** để kích hoạt ngay, **OK mỗi ngày** để lặp hàng ngày, hoặc **Hủy**.`;

    saveWebPending({
      conversationId: params.conversationId,
      userId: params.user.id,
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
    return { handled: true, replyText: summaryText };
  }

  // 2B. Direct Zalo Message Send ("gửi link này vào nhóm Dự án...", "gửi riêng luôn cho anh Tuấn với anh Nam nhé")
  if (decision.intent === "send_zalo_message" && decision.zaloSendDraft) {
    const zd = decision.zaloSendDraft;
    const accounts = listZaloPersonalAccounts();
    if (accounts.length === 0) {
      return {
        handled: true,
        replyText:
          'Chưa có tài khoản **Zalo Cá Nhân (QR)** nào được nối trên Potato OS. Anh vào tab **Bot Zalo / Tele** → bấm **Kết nối Zalo Cá Nhân (QR)** nhé!',
      };
    }

    const senderAccName = accounts[0]?.displayName || "Zalo Cá Nhân";

    // Multi-recipient branch (e.g. "gửi riêng luôn cho anh Tuấn với anh Nam nhé")
    if (zd.multiTargets && zd.multiTargets.length >= 2) {
      const missing = zd.multiTargets.filter((t) => t.candidates.length === 0);
      if (missing.length === zd.multiTargets.length) {
        return {
          handled: true,
          replyText: `Em chưa tìm thấy liên hệ Zalo nào khớp **"${zd.recipientQuery}"** trong danh bạ đã đồng bộ. Anh thử gõ sát tên hơn nhé!`,
        };
      }

      const resolvedTargets: ZaloSendCandidate[] = [];
      const ambiguousList: string[] = [];
      for (const mt of zd.multiTargets) {
        if (mt.candidates.length === 0) {
          ambiguousList.push(`• "${mt.recipientQuery}": chưa tìm thấy trong danh bạ`);
          continue;
        }
        const top = mt.candidates[0];
        const second = mt.candidates[1];
        const close =
          Boolean(second) &&
          (second.matchKind !== "fuzzy" || top.score - second.score <= 8);
        resolvedTargets.push(top);
        if (close) {
          ambiguousList.push(
            `• "${mt.recipientQuery}" → chọn gần nhất: ${fmtTarget(top)} (còn có: ${fmtTarget(second)})`
          );
        }
      }

      // All targets cleanly resolved with zero ambiguity & zero missing -> SEND IMMEDIATELY IN 1 STEP!
      if (missing.length === 0 && ambiguousList.length === 0) {
        ensureZaloPersonalAutoStarted();
        const sentLines: string[] = [];
        const errLines: string[] = [];
        for (const t of resolvedTargets) {
          const disp =
            t.aliasName && t.aliasName !== t.title
              ? `${t.aliasName} (Tên gốc: ${t.title})`
              : t.title;
          const icon = t.threadType === 1 ? "👥 Nhóm" : "👤";
          if (params.simulateExternalSend) {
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
        return {
          handled: true,
          replyText:
            (params.simulateExternalSend
              ? `✅ [Mô phỏng Web Chat] Đã gửi ngay vào Zalo cho ${sentLines.length} người/nhóm!\n`
              : `✅ **Đã gửi tin nhắn Zalo ngay lập tức cho ${sentLines.length}/${resolvedTargets.length} người/nhóm!**\n`) +
            `• **Từ nick:** ${senderAccName}\n` +
            `• **Đến:**\n${sentLines.join("\n")}\n` +
            (errLines.length > 0 ? `• **Chưa gửi được:**\n${errLines.join("\n")}\n` : "") +
            `• **Nội dung:**\n${zd.messageText}`,
        };
      }

      // Some target ambiguous or missing -> ask crisp confirmation for exact list (NEVER send blindly!)
      const summaryText =
        `📨 **XÁC NHẬN GỬI TIN NHẮN ZALO CHO ${resolvedTargets.length} NGƯỜI/NHÓM** (qua nick ${senderAccName})\n` +
        `• **Danh sách sẽ gửi:**\n` +
        resolvedTargets.map((t, i) => `${i + 1}. ${fmtTarget(t)}`).join("\n") +
        (ambiguousList.length > 0 ? `\n\n⚠️ Lưu ý:\n${ambiguousList.join("\n")}` : "") +
        `\n\n• **Nội dung sẽ gửi:**\n${zd.messageText}\n\n` +
        `👉 Anh trả lời **OK** (hoặc **đúng rồi**) để gửi ngay cho danh sách trên, hoặc **Hủy**.`;
      saveWebPending({
        conversationId: params.conversationId,
        userId: params.user.id,
        actionType: "send_zalo_multi",
        payload: {
          messageText: zd.messageText,
          targets: resolvedTargets,
        },
        summaryText,
      });
      return { handled: true, replyText: summaryText };
    }

    if (zd.candidates.length === 0) {
      return {
        handled: true,
        replyText: `Em chưa tìm thấy nhóm hoặc liên hệ Zalo nào khớp **"${zd.recipientQuery}"** trong danh bạ đã đồng bộ. Anh thử gõ sát tên hơn hoặc bấm **Đồng bộ nhóm & bạn bè** trong tab **Bot Zalo / Tele** nhé!`,
      };
    }

    const top = zd.candidates[0];
    const second = zd.candidates[1];
    const hasMultipleClose =
      Boolean(second) &&
      (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

    // Clear, unambiguous match -> SEND IMMEDIATELY (no extra OK step!)
    if (!hasMultipleClose && (top.matchKind !== "fuzzy" || zd.candidates.length === 1)) {
      ensureZaloPersonalAutoStarted();
      const targetDisplay =
        top.aliasName && top.aliasName !== top.title
          ? `${top.aliasName} (Tên gốc: ${top.title})`
          : top.title;

      if (params.simulateExternalSend) {
        return {
          handled: true,
          replyText:
            `✅ [Mô phỏng Web Chat] Đã gửi ngay vào Zalo!\n` +
            `• Từ nick: ${senderAccName}\n` +
            `• Đến: ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
            `• Nội dung:\n${zd.messageText}`,
        };
      }

      try {
        const sent = await sendManualZaloPersonalMessage({
          accountId: top.accountId,
          threadId: top.threadId,
          threadType: top.threadType,
          text: zd.messageText,
        });
        return {
          handled: true,
          replyText:
            `✅ **Đã gửi tin nhắn Zalo ngay lập tức!**\n` +
            `• **Từ nick:** ${sent.accountName || senderAccName}\n` +
            `• **Đến:** ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
            `• **Nội dung:**\n${zd.messageText}`,
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        return {
          handled: true,
          replyText: `⚠️ Chưa gửi được tin nhắn Zalo tới ${targetDisplay}: ${errMsg}\nAnh kiểm tra lại kết nối **Zalo Cá Nhân (QR)** trong tab **Bot Zalo / Tele** nhé!`,
        };
      }
    }

    const summaryText = hasMultipleClose
      ? `📨 **XÁC NHẬN GỬI TIN NHẮN ZALO** (qua nick ${senderAccName})\n` +
        `Có ${Math.min(zd.candidates.length, 4)} đích gửi khớp "${zd.recipientQuery}":\n` +
        zd.candidates
          .slice(0, 4)
          .map((c, idx) => `${idx + 1}. ${fmtTarget(c)}`)
          .join("\n") +
        `\n• **Nội dung sẽ gửi:**\n${zd.messageText}\n\n` +
        `👉 Anh trả lời **OK 1** hoặc **OK 2** để gửi ngay (hoặc **OK 1 <nội dung mới>**), hoặc **Hủy**.`
      : `📨 **XÁC NHẬN GỬI TIN NHẮN ZALO** (qua nick ${senderAccName})\n` +
        `• **Người nhận:** ${fmtTarget(top)}\n` +
        `• **Nội dung sẽ gửi:**\n${zd.messageText}\n\n` +
        `👉 Anh trả lời **OK** để gửi ngay lập tức · **OK <nội dung mới>** để sửa rồi gửi · **Hủy** để không gửi.`;

    saveWebPending({
      conversationId: params.conversationId,
      userId: params.user.id,
      actionType: "send_zalo_message",
      payload: {
        recipientQuery: zd.recipientQuery,
        messageText: zd.messageText,
        candidates: zd.candidates.slice(0, 4),
      },
      summaryText,
    });
    return { handled: true, replyText: summaryText };
  }

  // 2C. Quick Follow-Up Send ("Giờ e gửi luôn đi", "Gửi luôn vào nhóm Dự án đi")
  // SAFETY RULE: NEVER blindly fall back to a monitored group (e.g. Nhóm Vận hành)
  // or to an unrelated old scheduled_messages row! Only use explicit target(s) from this command
  // or explicitly quoted in the immediately preceding message of THIS conversation.
  const quickFollowUp = incomingText.match(
    /^(?:giờ\s+|bây\s+giờ\s+|vậy\s+|thế\s+)?(?:em|e)?\s*(?:gửi|nhắn|báo)\s+(?:luôn|ngay|lại|đi|giúp\s+anh|hộ\s+anh)(?:\s+(?:vào|cho|lên|sang|tới)\s+(.+?))?(?:\s+(?:luôn|ngay|đi|nhé|nha|giúp\s+anh|hộ\s+anh|ạ))?[.!?]*$/i
  );
  if (quickFollowUp) {
    const lastAi = db
      .prepare(
        `SELECT content FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1`
      )
      .get(params.conversationId) as { content?: string } | undefined;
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

    const recHint = ((quickFollowUp[1] || "").trim() || quotedTargetFromDraft).trim();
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
        const second = candidates[1];
        const hasMultipleClose =
          Boolean(second) &&
          (second.matchKind !== "fuzzy" || top.score - second.score <= 8);

        if (!hasMultipleClose && (top.matchKind !== "fuzzy" || candidates.length === 1)) {
          ensureZaloPersonalAutoStarted();
          const targetDisplay =
            top.aliasName && top.aliasName !== top.title
              ? `${top.aliasName} (Tên gốc: ${top.title})`
              : top.title;
          if (params.simulateExternalSend) {
            return {
              handled: true,
              replyText:
                `✅ [Mô phỏng Web Chat] Đã gửi ngay vào Zalo!\n` +
                `• Từ nick: ${senderAccName}\n` +
                `• Đến: ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
                `• Nội dung:\n${msgToSend}`,
            };
          }
          try {
            const sent = await sendManualZaloPersonalMessage({
              accountId: top.accountId,
              threadId: top.threadId,
              threadType: top.threadType,
              text: msgToSend,
            });
            return {
              handled: true,
              replyText:
                `✅ **Đã gửi tin nhắn Zalo ngay lập tức!**\n` +
                `• **Từ nick:** ${sent.accountName || senderAccName}\n` +
                `• **Đến:** ${top.threadType === 1 ? "👥 Nhóm" : "👤"} ${targetDisplay}\n` +
                `• **Nội dung:**\n${msgToSend}`,
            };
          } catch (err) {
            return {
              handled: true,
              replyText: `⚠️ Chưa gửi được tin nhắn Zalo tới ${targetDisplay}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            };
          }
        }

        const summaryText =
          `📨 **XÁC NHẬN GỬI NGAY VÀO ZALO** (qua nick ${senderAccName})\n` +
          `• **Nơi gửi:** ${fmtTarget(top)}\n` +
          `• **Nội dung sẽ gửi:**\n${msgToSend}\n\n` +
          `👉 Anh trả lời **OK** để gửi ngay lập tức (hoặc **Hủy** để bỏ).`;
        saveWebPending({
          conversationId: params.conversationId,
          userId: params.user.id,
          actionType: "send_zalo_message",
          payload: {
            recipientQuery: top.title,
            messageText: msgToSend,
            candidates,
          },
          summaryText,
        });
        return { handled: true, replyText: summaryText };
      }
    }

    return {
      handled: true,
      replyText:
        `⚠️ Em chưa thấy rõ **tên người nhận hoặc nhóm Zalo** cho lệnh vừa rồi (em **không tự gửi mặc định** vào nhóm theo dõi để tránh gửi nhầm).\n\nAnh nhắn rõ tên đích giúp em nhé, ví dụ:\n• \`gửi vào nhóm Dự án đi\`\n• \`gửi riêng cho anh Tuấn với anh Nam nhé\``,
    };
  }

  // 2D. Task management (assign / complete / reassign / report)
  if (decision.intent === "reassign_task_project" && decision.reassignDraft) {
    const task = findTaskByCodeOrQuery(decision.reassignDraft.taskQuery);
    const target = resolveProjectTargetByText(decision.reassignDraft.targetQuery);
    if (!task) {
      return {
        handled: true,
        replyText: `Chưa tìm thấy việc "${decision.reassignDraft.taskQuery}". Anh gõ \`/viec\` để xem mã việc nhé!`,
      };
    }
    if (!target) {
      return {
        handled: true,
        replyText: `Chưa nhận ra dự án "${decision.reassignDraft.targetQuery}".`,
      };
    }
    updateTask(task.id, { projectId: target.projectId });
    return {
      handled: true,
      replyText: `✅ Đã chuyển việc **[${task.shortCode}]** (${task.title}) sang **${target.label}**!`,
    };
  }

  if (decision.intent === "complete_task") {
    const found = findTaskByCodeOrQuery(decision.completeQuery || "");
    if (!found) {
      return {
        handled: true,
        replyText: `Chưa tìm thấy việc khớp "${decision.completeQuery || ""}". Anh gõ \`/viec\` để xem danh sách việc đang mở nhé!`,
      };
    }
    updateTask(found.id, {
      status: "done",
      completionNote: `Báo xong trên Web Chat (${params.user.name})`,
    });
    return {
      handled: true,
      replyText: `✅ Đã đánh dấu hoàn thành việc **[${found.shortCode}]**: ${found.title}!`,
    };
  }

  if (decision.intent === "task_report") {
    const open = listTasks({ status: "todo", limit: 15 });
    return {
      handled: true,
      replyText:
        open.length === 0
          ? "📋 Hiện không có việc nào đang mở — sạch việc rồi ạ!"
          : `📋 **VIỆC ĐANG MỞ (${open.length})**\n\n` +
            open
              .map(
                (t) =>
                  `• **[${t.shortCode}]** ${t.priority === "high" ? "🔴 " : ""}${t.title} — *${t.assigneeName || "Chưa gán"}* (${t.projectId})${t.dueText ? ` · Hạn: ${t.dueText}` : ""}`
              )
              .join("\n"),
    };
  }

  if (decision.intent === "assign_task" && decision.taskDraft) {
    const td = decision.taskDraft;
    const summaryText =
      `📌 **XÁC NHẬN GIAO VIỆC**\n` +
      `• **Đầu việc:** ${td.title}\n` +
      `• **Dự án:** ${decision.assistantName}\n` +
      `• **Phụ trách:** ${td.assignee?.name || td.assigneeName}\n` +
      (td.dueText ? `• **Hạn:** ${td.dueText}\n` : "") +
      `\n👉 Anh trả lời **OK** để tạo việc (hoặc **OK mobility / OK stay / OK ngoài luồng** để đổi dự án, **Hủy** để bỏ).`;
    saveWebPending({
      conversationId: params.conversationId,
      userId: params.user.id,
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
    return { handled: true, replyText: summaryText };
  }

  // 2E. Founder Rule / Knowledge Save ("Từ sau...", "Quy tắc chung...", "Ghi nhớ...")
  if (decision.intent === "save_knowledge" && decision.knowledgeDraft) {
    const kd = decision.knowledgeDraft;
    const scopeTargetLabel =
      kd.ruleScope === "free"
        ? `Ngoài lề / Chat Tự Do (\`${FREE_RULES_REL_PATH}\` — không chạm các dự án kinh doanh)`
        : kd.ruleScope === "project"
        ? `Riêng dự án ${decision.assistantName} (\`${decision.projectId}/internal/quy-tac-founder.md\`)`
        : `Não Tổng — Quy tắc chung Nomad (\`${MASTER_MEMORY_REL_PATH}\`)`;
    const summaryText =
      `🧠 **XÁC NHẬN LƯU QUY TẮC / TRI THỨC (.md)**\n` +
      `• **Nơi lưu theo ngữ cảnh:** ${scopeTargetLabel}\n` +
      `• **Nội dung:** "${kd.isFounderRule ? kd.content : kd.title}"\n\n` +
      `👉 Anh trả lời **OK** để lưu · **OK ngoài lề / OK não tổng / OK mobility / OK tất cả** để đổi nơi lưu · **Hủy** để bỏ.`;
    saveWebPending({
      conversationId: params.conversationId,
      userId: params.user.id,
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
    return { handled: true, replyText: summaryText };
  }

  return { handled: false };
}
