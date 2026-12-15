import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { type Role } from "@/lib/constants";
import { getProjectMap } from "@/lib/projects";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được chỉnh sửa nhân sự." },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const body = (await req.json()) as {
    name?: string;
    role?: Role;
    monthlyBudgetUsd?: number;
    isActive?: boolean;
    bus?: string[];
    newPassword?: string;
    telegramChatId?: string;
    zaloChatId?: string;
  };

  const db = getDb();
  const target = db.prepare("SELECT id FROM users WHERE id = ?").get(id);
  if (!target) {
    return NextResponse.json(
      { error: "Không tìm thấy nhân sự." },
      { status: 404 }
    );
  }

  if (typeof body.name === "string" && body.name.trim()) {
    db.prepare("UPDATE users SET name = ? WHERE id = ?").run(
      body.name.trim(),
      id
    );
  }

  if (body.role === "admin" || body.role === "manager" || body.role === "staff") {
    // Prevent admin from accidentally demoting themselves
    if (id !== admin.id) {
      db.prepare("UPDATE users SET role = ? WHERE id = ?").run(body.role, id);
    }
  }

  if (typeof body.monthlyBudgetUsd === "number" && body.monthlyBudgetUsd >= 0) {
    db.prepare("UPDATE users SET monthly_budget_usd = ? WHERE id = ?").run(
      body.monthlyBudgetUsd,
      id
    );
  }

  if (typeof body.isActive === "boolean" && id !== admin.id) {
    db.prepare("UPDATE users SET is_active = ? WHERE id = ?").run(
      body.isActive ? 1 : 0,
      id
    );
  }

  if (typeof body.newPassword === "string" && body.newPassword.length >= 6) {
    const hash = bcrypt.hashSync(body.newPassword, 10);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, id);
  }

  if (Array.isArray(body.bus)) {
    const projMap = getProjectMap();
    const validBus = body.bus.filter((b) => Boolean(projMap[b]));
    db.prepare("DELETE FROM user_bus WHERE user_id = ?").run(id);
    const ins = db.prepare("INSERT INTO user_bus (user_id, bu_id) VALUES (?, ?)");
    for (const buId of validBus) {
      ins.run(id, buId);
    }
  }

  if (typeof body.telegramChatId === "string") {
    db.prepare("UPDATE users SET telegram_chat_id = ? WHERE id = ?").run(
      body.telegramChatId.trim(),
      id
    );
  }

  if (typeof body.zaloChatId === "string") {
    db.prepare("UPDATE users SET zalo_chat_id = ? WHERE id = ?").run(
      body.zaloChatId.trim(),
      id
    );
  }

  return NextResponse.json({ ok: true });
}
