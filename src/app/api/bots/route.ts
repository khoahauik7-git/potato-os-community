import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  createBotChannel,
  ensureBotsAutoStarted,
  getActiveBotsSummary,
  listBotChannels,
  listBotLogs,
  listBotSessions,
  type BotExtraConfig,
  type BotPlatform,
  type BotRoutingMode,
} from "@/lib/bots";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  // Ensure any enabled Telegram / Zalo Bot channels are running in the background
  ensureBotsAutoStarted();

  const { searchParams } = new URL(req.url);
  const channelId = searchParams.get("channelId") || undefined;

  return NextResponse.json({
    channels: listBotChannels(),
    summary: getActiveBotsSummary(),
    sessions: listBotSessions(channelId, 40),
    logs: listBotLogs(channelId, 60),
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "manager") {
    return NextResponse.json(
      { error: "Chỉ Admin hoặc Quản lý mới được thêm kết nối Bot." },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      platform?: BotPlatform;
      name?: string;
      token?: string;
      assistantId?: string;
      routingMode?: BotRoutingMode;
      modelId?: string;
      allowedChatIds?: string;
      enabled?: boolean;
      extraConfig?: BotExtraConfig;
    };

    const platform: BotPlatform =
      body.platform === "zalo_bot" || body.platform === "zalo_oa"
        ? body.platform
        : "telegram";

    if (!(body.token || "").trim()) {
      return NextResponse.json(
        {
          error:
            platform === "zalo_oa"
              ? "Vui lòng nhập Zalo OA Access Token."
              : "Vui lòng nhập Bot Token trước khi lưu.",
        },
        { status: 400 }
      );
    }

    const channel = createBotChannel({
      platform,
      name: body.name || "",
      token: body.token || "",
      assistantId: body.assistantId || "00-ecosystem",
      routingMode: body.routingMode || "auto",
      modelId: body.modelId || "",
      allowedChatIds: body.allowedChatIds || "",
      enabled: body.enabled !== false,
      extraConfig: body.extraConfig,
    });

    return NextResponse.json({
      channel,
      summary: getActiveBotsSummary(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Không thể tạo cấu hình Bot.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
