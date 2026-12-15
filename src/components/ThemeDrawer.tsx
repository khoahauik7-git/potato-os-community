"use client";

import { useRef, useState } from "react";
import {
  X,
  Palette,
  Image as ImageIcon,
  Upload,
  RotateCcw,
  Check,
  Sparkles,
  Sun,
  Moon,
} from "lucide-react";
import {
  DEFAULT_THEME_CONFIG,
  GLOBAL_THEME_PRESETS,
  WALLPAPER_PRESETS,
  type UserThemeConfig,
} from "@/lib/theme";
import type { ProjectRecord } from "@/lib/projects";
import AiWallpaperStudio from "./AiWallpaperStudio";

export default function ThemeDrawer({
  theme,
  projects = [],
  onChange,
  onOpenSettings,
  onClose,
}: {
  theme: UserThemeConfig;
  projects?: ProjectRecord[];
  onChange: (next: UserThemeConfig) => void;
  onOpenSettings?: () => void;
  onClose: () => void;
}) {
  const [urlInput, setUrlInput] = useState(theme.customWallpaperUrl || "");
  const [aiScopeProjectId, setAiScopeProjectId] = useState("global");
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const activePreset =
    GLOBAL_THEME_PRESETS.find((p) => p.id === theme.globalPresetId) ||
    GLOBAL_THEME_PRESETS[0];
  const effectiveAccent = theme.customAccent || activePreset.accent;

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadErr("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/theme/upload", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setUploadErr(data.error || "Không tải được ảnh lên.");
        setUploading(false);
        return;
      }
      setUrlInput(data.url);
      onChange({
        ...theme,
        wallpaperPresetId: "custom",
        customWallpaperUrl: data.url,
        wallpaperOpacity: Math.max(0.22, theme.wallpaperOpacity || 0.3),
      });
    } catch {
      setUploadErr("Lỗi kết nối khi tải ảnh.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function applyUrlWallpaper() {
    const clean = urlInput.trim();
    if (!clean) return;
    onChange({
      ...theme,
      wallpaperPresetId: "custom",
      customWallpaperUrl: clean,
      wallpaperOpacity: Math.max(0.22, theme.wallpaperOpacity || 0.3),
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white text-stone-900 h-full shadow-2xl border-l border-[#E7E2DA] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E7E2DA] flex items-center justify-between bg-[#FAF8F5]">
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-xl text-white flex items-center justify-center"
              style={{ backgroundColor: effectiveAccent }}
            >
              <Palette className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-stone-900">
                Giao diện & Hình nền Toàn trang
              </h3>
              <p className="text-[11px] text-stone-500">
                Áp dụng toàn bộ Potato OS · Từng khung chat chỉnh riêng bằng nút 🎨
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-800 hover:bg-stone-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* 0. Global Light / Dark Mode Switch */}
          <section className="space-y-2">
            <h4 className="text-xs font-semibold text-stone-800 uppercase tracking-wider">
              Chế độ hiển thị toàn trang
            </h4>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onChange({ ...theme, colorMode: "light" })}
                className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition cursor-pointer ${
                  theme.colorMode !== "dark"
                    ? "border-amber-700 bg-amber-50 text-amber-950 ring-1 ring-amber-600/30"
                    : "border-[#E7E2DA] bg-white text-stone-700 hover:bg-[#FAF8F5]"
                }`}
              >
                <Sun className="w-4 h-4 text-amber-600" />
                <span>Giao diện Sáng</span>
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...theme, colorMode: "dark" })}
                className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition cursor-pointer ${
                  theme.colorMode === "dark"
                    ? "border-stone-900 bg-[#1C1917] text-white shadow-xs"
                    : "border-[#E7E2DA] bg-white text-stone-700 hover:bg-[#FAF8F5]"
                }`}
              >
                <Moon className="w-4 h-4 text-amber-400" />
                <span>Giao diện Tối</span>
              </button>
            </div>
          </section>

          {/* 1. Global Theme Presets */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-stone-800 uppercase tracking-wider">
                1. Chủ đề màu sắc toàn trang
              </h4>
              <span className="text-[11px] text-stone-500">
                {activePreset.name}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {GLOBAL_THEME_PRESETS.map((preset) => {
                const selected = preset.id === theme.globalPresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...theme,
                        globalPresetId: preset.id,
                        customAccent: undefined,
                      })
                    }
                    className={`rounded-xl border p-2.5 text-left transition cursor-pointer ${
                      selected
                        ? "border-amber-700 bg-amber-50/70 ring-1 ring-amber-600/30"
                        : "border-[#E7E2DA] hover:bg-[#FAF8F5]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-1">
                        {preset.previewSwatches.map((hex, i) => (
                          <span
                            key={i}
                            className="w-4 h-4 rounded-full border border-black/15"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                      {selected && (
                        <Check className="w-3.5 h-3.5 text-amber-700" />
                      )}
                    </div>
                    <div className="text-xs font-semibold text-stone-900">
                      {preset.name}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Custom Accent Picker */}
            <div className="flex items-center justify-between rounded-xl border border-[#E7E2DA] bg-[#FAF8F5] px-3 py-2">
              <div>
                <div className="text-xs font-medium text-stone-800">
                  Màu nhấn tự chọn (nút bấm, thanh chọn)
                </div>
                <div className="text-[10px] text-stone-500 font-mono">
                  {effectiveAccent}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {theme.customAccent && (
                  <button
                    type="button"
                    onClick={() =>
                      onChange({ ...theme, customAccent: undefined })
                    }
                    className="text-[10px] text-stone-500 hover:text-stone-800 underline cursor-pointer"
                  >
                    Mặc định
                  </button>
                )}
                <input
                  type="color"
                  value={effectiveAccent}
                  onChange={(e) =>
                    onChange({ ...theme, customAccent: e.target.value })
                  }
                  className="w-8 h-8 rounded-lg border border-[#DDD6CC] cursor-pointer bg-transparent"
                  title="Chọn màu nhấn tùy thích"
                />
              </div>
            </div>
          </section>

          {/* 2. Global Wallpaper */}
          <section className="space-y-3">
            <div className="flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-amber-700" />
              <h4 className="text-xs font-semibold text-stone-800 uppercase tracking-wider">
                2. Hình nền toàn trang
              </h4>
            </div>

            {/* AI Wallpaper Generator (Google Nano Banana 3) */}
            <div className="space-y-1.5">
              {projects.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-stone-600 font-medium">
                    Lấy cảm hứng từ:
                  </span>
                  <select
                    value={aiScopeProjectId}
                    onChange={(e) => setAiScopeProjectId(e.target.value)}
                    className="rounded-lg border border-[#DDD6CC] bg-white px-2 py-1 text-[11px] text-stone-800"
                  >
                    <option value="global">🧠 Não Tổng (Toàn hệ thống)</option>
                    {projects
                      .filter((p) => p.kind !== "master")
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          📦 Dự án: {p.shortName}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <AiWallpaperStudio
                projectId={aiScopeProjectId}
                projectLabel={
                  aiScopeProjectId === "global"
                    ? "Não Tổng"
                    : projects.find((p) => p.id === aiScopeProjectId)
                        ?.shortName || aiScopeProjectId
                }
                activeUrl={
                  theme.wallpaperPresetId === "custom"
                    ? theme.customWallpaperUrl
                    : undefined
                }
                onSelectUrl={(url) => {
                  setUrlInput(url);
                  onChange({
                    ...theme,
                    wallpaperPresetId: "custom",
                    customWallpaperUrl: url,
                    wallpaperOpacity: Math.max(
                      0.24,
                      theme.wallpaperOpacity || 0.32
                    ),
                  });
                }}
                onOpenSettings={() => {
                  onClose();
                  onOpenSettings?.();
                }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              {WALLPAPER_PRESETS.map((wp) => {
                const selected = theme.wallpaperPresetId === wp.id;
                return (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...theme,
                        wallpaperPresetId: wp.id,
                      })
                    }
                    className={`rounded-xl border overflow-hidden text-left transition cursor-pointer ${
                      selected
                        ? "border-amber-700 ring-2 ring-amber-600/30"
                        : "border-[#E7E2DA] hover:border-stone-400"
                    }`}
                  >
                    <div
                      className="h-12 w-full"
                      style={{ background: wp.previewBg }}
                    />
                    <div className="px-2 py-1.5 text-[10px] font-medium text-stone-800 truncate bg-white">
                      {wp.name}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Upload from computer OR paste image URL */}
            <div className="rounded-xl border border-[#E7E2DA] bg-[#FAF8F5] p-3 space-y-2.5">
              <div className="text-[11px] font-semibold text-stone-800">
                Hoặc dùng ảnh nền riêng của anh
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C1917] hover:bg-stone-800 text-white px-3 py-1.5 text-xs font-medium cursor-pointer shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploading ? "Đang tải..." : "Tải ảnh từ máy"}
                </button>
                <span className="text-[10px] text-stone-500">
                  JPG, PNG, WEBP (tối đa 8MB)
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Hoặc dán link ảnh https://..."
                  className="flex-1 rounded-lg border border-[#DDD6CC] bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-700"
                />
                <button
                  type="button"
                  onClick={applyUrlWallpaper}
                  className="rounded-lg border border-[#DDD6CC] bg-white hover:bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-stone-800 cursor-pointer"
                >
                  Áp dụng
                </button>
              </div>

              {uploadErr && (
                <div className="text-[11px] text-red-600">{uploadErr}</div>
              )}
            </div>

            {/* Wallpaper Opacity & Blur Sliders */}
            {theme.wallpaperPresetId !== "none" && (
              <div className="rounded-xl border border-[#E7E2DA] bg-white px-3.5 py-2.5 space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-stone-700">
                      Độ rõ hình nền toàn trang
                    </span>
                    <span className="font-mono text-stone-900 font-semibold">
                      {Math.round((theme.wallpaperOpacity ?? 0.34) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={100}
                    value={Math.round((theme.wallpaperOpacity ?? 0.34) * 100)}
                    onChange={(e) =>
                      onChange({
                        ...theme,
                        wallpaperOpacity: Number(e.target.value) / 100,
                      })
                    }
                    className="w-full accent-amber-700 cursor-pointer"
                  />
                </div>

                <div className="space-y-1 pt-1 border-t border-[#EFECE6]">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-stone-700">
                      Độ làm mờ / nhòe (Blur)
                    </span>
                    <span className="font-mono text-stone-900 font-semibold">
                      {Math.round(theme.wallpaperBlur ?? 0)}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={Math.round(theme.wallpaperBlur ?? 0)}
                    onChange={(e) =>
                      onChange({
                        ...theme,
                        wallpaperBlur: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-700 cursor-pointer"
                  />
                </div>
              </div>
            )}
          </section>

          {/* Hint about per-pane customization */}
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-950 flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Mẹo chia 2–3 màn:</strong> Trên góc trên mỗi khung chat
              (Màn 1, Màn 2, Màn 3) đều có riêng nút <strong>🎨</strong> để anh
              đặt <strong>màu & hình nền độc lập</strong> cho từng màn — nhìn
              lướt qua là nhận ra ngay màn nào!
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#E7E2DA] bg-[#FAF8F5] flex items-center justify-between">
          <button
            type="button"
            onClick={() =>
              onChange({
                ...DEFAULT_THEME_CONFIG,
                panes: theme.panes,
              })
            }
            className="inline-flex items-center gap-1.5 text-xs text-stone-600 hover:text-stone-900 font-medium cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Về mặc định toàn trang
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl text-white px-4 py-2 text-xs font-semibold cursor-pointer"
            style={{ backgroundColor: effectiveAccent }}
          >
            Xong
          </button>
        </div>
      </div>
    </div>
  );
}
