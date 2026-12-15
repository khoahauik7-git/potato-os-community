import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  createProjectWebsite,
  listProjectWebsites,
  scanAndSyncProjectWebsite,
  type WebsiteRole,
} from "@/lib/websites";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const projectId = (searchParams.get("projectId") || "").trim();
  const websites = listProjectWebsites(projectId || undefined);
  return NextResponse.json({ websites });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role === "staff") {
    return NextResponse.json(
      { error: "Chỉ Founder / Quản lý mới được gắn trang web vào dự án." },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      projectId?: string;
      name?: string;
      url?: string;
      role?: WebsiteRole;
      notes?: string;
      syncToBrain?: boolean;
      autoScan?: boolean;
    };

    const created = createProjectWebsite({
      projectId: String(body.projectId || ""),
      name: body.name,
      url: String(body.url || ""),
      role: body.role,
      notes: body.notes,
      syncToBrain: body.syncToBrain !== false,
    });

    let website = created;
    if (body.autoScan !== false) {
      website = await scanAndSyncProjectWebsite(created.id);
    }

    // Clear today's cached briefing for this project so Muse automatically incorporates the newly connected website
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
          err instanceof Error
            ? err.message
            : "Không thể kết nối trang web lúc này.",
      },
      { status: 400 }
    );
  }
}
