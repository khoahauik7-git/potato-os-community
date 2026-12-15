import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { scanAndSyncProjectWebsite } from "@/lib/websites";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role === "staff") {
    return NextResponse.json(
      { error: "Chỉ Founder / Quản lý mới được quét lại trang web." },
      { status: 403 }
    );
  }

  try {
    const { id } = await context.params;
    const website = await scanAndSyncProjectWebsite(id);

    // Clear today's briefing cache for this project so Muse reflects updated site metrics
    try {
      getDb()
        .prepare("DELETE FROM daily_briefings WHERE project_id = ?")
        .run(website.projectId);
    } catch {
      // ignore
    }

    return NextResponse.json({ ok: true, website });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Không thể quét trang web lúc này.",
      },
      { status: 400 }
    );
  }
}
