import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  checkForUpdates,
  getUpdateJobStatus,
  startSelfUpdate,
} from "@/lib/updater";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const statusOnly = searchParams.get("status") === "1";
  const force = searchParams.get("force") === "1";

  if (statusOnly) {
    return NextResponse.json({ job: getUpdateJobStatus() });
  }

  const check = await checkForUpdates(force);
  return NextResponse.json({
    check,
    job: getUpdateJobStatus(),
  });
}

export async function POST() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Founder / Admin mới có quyền cập nhật hệ thống." },
      { status: 403 }
    );
  }

  const job = startSelfUpdate();
  return NextResponse.json({ job });
}
