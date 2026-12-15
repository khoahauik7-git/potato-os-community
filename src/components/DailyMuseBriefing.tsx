"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Newspaper,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ExternalLink,
  MessageSquare,
  BookmarkPlus,
  X,
  Globe,
  Sparkles,
  Settings2,
  Loader2,
  AlertCircle,
  Zap,
  Lightbulb,
  Link2,
  Trash2,
  Brain,
  Plus,
} from "lucide-react";
import type { BriefingArticle, DailyBriefingRecord } from "@/lib/briefing";
import type { ProjectRefLinkRecord } from "@/lib/ref-links";

export default function DailyMuseBriefing({
  projectId,
  projectLabel,
  isMultiPane,
  chatSyncTick = 0,
  websitesVersion = 0,
  connectedWebsitesCount = 0,
  onOpenWebsites,
  onOpenBrainFile,
  starterPrompts,
  onAskInChat,
  onSaveToVault,
  onOpenSettings,
}: {
  projectId: string;
  projectLabel: string;
  isMultiPane: boolean;
  chatSyncTick?: number;
  websitesVersion?: number;
  connectedWebsitesCount?: number;
  onOpenWebsites?: () => void;
  onOpenBrainFile?: (relPath: string) => void;
  starterPrompts: string[];
  onAskInChat: (prompt: string) => void;
  onSaveToVault: (markdownContent: string) => void;
  onOpenSettings?: () => void;
}) {
  const [viewMode, setViewMode] = useState<"briefing" | "prompts">("briefing");
  const [loading, setLoading] = useState(true);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [museConnected, setMuseConnected] = useState<boolean | null>(null);
  const [museMessage, setMuseMessage] = useState("");
  const [briefing, setBriefing] = useState<DailyBriefingRecord | null>(null);
  const [keywords, setKeywords] = useState("");
  const [sourcesText, setSourcesText] = useState("");
  const [refLinks, setRefLinks] = useState<ProjectRefLinkRecord[]>([]);
  const [brainRelPath, setBrainRelPath] = useState<string | null>(null);
  const [showRefModal, setShowRefModal] = useState(false);
  const [refUrlsInput, setRefUrlsInput] = useState("");
  const [refNoteInput, setRefNoteInput] = useState("");
  const [refSaving, setRefSaving] = useState(false);
  const [refErr, setRefErr] = useState("");
  const [error, setError] = useState("");

  // Smooth carousel state
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [readerArticle, setReaderArticle] = useState<BriefingArticle | null>(
    null
  );
  const [mounted, setMounted] = useState(false);
  const autoTriggeredKeysRef = useRef<Set<string>>(new Set());
  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;

  useEffect(() => {
    setMounted(true);
  }, []);

  // Close Article Reader or Reference Links modal cleanly on Escape key
  useEffect(() => {
    if (!readerArticle && !showRefModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setReaderArticle(null);
        setShowRefModal(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readerArticle, showRefModal]);

  async function runAutoBriefing(
    targetProjectId: string,
    opts?: {
      customKeywords?: string;
      customSources?: string[];
      forceRefresh?: boolean;
    }
  ) {
    setGenerating(true);
    setError("");
    try {
      const res = await fetch("/api/briefing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: targetProjectId,
          keywords: opts?.customKeywords,
          sources: opts?.customSources,
          forceRefresh: opts?.forceRefresh,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        museConnected?: boolean;
        briefing?: DailyBriefingRecord;
        error?: string;
      };
      if (activeProjectIdRef.current !== targetProjectId) return;
      if (!res.ok) {
        if (data.museConnected === false) {
          setMuseConnected(false);
          setMuseMessage("Hiện chưa kết nối Muse");
        }
        setError(data.error || "Không tải được bản tin Muse.");
        return;
      }
      if (data.briefing) {
        setBriefing(data.briefing);
        setActiveIdx(0);
        setShowConfig(false);
      }
    } catch {
      if (activeProjectIdRef.current === targetProjectId) {
        setError("Lỗi kết nối khi Muse tự biên tập bản tin.");
      }
    } finally {
      if (activeProjectIdRef.current === targetProjectId) {
        setGenerating(false);
      }
    }
  }

  async function loadBriefing(attempt = 0, silent = false) {
    const targetProjectId = projectId;
    if (attempt === 0 && !silent) {
      setLoading(true);
      setError("");
      setFetchFailed(false);
    }
    try {
      const res = await fetch(
        `/api/briefing?projectId=${encodeURIComponent(targetProjectId)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          today?: string;
          museConnected: boolean;
          museMessage: string;
          keywords: string;
          sources: string[];
          refLinks?: ProjectRefLinkRecord[];
          brainRelPath?: string | null;
          briefing: DailyBriefingRecord | null;
          latestChatAt?: string | null;
          staleByChat?: boolean;
        };
        if (activeProjectIdRef.current !== targetProjectId) return;
        setMuseConnected(Boolean(data.museConnected));
        setMuseMessage(data.museMessage || "");
        setKeywords(data.keywords || "");
        setSourcesText((data.sources || []).join("\n"));
        setRefLinks(data.refLinks || []);
        setBrainRelPath(data.brainRelPath || null);
        setBriefing(data.briefing || null);
        if (!silent) setActiveIdx(0);
        setFetchFailed(false);
        setLoading(false);

        // AUTO-RUN:
        // 1) If Muse is connected and today's briefing hasn't been generated yet -> auto-generate
        // 2) If Founder chatted new instructions AFTER the briefing was generated (staleByChat) -> auto-realign to chat!
        const hasTodayItems = Boolean(data.briefing?.items?.length);
        const syncKey = `${targetProjectId}:${data.today || "today"}:${
          data.latestChatAt || "nochat"
        }`;
        if (
          data.museConnected &&
          (!hasTodayItems || data.staleByChat) &&
          !autoTriggeredKeysRef.current.has(syncKey)
        ) {
          autoTriggeredKeysRef.current.add(syncKey);
          void runAutoBriefing(targetProjectId, {
            forceRefresh: Boolean(data.staleByChat),
          });
        }
        return;
      }
      if (attempt < 2) {
        setTimeout(() => void loadBriefing(attempt + 1, silent), 1500);
        return;
      }
      if (activeProjectIdRef.current === targetProjectId) setFetchFailed(true);
    } catch {
      if (attempt < 2) {
        setTimeout(() => void loadBriefing(attempt + 1, silent), 1500);
        return;
      }
      if (activeProjectIdRef.current === targetProjectId) setFetchFailed(true);
    }
    if (activeProjectIdRef.current === targetProjectId) setLoading(false);
  }

  useEffect(() => {
    setGenerating(false);
    void loadBriefing(0);
    // Periodically check every 15 minutes so a new morning auto-triggers fresh daily briefing with 0 clicks
    const rolloverTimer = setInterval(() => {
      void loadBriefing(0, true);
    }, 15 * 60_000);
    return () => clearInterval(rolloverTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // Auto-sync briefing right after Founder sends new messages OR connects/rescans a website
  useEffect(() => {
    if (chatSyncTick > 0 || websitesVersion > 0) {
      void loadBriefing(0, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatSyncTick, websitesVersion]);

  const items = briefing?.items || [];

  // Smooth auto-advance every 7.5s, auto-pauses when hovering or reading an article
  useEffect(() => {
    if (
      viewMode !== "briefing" ||
      items.length <= 1 ||
      paused ||
      Boolean(readerArticle) ||
      showConfig
    ) {
      return;
    }
    const timer = setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % items.length);
    }, 7500);
    return () => clearInterval(timer);
  }, [viewMode, items.length, paused, readerArticle, showConfig]);

  function parseSourcesInput(): string[] {
    return sourcesText
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async function handleSaveSourcesAndRefresh() {
    if (generating) return;
    setShowConfig(false);
    await runAutoBriefing(projectId, {
      customKeywords: keywords.trim(),
      customSources: parseSourcesInput(),
      forceRefresh: true,
    });
  }

  async function handleSaveConfigOnly() {
    await fetch("/api/briefing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId,
        keywords: keywords.trim(),
        sources: parseSourcesInput(),
        saveConfigOnly: true,
      }),
    });
    setShowConfig(false);
  }

  async function handleAddRefLinks(e: React.FormEvent) {
    e.preventDefault();
    const urls = refUrlsInput
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (urls.length === 0 || refSaving) return;
    setRefSaving(true);
    setRefErr("");
    try {
      const res = await fetch("/api/briefing/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          urls,
          note: refNoteInput.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        links?: ProjectRefLinkRecord[];
        error?: string;
      };
      if (!res.ok) {
        setRefErr(data.error || "Không thể thêm đường dẫn tham khảo.");
        return;
      }
      setRefLinks(data.links || []);
      setRefUrlsInput("");
      setRefNoteInput("");
      setShowRefModal(false);
      // Immediately send Muse out to scout the newly added Facebook groups / news links!
      if (museConnected) {
        void runAutoBriefing(projectId, { forceRefresh: true });
      }
    } catch {
      setRefErr("Lỗi kết nối máy chủ.");
    } finally {
      setRefSaving(false);
    }
  }

  async function handleDeleteRefLink(id: string) {
    const res = await fetch(
      `/api/briefing/links?id=${encodeURIComponent(id)}&projectId=${encodeURIComponent(projectId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      const data = (await res.json()) as { links?: ProjectRefLinkRecord[] };
      setRefLinks(data.links || []);
    }
  }

  function prevSlide(e?: React.MouseEvent) {
    e?.stopPropagation();
    if (items.length === 0) return;
    setActiveIdx((prev) => (prev - 1 + items.length) % items.length);
  }

  function nextSlide(e?: React.MouseEvent) {
    e?.stopPropagation();
    if (items.length === 0) return;
    setActiveIdx((prev) => (prev + 1) % items.length);
  }

  const currentArticle = items[activeIdx] || null;
  const connectedCount = connectedWebsitesCount + parseSourcesInput().length;

  return (
    <div className="mt-4 space-y-2.5">
      {/* Top Switcher Bar: Bản tin Muse hằng ngày | Gợi ý nhanh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-xl bg-black/10 dark:bg-white/10 p-0.5 backdrop-blur-xs">
          <button
            type="button"
            onClick={() => setViewMode("briefing")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
              viewMode === "briefing"
                ? "bg-amber-700 text-white shadow-2xs"
                : "pane-muted-text text-stone-600 hover:text-stone-900"
            }`}
          >
            <Newspaper className="w-3.5 h-3.5" />
            <span>Bản tin Muse hôm nay</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("prompts")}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
              viewMode === "prompts"
                ? "bg-amber-700 text-white shadow-2xs"
                : "pane-muted-text text-stone-600 hover:text-stone-900"
            }`}
          >
            <Zap className="w-3 h-3" />
            <span>Gợi ý nhanh</span>
          </button>
        </div>

        {viewMode === "briefing" && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {generating && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 border border-amber-500/30 px-2 py-1 text-[10px] font-medium text-amber-500">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Muse đang nằm vùng & cập nhật...</span>
              </span>
            )}
            {projectId !== "free" && (
              <button
                type="button"
                onClick={() => {
                  setRefErr("");
                  setShowRefModal(true);
                }}
                className="pane-starter-card inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] bg-white/90 hover:bg-amber-50 px-2 py-1 text-[10px] font-medium text-stone-700 transition cursor-pointer"
                title="Gắn link Nhóm Facebook, Trang FB hoặc Báo để Muse nằm vùng săn tin mỗi ngày cho dự án này"
              >
                <Link2 className="w-3 h-3 text-amber-600" />
                <span>
                  Link tham khảo
                  {refLinks.length > 0 ? ` (${refLinks.length})` : ""}
                </span>
              </button>
            )}
            {museConnected && onOpenWebsites && (
              <button
                type="button"
                onClick={onOpenWebsites}
                className="pane-starter-card inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] bg-white/90 hover:bg-amber-50 px-2 py-1 text-[10px] font-medium text-stone-700 transition cursor-pointer"
                title="Kết nối website kinh doanh / web đối thủ & quét SEO cho dự án này"
              >
                <Settings2 className="w-3 h-3 text-sky-600" />
                <span>
                  Web dự án{connectedCount > 0 ? ` (${connectedCount})` : ""}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Mode B: Starter Prompts fallback */}
      {viewMode === "prompts" ? (
        <div className="grid grid-cols-1 gap-2">
          {starterPrompts.slice(0, isMultiPane ? 2 : 3).map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onAskInChat(prompt)}
              className={`pane-starter-card text-left rounded-xl bg-white/95 hover:bg-amber-50/80 border border-[#E7E2DA] transition cursor-pointer ${
                isMultiPane
                  ? "px-3 py-2 text-xs text-stone-800"
                  : "px-4 py-3 text-sm text-stone-800"
              }`}
            >
              {prompt}
            </button>
          ))}
        </div>
      ) : (
        /* Mode A: Daily Muse Briefing */
        <div className="space-y-2.5">
          {/* Optional Source Websites & Keywords Config Panel */}
          {showConfig && museConnected && (
            <div className="pane-starter-card rounded-2xl border border-amber-300/80 bg-white/95 backdrop-blur-sm p-3.5 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-stone-900 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-amber-700" />
                  <span>
                    Trang web kết nối (SEO · Vận hành · Đối thủ) & Từ khóa —{" "}
                    {projectLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConfig(false)}
                  className="text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-semibold text-stone-600">
                  Từ khóa chủ đề để Muse săn tin:
                </label>
                <input
                  type="text"
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  placeholder="VD: xe máy điện, thuê xe Việt Nam, Doanh nghiệp..."
                  className="w-full rounded-lg border border-[#DDD6CC] px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-700"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-semibold text-stone-600">
                  Trang web của anh / web đối thủ / link RSS (mỗi dòng 1 link —
                  hệ thống tự quét SEO, tốc độ, nội dung & đối thủ):
                </label>
                <textarea
                  rows={3}
                  value={sourcesText}
                  onChange={(e) => setSourcesText(e.target.value)}
                  placeholder={
                    "https://trang-web-cua-anh.com\nhttps://web-doi-thu.com\nvnexpress.net"
                  }
                  className="w-full rounded-lg border border-[#DDD6CC] px-2.5 py-1.5 font-mono text-[11px] focus:outline-none focus:border-amber-700 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleSaveConfigOnly}
                  className="rounded-lg border border-[#DDD6CC] px-3 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
                >
                  Chỉ lưu nguồn
                </button>
                <button
                  type="button"
                  disabled={generating}
                  onClick={handleSaveSourcesAndRefresh}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  Lưu & áp dụng
                </button>
              </div>
            </div>
          )}

          {/* State 1: Loading (exact same fixed height as article card -> zero layout jump!) */}
          {loading ? (
            <div
              className={`pane-starter-card w-full rounded-2xl border border-[#E7E2DA] bg-white/85 backdrop-blur-sm p-4 text-xs text-stone-500 flex items-center gap-2 ${
                isMultiPane ? "h-[146px]" : "h-[154px]"
              }`}
            >
              <Loader2 className="w-4 h-4 animate-spin text-amber-700" />
              Đang kiểm tra trạng thái Muse & bản tin hôm nay...
            </div>
          ) : fetchFailed && museConnected === null ? (
            <div
              className={`pane-starter-card w-full rounded-2xl border border-[#E7E2DA] bg-white/90 backdrop-blur-sm p-4 flex items-center justify-between gap-3 ${
                isMultiPane ? "h-[146px]" : "h-[154px]"
              }`}
            >
              <span className="text-xs text-stone-600">
                Tạm mất kết nối khi tải bản tin Muse.
              </span>
              <button
                type="button"
                onClick={() => void loadBriefing(0)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-2.5 py-1 text-xs font-semibold cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Tải lại
              </button>
            </div>
          ) : museConnected === false ? (
            /* State 2: STRICT REQUIREMENT — Muse NOT connected */
            <div
              className={`pane-starter-card w-full rounded-2xl border border-amber-300/70 bg-white/90 backdrop-blur-sm p-4 flex flex-wrap items-center justify-between gap-3 ${
                isMultiPane ? "h-[146px]" : "h-[154px]"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-stone-900">
                    Hiện chưa kết nối Muse
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5">
                    Bản tin hằng ngày (quét web · SEO · đối thủ · thị trường)
                    cần đăng nhập ít nhất 1 tài khoản Meta Muse trong Cài đặt.
                  </div>
                </div>
              </div>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded-xl bg-amber-700 hover:bg-amber-800 text-white px-3 py-1.5 text-xs font-semibold transition cursor-pointer shrink-0"
                >
                  Kết nối Muse ngay →
                </button>
              )}
            </div>
          ) : items.length === 0 ? (
            /* State 3: Muse IS connected -> auto-running today's briefing in background (same fixed height!) */
            <div
              className={`pane-starter-card w-full rounded-2xl border border-[#E7E2DA] bg-white/90 backdrop-blur-sm p-4 flex flex-col justify-center gap-2 overflow-hidden ${
                isMultiPane ? "h-[146px]" : "h-[154px]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-stone-900">
                  {generating ? (
                    <Loader2 className="w-4 h-4 animate-spin text-amber-600 shrink-0" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>
                    {generating
                      ? `Muse đang tự quét web, SEO & biên tập bản tin hôm nay cho ${projectLabel}...`
                      : `Bản tin Muse hôm nay — ${projectLabel}`}
                  </span>
                </div>
                {error && !generating && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAutoBriefing(projectId, { forceRefresh: true })
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Thử lại
                  </button>
                )}
              </div>

              <p className="text-[11px] text-stone-500 leading-relaxed">
                {museMessage || "Muse sẵn sàng"} · Tự động đọc{" "}
                <strong>Brain (.md) của dự án {projectLabel}</strong>, quét web
                kết nối & tin thị trường rồi đồng bộ ngược vào Brain (khoảng
                15–30 giây lần đầu trong ngày).
              </p>

              {error && (
                <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-[11px] text-red-700">
                  {error}
                </div>
              )}
            </div>
          ) : (
            /* State 4: Smooth Auto-Sliding Briefing Carousel! */
            <div
              onMouseEnter={() => setPaused(true)}
              onMouseLeave={() => setPaused(false)}
              className="space-y-2"
            >
              {currentArticle && (
                <div
                  key={currentArticle.id}
                  onClick={() => setReaderArticle(currentArticle)}
                  className={`pane-starter-card group relative w-full rounded-2xl border border-[#E7E2DA] bg-white/92 backdrop-blur-md shadow-xs hover:border-amber-500 hover:shadow-md transition-colors duration-200 cursor-pointer flex flex-col justify-between overflow-hidden ${
                    isMultiPane ? "h-[146px] p-3.5" : "h-[154px] p-4"
                  }`}
                >
                  {/* Top metadata row */}
                  <div className="flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 text-[10px] font-bold shrink-0">
                        {currentArticle.tag}
                      </span>
                      <span className="text-[10px] text-stone-500 truncate">
                        {currentArticle.sourceName} ·{" "}
                        {currentArticle.publishedAt}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-mono text-stone-400 mr-1">
                        {activeIdx + 1}/{items.length}
                      </span>
                      <button
                        type="button"
                        onClick={prevSlide}
                        className="briefing-nav-btn p-1 rounded-lg border border-[#E7E2DA] bg-white/80 hover:bg-amber-50 text-stone-700 transition cursor-pointer"
                        title="Tin trước"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={nextSlide}
                        className="briefing-nav-btn p-1 rounded-lg border border-[#E7E2DA] bg-white/80 hover:bg-amber-50 text-stone-700 transition cursor-pointer"
                        title="Tin tiếp theo"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Fixed-slot Title & Teaser (zero height jump between slides) */}
                  <div className="flex-1 min-h-0 flex flex-col justify-center overflow-hidden my-1">
                    <h4
                      className={`font-semibold text-stone-900 group-hover:text-amber-700 transition leading-snug line-clamp-1 ${
                        isMultiPane ? "text-xs" : "text-sm"
                      }`}
                    >
                      {currentArticle.title}
                    </h4>
                    <p
                      className={`text-stone-600 mt-1 leading-relaxed line-clamp-2 ${
                        isMultiPane ? "text-[11px]" : "text-xs"
                      }`}
                    >
                      {currentArticle.teaser}
                    </p>
                  </div>

                  {/* Actionable Insight preview (pinned to bottom edge) */}
                  <div className="pt-2 border-t border-[#EFECE6] flex items-center justify-between gap-2 text-[11px] shrink-0">
                    <span className="briefing-insight-text flex items-center gap-1.5 text-amber-800 min-w-0">
                      <Lightbulb className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                      <span className="truncate font-medium">
                        {currentArticle.projectInsight ||
                          "Bấm để xem phân tích chi tiết & tư vấn áp dụng cho dự án"}
                      </span>
                    </span>
                    <span className="briefing-insight-text text-[10px] font-semibold text-amber-700 shrink-0 group-hover:translate-x-0.5 transition-transform">
                      Đọc chi tiết →
                    </span>
                  </div>
                </div>
              )}

              {/* Smooth Dot Indicators + Brain Sync Pill */}
              {items.length > 0 && (
                <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
                  <div className="flex items-center gap-2">
                    {items.length > 1 && (
                      <div className="flex items-center gap-1.5">
                        {items.map((art, i) => (
                          <button
                            key={art.id}
                            type="button"
                            onClick={() => setActiveIdx(i)}
                            className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                              i === activeIdx
                                ? "w-6 bg-amber-600"
                                : "w-1.5 bg-stone-400/50 hover:bg-amber-500/70"
                            }`}
                            title={art.title}
                          />
                        ))}
                      </div>
                    )}
                    {brainRelPath && onOpenBrainFile && (
                      <button
                        type="button"
                        onClick={() => onOpenBrainFile(brainRelPath)}
                        className="inline-flex items-center gap-1 text-[10px] text-emerald-500 hover:text-emerald-400 font-medium cursor-pointer"
                        title={`Mở file bản tin đã lưu trong Brain dự án (${brainRelPath})`}
                      >
                        <Brain className="w-3 h-3" />
                        <span>Đã lưu Brain (.md)</span>
                      </button>
                    )}
                  </div>
                  <span className="text-[10px] text-stone-400">
                    {refLinks.length > 0
                      ? `Nằm vùng ${refLinks.length} link/ngày · `
                      : ""}
                    {paused ? "Đã tạm dừng" : "Tự chuyển mượt · Di chuột để dừng"}
                  </span>
                </div>
              )}

              {error && (
                <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] text-red-700">
                  {error}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Reference Links Modal (Portaled to document.body so it NEVER clips inside split panes!) */}
      {mounted &&
        showRefModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => setShowRefModal(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[88vh] rounded-2xl bg-white text-stone-900 border border-[#E7E2DA] shadow-2xl overflow-hidden flex flex-col"
            >
            <div className="px-5 py-4 bg-[#FAF8F5] border-b border-[#E7E2DA] flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-700 text-white flex items-center justify-center shrink-0">
                  <Link2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-stone-900">
                    Đường dẫn tham khảo cho Muse nằm vùng — {projectLabel}
                  </h3>
                  <p className="text-[11px] text-stone-600 mt-0.5 leading-relaxed">
                    Dán link <strong>Nhóm Facebook</strong>, Trang FB, diễn đàn
                    hoặc <strong>trang báo</strong>. Mỗi ngày Muse sẽ tự động
                    nằm vùng săn nhu cầu khách & tin mới từ các link này, rồi{" "}
                    <strong>lưu thẳng vào Brain (.md) của dự án {projectLabel}</strong>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRefModal(false)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-800 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              <form
                onSubmit={handleAddRefLinks}
                className="rounded-2xl border border-amber-300/80 bg-[#FAF8F5] p-3.5 space-y-2.5"
              >
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-stone-700">
                    Dán đường dẫn Nhóm Facebook / Link báo (mỗi dòng 1 link):
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={refUrlsInput}
                    onChange={(e) => setRefUrlsInput(e.target.value)}
                    placeholder={
                      "https://www.facebook.com/groups/danangdigitalnomads\nhttps://www.facebook.com/groups/expatsindanang\nhttps://vnexpress.net/kinh-doanh"
                    }
                    className="w-full rounded-xl border border-[#DDD6CC] bg-white px-3 py-2 font-mono text-[11px] text-stone-900 focus:outline-none focus:border-amber-700 resize-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-stone-700">
                    Dặn Muse cần săn thông tin gì ở các link này (tùy chọn):
                  </label>
                  <input
                    type="text"
                    value={refNoteInput}
                    onChange={(e) => setRefNoteInput(e.target.value)}
                    placeholder="VD: Xem khách Doanh nghiệp hỏi thuê xe điện ở đâu, mức giá & hay phàn nàn điểm gì"
                    className="w-full rounded-xl border border-[#DDD6CC] bg-white px-3 py-2 text-xs text-stone-900 focus:outline-none focus:border-amber-700"
                  />
                </div>

                {refErr && (
                  <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] text-red-700">
                    {refErr}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] text-stone-500">
                    Tự động lưu nhật ký vào{" "}
                    <code className="text-amber-800">
                      {projectId}/public/nhat-ky-tin-muse/
                    </code>
                  </span>
                  <button
                    type="submit"
                    disabled={refSaving || !refUrlsInput.trim()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-55 text-white px-3.5 py-2 text-xs font-semibold transition cursor-pointer"
                  >
                    {refSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    <span>Lưu & Cho Muse nằm vùng ngay</span>
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Đang nằm vùng hằng ngày cho {projectLabel} ({refLinks.length})
                </div>

                {refLinks.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#DDD6CC] bg-[#FAF8F5] px-4 py-6 text-center text-xs text-stone-500">
                    Chưa có link tham khảo nào cho dự án{" "}
                    <strong>{projectLabel}</strong>.
                    <br />
                    Anh dán link nhóm Facebook hoặc trang báo ở trên để Muse đi
                    nằm vùng hằng ngày nhé!
                  </div>
                ) : (
                  refLinks.map((lnk) => (
                    <div
                      key={lnk.id}
                      className="rounded-xl border border-[#E7E2DA] bg-white px-3.5 py-2.5 flex items-start justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              lnk.kind === "facebook"
                                ? "bg-blue-100 text-blue-900"
                                : lnk.kind === "forum"
                                ? "bg-purple-100 text-purple-900"
                                : "bg-amber-100 text-amber-950"
                            }`}
                          >
                            {lnk.kind === "facebook"
                              ? "📘 Nhóm / Trang FB"
                              : lnk.kind === "forum"
                              ? "💬 Diễn đàn"
                              : lnk.kind === "rss"
                              ? "📡 RSS"
                              : "📰 Báo / Blog"}
                          </span>
                          <span className="text-xs font-semibold text-stone-900 truncate">
                            {lnk.label}
                          </span>
                        </div>
                        <a
                          href={lnk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-amber-800 hover:underline break-all"
                        >
                          <span>{lnk.url}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                        {lnk.note && (
                          <div className="text-[11px] text-stone-600">
                            Ghi chú: {lnk.note}
                          </div>
                        )}
                        {lnk.lastScoutedAt && (
                          <div className="text-[10px] text-emerald-700 font-medium">
                            ✓ Đã nằm vùng gần nhất:{" "}
                            {new Date(lnk.lastScoutedAt).toLocaleString("vi-VN")}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRefLink(lnk.id)}
                        className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                        title="Xóa đường dẫn tham khảo này"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 3-in-1 Article Reader Modal (Portaled to document.body for clean full-screen reading!) */}
      {mounted &&
        readerArticle &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => setReaderArticle(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-2xl bg-white text-stone-900 border border-[#E7E2DA] shadow-2xl overflow-hidden max-h-[88vh] flex flex-col"
            >
              <div className="px-6 py-4 bg-[#FAF8F5] border-b border-[#E7E2DA] flex items-start justify-between gap-3 shrink-0">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 text-[10px] font-bold">
                      {readerArticle.tag}
                    </span>
                    <span className="text-[11px] text-stone-500">
                      {readerArticle.sourceName} · {readerArticle.publishedAt}
                    </span>
                    {briefing?.museAccountName && (
                      <span className="text-[10px] text-rose-700 font-medium">
                        Biên tập bởi {briefing.museAccountName}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-stone-900 leading-snug">
                    {readerArticle.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setReaderArticle(null)}
                  className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 cursor-pointer shrink-0"
                  title="Đóng (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 py-5 overflow-y-auto space-y-4 flex-1 min-h-0">
                <div className="text-sm text-stone-800 leading-7 whitespace-pre-wrap">
                  {readerArticle.detailBody}
                </div>

                {readerArticle.projectInsight && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                      <Lightbulb className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        Tư vấn & Góc nhìn áp dụng cho {projectLabel}
                      </span>
                    </div>
                    <div className="text-xs text-amber-950/90 leading-relaxed whitespace-pre-wrap">
                      {readerArticle.projectInsight}
                    </div>
                  </div>
                )}
              </div>

              {/* 3-in-1 Action Footer */}
              <div className="px-6 py-3.5 bg-[#FAF8F5] border-t border-[#E7E2DA] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div>
                  {readerArticle.sourceUrl && (
                    <a
                      href={readerArticle.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#DDD6CC] bg-white hover:bg-stone-50 px-3 py-2 text-xs font-medium text-stone-800 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-amber-700" />
                      Mở bài / trang gốc
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const md = `# ${readerArticle.title}\n\n> Nguồn: ${readerArticle.sourceName} (${readerArticle.publishedAt})${
                        readerArticle.sourceUrl
                          ? ` · ${readerArticle.sourceUrl}`
                          : ""
                      }\n\n## Tóm lược & Phân tích\n${
                        readerArticle.detailBody
                      }\n\n## Tư vấn áp dụng cho ${projectLabel}\n${
                        readerArticle.projectInsight
                      }\n`;
                      setReaderArticle(null);
                      onSaveToVault(md);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 px-3 py-2 text-xs font-medium transition cursor-pointer"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    Lưu vào .md
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const ask = `Phân tích sâu hơn bản tin sau và đề xuất kế hoạch hành động cụ thể cho dự án ${projectLabel}:\n\n- Tiêu đề: ${readerArticle.title}\n- Tóm tắt: ${readerArticle.detailBody}\n- Góc nhìn ban đầu: ${readerArticle.projectInsight}`;
                      setReaderArticle(null);
                      onAskInChat(ask);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white px-3.5 py-2 text-xs font-semibold transition cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Bàn sâu với AI ở màn này
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
