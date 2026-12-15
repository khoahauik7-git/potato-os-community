import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  deleteProjectWebsite,
  getProjectWebsiteById,
  updateProjectWebsite,
  type WebsiteRole,
} from "@/lib/websites";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role === "staff") {
    return NextResponse.json(
      { error: "Không có quyền chỉnh sửa website kết nối." },
      { status: 403 }
    );
  }

  try {
    const { id } = await context.params;
    const body = (await req.json()) as {
      projectId?: string;
      name?: string;
      url?: string;
      role?: WebsiteRole;
      notes?: string;
      syncToBrain?: boolean;
    };
    const website = updateProjectWebsite(id, body);
    return NextResponse.json({ ok: true, website });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Không cập nhật được website.",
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
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  if (user.role === "staff") {
    return NextResponse.json(
      { error: "Không có quyền xóa website kết nối." },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  if (!getProjectWebsiteById(id)) {
    return NextResponse.json(
      { error: "Không tìm thấy trang web." },
      { status: 404 }
    );
  }
  deleteProjectWebsite(id);
  return NextResponse.json({ ok: true });
}
