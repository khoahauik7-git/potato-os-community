import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { launchCleanChromeLogin, listMuseAccounts } from "@/lib/muse";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được mở Chrome đăng nhập Muse." },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const acc = listMuseAccounts().find((a) => a.id === id);
  if (!acc) {
    return NextResponse.json(
      { error: "Không tìm thấy tài khoản Muse." },
      { status: 404 }
    );
  }

  try {
    const info = launchCleanChromeLogin(acc);
    return NextResponse.json({
      ok: true,
      message: `Đã mở Chrome sạch cho ${acc.name} (cổng CDP ${acc.cdpPort}). Anh đăng nhập Meta rồi quay lại Potato OS dùng ngay!`,
      profileDir: info.profileDir,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Không mở được Chrome." },
      { status: 500 }
    );
  }
}
