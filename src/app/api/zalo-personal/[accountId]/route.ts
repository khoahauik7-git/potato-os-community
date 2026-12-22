import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  connectSavedZaloPersonalAccount,
  deleteZaloPersonalAccount,
  disconnectZaloPersonalAccount,
  draftAiReplyForZaloThread,
  listZaloPersonalMessages,
  loadZaloGroupHistory,
  sendLocalFileViaZaloPersonal,
  sendManualZaloPersonalMessage,
  setAllZaloPersonalThreadsMonitored,
  summarizeZaloThread,
  syncZaloPersonalThreads,
  syncZaloPhoneHistory,
  updateZaloPersonalThread,
  type ZaloReplyMode,
} from "@/lib/zalo-personal";
import { resolveAttachmentLocalFiles } from "@/lib/attachments";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ accountId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { accountId } = await context.params;
  const body = (await req.json().catch(() => ({}))) as {
    action?:
      | "connect"
      | "disconnect"
      | "sync"
      | "sync_history"
      | "load_group_history"
      | "summarize"
      | "draft_reply"
      | "send"
      | "send_file"
      | "messages"
      | "set_all_monitored";
    threadId?: string;
    text?: string;
    caption?: string;
    instruction?: string;
    attachmentIds?: string[];
    limit?: number;
    days?: number;
    monitored?: boolean;
    threadType?: 0 | 1;
  };

  try {
    const action = body.action || "sync";
    if (action === "connect") {
      const res = await connectSavedZaloPersonalAccount(accountId);
      if (!res.ok) {
        return NextResponse.json({ error: res.error || "Không kết nối được" }, { status: 400 });
      }
      return NextResponse.json({ ok: true });
    }
    if (action === "disconnect") {
      disconnectZaloPersonalAccount(accountId);
      return NextResponse.json({ ok: true });
    }
    if (action === "sync") {
      const stats = await syncZaloPersonalThreads(accountId);
      return NextResponse.json({ ok: true, ...stats });
    }
    if (action === "sync_history") {
      const stats = await syncZaloPhoneHistory(accountId, body.days ?? 14);
      return NextResponse.json({ ok: true, ...stats });
    }
    if (action === "load_group_history") {
      if (!body.threadId) {
        return NextResponse.json({ error: "Thiếu threadId" }, { status: 400 });
      }
      const res = await loadZaloGroupHistory({
        accountId,
        threadId: body.threadId,
        count: body.limit ?? 30,
      });
      return NextResponse.json({ ok: true, ...res });
    }
    if (action === "draft_reply") {
      if (!body.threadId) {
        return NextResponse.json({ error: "Thiếu threadId" }, { status: 400 });
      }
      const res = await draftAiReplyForZaloThread({
        accountId,
        threadId: body.threadId,
        user,
        instruction: body.instruction,
      });
      return NextResponse.json({ ok: true, ...res });
    }
    if (action === "send_file") {
      if (!body.threadId || !Array.isArray(body.attachmentIds) || body.attachmentIds.length === 0) {
        return NextResponse.json(
          { error: "Thiếu threadId hoặc tệp đính kèm để gửi." },
          { status: 400 }
        );
      }
      const files = resolveAttachmentLocalFiles(body.attachmentIds, user.id);
      if (files.length === 0) {
        return NextResponse.json(
          { error: "Không tìm thấy tệp đính kèm trên máy chủ." },
          { status: 404 }
        );
      }
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const r = await sendLocalFileViaZaloPersonal({
          localPath: f.localPath,
          fileName: f.fileName,
          caption: i === 0 ? body.caption || body.text || "" : "",
          accountId,
          threadId: body.threadId,
          threadType: body.threadType === 1 ? 1 : 0,
        });
        if (!r.delivered) {
          throw new Error(r.reason || "Không thể gửi tệp sang Zalo");
        }
      }
      return NextResponse.json({ ok: true, sentCount: files.length });
    }
    if (action === "set_all_monitored") {
      const changed = setAllZaloPersonalThreadsMonitored(
        accountId,
        Boolean(body.monitored),
        body.threadType === 0 || body.threadType === 1
          ? body.threadType
          : undefined
      );
      return NextResponse.json({ ok: true, changed });
    }
    if (action === "messages") {
      if (!body.threadId) {
        return NextResponse.json({ error: "Thiếu threadId" }, { status: 400 });
      }
      const messages = listZaloPersonalMessages({
        accountId,
        threadId: body.threadId,
        limit: body.limit ?? 80,
      });
      return NextResponse.json({ ok: true, messages });
    }
    if (action === "summarize") {
      if (!body.threadId) {
        return NextResponse.json({ error: "Thiếu threadId" }, { status: 400 });
      }
      const result = await summarizeZaloThread({
        accountId,
        threadId: body.threadId,
        user,
        limit: body.limit ?? 80,
      });
      return NextResponse.json({ ok: true, ...result });
    }
    if (action === "send") {
      if (!body.threadId || !(body.text || "").trim()) {
        return NextResponse.json(
          { error: "Thiếu threadId hoặc nội dung tin nhắn." },
          { status: 400 }
        );
      }
      await sendManualZaloPersonalMessage({
        accountId,
        threadId: body.threadId,
        text: body.text || "",
        threadType:
          body.threadType === 0 || body.threadType === 1
            ? body.threadType
            : undefined,
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Hành động không hợp lệ" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lỗi xử lý Zalo Cá Nhân";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ accountId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  const { accountId } = await context.params;
  const body = (await req.json()) as {
    threadId?: string;
    monitored?: boolean;
    replyMode?: ZaloReplyMode;
    projectId?: string;
    title?: string;
  };
  if (!body.threadId) {
    return NextResponse.json({ error: "Thiếu threadId" }, { status: 400 });
  }

  const thread = updateZaloPersonalThread(accountId, body.threadId, {
    monitored: body.monitored,
    replyMode: body.replyMode,
    projectId: body.projectId,
    title: body.title,
  });
  if (!thread) {
    return NextResponse.json({ error: "Không tìm thấy hội nhóm/chat." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, thread });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ accountId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "admin" && user.role !== "manager")) {
    return NextResponse.json({ error: "Không có quyền xóa." }, { status: 403 });
  }
  const { accountId } = await context.params;
  const ok = deleteZaloPersonalAccount(accountId);
  return NextResponse.json({ ok });
}
