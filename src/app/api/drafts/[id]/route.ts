import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { canUserApproveDraft, writeVaultFileAuthorized } from "@/lib/vault";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { id } = await context.params;
  const db = getDb();
  const draft = db
    .prepare("SELECT * FROM knowledge_drafts WHERE id = ?")
    .get(id) as
    | {
        id: string;
        bu_id: string;
        target_path: string;
        title: string;
        content: string;
        status: string;
      }
    | undefined;

  if (!draft) {
    return NextResponse.json(
      { error: "Không tìm thấy bản nháp." },
      { status: 404 }
    );
  }

  if (!canUserApproveDraft(user, draft.bu_id)) {
    return NextResponse.json(
      { error: "Bạn không có quyền duyệt tri thức của BU này." },
      { status: 403 }
    );
  }

  if (draft.status !== "pending") {
    return NextResponse.json(
      { error: "Bản nháp này đã được xử lý trước đó." },
      { status: 400 }
    );
  }

  const body = (await req.json()) as {
    action?: "approve" | "reject";
    reviewNote?: string;
    content?: string;
  };

  const now = new Date().toISOString();

  if (body.action === "approve") {
    const finalContent =
      typeof body.content === "string" && body.content.trim()
        ? body.content
        : draft.content;

    writeVaultFileAuthorized(
      draft.target_path,
      finalContent,
      `vault(approve by ${user.slug}): ${draft.title}`
    );

    db.prepare(
      `UPDATE knowledge_drafts
       SET status = 'approved', content = ?, reviewed_by = ?, review_note = ?, reviewed_at = ?
       WHERE id = ?`
    ).run(finalContent, user.id, body.reviewNote || "", now, id);

    return NextResponse.json({ ok: true, status: "approved" });
  }

  if (body.action === "reject") {
    db.prepare(
      `UPDATE knowledge_drafts
       SET status = 'rejected', reviewed_by = ?, review_note = ?, reviewed_at = ?
       WHERE id = ?`
    ).run(user.id, body.reviewNote || "", now, id);

    return NextResponse.json({ ok: true, status: "rejected" });
  }

  return NextResponse.json({ error: "Hành động không hợp lệ." }, { status: 400 });
}
