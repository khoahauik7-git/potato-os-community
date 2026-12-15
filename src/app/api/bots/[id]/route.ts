import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  deleteBotChannel,
  getActiveBotsSummary,
  updateBotChannel,
  type BotExtraConfig,
  type BotRoutingMode,
} from "@/lib/bots";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "manager") {
    return NextResponse.json(
      { error: "Chỉ Admin hoặc Quản lý mới được chỉnh sửa Bot." },
      { status: 403 }
    );
  }

  try {
    const { id } = await context.params;
    const body = (await req.json()) as {
      name?: string;
      token?: string;
      enabled?: boolean;
      assistantId?: string;
      routingMode?: BotRoutingMode;
      modelId?: string;
      allowedChatIds?: string;
      addAllowedChatId?: string;
      extraConfig?: Partial<BotExtraConfig>;
    };

    const updated = updateBotChannel(id, body);
    if (!updated) {
      return NextResponse.json({ error: "Không tìm thấy bot." }, { status: 404 });
    }

    return NextResponse.json({
      channel: updated,
      summary: getActiveBotsSummary(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lỗi cập nhật bot.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "manager") {
    return NextResponse.json(
      { error: "Chỉ Admin hoặc Quản lý mới được xóa Bot." },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const ok = deleteBotChannel(id);
  if (!ok) {
    return NextResponse.json({ error: "Không tìm thấy bot." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, summary: getActiveBotsSummary() });
}
