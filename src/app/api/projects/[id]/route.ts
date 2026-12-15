import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  deleteProject,
  listDynamicAssistants,
  listProjects,
  updateProject,
} from "@/lib/projects";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role !== "admin" && user.role !== "manager") {
    return NextResponse.json(
      { error: "Chỉ Founder / Quản lý mới được chỉnh sửa dự án." },
      { status: 403 }
    );
  }

  try {
    const { id } = await context.params;
    const body = (await req.json()) as {
      name?: string;
      shortName?: string;
      code?: string;
      kind?: "business" | "research";
      tagline?: string;
      accent?: string;
      systemFocus?: string;
      linkedProjects?: string[];
    };

    const project = updateProject(id, body);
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
          err instanceof Error ? err.message : "Không thể cập nhật dự án.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Founder / Admin mới được xóa dự án." },
      { status: 403 }
    );
  }

  try {
    const { id } = await context.params;
    deleteProject(id);
    return NextResponse.json({
      ok: true,
      projects: listProjects(),
      assistants: listDynamicAssistants(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Không thể xóa dự án.",
      },
      { status: 400 }
    );
  }
}
