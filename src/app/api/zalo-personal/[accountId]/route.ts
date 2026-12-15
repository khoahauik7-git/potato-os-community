import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  connectSavedZaloPersonalAccount,
  deleteZaloPersonalAccount,
  disconnectZaloPersonalAccount,
  listZaloPersonalMessages,
  sendManualZaloPersonalMessage,
  setAllZaloPersonalThreadsMonitored,
  summarizeZaloThread,
  syncZaloPersonalThreads,
  updateZaloPersonalThread,
  type ZaloReplyMode,
} from "@/lib/zalo-personal";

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
      | "summarize"
      | "send"
      | "messages"
      | "set_all_monitored";
    threadId?: string;
    text?: string;
    limit?: number;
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
