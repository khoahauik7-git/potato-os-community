import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

const WALLPAPER_DIR = path.join(process.cwd(), "data", "wallpapers");
const MAX_BYTES = 8 * 1024 * 1024; // 8MB

const ALLOWED_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Chưa chọn file ảnh hình nền." },
        { status: 400 }
      );
    }

    const ext = ALLOWED_EXT[file.type.toLowerCase()];
    if (!ext) {
      return NextResponse.json(
        { error: "Chỉ hỗ trợ ảnh JPG, PNG, WEBP hoặc GIF." },
        { status: 400 }
      );
    }

    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "Ảnh quá lớn (tối đa 8MB)." },
        { status: 400 }
      );
    }

    fs.mkdirSync(WALLPAPER_DIR, { recursive: true });
    const fileName = `wp-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`;
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(path.join(WALLPAPER_DIR, fileName), buf);

    return NextResponse.json({
      ok: true,
      url: `/api/theme/wallpaper/${fileName}`,
      fileName,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Không thể tải ảnh nền lên.",
      },
      { status: 500 }
    );
  }
}
