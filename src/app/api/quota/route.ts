import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getLiveQuotaStatus } from "@/lib/quota";
import { ensureBotsAutoStarted } from "@/lib/bots";
import { ensureZaloPersonalAutoStarted } from "@/lib/zalo-personal";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  ensureBotsAutoStarted();
  ensureZaloPersonalAutoStarted();
  const { searchParams } = new URL(req.url);
  const force = searchParams.get("force") === "1";
  const quota = await getLiveQuotaStatus(user, force);
  return NextResponse.json(quota);
}
