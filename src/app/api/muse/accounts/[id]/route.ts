import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteMuseAccount, updateMuseAccount } from "@/lib/muse";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được chỉnh sửa tài khoản Muse." },
      { status: 403 }
    );
  }
  const { id } = await context.params;
  const body = (await req.json()) as {
    name?: string;
    assignedBu?: string;
    enabled?: boolean;
  };

  const updated = updateMuseAccount(id, body);
  if (!updated) {
    return NextResponse.json(
      { error: "Không tìm thấy tài khoản Muse này." },
      { status: 404 }
    );
  }
  return NextResponse.json({ ok: true, account: updated });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được xóa tài khoản Muse." },
      { status: 403 }
    );
  }
  const { id } = await context.params;
  const removed = deleteMuseAccount(id);
  if (!removed) {
    return NextResponse.json(
      { error: "Không thể xóa (cần giữ lại tối thiểu 1 tài khoản Muse)." },
      { status: 400 }
    );
  }
  return NextResponse.json({ ok: true });
}
