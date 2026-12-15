import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  handleIncomingBotMessage,
  sendBotTestMessage,
  verifyBotChannel,
} from "@/lib/bots";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as {
      action?: "verify" | "send" | "simulate";
      chatId?: string;
      text?: string;
      sendBriefing?: boolean;
      senderName?: string;
    };

    const action = body.action || "verify";

    if (action === "verify") {
      const result = await verifyBotChannel(id);
      return NextResponse.json(result);
    }

    if (action === "send") {
      const result = await sendBotTestMessage({
        channelId: id,
        chatId: body.chatId || "",
        text: body.text,
        sendBriefing: Boolean(body.sendBriefing),
      });
      return NextResponse.json(result);
    }

    if (action === "simulate") {
      const text = (body.text || "").trim() || "Xin chào, giới thiệu nhanh về dự án hiện tại giúp tôi.";
      const result = await handleIncomingBotMessage({
        channelId: id,
        externalChatId: (body.chatId || "sim-user-01").trim(),
        senderName: (body.senderName || "Khách mô phỏng").trim(),
        text,
        sendReplyExternally: false,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    return NextResponse.json({ error: "Hành động không hợp lệ." }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lỗi kiểm tra bot.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
