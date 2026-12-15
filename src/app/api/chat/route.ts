import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb, getSetting, getUserMonthSpendUsd } from "@/lib/db";
import { runAssistantTurn } from "@/lib/ai";
import { DEFAULT_MODELS } from "@/lib/constants";
import { resolveDynamicAssistant } from "@/lib/projects";
import { recordWorkingMemory } from "@/lib/working-memory";
import { notifyConversationTurnForAutoLearn } from "@/lib/skill-learner";
import {
  createWebPendingSaver,
  tryHandleWebChatAction,
} from "@/lib/web-actions";
import { executeAgentActionsFromReply } from "@/lib/agent-tools";
import {
  bindAttachmentsToConversation,
  listAttachmentsByIds,
  listConversationAttachments,
} from "@/lib/attachments";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();

  const db = getDb();
  if (!q) {
    const conversations = db
      .prepare(
        `SELECT id, assistant_id, model_id, title, created_at, updated_at
         FROM conversations
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT 50`
      )
      .all(user.id);
    return NextResponse.json({ conversations });
  }

  // Search across BOTH conversation titles and message contents (supports Vietnamese accent-insensitive too!)
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");
  const normQ = norm(q);

  const allConvs = db
    .prepare(
      `SELECT id, assistant_id, model_id, title, created_at, updated_at
       FROM conversations
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT 120`
    )
    .all(user.id) as Array<{
    id: string;
    assistant_id: string;
    model_id: string;
    title: string;
    created_at: string;
    updated_at: string;
  }>;

  const msgStmt = db.prepare(
    `SELECT content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC`
  );

  const matched = [];
  for (const conv of allConvs) {
    if (norm(conv.title).includes(normQ)) {
      matched.push({ ...conv, matchSnippet: "" });
      continue;
    }
    const msgs = msgStmt.all(conv.id) as Array<{ content: string }>;
    let snippet = "";
    for (const m of msgs) {
      const nContent = norm(m.content);
      const pos = nContent.indexOf(normQ);
      if (pos !== -1) {
        const start = Math.max(0, pos - 24);
        snippet =
          (start > 0 ? "…" : "") +
          m.content.slice(start, start + 88).replace(/\s+/g, " ").trim() +
          (start + 88 < m.content.length ? "…" : "");
        break;
      }
    }
    if (snippet) {
      matched.push({ ...conv, matchSnippet: snippet });
    }
  }

  return NextResponse.json({ conversations: matched.slice(0, 50) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      conversationId?: string | null;
      assistantId?: string;
      modelId?: string;
      reasoningEffort?: string;
      useWorkingMemory?: boolean;
      message?: string;
      attachmentIds?: string[];
    };

    const attachmentIds = Array.isArray(body.attachmentIds)
      ? body.attachmentIds.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
    const currentAttachments = listAttachmentsByIds(attachmentIds, user.id);

    let text = (body.message || "").trim();
    if (!text && currentAttachments.length > 0) {
      text =
        currentAttachments.length === 1
          ? `Phân tích tệp đính kèm "${currentAttachments[0].fileName}" giúp anh.`
          : `Phân tích ${currentAttachments.length} tệp đính kèm này giúp anh.`;
    }
    if (!text) {
      return NextResponse.json(
        { error: "Nội dung tin nhắn không được để trống." },
        { status: 400 }
      );
    }

    const resolvedAssistant = resolveDynamicAssistant(body.assistantId);
    const assistantId = resolvedAssistant.id;
    const defaultModel = getSetting("default_model") || DEFAULT_MODELS[0].id;
    const modelId = (body.modelId || defaultModel).trim();

    const db = getDb();
    const now = new Date().toISOString();

    let convId = body.conversationId || "";
    let history: { role: "user" | "assistant"; content: string }[] = [];

    if (convId) {
      const existing = db
        .prepare("SELECT id, user_id FROM conversations WHERE id = ?")
        .get(convId) as { id: string; user_id: string } | undefined;
      if (!existing || existing.user_id !== user.id) {
        return NextResponse.json(
          { error: "Không tìm thấy cuộc trò chuyện." },
          { status: 404 }
        );
      }
      history = db
        .prepare(
          "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC"
        )
        .all(convId) as { role: "user" | "assistant"; content: string }[];
    } else {
      convId = `conv-${crypto.randomBytes(6).toString("hex")}`;
      const title = text.length > 56 ? `${text.slice(0, 56)}…` : text;
      db.prepare(
        `INSERT INTO conversations (id, user_id, assistant_id, model_id, title, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(convId, user.id, assistantId, modelId, title, now, now);
    }

    const userMsgId = `msg-${crypto.randomBytes(6).toString("hex")}`;
    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, model_id, attachments_json, created_at)
       VALUES (?, ?, 'user', ?, ?, ?, ?)`
    ).run(
      userMsgId,
      convId,
      text,
      modelId,
      currentAttachments.length > 0 ? JSON.stringify(currentAttachments) : null,
      now
    );

    if (currentAttachments.length > 0) {
      bindAttachmentsToConversation(
        currentAttachments.map((a) => a.id),
        convId,
        user.id
      );
    }

    // Merge current message's attachments + any large decomposed files attached earlier in this same conversation!
    const priorConvAttachments = listConversationAttachments(convId, user.id).filter(
      (a) =>
        a.totalChunks > 0 &&
        !currentAttachments.some((cur) => cur.id === a.id)
    );
    const effectiveAttachments = [
      ...currentAttachments,
      ...priorConvAttachments.slice(0, 2),
    ];

    const useWorkingMemory = body.useWorkingMemory !== false;

    // 1.5. Execute real Potato OS actions directly from Web Chat (Zalo send, scheduling, tasks, rules, /lich, /skill, OK/Hủy)!
    const actionRes = await tryHandleWebChatAction({
      user,
      conversationId: convId,
      assistantId,
      text,
      history,
      attachments: currentAttachments,
      simulateExternalSend: Boolean(
        (body as { simulateExternalSend?: boolean }).simulateExternalSend
      ),
    });
    if (actionRes.handled && actionRes.replyText) {
      const aiTime = new Date().toISOString();
      const aiMsgId = `msg-${crypto.randomBytes(6).toString("hex")}`;
      db.prepare(
        `INSERT INTO messages (id, conversation_id, role, content, model_id, citations_json, prompt_tokens, completion_tokens, cost_usd, created_at)
         VALUES (?, ?, 'assistant', ?, ?, '[]', 0, 0, 0, ?)`
      ).run(aiMsgId, convId, actionRes.replyText, "potato-action", aiTime);
      db.prepare(
        `UPDATE conversations SET assistant_id = ?, model_id = ?, updated_at = ? WHERE id = ?`
      ).run(assistantId, modelId, aiTime, convId);

      return NextResponse.json({
        conversationId: convId,
        assistantMessage: {
          id: aiMsgId,
          role: "assistant",
          content: actionRes.replyText,
          model_id: "potato-action",
          citations: [],
          working_memory_used: 0,
          prompt_tokens: 0,
          completion_tokens: 0,
          cost_usd: 0,
          used_live_api: true,
          created_at: aiTime,
        },
        monthSpendUsd: getUserMonthSpendUsd(user.id),
      });
    }

    const turn = await runAssistantTurn({
      user,
      assistantId,
      modelId,
      reasoningEffort: body.reasoningEffort,
      conversationId: convId,
      useWorkingMemory,
      history,
      userMessage: text,
      attachments: effectiveAttachments,
    });

    const effectiveModelId = turn.resolvedModelId || modelId;

    // 2.5. Execute any real <potato_action> Tool-Calls emitted by the AI (send_zalo, schedule_zalo, teach_brain, create_task...)!
    const asstDefForTools = resolveDynamicAssistant(assistantId);
    let finalReplyText = turn.reply;
    if ((user.role === "admin" || user.role === "manager") && turn.reply) {
      const toolRun = await executeAgentActionsFromReply({
        reply: turn.reply,
        user,
        assistantId,
        projectId: asstDefForTools.projectId || undefined,
        conversationId: convId,
        attachments: currentAttachments,
        pendingSaver: createWebPendingSaver(convId, user.id),
        simulateExternalSend: Boolean(
          (body as { simulateExternalSend?: boolean }).simulateExternalSend
        ),
      });
      finalReplyText = toolRun.finalReply;
    }

    if (useWorkingMemory && turn.usedLiveApi && finalReplyText) {
      recordWorkingMemory({
        userId: user.id,
        conversationId: convId,
        assistantId,
        modelId: effectiveModelId,
        userMessage: text,
        assistantReply: finalReplyText,
      });
    }

    if (user.role === "admin" && turn.usedLiveApi && finalReplyText) {
      notifyConversationTurnForAutoLearn({
        conversationId: convId,
        user,
        scopeHint:
          asstDefForTools.kind === "free"
            ? "free"
            : asstDefForTools.kind === "master"
            ? "master"
            : "project",
        projectIdHint: asstDefForTools.projectId || "00-ecosystem",
      });
    }

    const aiTime = new Date().toISOString();
    const aiMsgId = `msg-${crypto.randomBytes(6).toString("hex")}`;
    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, model_id, citations_json, prompt_tokens, completion_tokens, cost_usd, created_at)
       VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      aiMsgId,
      convId,
      finalReplyText,
      effectiveModelId,
      JSON.stringify(turn.citations),
      turn.promptTokens,
      turn.completionTokens,
      turn.costUsd,
      aiTime
    );

    db.prepare(
      `UPDATE conversations SET assistant_id = ?, model_id = ?, updated_at = ? WHERE id = ?`
    ).run(assistantId, modelId, aiTime, convId);

    return NextResponse.json({
      conversationId: convId,
      assistantMessage: {
        id: aiMsgId,
        role: "assistant",
        content: finalReplyText,
        model_id: modelId,
        citations: turn.citations,
        working_memory_used: turn.workingMemoryUsed,
        prompt_tokens: turn.promptTokens,
        completion_tokens: turn.completionTokens,
        cost_usd: turn.costUsd,
        used_live_api: turn.usedLiveApi,
        created_at: aiTime,
      },
      monthSpendUsd: getUserMonthSpendUsd(user.id),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi xử lý tin nhắn" },
      { status: 500 }
    );
  }
}
