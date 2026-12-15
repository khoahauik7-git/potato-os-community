"use client";

import { useState } from "react";
import { X, Link2, FolderPlus, Trash2, Sparkles, BookOpen, Briefcase } from "lucide-react";
import type { ProjectRecord } from "@/lib/projects";

const ACCENT_PRESETS = [
  "#B45309",
  "#0F766E",
  "#1D4ED8",
  "#C2410C",
  "#4338CA",
  "#BE185D",
  "#0369A1",
  "#15803D",
  "#7C3AED",
  "#57534E",
];

export default function ProjectModal({
  mode,
  project,
  allProjects,
  isAdmin,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  project?: ProjectRecord | null;
  allProjects: ProjectRecord[];
  isAdmin: boolean;
  onClose: () => void;
  onSaved: (createdOrUpdatedId?: string) => void;
}) {
  const isMaster = project?.id === "00-ecosystem";

  const [name, setName] = useState(project?.name || "");
  const [shortName, setShortName] = useState(project?.shortName || "");
  const [kind, setKind] = useState<"business" | "research">(
    project?.kind === "research" ? "research" : "business"
  );
  const [tagline, setTagline] = useState(project?.tagline || "");
  const [accent, setAccent] = useState(project?.accent || "#0369A1");
  const [starterMode, setStarterMode] = useState<"starter" | "blank">("starter");
  const [linkedProjects, setLinkedProjects] = useState<string[]>(
    project?.linkedProjects || []
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  // Candidate source projects for 1-way linking (exclude Não Tổng & self)
  const linkableProjects = allProjects.filter(
    (p) => p.id !== "00-ecosystem" && p.id !== project?.id
  );

  function toggleLink(pid: string) {
    setLinkedProjects((prev) =>
      prev.includes(pid) ? prev.filter((x) => x !== pid) : [...prev, pid]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError("");

    try {
      const url =
        mode === "create"
          ? "/api/projects"
          : `/api/projects/${encodeURIComponent(project!.id)}`;
      const method = mode === "create" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          shortName: shortName.trim() || name.trim().slice(0, 24),
          kind,
          tagline: tagline.trim(),
          accent,
          linkedProjects: isMaster ? [] : linkedProjects,
          ...(mode === "create" ? { starterMode } : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        project?: ProjectRecord;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không lưu được dự án.");
        setSaving(false);
        return;
      }
      onSaved(data.project?.id);
      onClose();
    } catch {
      setError("Lỗi kết nối máy chủ.");
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!project || isMaster) return;
    if (
      !window.confirm(
        `Ẩn và lưu trữ dự án "${project.name}"? (Các file .md cũ sẽ được cất an toàn trong vault/.archived/, không xóa mất vĩnh viễn.)`
      )
    ) {
      return;
    }
    setDeleting(true);
    setError("");
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(project.id)}`,
        { method: "DELETE" }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Không xóa được dự án.");
        setDeleting(false);
        return;
      }
      onSaved();
      onClose();
    } catch {
      setError("Lỗi kết nối máy chủ.");
      setDeleting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        data-modal-surface="true"
        className="w-full max-w-lg rounded-2xl bg-white border border-[#E7E2DA] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E7E2DA] flex items-center justify-between bg-[#FAF8F5]">
          <div className="flex items-center gap-2">
            <div
              className="w-8 h-8 rounded-xl text-white flex items-center justify-center"
              style={{ backgroundColor: accent }}
            >
              {mode === "create" ? (
                <FolderPlus className="w-4 h-4" />
              ) : (
                <Link2 className="w-4 h-4" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-stone-900">
                {mode === "create"
                  ? "Thêm Dự án / Chủ đề mới"
                  : `Cài đặt & Liên kết não: ${project?.shortName}`}
              </h3>
              <p className="text-[11px] text-stone-500">
                {mode === "create"
                  ? "Tạo thư mục .md độc lập ngay trong cùng 1 hệ thống Potato OS"
                  : "Chỉnh thông tin & cấu hình kéo não 1 chiều từ các dự án khác"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-5 space-y-4 overflow-y-auto flex-1"
        >
          {/* Project Kind */}
          {!isMaster && (
            <div>
              <label className="block text-[11px] font-semibold text-stone-700 mb-1.5">
                Phân loại không gian
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKind("business")}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                    kind === "business"
                      ? "border-amber-700 bg-amber-50 text-amber-950"
                      : "border-[#E7E2DA] bg-white text-stone-600 hover:bg-[#FAF8F5]"
                  }`}
                >
                  <Briefcase className="w-4 h-4 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">Dự án kinh doanh</div>
                    <div className="text-[10px] opacity-75">
                      Bảng giá, SOP, vận hành, nhân sự
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setKind("research")}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                    kind === "research"
                      ? "border-sky-700 bg-sky-50 text-sky-950"
                      : "border-[#E7E2DA] bg-white text-stone-600 hover:bg-[#FAF8F5]"
                  }`}
                >
                  <BookOpen className="w-4 h-4 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">
                      Nghiên cứu / Chủ đề
                    </div>
                    <div className="text-[10px] opacity-75">
                      Tìm hiểu vấn đề mới, ghi chép .md
                    </div>
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Name & ShortName */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                Tên dự án / chủ đề *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Xe máy điện OK Easy Go, Nghiên cứu AI..."
                className="w-full rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs focus:outline-none focus:border-amber-700"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                Tên ngắn (Tab)
              </label>
              <input
                type="text"
                value={shortName}
                onChange={(e) => setShortName(e.target.value)}
                placeholder="VD: Xe điện"
                className="w-full rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs focus:outline-none focus:border-amber-700"
              />
            </div>
          </div>

          {/* Tagline */}
          <div>
            <label className="block text-[11px] font-semibold text-stone-700 mb-1">
              Mô tả ngắn (giúp AI hiểu đúng vai trò)
            </label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="VD: Cho thuê & bán xe máy điện, quy trình sản xuất video..."
              className="w-full rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs focus:outline-none focus:border-amber-700"
            />
          </div>

          {/* Starter .md files when creating */}
          {mode === "create" && (
            <div>
              <label className="block text-[11px] font-semibold text-stone-700 mb-1.5">
                Khởi tạo file Markdown (.md)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setStarterMode("starter")}
                  className={`rounded-xl border px-3 py-2 text-left text-xs transition cursor-pointer ${
                    starterMode === "starter"
                      ? "border-amber-700 bg-amber-50 text-amber-950 font-medium"
                      : "border-[#E7E2DA] text-stone-600"
                  }`}
                >
                  Khung sẵn (Tổng quan + Nội bộ)
                </button>
                <button
                  type="button"
                  onClick={() => setStarterMode("blank")}
                  className={`rounded-xl border px-3 py-2 text-left text-xs transition cursor-pointer ${
                    starterMode === "blank"
                      ? "border-amber-700 bg-amber-50 text-amber-950 font-medium"
                      : "border-[#E7E2DA] text-stone-600"
                  }`}
                >
                  Tạo trắng 1 file để tự viết
                </button>
              </div>
            </div>
          )}

          {/* 1-WAY BRAIN LINKING */}
          {!isMaster && linkableProjects.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2">
                <Link2 className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-stone-900">
                    Kết nối não 1 chiều (Kéo tri thức về cho dự án này)
                  </div>
                  <p className="text-[11px] text-stone-600 leading-relaxed mt-0.5">
                    Chọn các dự án nguồn để dự án này{" "}
                    <strong>chỉ đọc & tham chiếu 1 chiều</strong>. Các dự án
                    nguồn hoàn toàn độc lập,{" "}
                    <strong>không bị nhiễu ngược</strong> bộ não hay ghi chú từ
                    dự án này!
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {linkableProjects.map((p) => {
                  const active = linkedProjects.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleLink(p.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                        active
                          ? "bg-amber-700 text-white border-amber-700 shadow-2xs"
                          : "bg-white text-stone-700 border-[#DDD6CC] hover:border-amber-600"
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: active ? "#FFFFFF" : p.accent,
                        }}
                      />
                      <span>
                        {active ? `← ${p.shortName}` : p.shortName}
                      </span>
                    </button>
                  );
                })}
              </div>

              {linkedProjects.length > 0 && (
                <div className="text-[11px] text-amber-900 flex items-center gap-1.5 pt-0.5">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Dự án này sẽ kéo đọc 1 chiều từ{" "}
                    <strong>{linkedProjects.length} dự án</strong> đã chọn (+
                    quy tắc từ Não Tổng).
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Color picker */}
          <div>
            <label className="block text-[11px] font-semibold text-stone-700 mb-1.5">
              Màu nhận diện
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              {ACCENT_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAccent(c)}
                  className={`w-6 h-6 rounded-full cursor-pointer transition ${
                    accent === c ? "ring-2 ring-offset-2 ring-stone-900 scale-110" : ""
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="pt-2 border-t border-[#EFECE6] flex items-center justify-between gap-2">
            <div>
              {mode === "edit" && !isMaster && isAdmin && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 px-3 py-2 text-xs font-medium cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deleting ? "Đang ẩn..." : "Lưu trữ / Xóa dự án"}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[#DDD6CC] px-4 py-2 text-xs font-medium text-stone-700 hover:bg-[#FAF8F5] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#1C1917] hover:bg-stone-800 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                {saving
                  ? "Đang lưu..."
                  : mode === "create"
                  ? "Tạo dự án mới"
                  : "Lưu thay đổi"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
