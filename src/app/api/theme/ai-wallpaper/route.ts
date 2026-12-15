import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSetting } from "@/lib/db";
import {
  deleteAiWallpaper,
  generateAiWallpaperForProject,
  listAiWallpapers,
  MAX_SAVED_AI_WALLPAPERS,
  readCodexOAuthForImages,
  type AiWallpaperEngine,
  type WallpaperArtStyle,
  type WallpaperDetailLevel,
} from "@/lib/ai-wallpaper";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const projectId = (searchParams.get("projectId") || "global").trim();
  const wallpapers = listAiWallpapers(user.id, projectId);
  const codexAuth = readCodexOAuthForImages();

  return NextResponse.json({
    projectId,
    wallpapers,
    savedCount: wallpapers.length,
    maxSaved: MAX_SAVED_AI_WALLPAPERS,
    hasCodexAuth: codexAuth.ready,
    codexEmail: codexAuth.email,
    hasGeminiKey: Boolean(getSetting("gemini_api_key").trim()),
    defaultEngine: codexAuth.ready ? "chatgpt" : "gemini",
    model: getSetting("nano_banana_model").trim() || "gemini-nano-banana-3",
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      projectId?: string;
      engine?: AiWallpaperEngine;
      customHint?: string;
      styleMood?: "auto" | "light" | "dark" | "minimal" | "cinematic";
      detailLevel?: WallpaperDetailLevel;
      artStyle?: WallpaperArtStyle;
    };

    const projectId = (body.projectId || "global").trim();
    const { wallpaper, allWallpapers } = await generateAiWallpaperForProject({
      user,
      projectId,
      engine: body.engine === "gemini" ? "gemini" : "chatgpt",
      customHint: body.customHint,
      styleMood: body.styleMood,
      detailLevel: body.detailLevel,
      artStyle: body.artStyle,
    });

    return NextResponse.json({
      ok: true,
      wallpaper,
      wallpapers: allWallpapers,
      savedCount: allWallpapers.length,
      maxSaved: MAX_SAVED_AI_WALLPAPERS,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Không tạo được hình nền AI.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const id = (searchParams.get("id") || "").trim();
  const projectId = (searchParams.get("projectId") || "global").trim();

  if (!id) {
    return NextResponse.json({ error: "Thiếu mã ảnh cần xóa." }, { status: 400 });
  }

  deleteAiWallpaper(user.id, id);
  const wallpapers = listAiWallpapers(user.id, projectId);
  return NextResponse.json({
    ok: true,
    wallpapers,
    savedCount: wallpapers.length,
    maxSaved: MAX_SAVED_AI_WALLPAPERS,
  });
}
