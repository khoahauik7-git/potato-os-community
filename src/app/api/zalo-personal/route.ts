import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  ensureZaloPersonalAutoStarted,
  listZaloPersonalAccounts,
  listZaloPersonalThreads,
} from "@/lib/zalo-personal";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  ensureZaloPersonalAutoStarted();

  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId") || undefined;

  return NextResponse.json({
    accounts: listZaloPersonalAccounts(),
    threads: listZaloPersonalThreads({ accountId, limit: 1500 }),
  });
}
