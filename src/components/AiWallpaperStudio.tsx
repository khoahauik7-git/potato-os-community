"use client";

import { useEffect, useState } from "react";
import { Sparkles, RefreshCw, Trash2, Check, Loader2 } from "lucide-react";
import type {
  AiWallpaperItem,
  WallpaperArtStyle,
  WallpaperDetailLevel,
} from "@/lib/ai-wallpaper";

const DETAIL_OPTIONS: {
  id: WallpaperDetailLevel;
  label: string;
  hint: string;
}[] = [
  { id: "minimal", label: "Ít chi tiết", hint: "Thoáng, dịu mắt, chữ cực dễ đọc" },
  { id: "balanced", label: "Cân bằng", hint: "Vừa đủ điểm nhấn chủ đề" },
  { id: "rich", label: "Nhiều chi tiết", hint: "Sống động, chiều sâu phong phú" },
  { id: "ultra", label: "Siêu chi tiết", hint: "Chất lượng High, cực sắc sảo" },
];

export default function AiWallpaperStudio({
  projectId,
  projectLabel,
  activeUrl,
  compact = false,
  onSelectUrl,
}: {
  projectId: string;
  projectLabel: string;
  activeUrl?: string;
  compact?: boolean;
  onSelectUrl: (url: string) => void;
  onOpenSettings?: () => void;
}) {
  const [wallpapers, setWallpapers] = useState<AiWallpaperItem[]>([]);
  const [maxSaved, setMaxSaved] = useState(5);
  const [hasCodexAuth, setHasCodexAuth] = useState<boolean | null>(null);
  const [codexEmail, setCodexEmail] = useState<string | null>(null);

  const [customHint, setCustomHint] = useState("");
  const [styleMood, setStyleMood] = useState<
    "auto" | "light" | "dark" | "minimal" | "cinematic"
  >("auto");
  const [detailLevel, setDetailLevel] =
    useState<WallpaperDetailLevel>("balanced");
  const [artStyle, setArtStyle] = useState<WallpaperArtStyle>("photo");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  async function loadGallery() {
    try {
      const res = await fetch(
        `/api/theme/ai-wallpaper?projectId=${encodeURIComponent(projectId)}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          wallpapers: AiWallpaperItem[];
          maxSaved: number;
          hasCodexAuth: boolean;
          codexEmail: string | null;
        };
        setWallpapers(data.wallpapers || []);
        setMaxSaved(data.maxSaved ?? 5);
        setHasCodexAuth(Boolean(data.hasCodexAuth));
        setCodexEmail(data.codexEmail || null);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadGallery();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setError("");
    try {
      const res = await fetch("/api/theme/ai-wallpaper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          engine: "chatgpt",
          customHint: customHint.trim() || undefined,
          styleMood,
          detailLevel,
          artStyle,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        wallpaper?: AiWallpaperItem;
        wallpapers?: AiWallpaperItem[];
        error?: string;
      };
      if (!res.ok || !data.wallpaper) {
        setError(data.error || "Không tạo được hình nền AI.");
        setGenerating(false);
        return;
      }
      setWallpapers(data.wallpapers || []);
      onSelectUrl(data.wallpaper.url);
    } catch {
      setError("Lỗi kết nối khi tạo hình nền AI.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    const res = await fetch(
      `/api/theme/ai-wallpaper?id=${encodeURIComponent(
        id
      )}&projectId=${encodeURIComponent(projectId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      const data = (await res.json()) as { wallpapers: AiWallpaperItem[] };
      setWallpapers(data.wallpapers || []);
      setError("");
    }
  }

  const buttonText = generating
    ? "ChatGPT đang vẽ ảnh (khoảng 15-35s)..."
    : wallpapers.length === 0
    ? `Tạo hình nền AI (${projectLabel})`
    : "Tạo phương án mới (không giới hạn)";

  return (
    <div
      data-ai-studio="true"
      className={`rounded-xl border border-amber-300/80 bg-amber-50 ${
        compact ? "p-2.5 space-y-2" : "p-3.5 space-y-2.5"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span className="text-[11px] font-semibold text-amber-950 truncate">
            Hình nền AI · ChatGPT (0đ)
          </span>
        </div>
        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white border border-amber-200 text-amber-900 shrink-0">
          Lưu {wallpapers.length}/{maxSaved}
        </span>
      </div>

      <div className="ai-studio-desc text-[10px] text-amber-950/80 leading-snug">
        Tự đọc chủ đề <strong className="text-amber-950">{projectLabel}</strong>{" "}
        và vẽ bằng gói ChatGPT{codexEmail ? ` (${codexEmail})` : ""} · tự giữ{" "}
        <strong>5 mẫu gần nhất</strong>.
      </div>

      {hasCodexAuth === false && (
        <div className="rounded-lg bg-white border border-amber-300 px-2.5 py-1.5 text-[10px] text-amber-950">
          Chưa thấy tài khoản ChatGPT / Codex đang đăng nhập trên máy. Hãy đăng
          nhập Codex rồi bấm tạo ảnh nhé!
        </div>
      )}

      {/* Detail Level Selector: Ít chi tiết -> Siêu chi tiết */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-amber-950/80 font-medium">
          <span>Mức độ chi tiết ảnh:</span>
          <span className="font-semibold text-amber-900">
            {DETAIL_OPTIONS.find((d) => d.id === detailLevel)?.label}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {DETAIL_OPTIONS.map((opt) => {
            const active = detailLevel === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDetailLevel(opt.id)}
                title={opt.hint}
                className={`rounded-lg border px-1 py-1 text-[10px] font-medium text-center transition cursor-pointer ${
                  active
                    ? "bg-amber-700 text-white border-amber-700 shadow-2xs"
                    : "bg-white text-stone-800 border-amber-200 hover:bg-amber-100/70"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mood + Art Style */}
      <div className="grid grid-cols-2 gap-1.5">
        <select
          value={styleMood}
          onChange={(e) =>
            setStyleMood(
              e.target.value as
                | "auto"
                | "light"
                | "dark"
                | "minimal"
                | "cinematic"
            )
          }
          className="rounded-lg border border-amber-200 bg-white px-2 py-1.5 text-[11px] text-stone-900"
          title="Tông màu ánh sáng"
        >
          <option value="auto">Tông: Tự động</option>
          <option value="dark">Tông: Tối sang</option>
          <option value="light">Tông: Sáng dịu</option>
          <option value="minimal">Tông: Tối giản</option>
          <option value="cinematic">Tông: Điện ảnh</option>
        </select>

        <select
          value={artStyle}
          onChange={(e) => setArtStyle(e.target.value as WallpaperArtStyle)}
          className="rounded-lg border border-amber-200 bg-white px-2 py-1.5 text-[11px] text-stone-900"
          title="Phong cách thể hiện"
        >
          <option value="photo">Kiểu: Ảnh chụp thật</option>
          <option value="illustration">Kiểu: Minh họa tinh tế</option>
          <option value="3d">Kiểu: 3D mềm sang</option>
          <option value="painterly">Kiểu: Tranh màu nước</option>
        </select>
      </div>

      {/* Optional custom hint */}
      <input
        type="text"
        value={customHint}
        onChange={(e) => setCustomHint(e.target.value)}
        placeholder="Gợi ý thêm (tùy chọn: biển, hoàng hôn, tối giản...)"
        className="w-full rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-[11px] text-stone-900 focus:outline-none focus:border-amber-700"
      />

      <button
        type="button"
        disabled={generating}
        onClick={handleGenerate}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white px-3 py-2 text-xs font-semibold transition cursor-pointer shadow-2xs"
      >
        {generating ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : wallpapers.length > 0 ? (
          <RefreshCw className="w-3.5 h-3.5" />
        ) : (
          <Sparkles className="w-3.5 h-3.5" />
        )}
        <span>{buttonText}</span>
      </button>

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-2.5 py-1.5 text-[10px] text-red-700 leading-snug">
          {error}
        </div>
      )}

      {/* Saved AI Wallpapers Gallery (up to 5 latest selectable options) */}
      {wallpapers.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[10px] font-semibold text-amber-950">
            5 kết quả gần nhất (bấm để chọn dùng):
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {wallpapers.map((wp, idx) => {
              const isSelected = activeUrl === wp.url;
              return (
                <div
                  key={wp.id}
                  onClick={() => onSelectUrl(wp.url)}
                  className={`group relative rounded-lg overflow-hidden border-2 cursor-pointer transition ${
                    isSelected
                      ? "border-amber-700 shadow-sm"
                      : "border-white hover:border-amber-400"
                  }`}
                  title={`Mẫu #${idx + 1} (${wp.model}) — bấm để áp dụng`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={wp.url}
                    alt={`Hình nền AI #${idx + 1}`}
                    className="w-full h-12 object-cover object-center"
                  />
                  {isSelected && (
                    <span className="absolute top-1 left-1 w-4 h-4 rounded-full bg-amber-700 text-white flex items-center justify-center">
                      <Check className="w-2.5 h-2.5" />
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => handleDelete(wp.id, e)}
                    title="Xóa ảnh này"
                    className="absolute top-1 right-1 p-0.5 rounded bg-black/60 text-white opacity-0 group-hover:opacity-100 hover:bg-red-600 transition cursor-pointer"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                  <div className="absolute bottom-0 inset-x-0 bg-black/55 text-white text-[9px] px-1 py-0.5 text-center truncate">
                    #{idx + 1}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
