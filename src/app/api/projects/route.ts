import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  createProject,
  listDynamicAssistants,
  listProjects,
} from "@/lib/projects";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const projects = listProjects();
  const assistants = listDynamicAssistants();
  return NextResponse.json({ projects, assistants });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "manager") {
    return NextResponse.json(
      { error: "Chỉ Founder / Quản lý mới được tạo dự án mới." },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      name?: string;
      shortName?: string;
      code?: string;
      kind?: "business" | "research";
      tagline?: string;
      accent?: string;
      linkedProjects?: string[];
      starterMode?: "blank" | "starter";
    };

    const project = createProject({
      name: body.name || "",
      shortName: body.shortName,
      code: body.code,
      kind: body.kind,
      tagline: body.tagline,
      accent: body.accent,
      linkedProjects: body.linkedProjects,
      starterMode: body.starterMode,
      creatorUserId: user.id,
    });

    return NextResponse.json({
      ok: true,
      project,
      projects: listProjects(),
      assistants: listDynamicAssistants(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Không thể tạo dự án mới.",
      },
      { status: 400 }
    );
  }
}
