import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { id } = await context.params;
  const db = getDb();
  const conv = db
    .prepare(
      "SELECT id, user_id, assistant_id, model_id, title, created_at, updated_at FROM conversations WHERE id = ?"
    )
    .get(id) as
    | {
        id: string;
        user_id: string;
        assistant_id: string;
        model_id: string;
        title: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!conv || conv.user_id !== user.id) {
    return NextResponse.json(
      { error: "Không tìm thấy hội thoại." },
      { status: 404 }
    );
  }

  const rows = db
    .prepare(
      `SELECT id, role, content, model_id, citations_json, attachments_json, prompt_tokens, completion_tokens, cost_usd, created_at
       FROM messages WHERE conversation_id = ? ORDER BY created_at ASC`
    )
    .all(id) as {
    id: string;
    role: "user" | "assistant";
    content: string;
    model_id: string | null;
    citations_json: string | null;
    attachments_json: string | null;
    prompt_tokens: number;
    completion_tokens: number;
    cost_usd: number;
    created_at: string;
  }[];

  const messages = rows.map((r) => ({
    ...r,
    citations: r.citations_json ? JSON.parse(r.citations_json) : [],
    attachments: r.attachments_json ? JSON.parse(r.attachments_json) : [],
  }));

  return NextResponse.json({ conversation: conv, messages });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { id } = await context.params;
  const db = getDb();
  db.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?").run(
    id,
    user.id
  );
  return NextResponse.json({ ok: true });
}
