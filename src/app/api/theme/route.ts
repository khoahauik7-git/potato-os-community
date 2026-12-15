import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb, getSetting, setSetting } from "@/lib/db";
import {
  DEFAULT_PANE_APPEARANCE,
  DEFAULT_THEME_CONFIG,
  type PaneAppearance,
  type UserThemeConfig,
} from "@/lib/theme";

function themeKey(userId: string): string {
  return `ui_theme_${userId}`;
}

function autoSeedProjectWallpapers(
  userId: string,
  legacyPanes: Record<string, PaneAppearance>
): Record<string, PaneAppearance> {
  const seeded: Record<string, PaneAppearance> = {};
  const baseStyle = legacyPanes["pane-1"];
  const defaultOpacity = baseStyle?.wallpaperOpacity ?? 0.45;
  const defaultBlur = baseStyle?.wallpaperBlur ?? 4;

  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT project_id, url FROM ai_wallpapers
         WHERE user_id = ? AND project_id != 'global'
         ORDER BY created_at DESC`
      )
      .all(userId) as Array<{ project_id: string; url: string }>;

    for (const row of rows) {
      if (!row.project_id || !row.url || seeded[row.project_id]) continue;
      seeded[row.project_id] = {
        ...DEFAULT_PANE_APPEARANCE,
        wallpaperPresetId: "custom",
        customWallpaperUrl: row.url,
        wallpaperOpacity: defaultOpacity,
        wallpaperBlur: defaultBlur,
      };
    }
  } catch {
    // ignore
  }

  // Also preserve explicit style settings (like opacity/blur/preset) if a legacy pane URL matches a project's AI wallpaper
  for (const paneApp of Object.values(legacyPanes)) {
    if (paneApp?.wallpaperPresetId === "custom" && paneApp.customWallpaperUrl) {
      const m = paneApp.customWallpaperUrl.match(
        /\/ai-([a-z0-9-]+?)-\d+-[a-f0-9]+\.png$/i
      );
      if (m && m[1] && m[1] !== "global") {
        seeded[m[1]] = { ...paneApp };
      }
    }
  }

  return seeded;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const raw = getSetting(themeKey(user.id));
  if (!raw) {
    const projects = autoSeedProjectWallpapers(user.id, {});
    return NextResponse.json({
      theme: { ...DEFAULT_THEME_CONFIG, projects },
    });
  }

  try {
    const parsed = JSON.parse(raw) as Partial<UserThemeConfig>;
    const legacyPanes =
      parsed.panes && typeof parsed.panes === "object" ? parsed.panes : {};
    let projects =
      parsed.projects && typeof parsed.projects === "object"
        ? parsed.projects
        : undefined;

    if (!projects) {
      projects = autoSeedProjectWallpapers(user.id, legacyPanes);
      const migrated: UserThemeConfig = {
        ...DEFAULT_THEME_CONFIG,
        ...parsed,
        panes: legacyPanes,
        projects,
      };
      setSetting(themeKey(user.id), JSON.stringify(migrated));
      return NextResponse.json({ theme: migrated });
    }

    return NextResponse.json({
      theme: {
        ...DEFAULT_THEME_CONFIG,
        ...parsed,
        panes: legacyPanes,
        projects,
      },
    });
  } catch {
    return NextResponse.json({ theme: DEFAULT_THEME_CONFIG });
  }
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as { theme?: UserThemeConfig };
    if (!body.theme || typeof body.theme !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu giao diện không hợp lệ." },
        { status: 400 }
      );
    }

    const clean: UserThemeConfig = {
      colorMode: body.theme.colorMode === "dark" ? "dark" : "light",
      globalPresetId: String(body.theme.globalPresetId || "warm-potato"),
      customAccent: body.theme.customAccent
        ? String(body.theme.customAccent).slice(0, 20)
        : undefined,
      wallpaperPresetId: String(body.theme.wallpaperPresetId || "none"),
      customWallpaperUrl: body.theme.customWallpaperUrl
        ? String(body.theme.customWallpaperUrl).slice(0, 500)
        : undefined,
      wallpaperOpacity: Math.min(
        1.0,
        Math.max(0.05, Number(body.theme.wallpaperOpacity ?? 0.34))
      ),
      wallpaperBlur: Math.min(
        24,
        Math.max(0, Math.round(Number(body.theme.wallpaperBlur ?? 0)))
      ),
      panes:
        body.theme.panes && typeof body.theme.panes === "object"
          ? body.theme.panes
          : {},
      projects:
        body.theme.projects && typeof body.theme.projects === "object"
          ? body.theme.projects
          : {},
    };

    setSetting(themeKey(user.id), JSON.stringify(clean));
    return NextResponse.json({ ok: true, theme: clean });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Không lưu được cài đặt giao diện.",
      },
      { status: 500 }
    );
  }
}
