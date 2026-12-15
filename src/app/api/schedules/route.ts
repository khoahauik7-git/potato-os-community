import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { ensureBotsAutoStarted } from "@/lib/bots";
import { ensureZaloPersonalAutoStarted } from "@/lib/zalo-personal";
import {
  deleteScheduledMessage,
  listScheduledMessages,
  runScheduledMessageNow,
  toggleScheduledMessage,
} from "@/lib/zalo-scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  ensureBotsAutoStarted();
  ensureZaloPersonalAutoStarted();
  const schedules = listScheduledMessages({ onlyEnabled: false, limit: 100 });
  return NextResponse.json({ schedules });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  if (user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Founder/Admin mới quản lý lịch gửi tin." },
      { status: 403 }
    );
  }
  ensureBotsAutoStarted();
  ensureZaloPersonalAutoStarted();

  const body = (await req.json().catch(() => ({}))) as {
    action?: "toggle" | "delete" | "run_now";
    id?: string;
    enabled?: boolean;
  };
  const id = String(body.id || "").trim();
  if (!id) {
    return NextResponse.json({ error: "Thiếu mã lịch." }, { status: 400 });
  }

  if (body.action === "toggle") {
    const updated = toggleScheduledMessage(id, Boolean(body.enabled));
    if (!updated) {
      return NextResponse.json({ error: "Không tìm thấy lịch." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, schedule: updated });
  }

  if (body.action === "delete") {
    const ok = deleteScheduledMessage(id);
    return NextResponse.json({ ok });
  }

  if (body.action === "run_now") {
    const res = await runScheduledMessageNow(id, false);
    return NextResponse.json(res, { status: res.ok ? 200 : 500 });
  }

  return NextResponse.json({ error: "Hành động không hợp lệ." }, { status: 400 });
}
