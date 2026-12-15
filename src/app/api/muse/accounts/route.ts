import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  addMuseAccount,
  getMuseAccountsLiveStatus,
} from "@/lib/muse";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  const accounts = await getMuseAccountsLiveStatus(
    user.role === "admin" ? undefined : user.id
  );
  return NextResponse.json({ accounts });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được thêm tài khoản Muse AI." },
      { status: 403 }
    );
  }
  try {
    const body = (await req.json()) as { name?: string; assignedBu?: string };
    const created = addMuseAccount({
      name: body.name,
      assignedBu: body.assignedBu,
    });
    return NextResponse.json({ ok: true, account: created });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi thêm con Muse mới" },
      { status: 500 }
    );
  }
}
