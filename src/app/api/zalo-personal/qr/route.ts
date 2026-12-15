import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  cancelZaloPersonalQrSession,
  getZaloPersonalQrSession,
  startZaloPersonalQrLogin,
} from "@/lib/zalo-personal";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "manager") {
    return NextResponse.json(
      { error: "Chỉ Admin hoặc Quản lý mới được kết nối Zalo Cá Nhân." },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as { name?: string };
  const { sessionId } = startZaloPersonalQrLogin(body.name);
  return NextResponse.json({ sessionId });
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get("sessionId") || "";
  if (!sessionId) {
    return NextResponse.json({ error: "Thiếu sessionId" }, { status: 400 });
  }

  const session = getZaloPersonalQrSession(sessionId);
  if (!session) {
    return NextResponse.json(
      { error: "Phiên QR không tồn tại hoặc đã hết hạn." },
      { status: 404 }
    );
  }

  return NextResponse.json({ session });
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get("sessionId") || "";
  if (sessionId) cancelZaloPersonalQrSession(sessionId);
  return NextResponse.json({ ok: true });
}
