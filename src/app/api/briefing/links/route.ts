import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  addProjectRefLink,
  deleteProjectRefLink,
  listProjectRefLinks,
  type RefLinkKind,
} from "@/lib/ref-links";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const projectId = (searchParams.get("projectId") || "00-ecosystem").trim();
  const links = listProjectRefLinks(projectId);
  return NextResponse.json({ links });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      projectId?: string;
      url?: string;
      urls?: string[];
      label?: string;
      note?: string;
      kind?: RefLinkKind;
    };

    const projectId = String(body.projectId || "00-ecosystem").trim();
    const batch = Array.isArray(body.urls)
      ? body.urls.map((u) => String(u || "").trim()).filter(Boolean)
      : body.url
      ? [String(body.url).trim()]
      : [];

    if (batch.length === 0) {
      return NextResponse.json(
        { error: "Vui lòng dán ít nhất 1 đường dẫn nhóm Facebook hoặc trang báo." },
        { status: 400 }
      );
    }

    const added = batch.slice(0, 10).map((u) =>
      addProjectRefLink({
        projectId,
        url: u,
        label: batch.length === 1 ? body.label : undefined,
        note: body.note,
        kind: batch.length === 1 ? body.kind : undefined,
      })
    );

    // Clear today's cached briefing so Muse immediately scouts the newly added reference links!
    try {
      getDb()
        .prepare("DELETE FROM daily_briefings WHERE project_id = ?")
        .run(projectId);
    } catch {
      // ignore
    }

    return NextResponse.json({
      ok: true,
      added,
      links: listProjectRefLinks(projectId),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Không thể thêm đường dẫn tham khảo.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const id = (searchParams.get("id") || "").trim();
  const projectId = (searchParams.get("projectId") || "").trim();
  if (!id) {
    return NextResponse.json({ error: "Thiếu id đường dẫn." }, { status: 400 });
  }

  deleteProjectRefLink(id);
  return NextResponse.json({
    ok: true,
    links: projectId ? listProjectRefLinks(projectId) : [],
  });
}
