"use client";

import { useEffect, useRef, useState } from "react";
import {
  Palette,
  X,
  Upload,
  RotateCcw,
  Check,
  Image as ImageIcon,
} from "lucide-react";
import {
  DEFAULT_PANE_APPEARANCE,
  PANE_THEME_PRESETS,
  WALLPAPER_PRESETS,
  type PaneAppearance,
} from "@/lib/theme";
import AiWallpaperStudio from "./AiWallpaperStudio";

export default function PaneThemePopover({
  paneLabel,
  projectId,
  projectLabel,
  appearance,
  onChange,
  onOpenSettings,
  onClose,
}: {
  paneLabel: string;
  projectId: string;
  projectLabel: string;
  appearance: PaneAppearance;
  onChange: (next: PaneAppearance) => void;
  onOpenSettings?: () => void;
  onClose: () => void;
}) {
  const [urlInput, setUrlInput] = useState(appearance.customWallpaperUrl || "");
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUrlInput(appearance.customWallpaperUrl || "");
  }, [projectId, appearance.customWallpaperUrl]);

  const activePreset =
    PANE_THEME_PRESETS.find((p) => p.id === appearance.presetId) ||
    PANE_THEME_PRESETS[0];

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/theme/upload", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setErr(data.error || "Không tải được ảnh lên.");
        setUploading(false);
        return;
      }
      setUrlInput(data.url);
      onChange({
        ...appearance,
        wallpaperPresetId: "custom",
        customWallpaperUrl: data.url,
        wallpaperOpacity: Math.max(0.25, appearance.wallpaperOpacity || 0.35),
      });
    } catch {
      setErr("Lỗi kết nối.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute right-0 top-9 z-50 w-80 rounded-2xl bg-white text-stone-900 border border-[#DDD6CC] shadow-2xl overflow-hidden"
    >
      <div className="px-3.5 py-2.5 bg-[#FAF8F5] border-b border-[#E7E2DA] flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
          <Palette className="w-3.5 h-3.5 text-amber-700" />
          <span>Nền chủ đề: {projectLabel}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-stone-400 hover:text-stone-700 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3.5 space-y-3.5 max-h-[70vh] overflow-y-auto">
        {/* Pane Color Presets */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
            Màu chủ đề khung chat
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {PANE_THEME_PRESETS.map((p) => {
              const selected = appearance.presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...appearance,
                      presetId: p.id,
                      customBgColor: undefined,
                      customAccent: undefined,
                    })
                  }
                  className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border text-left text-[11px] transition cursor-pointer ${
                    selected
                      ? "border-amber-700 bg-amber-50 font-semibold text-amber-950"
                      : "border-[#E7E2DA] hover:bg-[#FAF8F5] text-stone-700"
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                      style={{
                        backgroundColor:
                          p.id === "inherit"
                            ? "#E5E7EB"
                            : p.isDark
                            ? p.bgColor
                            : p.accent,
                      }}
                    />
                    <span className="truncate">{p.name}</span>
                  </span>
                  {selected && <Check className="w-3 h-3 text-amber-700 shrink-0" />}
                </button>
              );
            })}
          </div>

          {/* Custom color pickers for pane bg & accent */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="flex items-center justify-between rounded-lg border border-[#E7E2DA] bg-[#FAF8F5] px-2 py-1 text-[10px] text-stone-700 cursor-pointer">
              <span>Màu nền</span>
              <input
                type="color"
                value={
                  appearance.customBgColor || activePreset.bgColor || "#FAF8F5"
                }
                onChange={(e) =>
                  onChange({ ...appearance, customBgColor: e.target.value })
                }
                className="w-5 h-5 rounded border border-stone-300 cursor-pointer bg-transparent"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg border border-[#E7E2DA] bg-[#FAF8F5] px-2 py-1 text-[10px] text-stone-700 cursor-pointer">
              <span>Màu nhấn</span>
              <input
                type="color"
                value={
                  appearance.customAccent || activePreset.accent || "#B45309"
                }
                onChange={(e) =>
                  onChange({ ...appearance, customAccent: e.target.value })
                }
                className="w-5 h-5 rounded border border-stone-300 cursor-pointer bg-transparent"
              />
            </label>
          </div>
        </div>

        {/* AI Wallpaper Studio (Google Nano Banana 3) */}
        <AiWallpaperStudio
          projectId={projectId}
          projectLabel={projectLabel}
          activeUrl={
            appearance.wallpaperPresetId === "custom"
              ? appearance.customWallpaperUrl
              : undefined
          }
          compact
          onSelectUrl={(url) => {
            setUrlInput(url);
            onChange({
              ...appearance,
              wallpaperPresetId: "custom",
              customWallpaperUrl: url,
              wallpaperOpacity: Math.max(
                0.28,
                appearance.wallpaperOpacity || 0.35
              ),
            });
          }}
          onOpenSettings={() => {
            onClose();
            onOpenSettings?.();
          }}
        />

        {/* Pane Wallpaper Presets */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
            <ImageIcon className="w-3 h-3" />
            <span>Hình nền cho {projectLabel}</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {WALLPAPER_PRESETS.map((wp) => {
              const selected = appearance.wallpaperPresetId === wp.id;
              return (
                <button
                  key={wp.id}
                  type="button"
                  onClick={() =>
                    onChange({ ...appearance, wallpaperPresetId: wp.id })
                  }
                  className={`rounded-lg border overflow-hidden text-center transition cursor-pointer ${
                    selected
                      ? "border-amber-700 ring-1 ring-amber-600"
                      : "border-[#E7E2DA] hover:border-stone-400"
                  }`}
                  title={wp.name}
                >
                  <div
                    className="h-8 w-full"
                    style={{ background: wp.previewBg }}
                  />
                  <div className="px-1 py-0.5 text-[9px] text-stone-700 truncate bg-white">
                    {wp.name}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Upload or URL for this pane */}
          <div className="flex items-center gap-1.5 pt-1">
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
              className="inline-flex items-center gap-1 rounded-lg bg-[#1C1917] hover:bg-stone-800 text-white px-2.5 py-1.5 text-[11px] font-medium cursor-pointer shrink-0"
            >
              <Upload className="w-3 h-3" />
              {uploading ? "Đang tải..." : "Tải ảnh"}
            </button>
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && urlInput.trim()) {
                  e.preventDefault();
                  onChange({
                    ...appearance,
                    wallpaperPresetId: "custom",
                    customWallpaperUrl: urlInput.trim(),
                  });
                }
              }}
              placeholder="Hoặc dán link ảnh + Enter"
              className="flex-1 min-w-0 rounded-lg border border-[#DDD6CC] bg-white px-2 py-1 text-[11px] focus:outline-none focus:border-amber-700"
            />
          </div>
          {err && <div className="text-[10px] text-red-600">{err}</div>}

          {appearance.wallpaperPresetId !== "none" && (
            <div className="pt-1 space-y-2.5">
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] text-stone-600">
                  <span>Độ rõ hình nền</span>
                  <span className="font-mono font-semibold text-stone-900">
                    {Math.round((appearance.wallpaperOpacity ?? 0.42) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={Math.round((appearance.wallpaperOpacity ?? 0.42) * 100)}
                  onChange={(e) =>
                    onChange({
                      ...appearance,
                      wallpaperOpacity: Number(e.target.value) / 100,
                    })
                  }
                  className="w-full accent-amber-700 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[10px] text-stone-600">
                  <span>Độ làm mờ / nhòe (Blur)</span>
                  <span className="font-mono font-semibold text-stone-900">
                    {Math.round(appearance.wallpaperBlur ?? 0)}px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={1}
                  value={Math.round(appearance.wallpaperBlur ?? 0)}
                  onChange={(e) =>
                    onChange({
                      ...appearance,
                      wallpaperBlur: Number(e.target.value),
                    })
                  }
                  className="w-full accent-amber-700 cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-[#EFECE6] flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setUrlInput("");
              onChange({ ...DEFAULT_PANE_APPEARANCE });
            }}
            className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-stone-900 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Theo toàn trang
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-amber-700 text-white px-3 py-1 text-[11px] font-medium cursor-pointer"
          >
            Xong
          </button>
        </div>
      </div>
    </div>
  );
}
