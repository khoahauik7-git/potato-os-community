import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getProjectMap } from "@/lib/projects";
import { canUserApproveDraft, sanitizeRelPath } from "@/lib/vault";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT d.*, u.name as author_name, u.email as author_email,
              r.name as reviewer_name
       FROM knowledge_drafts d
       JOIN users u ON u.id = d.author_id
       LEFT JOIN users r ON r.id = d.reviewed_by
       ORDER BY
         CASE d.status WHEN 'pending' THEN 0 ELSE 1 END,
         d.created_at DESC`
    )
    .all() as Array<{
    id: string;
    author_id: string;
    author_name: string;
    author_email: string;
    bu_id: string;
    visibility: "public" | "internal";
    target_path: string;
    title: string;
    content: string;
    note: string;
    status: "pending" | "approved" | "rejected";
    reviewed_by: string | null;
    reviewer_name: string | null;
    review_note: string | null;
    created_at: string;
    reviewed_at: string | null;
  }>;

  // Filter visibility: Admin sees all; Manager sees their BUs + own; Staff sees own drafts
  const visible = rows
    .filter((d) => {
      if (user.role === "admin") return true;
      if (d.author_id === user.id) return true;
      if (user.role === "manager" && user.bus.includes(d.bu_id)) return true;
      return false;
    })
    .map((d) => ({
      ...d,
      canReview: d.status === "pending" && canUserApproveDraft(user, d.bu_id),
    }));

  return NextResponse.json({ drafts: visible });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      buId?: string;
      visibility?: "public" | "internal";
      fileName?: string;
      targetPath?: string;
      title?: string;
      content?: string;
      note?: string;
    };

    const buId = body.buId || "00-ecosystem";
    const projMap = getProjectMap();
    if (!projMap[buId]) {
      return NextResponse.json({ error: "Dự án không hợp lệ." }, { status: 400 });
    }

    const visibility: "public" | "internal" =
      body.visibility === "internal" ? "internal" : "public";

    let targetPath = (body.targetPath || "").trim();
    if (!targetPath) {
      const slug = (body.fileName || body.title || "ghi-chu-moi")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60);
      targetPath = `${buId}/${visibility}/${slug || "ghi-chu"}.md`;
    }

    const safe = sanitizeRelPath(targetPath);
    if (!safe) {
      return NextResponse.json(
        { error: "Đường dẫn tài liệu đích không hợp lệ." },
        { status: 400 }
      );
    }

    const title = (body.title || "").trim();
    const content = (body.content || "").trim();
    if (!title || !content) {
      return NextResponse.json(
        { error: "Vui lòng nhập tiêu đề và nội dung đề xuất." },
        { status: 400 }
      );
    }

    const db = getDb();
    const id = `draft-${crypto.randomBytes(6).toString("hex")}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO knowledge_drafts (id, author_id, bu_id, visibility, target_path, title, content, note, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    ).run(id, user.id, buId, visibility, safe, title, content, body.note || "", now);

    return NextResponse.json({ ok: true, id, targetPath: safe });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi gửi đề xuất" },
      { status: 500 }
    );
  }
}
