"use client";

import { useEffect, useState } from "react";
import {
  Globe,
  X,
  Plus,
  RefreshCw,
  Trash2,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  FileText,
  MessageSquare,
  Loader2,
  ChevronDown,
  ChevronUp,
  Home,
  Target,
  Newspaper,
} from "lucide-react";
import type { ProjectRecord } from "@/lib/projects";
import type { ProjectWebsiteRecord, WebsiteRole } from "@/lib/websites";

export default function WebsiteConnectorModal({
  projects,
  initialProjectId,
  allWebsites = [],
  onClose,
  onChanged,
  onOpenVaultFile,
  onAskAiAboutWebsite,
}: {
  projects: ProjectRecord[];
  initialProjectId?: string;
  allWebsites?: ProjectWebsiteRecord[];
  onClose: () => void;
  onChanged?: () => void;
  onOpenVaultFile?: (relPath: string) => void;
  onAskAiAboutWebsite?: (projectId: string, prompt: string) => void;
}) {
  const selectableProjects = projects.filter((p) => p.id !== "free");
  const defaultProjId =
    selectableProjects.find((p) => p.id === initialProjectId)?.id ||
    selectableProjects.find((p) => p.id === "01-du-an-mau")?.id ||
    selectableProjects[0]?.id ||
    "00-ecosystem";

  const [selectedProjectId, setSelectedProjectId] = useState(defaultProjId);
  const [websites, setWebsites] = useState<ProjectWebsiteRecord[]>(() =>
    allWebsites.filter((w) => w.projectId === defaultProjId)
  );
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  // Add form state
  const [role, setRole] = useState<WebsiteRole>("own");
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [syncToBrain, setSyncToBrain] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const activeProject =
    selectableProjects.find((p) => p.id === selectedProjectId) || null;

  async function loadWebsites(pid = selectedProjectId, attempt = 0) {
    if (attempt === 0) {
      // Immediately seed from parent cache so switching Stay <-> Mobility never flashes (0)!
      const cached = allWebsites.filter((w) => w.projectId === pid);
      if (cached.length > 0) setWebsites(cached);
      setLoading(cached.length === 0);
      setLoadFailed(false);
    }
    try {
      const res = await fetch(
        `/api/websites?projectId=${encodeURIComponent(pid)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data = (await res.json()) as { websites: ProjectWebsiteRecord[] };
        setWebsites(data.websites || []);
        setLoadFailed(false);
        setLoading(false);
        return;
      }
      if (attempt < 2) {
        setTimeout(() => void loadWebsites(pid, attempt + 1), 1200);
        return;
      }
      setLoadFailed(true);
    } catch {
      if (attempt < 2) {
        setTimeout(() => void loadWebsites(pid, attempt + 1), 1200);
        return;
      }
      setLoadFailed(true);
    }
    setLoading(false);
  }

  useEffect(() => {
    void loadWebsites(selectedProjectId, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId]);

  async function handleAddWebsite(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/websites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: selectedProjectId,
          name: name.trim() || undefined,
          url: url.trim(),
          role,
          notes: notes.trim(),
          syncToBrain,
          autoScan: true,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        website?: ProjectWebsiteRecord;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể kết nối trang web.");
        return;
      }
      setUrl("");
      setName("");
      setNotes("");
      setSuccessMsg(
        `Đã kết nối & quét xong "${data.website?.name || "trang web"}" vào dự án ${
          activeProject?.shortName || selectedProjectId
        }${syncToBrain ? " (đã đồng bộ vào Brain .md & Bản tin Muse)" : ""}!`
      );
      if (data.website?.id) {
        setExpandedId(data.website.id);
      }
      await loadWebsites(selectedProjectId);
      onChanged?.();
    } catch {
      setError("Lỗi kết nối máy chủ khi quét trang web.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRescan(site: ProjectWebsiteRecord) {
    setScanningId(site.id);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch(`/api/websites/${site.id}/scan`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        website?: ProjectWebsiteRecord;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể quét lại trang web.");
        return;
      }
      setSuccessMsg(
        `Đã quét lại "${site.name}" — Điểm SEO & Vận hành: ${
          data.website?.lastScore ?? 0
        }/100.`
      );
      setExpandedId(site.id);
      await loadWebsites(selectedProjectId);
      onChanged?.();
    } catch {
      setError("Lỗi kết nối khi quét lại trang web.");
    } finally {
      setScanningId(null);
    }
  }

  async function handleDelete(site: ProjectWebsiteRecord) {
    if (!confirm(`Gỡ kết nối "${site.name}" khỏi dự án này?`)) return;
    await fetch(`/api/websites/${site.id}`, { method: "DELETE" });
    await loadWebsites(selectedProjectId);
    onChanged?.();
  }

  function scoreBadgeClass(score: number): string {
    if (score >= 75)
      return "bg-emerald-100 text-emerald-900 border-emerald-200";
    if (score >= 50) return "bg-amber-100 text-amber-900 border-amber-200";
    return "bg-red-100 text-red-900 border-red-200";
  }

  function roleBadge(r: WebsiteRole) {
    if (r === "own") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 text-amber-950 px-2 py-0.5 text-[10px] font-bold">
          <Home className="w-3 h-3" />
          Web của anh
        </span>
      );
    }
    if (r === "competitor") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-rose-100 text-rose-900 px-2 py-0.5 text-[10px] font-bold">
          <Target className="w-3 h-3" />
          Web đối thủ
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 text-sky-900 px-2 py-0.5 text-[10px] font-bold">
        <Newspaper className="w-3 h-3" />
        Nguồn tin / Blog
      </span>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        data-modal-surface="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-white text-stone-900 border border-[#E7E2DA] shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#FAF8F5] border-b border-[#E7E2DA] flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-700 text-white flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-stone-900">
                Kết nối Trang Web vào đúng Dự Án
              </h3>
              <p className="text-xs text-stone-600 mt-0.5">
                Gắn website kinh doanh của anh (hoặc web đối thủ) vào đúng chủ
                đề — Potato OS sẽ tự quét nội dung, bảng giá, SEO & tốc độ rồi
                nạp thẳng vào Brain (.md) và Bản tin Muse của riêng dự án đó.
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

        {/* Project Switcher Tabs inside Modal */}
        <div className="px-5 py-3 bg-[#F5F1EB] border-b border-[#E7E2DA] flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-semibold text-stone-600 mr-1">
            Chọn dự án gắn web:
          </span>
          {selectableProjects.map((p) => {
            const active = p.id === selectedProjectId;
            const countForProj = allWebsites.filter(
              (w) => w.projectId === p.id
            ).length;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedProjectId(p.id);
                  setError("");
                  setSuccessMsg("");
                }}
                className={`px-3 py-1 rounded-full text-xs font-medium transition cursor-pointer ${
                  active
                    ? "bg-amber-700 text-white shadow-xs"
                    : "bg-white border border-[#DDD6CC] text-stone-700 hover:bg-amber-50"
                }`}
              >
                {p.kind === "master" ? "🧠 Não Tổng" : p.shortName}
                {countForProj > 0 ? ` (${countForProj})` : ""}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Add Website Form */}
          <form
            onSubmit={handleAddWebsite}
            className="rounded-2xl border border-amber-300/80 bg-[#FAF8F5] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-bold text-stone-900">
                + Gắn trang web vào dự án{" "}
                <span className="text-amber-800">
                  {activeProject?.name || selectedProjectId}
                </span>
              </div>

              {/* Role selector */}
              <div className="inline-flex rounded-xl border border-[#DDD6CC] bg-white p-0.5">
                {(
                  [
                    { id: "own" as WebsiteRole, label: "Web của anh" },
                    { id: "competitor" as WebsiteRole, label: "Web đối thủ" },
                    { id: "news" as WebsiteRole, label: "Nguồn tin" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setRole(item.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                      role === item.id
                        ? "bg-amber-700 text-white"
                        : "text-stone-600 hover:text-stone-900"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2 space-y-1">
                <label className="block text-[11px] font-medium text-stone-700">
                  Đường dẫn trang web (URL) *
                </label>
                <input
                  type="text"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="VD: https://my-business.com"
                  className="w-full rounded-xl border border-[#DDD6CC] bg-white px-3 py-2 text-xs text-stone-900 focus:outline-none focus:border-amber-700"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-stone-700">
                  Tên gợi nhớ (tùy chọn)
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="VD: Web xe điện chính"
                  className="w-full rounded-xl border border-[#DDD6CC] bg-white px-3 py-2 text-xs text-stone-900 focus:outline-none focus:border-amber-700"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-stone-700">
                Trang con muốn quét thêm hoặc ghi chú (tùy chọn — mặc định tự dò
                bảng giá & dịch vụ)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="VD: /bang-gia, /xe-may-dien, /lien-he hoặc ghi chú mục tiêu tối ưu SEO"
                className="w-full rounded-xl border border-[#DDD6CC] bg-white px-3 py-2 text-xs text-stone-900 focus:outline-none focus:border-amber-700"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncToBrain}
                  onChange={(e) => setSyncToBrain(e.target.checked)}
                  className="accent-amber-700 w-4 h-4"
                />
                <span>
                  Tự đồng bộ nội dung & thông số SEO vào Brain (.md) của dự án
                  này
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting || !url.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-55 text-white px-4 py-2 text-xs font-semibold transition cursor-pointer shadow-xs"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>
                  {submitting
                    ? "Đang quét & đồng bộ..."
                    : "Kết nối & Quét web ngay"}
                </span>
              </button>
            </div>

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}
            {successMsg && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 font-medium">
                {successMsg}
              </div>
            )}
          </form>

          {/* Connected Websites List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500">
                Trang web đang kết nối với{" "}
                {activeProject?.shortName || selectedProjectId} ({websites.length}
                )
              </h4>
            </div>

            {loading ? (
              <div className="text-xs text-stone-500 py-6 text-center flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-amber-700" />
                Đang tải danh sách website...
              </div>
            ) : loadFailed && websites.length === 0 ? (
              <div className="rounded-2xl border border-amber-300/70 bg-[#FAF8F5] px-4 py-5 text-center text-xs text-stone-600 space-y-2">
                <div>Tạm chưa tải được danh sách website (máy chủ đang bận).</div>
                <button
                  type="button"
                  onClick={() => void loadWebsites(selectedProjectId, 0)}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Tải lại
                </button>
              </div>
            ) : websites.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DDD6CC] bg-[#FAF8F5] px-4 py-7 text-center text-xs text-stone-500 leading-relaxed">
                Dự án <strong>{activeProject?.shortName}</strong> chưa kết nối
                trang web nào.
                <br />
                Anh dán link trang web của anh (ví dụ web cho thuê xe điện) ở
                khung trên rồi bấm <strong>Kết nối & Quét web ngay</strong> nhé!
              </div>
            ) : (
              websites.map((site) => {
                const audit = site.lastAudit;
                const isExpanded = expandedId === site.id;
                const isScanning = scanningId === site.id;

                return (
                  <div
                    key={site.id}
                    className="rounded-2xl border border-[#E7E2DA] bg-white p-4 space-y-3 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {roleBadge(site.role)}
                          <span className="text-sm font-bold text-stone-900 truncate">
                            {site.name}
                          </span>
                          {site.lastScannedAt && (
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${scoreBadgeClass(
                                site.lastScore
                              )}`}
                            >
                              SEO & Vận hành: {site.lastScore}/100
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap text-[11px] text-stone-500">
                          <a
                            href={site.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-amber-800 hover:underline truncate max-w-[320px]"
                          >
                            <span>{site.url}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                          {site.lastStatus > 0 && (
                            <span>
                              · HTTP {site.lastStatus} · {site.lastResponseMs}ms
                            </span>
                          )}
                          {audit && audit.subpages.length > 0 && (
                            <span>· Đã quét +{audit.subpages.length} trang con</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={isScanning}
                          onClick={() => void handleRescan(site)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5] hover:bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-stone-700 cursor-pointer"
                          title="Quét lại nội dung, tốc độ, SEO & đồng bộ Brain"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              isScanning ? "animate-spin text-amber-700" : ""
                            }`}
                          />
                          <span>{isScanning ? "Đang quét..." : "Quét lại"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(site)}
                          className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          title="Gỡ kết nối trang web này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Quick Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFECE6]">
                      <div className="flex items-center gap-2 flex-wrap">
                        {site.brainRelPath && onOpenVaultFile && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenVaultFile(site.brainRelPath);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#F5F1EB] hover:bg-amber-100/80 border border-[#E7E2DA] px-2.5 py-1 text-[11px] font-medium text-stone-700 cursor-pointer"
                          >
                            <FileText className="w-3 h-3 text-amber-700" />
                            <span>Xem file Brain (.md)</span>
                          </button>
                        )}

                        {audit && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : site.id)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] hover:bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-600 cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                            <span>
                              {isExpanded
                                ? "Ẩn chi tiết quét"
                                : `Xem kiểm tra SEO (${audit.issues.length} điểm cần sửa)`}
                            </span>
                          </button>
                        )}
                      </div>

                      {onAskAiAboutWebsite && (
                        <button
                          type="button"
                          onClick={() => {
                            const prompt =
                              site.role === "competitor"
                                ? `Phân tích sâu website đối thủ ${site.name} (${site.url}) đã đồng bộ vào Brain dự án: họ đang mạnh điểm nào về giá, SEO, trải nghiệm cho Doanh nghiệp và mình nên làm gì để thắng họ?`
                                : `Phân tích chi tiết website ${site.name} (${site.url}) vừa kết nối vào Brain dự án: chấm điểm SEO, tốc độ, nội dung dịch vụ và đề xuất 5 việc sửa ngay để tăng tỷ lệ khách Doanh nghiệp nhắn đặt dịch vụ.`;
                            onAskAiAboutWebsite(site.projectId, prompt);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                        >
                          <MessageSquare className="w-3 h-3" />
                          <span>Nhờ AI phân tích web này</span>
                        </button>
                      )}
                    </div>

                    {/* Expanded SEO & Ops Audit Report */}
                    {isExpanded && audit && (
                      <div className="rounded-xl bg-[#FAF8F5] border border-[#E7E2DA] p-3.5 space-y-3 text-xs">
                        {audit.error ? (
                          <div className="text-red-700">{audit.error}</div>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                              <div className="rounded-lg bg-white border border-[#E7E2DA] p-2">
                                <div className="text-stone-500">Title SEO</div>
                                <div className="font-semibold text-stone-900 mt-0.5">
                                  {audit.titleLen > 0
                                    ? `${audit.titleLen} ký tự`
                                    : "Thiếu"}
                                </div>
                              </div>
                              <div className="rounded-lg bg-white border border-[#E7E2DA] p-2">
                                <div className="text-stone-500">Meta Desc</div>
                                <div className="font-semibold text-stone-900 mt-0.5">
                                  {audit.metaDescLen > 0
                                    ? `${audit.metaDescLen} ký tự`
                                    : "Thiếu"}
                                </div>
                              </div>
                              <div className="rounded-lg bg-white border border-[#E7E2DA] p-2">
                                <div className="text-stone-500">Ảnh thiếu Alt</div>
                                <div className="font-semibold text-stone-900 mt-0.5">
                                  {audit.missingAltImages}/{audit.totalImages}
                                </div>
                              </div>
                              <div className="rounded-lg bg-white border border-[#E7E2DA] p-2">
                                <div className="text-stone-500">
                                  WhatsApp / EN
                                </div>
                                <div className="font-semibold text-stone-900 mt-0.5">
                                  {audit.hasWhatsAppOrTelegram ? "Có WA" : "Chưa WA"}{" "}
                                  · {audit.hasEnglishOption ? "Có EN" : "Chưa EN"}
                                </div>
                              </div>
                            </div>

                            {audit.strengths.length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Điểm đang làm tốt</span>
                                </div>
                                <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-stone-700">
                                  {audit.strengths.map((s, i) => (
                                    <li key={i}>{s}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {audit.issues.length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Nên tối ưu sớm</span>
                                </div>
                                <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-stone-700">
                                  {audit.issues.map((iss, i) => (
                                    <li key={i}>{iss}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
