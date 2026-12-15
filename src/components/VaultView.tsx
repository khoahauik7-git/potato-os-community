"use client";

import { useEffect, useRef, useState } from "react";
import {
  Search,
  FileText,
  Save,
  SendHorizontal,
  Plus,
  Lock,
  Globe,
  User as UserIcon,
  FolderPlus,
  Link2,
  ArrowUpRight,
  ArrowDownLeft,
  X,
  Upload,
} from "lucide-react";
import { BUSINESS_UNITS } from "@/lib/constants";
import type { UserRecord } from "@/lib/db";
import type { ProjectRecord } from "@/lib/projects";

interface VaultFileMeta {
  relPath: string;
  title: string;
  section: string;
  sectionLabel: string;
  visibility: "public" | "internal" | "personal";
  canEditDirect: boolean;
  updatedAt: string;
}

interface VaultLinkRef {
  relPath: string;
  title: string;
  section: string;
  sectionLabel: string;
  visibility: "public" | "internal" | "personal";
  rawTarget?: string;
}

export default function VaultView({
  user,
  projects = [],
  projectsVersion = 0,
  initialSelectedPath,
  onOpenNewProject,
  onEditProject,
  onDraftSubmitted,
}: {
  user: UserRecord;
  projects?: ProjectRecord[];
  projectsVersion?: number;
  initialSelectedPath: string | null;
  onOpenNewProject?: () => void;
  onEditProject?: (proj: ProjectRecord) => void;
  onDraftSubmitted: () => void;
}) {
  const [files, setFiles] = useState<VaultFileMeta[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<VaultFileMeta | null>(null);
  const [content, setContent] = useState("");
  const [outgoingLinks, setOutgoingLinks] = useState<VaultLinkRef[]>([]);
  const [backlinks, setBacklinks] = useState<VaultLinkRef[]>([]);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  // New note creator
  const [showNew, setShowNew] = useState(false);
  const [newSection, setNewSection] = useState("00-ecosystem");
  const [newVis, setNewVis] = useState<"public" | "internal">("public");
  const [newFileName, setNewFileName] = useState("");

  // External .md file importer (multi-file + drag-and-drop)
  const [showImport, setShowImport] = useState(false);
  const [importSection, setImportSection] = useState("00-ecosystem");
  const [importVis, setImportVis] = useState<"public" | "internal">("public");
  const [importConflict, setImportConflict] = useState<"rename" | "overwrite">(
    "rename"
  );
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Cross-project [[wikilink]] inserter popover
  const [showLinkPicker, setShowLinkPicker] = useState(false);
  const [linkFilter, setLinkFilter] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const canManageProjects = user.role === "admin" || user.role === "manager";
  const projectList: ProjectRecord[] =
    projects.length > 0
      ? projects
      : BUSINESS_UNITS.map((b, idx) => ({
          id: b.id,
          code: b.code,
          name: b.name,
          shortName: b.shortName,
          kind: b.id === "00-ecosystem" ? "master" : "business",
          tagline: b.tagline,
          accent: b.accent,
          assistantId: b.id,
          systemFocus: "",
          starterPrompts: [],
          linkedProjects: [],
          sortOrder: idx * 10,
          createdAt: "",
        }));

  async function loadFiles(q = "") {
    const res = await fetch(
      `/api/vault${q ? `?q=${encodeURIComponent(q)}` : ""}`
    );
    if (res.ok) {
      const data = (await res.json()) as { files: VaultFileMeta[] };
      setFiles(data.files);
      if (initialSelectedPath) {
        const found = data.files.find((f) => f.relPath === initialSelectedPath);
        if (found) {
          openFileByPath(found.relPath);
          return;
        }
      }
      if (!selected && data.files.length > 0) {
        openFileByPath(data.files[0].relPath);
      }
    }
  }

  useEffect(() => {
    loadFiles(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedPath, projectsVersion]);

  async function openFileByPath(relPath: string) {
    setStatusMsg("");
    const res = await fetch(
      `/api/vault/file?path=${encodeURIComponent(relPath)}`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        meta: VaultFileMeta;
        content: string;
        outgoingLinks?: VaultLinkRef[];
        backlinks?: VaultLinkRef[];
      };
      setSelected(data.meta);
      setContent(data.content);
      setOutgoingLinks(data.outgoingLinks || []);
      setBacklinks(data.backlinks || []);
    }
  }

  async function handleDirectSave() {
    if (!selected) return;
    setSaving(true);
    setStatusMsg("");
    const res = await fetch("/api/vault", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ relPath: selected.relPath, content }),
    });
    const data = (await res.json()) as { error?: string };
    setSaving(false);
    if (!res.ok) {
      setStatusMsg(`Lỗi: ${data.error}`);
    } else {
      setStatusMsg(
        "Đã lưu trực tiếp vào thư mục vault/ (Obsidian và các liên kết .md cập nhật ngay)."
      );
      await loadFiles(query);
      await openFileByPath(selected.relPath);
    }
  }

  async function handleSubmitDraft() {
    if (!selected || selected.visibility === "personal") return;
    setSaving(true);
    setStatusMsg("");
    const res = await fetch("/api/drafts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        buId: selected.section,
        visibility: selected.visibility,
        targetPath: selected.relPath,
        title: `Cập nhật: ${selected.title}`,
        content,
        note: `Đề xuất chỉnh sửa tài liệu ${selected.relPath}`,
      }),
    });
    setSaving(false);
    if (res.ok) {
      setStatusMsg("Đã gửi bản đề xuất chỉnh sửa cho Quản lý/Admin duyệt!");
      onDraftSubmitted();
    } else {
      setStatusMsg("Không gửi được đề xuất.");
    }
  }

  async function handleCreateFile(e: React.FormEvent) {
    e.preventDefault();
    const slug = newFileName
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!slug) return;

    const relPath =
      newSection === "99-personal"
        ? `99-personal/${user.slug}/${slug}.md`
        : `${newSection}/${newVis}/${slug}.md`;

    const starter = `# ${newFileName.trim()}\n\nViết nội dung tài liệu tại đây...\n`;

    const canDirect =
      newSection === "99-personal" ||
      user.role === "admin" ||
      (user.role === "manager" && user.bus.includes(newSection));

    if (canDirect) {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ relPath, content: starter }),
      });
      if (res.ok) {
        setShowNew(false);
        setNewFileName("");
        await loadFiles(query);
        await openFileByPath(relPath);
      }
    } else {
      const res = await fetch("/api/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buId: newSection,
          visibility: newVis,
          targetPath: relPath,
          title: newFileName.trim(),
          content: starter,
          note: "Đề xuất tạo tài liệu mới",
        }),
      });
      if (res.ok) {
        setShowNew(false);
        setNewFileName("");
        setStatusMsg("Đã gửi đề xuất tạo tài liệu mới vào Hàng Chờ Duyệt!");
        onDraftSubmitted();
      }
    }
  }

  async function uploadMarkdownFiles(fileList: FileList | File[]) {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;

    setImporting(true);
    setStatusMsg("");
    try {
      const fd = new FormData();
      fd.append("section", importSection);
      fd.append("visibility", importVis);
      fd.append("conflictMode", importConflict);
      for (const f of arr) {
        fd.append("files", f);
      }

      const res = await fetch("/api/vault/import", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as {
        ok?: boolean;
        imported?: Array<{
          originalName: string;
          relPath: string;
          mode: "direct" | "draft";
        }>;
        skipped?: Array<{ originalName: string; reason: string }>;
        error?: string;
      };

      if (!res.ok) {
        setStatusMsg(`Lỗi nạp file: ${data.error || "Không thành công"}`);
        return;
      }

      const importedList = data.imported || [];
      const skippedList = data.skipped || [];
      const directFiles = importedList.filter((i) => i.mode === "direct");
      const draftFiles = importedList.filter((i) => i.mode === "draft");

      const parts: string[] = [];
      if (directFiles.length > 0) {
        parts.push(`Đã nạp thẳng ${directFiles.length} file .md vào Vault`);
      }
      if (draftFiles.length > 0) {
        parts.push(
          `Đã gửi ${draftFiles.length} file vào Hàng Chờ Duyệt Tri Thức`
        );
        onDraftSubmitted();
      }
      if (skippedList.length > 0) {
        parts.push(
          `Bỏ qua ${skippedList.length} file (${skippedList
            .map((s) => `${s.originalName}: ${s.reason}`)
            .join("; ")})`
        );
      }

      setStatusMsg(parts.join(" · ") || "Không có file hợp lệ để nạp.");
      await loadFiles(query);
      if (directFiles.length > 0) {
        await openFileByPath(directFiles[0].relPath);
      }
      setShowImport(false);
    } catch {
      setStatusMsg("Lỗi kết nối máy chủ khi nạp file .md.");
    } finally {
      setImporting(false);
      setDragOver(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  function openImportForSection(secId: string) {
    setImportSection(secId);
    setShowNew(false);
    setShowImport(true);
  }

  function insertWikilink(target: VaultFileMeta) {
    const token = `[[${target.relPath}|${target.title} (${target.sectionLabel})]]`;
    const ta = textareaRef.current;
    if (ta) {
      const start = ta.selectionStart ?? content.length;
      const end = ta.selectionEnd ?? content.length;
      const next = content.slice(0, start) + token + content.slice(end);
      setContent(next);
      setTimeout(() => {
        ta.focus();
        const pos = start + token.length;
        ta.setSelectionRange(pos, pos);
      }, 0);
    } else {
      setContent((prev) => `${prev}\n- Tham chiếu: ${token}\n`);
    }
    setShowLinkPicker(false);
    setLinkFilter("");
    setStatusMsg(
      `Đã chèn liên kết 1 chiều tới "${target.title}" (${target.sectionLabel}) — nhớ bấm Lưu trực tiếp!`
    );
  }

  // Group files by project/section
  const grouped = files.reduce<Record<string, VaultFileMeta[]>>((acc, f) => {
    (acc[f.section] ||= []).push(f);
    return acc;
  }, {});

  const sectionOrder = [...projectList.map((p) => p.id), "99-personal"];

  const linkCandidates = files.filter((f) => {
    if (selected && f.relPath === selected.relPath) return false;
    if (!linkFilter.trim()) return true;
    const q = linkFilter.toLowerCase();
    return (
      f.title.toLowerCase().includes(q) ||
      f.relPath.toLowerCase().includes(q) ||
      f.sectionLabel.toLowerCase().includes(q)
    );
  });

  return (
    <div className="h-full flex">
      {/* Left Explorer */}
      <div className="w-80 shrink-0 border-r border-[#E7E2DA] bg-[#F5F1EB] flex flex-col">
        <div className="p-3.5 border-b border-[#E7E2DA] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">
                Second Brain (Vault)
              </h2>
              <p className="text-[11px] text-stone-500">
                1 Não Tổng · {projectList.filter((p) => p.kind !== "master").length} Dự án · Chuẩn Obsidian
              </p>
            </div>
            <div className="flex items-center gap-1">
              {canManageProjects && onOpenNewProject && (
                <button
                  type="button"
                  onClick={onOpenNewProject}
                  className="p-2 rounded-lg bg-amber-700 text-white hover:bg-amber-800 transition cursor-pointer"
                  title="Thêm Dự án / Chủ đề mới"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowNew(false);
                  setShowImport((v) => !v);
                }}
                className={`p-2 rounded-lg border transition cursor-pointer ${
                  showImport
                    ? "bg-amber-100 border-amber-500 text-amber-900"
                    : "bg-white border-[#DDD6CC] text-stone-700 hover:bg-amber-50 hover:border-amber-400"
                }`}
                title="Nạp file .md từ máy tính vào Não Tổng / Dự án"
              >
                <Upload className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowImport(false);
                  setShowNew((v) => !v);
                }}
                className="p-2 rounded-lg bg-[#1C1917] text-white hover:bg-stone-800 transition cursor-pointer"
                title="Tạo file .md mới"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                loadFiles(e.target.value);
              }}
              placeholder="Tìm quy tắc, bảng giá, ghi chú..."
              className="w-full rounded-xl border border-[#DDD6CC] bg-white pl-8 pr-3 py-2 text-xs focus:outline-none focus:border-amber-700"
            />
          </div>

          {showImport && (
            <div className="rounded-xl bg-white border border-amber-300 p-3 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-semibold text-stone-900 flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-700" />
                  Nạp file .md từ máy tính
                </div>
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <select
                value={importSection}
                onChange={(e) => setImportSection(e.target.value)}
                className="w-full rounded-lg border border-[#DDD6CC] px-2.5 py-1.5 text-xs"
              >
                {projectList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.kind === "master" ? "🧠 " : "📦 "}
                    {p.name}
                  </option>
                ))}
                <option value="99-personal">👤 Thư mục cá nhân của tôi</option>
              </select>

              {importSection !== "99-personal" && (
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={importVis}
                    onChange={(e) =>
                      setImportVis(e.target.value as "public" | "internal")
                    }
                    className="rounded-lg border border-[#DDD6CC] px-2 py-1.5 text-[11px]"
                  >
                    <option value="public">public/ (Chia sẻ)</option>
                    <option value="internal">internal/ (Nội bộ)</option>
                  </select>
                  <select
                    value={importConflict}
                    onChange={(e) =>
                      setImportConflict(
                        e.target.value as "rename" | "overwrite"
                      )
                    }
                    className="rounded-lg border border-[#DDD6CC] px-2 py-1.5 text-[11px]"
                  >
                    <option value="rename">Trùng: tự đổi tên</option>
                    <option value="overwrite">Trùng: ghi đè</option>
                  </select>
                </div>
              )}

              <input
                ref={importInputRef}
                type="file"
                multiple
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                onChange={(e) => {
                  if (e.target.files) uploadMarkdownFiles(e.target.files);
                }}
                className="hidden"
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  if (e.dataTransfer.files?.length) {
                    uploadMarkdownFiles(e.dataTransfer.files);
                  }
                }}
                onClick={() => !importing && importInputRef.current?.click()}
                className={`rounded-xl border-2 border-dashed p-3.5 text-center transition cursor-pointer ${
                  dragOver
                    ? "border-amber-600 bg-amber-50"
                    : "border-[#DDD6CC] bg-[#FAF8F5] hover:border-amber-500 hover:bg-amber-50/40"
                }`}
              >
                <Upload className="w-5 h-5 text-amber-700 mx-auto mb-1" />
                <div className="text-xs font-medium text-stone-800">
                  {importing
                    ? "Đang nạp file vào não..."
                    : "Kéo thả hoặc bấm chọn file .md"}
                </div>
                <div className="text-[10px] text-stone-500 mt-0.5">
                  Hỗ trợ chọn nhiều file .md / .txt cùng lúc (tối đa 30 file)
                </div>
              </div>
            </div>
          )}

          {showNew && (
            <form
              onSubmit={handleCreateFile}
              className="rounded-xl bg-white border border-[#E7E2DA] p-3 space-y-2"
            >
              <div className="text-[11px] font-semibold text-stone-800">
                Tạo file Markdown (.md) mới
              </div>
              <input
                type="text"
                required
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder="VD: Ghi chú nghiên cứu thị trường"
                className="w-full rounded-lg border border-[#DDD6CC] px-2.5 py-1.5 text-xs"
              />
              <select
                value={newSection}
                onChange={(e) => setNewSection(e.target.value)}
                className="w-full rounded-lg border border-[#DDD6CC] px-2.5 py-1.5 text-xs"
              >
                {projectList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.kind === "master" ? "🧠 " : "📦 "}
                    {p.name}
                  </option>
                ))}
                <option value="99-personal">👤 Thư mục cá nhân của tôi</option>
              </select>
              {newSection !== "99-personal" && (
                <select
                  value={newVis}
                  onChange={(e) =>
                    setNewVis(e.target.value as "public" | "internal")
                  }
                  className="w-full rounded-lg border border-[#DDD6CC] px-2.5 py-1.5 text-xs"
                >
                  <option value="public">
                    public/ (Cho phép dự án khác liên kết đọc)
                  </option>
                  <option value="internal">internal/ (Chỉ nội bộ dự án)</option>
                </select>
              )}
              <button
                type="submit"
                className="w-full rounded-lg bg-amber-700 text-white py-1.5 text-xs font-medium cursor-pointer"
              >
                Tạo file .md
              </button>
            </form>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {sectionOrder.map((sec) => {
            const proj = projectList.find((p) => p.id === sec);
            const secFiles = grouped[sec] || [];
            if (secFiles.length === 0 && (query.trim() || sec === "99-personal")) {
              return null;
            }
            const heading = proj ? proj.name : "Ghi chú cá nhân";

            return (
              <div key={sec}>
                <div className="flex items-center justify-between gap-1 px-2 mb-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {proj && (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: proj.accent }}
                      />
                    )}
                    <span className="text-[11px] font-semibold text-stone-600 uppercase tracking-wider truncate">
                      {proj?.kind === "master" ? "🧠 " : ""}
                      {heading}
                    </span>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openImportForSection(sec)}
                      className="p-1 rounded text-stone-400 hover:text-amber-800 hover:bg-white transition cursor-pointer"
                      title={`Nạp file .md từ máy vào ${heading}`}
                    >
                      <Upload className="w-3 h-3" />
                    </button>
                    {canManageProjects && proj && proj.kind !== "master" && onEditProject && (
                      <button
                        type="button"
                        onClick={() => onEditProject(proj)}
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium transition cursor-pointer shrink-0 ${
                          proj.linkedProjects.length > 0
                            ? "bg-amber-100 text-amber-900 hover:bg-amber-200"
                            : "text-stone-400 hover:text-amber-800 hover:bg-white"
                        }`}
                        title="Chỉnh sửa dự án & cấu hình kéo não 1 chiều"
                      >
                        <Link2 className="w-2.5 h-2.5" />
                        {proj.linkedProjects.length > 0
                          ? `←${proj.linkedProjects.length}`
                          : ""}
                      </button>
                    )}
                  </div>
                </div>

                {secFiles.length === 0 ? (
                  <div className="px-2.5 py-1.5 text-[11px] text-stone-400 italic">
                    Chưa có file .md — bấm + để tạo
                  </div>
                ) : (
                  <div className="space-y-1">
                    {secFiles.map((f) => {
                      const active = selected?.relPath === f.relPath;
                      return (
                        <button
                          key={f.relPath}
                          type="button"
                          onClick={() => openFileByPath(f.relPath)}
                          className={`w-full text-left px-2.5 py-2 rounded-xl flex items-start gap-2 transition cursor-pointer ${
                            active
                              ? "bg-white border border-[#E7E2DA] shadow-2xs"
                              : "hover:bg-white/60"
                          }`}
                        >
                          <FileText className="w-3.5 h-3.5 text-amber-700 mt-0.5 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-stone-900 truncate">
                              {f.title}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              {f.visibility === "public" && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700">
                                  <Globe className="w-2.5 h-2.5" /> Public
                                </span>
                              )}
                              {f.visibility === "internal" && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-800">
                                  <Lock className="w-2.5 h-2.5" /> Internal
                                </span>
                              )}
                              {f.visibility === "personal" && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-stone-500">
                                  <UserIcon className="w-2.5 h-2.5" /> Cá nhân
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Editor */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#FAF8F5] relative">
        {selected ? (
          <>
            <header className="px-6 py-4 bg-white border-b border-[#E7E2DA] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-stone-900">
                  {selected.title}
                </h3>
                <div className="text-xs text-stone-500 font-mono mt-0.5">
                  vault/{selected.relPath}
                </div>
              </div>

              <div className="flex items-center gap-2 relative">
                {/* Insert 1-way [[wikilink]] button */}
                <button
                  type="button"
                  onClick={() => setShowLinkPicker((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] hover:bg-amber-50 hover:border-amber-400 text-stone-800 px-3 py-2 text-xs font-medium transition cursor-pointer"
                  title="Chèn liên kết 1 chiều [[du-an/file.md]] từ dự án khác vào tài liệu này"
                >
                  <Link2 className="w-3.5 h-3.5 text-amber-700" />
                  Chèn link .md
                </button>

                {showLinkPicker && (
                  <div className="absolute right-0 top-11 z-40 w-80 rounded-2xl bg-white border border-[#E7E2DA] shadow-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-stone-800">
                        Chèn liên kết 1 chiều tới file .md khác
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowLinkPicker(false)}
                        className="text-stone-400 hover:text-stone-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      autoFocus
                      value={linkFilter}
                      onChange={(e) => setLinkFilter(e.target.value)}
                      placeholder="Tìm tên dự án hoặc file..."
                      className="w-full rounded-lg border border-[#DDD6CC] px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-700"
                    />
                    <div className="max-h-56 overflow-y-auto space-y-1">
                      {linkCandidates.length === 0 ? (
                        <div className="text-[11px] text-stone-400 text-center py-4">
                          Không tìm thấy file phù hợp
                        </div>
                      ) : (
                        linkCandidates.map((cand) => (
                          <button
                            key={cand.relPath}
                            type="button"
                            onClick={() => insertWikilink(cand)}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-50 transition cursor-pointer"
                          >
                            <div className="text-xs font-medium text-stone-900 truncate">
                              {cand.title}
                            </div>
                            <div className="text-[10px] text-stone-500 truncate">
                              {cand.sectionLabel} · {cand.relPath}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {selected.canEditDirect ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDirectSave}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white px-4 py-2 text-xs font-medium transition cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? "Đang lưu..." : "Lưu trực tiếp"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSubmitDraft}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1917] hover:bg-stone-800 text-white px-4 py-2 text-xs font-medium transition cursor-pointer"
                  >
                    <SendHorizontal className="w-3.5 h-3.5" />
                    {saving ? "Đang gửi..." : "Gửi đề xuất chỉnh sửa"}
                  </button>
                )}
              </div>
            </header>

            {/* Outgoing 1-way links & Backlinks Strip */}
            {(outgoingLinks.length > 0 || backlinks.length > 0) && (
              <div className="px-6 py-2.5 bg-[#F5F1EB] border-b border-[#E7E2DA] space-y-1.5 text-[11px]">
                {outgoingLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-900">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      Đang kéo 1 chiều từ:
                    </span>
                    {outgoingLinks.map((lnk) => (
                      <button
                        key={lnk.relPath}
                        type="button"
                        onClick={() => openFileByPath(lnk.relPath)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-amber-300 text-stone-800 hover:bg-amber-50 transition cursor-pointer"
                      >
                        <span className="font-semibold text-amber-800">
                          {lnk.sectionLabel}
                        </span>
                        <span>· {lnk.title}</span>
                      </button>
                    ))}
                  </div>
                )}

                {backlinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-stone-600">
                      <ArrowDownLeft className="w-3.5 h-3.5" />
                      Được tham chiếu bởi:
                    </span>
                    {backlinks.map((lnk) => (
                      <button
                        key={lnk.relPath}
                        type="button"
                        onClick={() => openFileByPath(lnk.relPath)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-[#DDD6CC] text-stone-700 hover:border-amber-500 transition cursor-pointer"
                      >
                        <span className="font-medium">{lnk.sectionLabel}</span>
                        <span>· {lnk.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {statusMsg && (
              <div className="mx-6 mt-3 rounded-xl bg-amber-50 border border-amber-200 px-4 py-2 text-xs text-amber-900">
                {statusMsg}
              </div>
            )}

            <div className="flex-1 p-6 overflow-hidden flex flex-col">
              {!selected.canEditDirect && (
                <div className="mb-3 text-xs text-stone-500">
                  Bạn đang ở quyền <strong>Nhân sự (Staff)</strong>: bạn có thể
                  sửa nội dung bên dưới rồi bấm{" "}
                  <strong>Gửi đề xuất chỉnh sửa</strong> để Quản lý / Admin
                  duyệt trước khi ghi vào não chung.
                </div>
              )}
              <textarea
                ref={textareaRef}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="flex-1 w-full rounded-2xl border border-[#DDD6CC] bg-white p-5 font-mono text-xs leading-relaxed text-stone-800 focus:outline-none focus:border-amber-700 resize-none"
                placeholder="# Tiêu đề tài liệu..."
              />
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-stone-500">
            Chọn một tài liệu bên trái hoặc bấm + để tạo mới.
          </div>
        )}
      </div>
    </div>
  );
}
