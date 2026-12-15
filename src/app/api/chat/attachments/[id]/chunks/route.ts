import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  getAttachmentMetaById,
  getAttachmentRawById,
  listAttachmentChunks,
} from "@/lib/attachments";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { id } = await context.params;
  const raw = getAttachmentRawById(id);
  if (!raw || (raw.user_id !== user.id && user.role !== "admin")) {
    return NextResponse.json(
      { error: "Không tìm thấy tệp đính kèm." },
      { status: 404 }
    );
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 40)));

  const attachment = getAttachmentMetaById(id);
  const chunks = listAttachmentChunks(id, q || undefined, limit);

  return NextResponse.json({ attachment, chunks });
}
