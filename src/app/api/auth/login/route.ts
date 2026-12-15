import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { getDb, getUserById } from "@/lib/db";
import { setSessionCookie } from "@/lib/auth";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";

    if (!email || !password) {
      return NextResponse.json(
        { error: "Vui lòng nhập đầy đủ email và mật khẩu." },
        { status: 400 }
      );
    }

    const db = getDb();
    const row = db
      .prepare(
        "SELECT id, password_hash, is_active FROM users WHERE LOWER(email) = ?"
      )
      .get(email) as
      | { id: string; password_hash: string; is_active: number }
      | undefined;

    if (!row || !bcrypt.compareSync(password, row.password_hash)) {
      return NextResponse.json(
        { error: "Email hoặc mật khẩu không đúng." },
        { status: 401 }
      );
    }

    if (row.is_active !== 1) {
      return NextResponse.json(
        { error: "Tài khoản này đang bị tạm khóa. Vui lòng liên hệ Admin." },
        { status: 403 }
      );
    }

    await setSessionCookie(row.id);
    const user = getUserById(row.id);
    return NextResponse.json({ user });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lỗi đăng nhập" },
      { status: 500 }
    );
  }
}
