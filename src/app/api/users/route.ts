import crypto from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { getCurrentUser } from "@/lib/auth";
import { getDb, getUserMonthSpendUsd } from "@/lib/db";
import { type Role } from "@/lib/constants";
import { getProjectMap } from "@/lib/projects";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được xem danh sách nhân sự." },
      { status: 403 }
    );
  }

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, email, name, slug, role, monthly_budget_usd, is_active, created_at, telegram_chat_id, zalo_chat_id
       FROM users ORDER BY created_at ASC`
    )
    .all() as {
    id: string;
    email: string;
    name: string;
    slug: string;
    role: Role;
    monthly_budget_usd: number;
    is_active: number;
    created_at: string;
    telegram_chat_id: string;
    zalo_chat_id: string;
  }[];

  const monthPrefix = new Date().toISOString().slice(0, 7);

  const users = rows.map((u) => {
    const bus = (
      db
        .prepare("SELECT bu_id FROM user_bus WHERE user_id = ? ORDER BY bu_id")
        .all(u.id) as { bu_id: string }[]
    ).map((r) => r.bu_id);

    const msgCount = db
      .prepare(
        `SELECT COUNT(*) as c FROM messages m
         JOIN conversations c2 ON c2.id = m.conversation_id
         WHERE c2.user_id = ? AND m.role = 'assistant' AND m.created_at LIKE ?`
      )
      .get(u.id, `${monthPrefix}%`) as { c: number };

    return {
      ...u,
      bus,
      monthSpendUsd: getUserMonthSpendUsd(u.id),
      monthTurns: msgCount?.c ?? 0,
    };
  });

  return NextResponse.json({ users });
}

export async function POST(req: Request) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được tạo tài khoản nhân sự." },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      email?: string;
      name?: string;
      password?: string;
      role?: Role;
      monthlyBudgetUsd?: number;
      bus?: string[];
    };

    const email = (body.email || "").trim().toLowerCase();
    const name = (body.name || "").trim();
    const password = body.password || "";
    const role: Role =
      body.role === "admin" || body.role === "manager" ? body.role : "staff";
    const budget = Math.max(0, Number(body.monthlyBudgetUsd ?? 10));
    const projMap = getProjectMap();
    const validBus = (body.bus || []).filter((b) => Boolean(projMap[b]));

    if (!email || !name || password.length < 6) {
      return NextResponse.json(
        { error: "Vui lòng nhập tên, email và mật khẩu tối thiểu 6 ký tự." },
        { status: 400 }
      );
    }

    const db = getDb();
    const exists = db
      .prepare("SELECT id FROM users WHERE LOWER(email) = ?")
      .get(email);
    if (exists) {
      return NextResponse.json(
        { error: "Email này đã tồn tại trong hệ thống." },
        { status: 409 }
      );
    }

    const id = `usr-${crypto.randomBytes(5).toString("hex")}`;
    const baseSlug = name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 28);
    const slug = `${baseSlug || "user"}-${crypto.randomBytes(2).toString("hex")}`;
    const hash = bcrypt.hashSync(password, 10);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (id, email, name, slug, password_hash, role, monthly_budget_usd, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(id, email, name, slug, hash, role, budget, now);

    const insBu = db.prepare(
      "INSERT INTO user_bus (user_id, bu_id) VALUES (?, ?)"
    );
    for (const buId of validBus) {
      insBu.run(id, buId);
    }

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi tạo nhân sự" },
      { status: 500 }
    );
  }
}
