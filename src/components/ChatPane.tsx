"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Send,
  FileText,
  BookmarkPlus,
  Sparkles,
  Plus,
  Brain,
  Link2,
  FolderPlus,
  Palette,
  Search,
  ChevronUp,
  ChevronDown,
  X,
  Globe,
  Image as ImageIcon,
  Download,
  Maximize2,
  Loader2,
  Paperclip,
  Film,
  FileSpreadsheet,
  Music,
  Layers,
  UploadCloud,
} from "lucide-react";
import { ASSISTANTS } from "@/lib/constants";
import type { PickerProviderTab } from "@/lib/ai";
import type { QuotaPayload } from "@/lib/quota";
import type { DynamicAssistantDef, ProjectRecord } from "@/lib/projects";
import type { ProjectWebsiteRecord } from "@/lib/websites";
import type { ChatAttachmentMeta } from "@/lib/attachments";
import { resolveImageGenerationIntent } from "@/lib/image-intent";
import {
  DEFAULT_PANE_APPEARANCE,
  getPanePreset,
  resolveWallpaperRender,
  type PaneAppearance,
} from "@/lib/theme";
import ModelPicker, { type SelectedModelState } from "./ModelPicker";
import { ChatQuotaPill } from "./QuotaPill";
import PaneThemePopover from "./PaneThemePopover";
import DailyMuseBriefing from "./DailyMuseBriefing";
import AttachmentChunksModal from "./AttachmentChunksModal";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface Citation {
  relPath: string;
  title: string;
  sectionLabel: string;
  visibility: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  model_id?: string | null;
  citations?: Citation[];
  attachments?: ChatAttachmentMeta[];
  working_memory_used?: number;
  cost_usd?: number;
  created_at?: string;
}

export interface PaneState {
  paneId: string;
  conversationId: string | null;
  assistantId: string;
  modelId: string;
  reasoningEffort?: string;
  messages: ChatMessage[];
  pendingAttachments?: ChatAttachmentMeta[];
  input: string;
  sending: boolean;
  error: string;
}

export default function ChatPane({
  paneIndex,
  isMultiPane,
  wideMode = true,
  isFocused,
  pane,
  assistants = [],
  projects = [],
  canManageProjects = false,
  paneAppearance = DEFAULT_PANE_APPEARANCE,
  projectWebsites = [],
  websitesVersion = 0,
  onOpenWebsites,
  globalAccent = "#B45309",
  globalIsDark = false,
  chatSyncTick = 0,
  onChangeAppearance,
  onOpenSettings,
  pickerTabs,
  quota,
  onFocus,
  onNewChat,
  onChangeAssistant,
  onChangeModel,
  onChangeInput,
  onAddAttachments,
  onRemoveAttachment,
  onSend,
  onOpenCitation,
  onProposeDraft,
  onRefreshQuota,
  onOpenNewProject,
  onEditProject,
}: {
  paneIndex: number;
  isMultiPane: boolean;
  wideMode?: boolean;
  isFocused: boolean;
  pane: PaneState;
  assistants?: DynamicAssistantDef[];
  projects?: ProjectRecord[];
  canManageProjects?: boolean;
  paneAppearance?: PaneAppearance;
  projectWebsites?: ProjectWebsiteRecord[];
  websitesVersion?: number;
  onOpenWebsites?: () => void;
  globalAccent?: string;
  globalIsDark?: boolean;
  chatSyncTick?: number;
  onChangeAppearance?: (next: PaneAppearance) => void;
  onOpenSettings?: () => void;
  pickerTabs: PickerProviderTab[];
  quota: QuotaPayload | null;
  onFocus: () => void;
  onNewChat: () => void;
  onChangeAssistant: (assistantId: string) => void;
  onChangeModel: (next: SelectedModelState) => void;
  onChangeInput: (val: string) => void;
  onAddAttachments?: (items: ChatAttachmentMeta[]) => void;
  onRemoveAttachment?: (attachmentId: string) => void;
  onSend: (overrideText?: string) => void;
  onOpenCitation: (relPath: string) => void;
  onProposeDraft: (content: string, focusBu: string | null) => void;
  onRefreshQuota: (force?: boolean) => void;
  onOpenNewProject?: () => void;
  onEditProject?: (proj: ProjectRecord) => void;
}) {
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [showPaneTheme, setShowPaneTheme] = useState(false);

  // Attachments: drag-and-drop, streaming upload % progress & chunk inspector modal
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [uploadingState, setUploadingState] = useState<{
    fileName: string;
    percent: number;
    phase: "uploading" | "decomposing";
  } | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [inspectingAttachment, setInspectingAttachment] =
    useState<ChatAttachmentMeta | null>(null);

  // Pinned Project + Daily Muse Briefing block stays visible at the top; optional manual fold if user wants extra room
  const [briefingCollapsed, setBriefingCollapsed] = useState(false);

  // Full-screen Lightbox for generated images inside chat
  const [lightboxImg, setLightboxImg] = useState<{
    url: string;
    alt: string;
  } | null>(null);
  const [mounted, setMounted] = useState(false);

  // Live typing / image rendering % progress & elapsed seconds while waiting for AI
  const [progressPct, setProgressPct] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const lastUserIdx = (() => {
    for (let i = pane.messages.length - 1; i >= 0; i--) {
      if (pane.messages[i].role === "user") return i;
    }
    return -1;
  })();
  const lastUserMsg =
    lastUserIdx >= 0 ? pane.messages[lastUserIdx].content : "";
  const priorMsgsForIntent =
    lastUserIdx > 0
      ? pane.messages.slice(0, lastUserIdx).map((m) => ({
          role: m.role,
          content: m.content,
        }))
      : [];
  const isRenderingImage =
    pane.sending &&
    resolveImageGenerationIntent(lastUserMsg, priorMsgsForIntent).shouldGenerate;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!lightboxImg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxImg(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxImg]);

  useEffect(() => {
    if (!pane.sending) {
      setProgressPct(0);
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setProgressPct(isRenderingImage ? 8 : 12);
    setElapsedSec(0);

    const timer = setInterval(() => {
      const sec = Math.floor((Date.now() - startedAt) / 1000);
      setElapsedSec(sec);
      setProgressPct((prev) => {
        if (isRenderingImage) {
          // Smooth asymptotic progress for 15–35s image rendering (reaches ~95%)
          if (prev < 35) return prev + 4;
          if (prev < 65) return prev + 2.5;
          if (prev < 86) return prev + 1.2;
          if (prev < 95) return prev + 0.4;
          return 95;
        }
        // Smooth asymptotic progress for text typing/thinking (reaches ~94%)
        if (prev < 50) return prev + 7;
        if (prev < 80) return prev + 3.5;
        if (prev < 94) return prev + 1;
        return 94;
      });
    }, 550);

    return () => clearInterval(timer);
  }, [pane.sending, isRenderingImage]);

  // In-chat search state (highlight + jump arrows)
  const [showChatSearch, setShowChatSearch] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const normalizeSearch = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");

  const trimmedQuery = chatSearchQuery.trim();
  const matchedMsgIds = trimmedQuery
    ? pane.messages
        .filter((m) =>
          normalizeSearch(m.content).includes(normalizeSearch(trimmedQuery))
        )
        .map((m) => m.id)
    : [];

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [trimmedQuery, pane.conversationId]);

  useEffect(() => {
    if (!showChatSearch || matchedMsgIds.length === 0) return;
    const safeIdx = Math.min(activeMatchIdx, matchedMsgIds.length - 1);
    const targetId = matchedMsgIds[safeIdx];
    const el = msgRefs.current[targetId];
    const scroller = messagesScrollRef.current;
    if (el && scroller) {
      const targetTop = Math.max(
        0,
        el.offsetTop - Math.round(scroller.clientHeight / 3)
      );
      scroller.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [activeMatchIdx, matchedMsgIds.length, showChatSearch, trimmedQuery]);

  function renderHighlightedText(text: string, isActiveMsg: boolean) {
    if (!trimmedQuery) return text;
    // Escape regex special chars and highlight direct case-insensitive matches
    const escaped = trimmedQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(${escaped})`, "gi");
    const parts = text.split(regex);
    if (parts.length === 1) return text;
    return parts.map((part, idx) =>
      idx % 2 === 1 ? (
        <mark
          key={idx}
          className={`rounded px-0.5 font-semibold ${
            isActiveMsg
              ? "bg-amber-400 text-stone-950 ring-1 ring-amber-600"
              : "bg-amber-200/90 text-stone-950"
          }`}
        >
          {part}
        </mark>
      ) : (
        part
      )
    );
  }

  function renderInlineFormatted(text: string, isActiveMsg: boolean) {
    // Parse [label](/api/chat/attachments/...), **bold**, and `code` inline while keeping search highlight intact
    const tokenRe = /(\[[^\]]+\]\(\/api\/chat\/attachments\/[^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`)/g;
    const segments = text.split(tokenRe);
    return segments.map((seg, i) => {
      const linkM = seg.match(/^\[([^\]]+)\]\((\/api\/chat\/attachments\/[^)\s]+)\)$/);
      if (linkM) {
        return (
          <a
            key={i}
            href={linkM[2]}
            download
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-2.5 py-1 text-xs font-semibold transition mx-0.5 align-middle no-underline"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{linkM[1]}</span>
          </a>
        );
      }
      if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
        return (
          <strong key={i} className="font-semibold">
            {renderHighlightedText(seg.slice(2, -2), isActiveMsg)}
          </strong>
        );
      }
      if (seg.startsWith("`") && seg.endsWith("`") && seg.length > 2) {
        return (
          <code
            key={i}
            className="rounded px-1 py-0.5 text-[0.9em] font-mono bg-black/10 dark:bg-white/10"
          >
            {renderHighlightedText(seg.slice(1, -1), isActiveMsg)}
          </code>
        );
      }
      return (
        <span key={i}>{renderHighlightedText(seg, isActiveMsg)}</span>
      );
    });
  }

  function renderMessageContent(content: string, isActiveMsg: boolean) {
    // Detect Markdown images: ![alt](/api/theme/wallpaper/...) or ![alt](https://...)
    const imgRe = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
    const blocks: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let imgIdx = 0;

    while ((match = imgRe.exec(content)) !== null) {
      if (match.index > lastIndex) {
        const textBefore = content.slice(lastIndex, match.index).trim();
        if (textBefore) {
          blocks.push(
            <div
              key={`txt-${lastIndex}`}
              className="whitespace-pre-wrap break-words"
            >
              {renderInlineFormatted(textBefore, isActiveMsg)}
            </div>
          );
        }
      }

      const alt = match[1] || "Ảnh AI tạo";
      const url = match[2];
      const thisIdx = imgIdx++;
      blocks.push(
        <div
          key={`img-${thisIdx}-${url}`}
          className="my-2.5 rounded-2xl overflow-hidden border border-black/15 dark:border-white/15 bg-black/10 shadow-sm max-w-lg"
        >
          <div
            onClick={() => setLightboxImg({ url, alt })}
            className="relative group cursor-zoom-in overflow-hidden bg-black/20"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={alt}
              className="w-full h-auto max-h-[380px] object-cover block transition-transform duration-300 group-hover:scale-[1.015]"
            />
            <div className="absolute top-2.5 right-2.5 opacity-0 group-hover:opacity-100 transition bg-black/70 text-white rounded-lg px-2 py-1 text-[10px] font-medium inline-flex items-center gap-1">
              <Maximize2 className="w-3 h-3" />
              Phóng to
            </div>
          </div>
          <div className="px-3 py-2 bg-black/[0.04] dark:bg-white/[0.04] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="truncate opacity-75 max-w-[200px]" title={alt}>
              {alt}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={url}
                download
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-2.5 py-1 text-[10px] font-semibold transition"
              >
                <Download className="w-3 h-3" />
                Tải ảnh
              </a>
              {onChangeAppearance && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChangeAppearance({
                      ...paneAppearance,
                      wallpaperPresetId: "custom",
                      customWallpaperUrl: url,
                      wallpaperOpacity: Math.max(
                        0.38,
                        paneAppearance.wallpaperOpacity || 0.45
                      ),
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-500 px-2 py-1 text-[10px] font-semibold transition cursor-pointer"
                  title="Đặt ảnh này làm hình nền cho chủ đề hiện tại"
                >
                  <ImageIcon className="w-3 h-3" />
                  Đặt làm nền
                </button>
              )}
            </div>
          </div>
        </div>
      );

      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < content.length) {
      const rest = content.slice(lastIndex).trim();
      if (rest) {
        blocks.push(
          <div
            key={`txt-end-${lastIndex}`}
            className="whitespace-pre-wrap break-words"
          >
            {renderInlineFormatted(rest, isActiveMsg)}
          </div>
        );
      }
    }

    if (blocks.length === 0) {
      return (
        <div className="whitespace-pre-wrap break-words">
          {renderInlineFormatted(content, isActiveMsg)}
        </div>
      );
    }

    return <div className="space-y-1.5">{blocks}</div>;
  }

  function uploadSingleFileStreaming(file: File): Promise<ChatAttachmentMeta> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/chat/upload", true);
      xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
      xhr.setRequestHeader(
        "X-File-Type",
        file.type || "application/octet-stream"
      );
      if (pane.conversationId) {
        xhr.setRequestHeader("X-Conversation-Id", pane.conversationId);
      }

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
          setUploadingState({
            fileName: file.name,
            percent: pct,
            phase: pct >= 99 ? "decomposing" : "uploading",
          });
        }
      };

      xhr.upload.onload = () => {
        setUploadingState({
          fileName: file.name,
          percent: 100,
          phase: "decomposing",
        });
      };

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || "{}") as {
            ok?: boolean;
            attachment?: ChatAttachmentMeta;
            error?: string;
          };
          if (xhr.status >= 200 && xhr.status < 300 && data.attachment) {
            resolve(data.attachment);
          } else {
            reject(new Error(data.error || `Tải tệp thất bại (${xhr.status})`));
          }
        } catch {
          reject(new Error("Phản hồi máy chủ không hợp lệ khi tải tệp."));
        }
      };

      xhr.onerror = () => reject(new Error("Mất kết nối mạng khi tải tệp lên."));
      xhr.send(file);
    });
  }

  async function handleFilesSelected(fileList: FileList | File[]) {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
    if (files.length === 0) return;
    setUploadError("");
    const uploaded: ChatAttachmentMeta[] = [];
    for (const file of files.slice(0, 6)) {
      setUploadingState({
        fileName: file.name,
        percent: 5,
        phase: "uploading",
      });
      try {
        const meta = await uploadSingleFileStreaming(file);
        uploaded.push(meta);
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : `Không tải được "${file.name}".`
        );
      }
    }
    setUploadingState(null);
    if (uploaded.length > 0) {
      onAddAttachments?.(uploaded);
    }
  }

  function renderAttachmentGallery(
    attachments: ChatAttachmentMeta[],
    isUserBubble: boolean
  ) {
    if (!attachments || attachments.length === 0) return null;
    return (
      <div className="mb-2.5 space-y-2">
        {attachments.map((att) => {
          if (att.kind === "image") {
            return (
              <div
                key={att.id}
                className="rounded-xl overflow-hidden border border-black/15 dark:border-white/15 bg-black/15 max-w-md"
              >
                <div
                  onClick={() =>
                    setLightboxImg({ url: att.url, alt: att.fileName })
                  }
                  className="relative group cursor-zoom-in"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={att.url}
                    alt={att.fileName}
                    className="w-full max-h-[320px] object-cover block"
                  />
                  <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition bg-black/75 text-white rounded-lg px-2 py-1 text-[10px] font-medium inline-flex items-center gap-1">
                    <Maximize2 className="w-3 h-3" />
                    Phóng to
                  </div>
                </div>
                <div className="px-2.5 py-1.5 bg-black/20 flex items-center justify-between gap-2 text-[10px] text-white/90">
                  <span className="truncate">
                    {att.fileName} · {formatFileSize(att.sizeBytes)}
                  </span>
                  <a
                    href={`${att.url}?download=1`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 hover:underline shrink-0 font-semibold"
                  >
                    <Download className="w-3 h-3" />
                    Tải
                  </a>
                </div>
              </div>
            );
          }

          if (att.kind === "video") {
            return (
              <div
                key={att.id}
                className="rounded-xl overflow-hidden border border-black/20 dark:border-white/15 bg-black max-w-lg shadow-sm"
              >
                <video
                  controls
                  playsInline
                  preload="metadata"
                  src={att.url}
                  className="w-full max-h-[340px] bg-black block"
                />
                <div className="px-3 py-1.5 bg-stone-900/95 text-stone-200 flex items-center justify-between gap-2 text-[10px]">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Film className="w-3 h-3 text-amber-400 shrink-0" />
                    <span className="truncate">{att.fileName}</span>
                    <span className="text-stone-400 shrink-0">
                      ({formatFileSize(att.sizeBytes)})
                    </span>
                  </span>
                  <a
                    href={`${att.url}?download=1`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 text-amber-300 hover:underline shrink-0 font-semibold"
                  >
                    <Download className="w-3 h-3" />
                    Tải video
                  </a>
                </div>
              </div>
            );
          }

          if (att.kind === "audio") {
            return (
              <div
                key={att.id}
                className="rounded-xl border border-black/15 dark:border-white/15 bg-black/15 p-2.5 space-y-1.5 max-w-md"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-medium truncate">
                    <Music className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{att.fileName}</span>
                    <span className="opacity-70 shrink-0">
                      ({formatFileSize(att.sizeBytes)})
                    </span>
                  </span>
                  <a
                    href={`${att.url}?download=1`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 hover:underline text-[10px] shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    Tải
                  </a>
                </div>
                <audio controls src={att.url} className="w-full h-8" />
              </div>
            );
          }

          // Document / Spreadsheet / Large Decomposed Data File Card
          return (
            <div
              key={att.id}
              className={`rounded-xl border p-2.5 space-y-2 max-w-md ${
                isUserBubble
                  ? "border-white/25 bg-black/20 text-white"
                  : "border-[#E7E2DA] bg-black/[0.04] dark:bg-white/[0.06]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  {att.kind === "data" ? (
                    <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <FileText className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">
                      {att.fileName}
                    </div>
                    <div className="text-[10px] opacity-80 flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span>{formatFileSize(att.sizeBytes)}</span>
                      {att.totalRows > 0 && (
                        <span>
                          · {att.totalRows.toLocaleString("vi-VN")} dòng
                        </span>
                      )}
                      {att.totalChunks > 1 && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/25 px-1.5 py-0.5 font-semibold text-amber-200">
                          <Layers className="w-2.5 h-2.5" />
                          Đã phân rã {att.totalChunks} mảnh
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {att.totalChunks > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setInspectingAttachment(att);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 text-[10px] font-semibold transition cursor-pointer"
                  >
                    <Layers className="w-3 h-3" />
                    {att.totalChunks > 1
                      ? `Xem phân rã (${att.totalChunks} mảnh)`
                      : "Xem nội dung trích xuất"}
                  </button>
                )}
                <a
                  href={`${att.url}?download=1`}
                  onClick={(e) => e.stopPropagation()}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-medium transition ${
                    isUserBubble
                      ? "bg-white/15 hover:bg-white/25 text-white"
                      : "border border-[#DDD6CC] bg-white/80 hover:bg-stone-100 text-stone-700"
                  }`}
                >
                  <Download className="w-3 h-3" />
                  Tải tệp gốc
                </a>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function jumpMatch(delta: number) {
    if (matchedMsgIds.length === 0) return;
    setActiveMatchIdx(
      (prev) => (prev + delta + matchedMsgIds.length) % matchedMsgIds.length
    );
  }

  const panePreset = getPanePreset(paneAppearance.presetId);
  const isCustomPaneTheme =
    paneAppearance.presetId !== "inherit" ||
    Boolean(paneAppearance.customBgColor) ||
    Boolean(paneAppearance.customAccent);
  const isPaneDark =
    paneAppearance.presetId === "inherit" ? globalIsDark : panePreset.isDark;
  const effectiveAccent =
    paneAppearance.customAccent || panePreset.accent || globalAccent;
  const effectiveBgColor =
    paneAppearance.customBgColor || panePreset.bgColor || undefined;
  const effectiveHeaderBg = panePreset.headerBg || undefined;
  const effectiveUserBubbleBg =
    paneAppearance.customAccent || panePreset.userBubbleBg || "#1C1917";
  const paneWp = resolveWallpaperRender(
    paneAppearance.wallpaperPresetId,
    paneAppearance.customWallpaperUrl
  );
  const hasPaneWallpaper = paneWp.kind !== "none";
  const assistantList: DynamicAssistantDef[] =
    assistants.length > 0
      ? assistants
      : ASSISTANTS.map((a) => ({
          ...a,
          kind: a.focusBu ? "business" : "master",
          projectId: a.focusBu || "00-ecosystem",
          linkedProjects: [],
          accent: "#B45309",
        }));

  const activeAssistant =
    assistantList.find(
      (a) => a.id === pane.assistantId || a.projectId === pane.assistantId
    ) || assistantList[0];

  const activeProject = activeAssistant.projectId
    ? projects.find((p) => p.id === activeAssistant.projectId) || null
    : null;

  const linkedProjectNames = (activeAssistant.linkedProjects || []).map(
    (pid) => projects.find((p) => p.id === pid)?.shortName || pid
  );

  useEffect(() => {
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    if (pane.messages.length > 0 || pane.sending) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
    } else {
      scroller.scrollTop = 0;
    }
  }, [pane.messages, pane.sending]);

  return (
    <div
      onClick={onFocus}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setIsDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFiles(false);
        if (e.dataTransfer?.files?.length) {
          void handleFilesSelected(e.dataTransfer.files);
        }
      }}
      data-pane-dark={isPaneDark ? "true" : "false"}
      style={{
        backgroundColor:
          effectiveBgColor || (isPaneDark ? "#151413" : "#FAF8F5"),
        ...(isMultiPane && isFocused ? { borderColor: effectiveAccent } : {}),
      }}
      className={`flex-1 min-w-0 min-h-0 h-full flex flex-col relative overflow-hidden ${
        isMultiPane
          ? `rounded-2xl border-2 transition-colors ${
              isFocused
                ? "shadow-md"
                : "border-[#C8BFB2] shadow-xs"
            }`
          : ""
      }`}
    >
      {/* Drag & Drop Full-Pane Overlay */}
      {isDraggingFiles && (
        <div
          onDragLeave={() => setIsDraggingFiles(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFiles(false);
            if (e.dataTransfer?.files?.length) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
          className="absolute inset-0 z-40 bg-amber-950/75 backdrop-blur-xs border-2 border-dashed border-amber-400 flex flex-col items-center justify-center gap-2 text-white p-6 text-center"
        >
          <UploadCloud className="w-10 h-10 text-amber-300" />
          <div className="text-sm font-bold">
            Thả ảnh, video hoặc tệp dữ liệu lớn vào đây
          </div>
          <div className="text-xs text-amber-100/85 max-w-md">
            Hỗ trợ Ảnh, Video (MP4/WebM), Excel, CSV, PDF, Word, JSON dung lượng
            tới 500MB — tự động phân rã thành từng mảnh để AI phân tích chính
            xác.
          </div>
        </div>
      )}

      {/* Optional per-pane Wallpaper Layer — always centered cleanly in 1, 2, or 3 panes */}
      {paneWp.kind === "image" && paneWp.imageUrl && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-0 overflow-hidden"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={paneWp.imageUrl}
            src={paneWp.imageUrl}
            alt=""
            decoding="async"
            className="w-full h-full object-cover object-center select-none"
            style={{
              opacity: paneAppearance.wallpaperOpacity ?? 0.42,
              filter:
                (paneAppearance.wallpaperBlur ?? 0) > 0
                  ? `blur(${paneAppearance.wallpaperBlur}px)`
                  : undefined,
              transform:
                (paneAppearance.wallpaperBlur ?? 0) > 0
                  ? "scale(1.06)"
                  : undefined,
            }}
          />
        </div>
      )}
      {paneWp.kind === "css" && paneWp.cssStyle && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-0 transition-all duration-200"
          style={{
            ...paneWp.cssStyle,
            opacity: paneAppearance.wallpaperOpacity ?? 0.42,
            filter:
              (paneAppearance.wallpaperBlur ?? 0) > 0
                ? `blur(${paneAppearance.wallpaperBlur}px)`
                : undefined,
            transform:
              (paneAppearance.wallpaperBlur ?? 0) > 0
                ? "scale(1.06)"
                : undefined,
          }}
        />
      )}

      {/* Pane Header */}
      {isMultiPane ? (
        <div
          style={effectiveHeaderBg ? { backgroundColor: effectiveHeaderBg } : undefined}
          className="pane-header-surface relative z-20 px-3.5 py-2.5 bg-white/95 backdrop-blur-xs border-b border-[#E7E2DA] flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              style={isFocused ? { backgroundColor: effectiveAccent } : undefined}
              className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                isFocused
                  ? "text-white"
                  : "bg-[#F3EFE9] text-stone-600"
              }`}
            >
              Màn {paneIndex + 1}
            </span>
            <select
              value={activeAssistant.id}
              onChange={(e) => onChangeAssistant(e.target.value)}
              className="rounded-lg border border-[#E7E2DA] bg-[#FAF8F5] px-2 py-1 text-xs font-semibold text-stone-800 focus:outline-none focus:border-amber-700 truncate max-w-[185px] cursor-pointer"
              title="Chọn Não Tổng, Dự án hoặc Chat Tự Do cho màn này"
            >
              {assistantList.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.kind === "master"
                    ? "🧠 Não Tổng"
                    : a.kind === "free"
                    ? "💬 Tự Do (Ngoài lề)"
                    : a.name}
                  {a.linkedProjects.length > 0
                    ? ` (←${a.linkedProjects.length})`
                    : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowChatSearch((v) => {
                  const next = !v;
                  if (next) setTimeout(() => searchInputRef.current?.focus(), 30);
                  return next;
                });
              }}
              className={`p-1.5 rounded-lg border transition cursor-pointer ${
                showChatSearch
                  ? "border-amber-500 bg-amber-50 text-amber-900"
                  : "border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] text-stone-600"
              }`}
              title={`Tìm kiếm trong đoạn chat Màn ${paneIndex + 1}`}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
            {onChangeAppearance && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowPaneTheme((v) => !v);
                }}
                className={`p-1.5 rounded-lg border transition cursor-pointer ${
                  isCustomPaneTheme || hasPaneWallpaper
                    ? "border-amber-400 bg-amber-50 text-amber-800"
                    : "border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] text-stone-600"
                }`}
                title={`Đổi màu sắc & hình nền riêng cho Màn ${paneIndex + 1}`}
              >
                <Palette className="w-3.5 h-3.5" />
              </button>
            )}
            {showPaneTheme && onChangeAppearance && (
              <PaneThemePopover
                paneLabel={`Màn ${paneIndex + 1}`}
                projectId={activeAssistant.projectId || "global"}
                projectLabel={
                  activeAssistant.kind === "free"
                    ? "Không gian Tự Do"
                    : activeAssistant.name
                }
                appearance={paneAppearance}
                onChange={onChangeAppearance}
                onOpenSettings={onOpenSettings}
                onClose={() => setShowPaneTheme(false)}
              />
            )}
            {canManageProjects && onOpenWebsites && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenWebsites();
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium transition cursor-pointer ${
                  projectWebsites.length > 0
                    ? "border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100"
                    : "border-[#E7E2DA] bg-[#FAF8F5] hover:bg-sky-50 text-stone-700"
                }`}
                title={`Kết nối trang web vào dự án ${activeAssistant.name}`}
              >
                <Globe className="w-3 h-3 text-sky-600" />
                <span>
                  Web{projectWebsites.length > 0 ? ` (${projectWebsites.length})` : ""}
                </span>
              </button>
            )}
            {canManageProjects &&
              activeProject &&
              activeProject.kind !== "master" &&
              onEditProject && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditProject(activeProject);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] bg-[#FAF8F5] hover:bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-800 transition cursor-pointer"
                  title="Cấu hình kéo não 1 chiều từ các dự án khác"
                >
                  <Link2 className="w-3 h-3" />
                  {linkedProjectNames.length > 0
                    ? `← ${linkedProjectNames.length}`
                    : "Nối não"}
                </button>
              )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNewChat();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] px-2 py-1 text-[11px] font-medium text-stone-700 transition cursor-pointer"
              title="Bắt đầu hội thoại mới ở màn này"
            >
              <Plus className="w-3 h-3" />
              Mới
            </button>
          </div>
        </div>
      ) : (
        <div
          style={effectiveHeaderBg ? { backgroundColor: effectiveHeaderBg } : undefined}
          className="pane-header-surface relative z-20 px-5 py-2.5 bg-white/95 backdrop-blur-xs border-b border-[#E7E2DA] flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {assistantList.map((a) => {
              const selected = a.id === activeAssistant.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onChangeAssistant(a.id)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                    selected
                      ? a.kind === "free"
                        ? "bg-stone-700 text-white shadow-xs"
                        : "bg-amber-700 text-white shadow-xs"
                      : a.kind === "master"
                      ? "bg-amber-100/80 text-amber-950 hover:bg-amber-200/70"
                      : "bg-[#F3EFE9] text-stone-700 hover:bg-[#EAE3D9]"
                  }`}
                >
                  <span>
                    {a.kind === "master"
                      ? "🧠 Não Tổng"
                      : a.kind === "free"
                      ? "💬 Tự Do"
                      : a.name}
                  </span>
                  {a.linkedProjects.length > 0 && (
                    <span
                      className={`text-[10px] px-1 rounded ${
                        selected
                          ? "bg-white/20 text-white"
                          : "bg-amber-200/70 text-amber-950"
                      }`}
                      title={`Đang kéo não 1 chiều từ ${a.linkedProjects.length} dự án`}
                    >
                      ←{a.linkedProjects.length}
                    </span>
                  )}
                </button>
              );
            })}

            {canManageProjects && onOpenNewProject && (
              <button
                type="button"
                onClick={onOpenNewProject}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium border border-dashed border-amber-600/50 text-amber-800 hover:bg-amber-50 transition cursor-pointer"
                title="Thêm dự án hoặc chủ đề nghiên cứu mới"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>+ Dự án</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowChatSearch((v) => {
                  const next = !v;
                  if (next) setTimeout(() => searchInputRef.current?.focus(), 30);
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                showChatSearch
                  ? "border-amber-500 bg-amber-50 text-amber-900"
                  : "border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] text-stone-700"
              }`}
              title="Tìm kiếm từ khóa trong đoạn chat đang mở"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Tìm chat</span>
            </button>
            {canManageProjects && onOpenWebsites && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenWebsites();
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                  projectWebsites.length > 0
                    ? "border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-950"
                    : "border-[#E7E2DA] bg-[#FAF8F5] hover:bg-sky-50 text-stone-700"
                }`}
                title={`Kết nối website kinh doanh hoặc web đối thủ vào dự án ${activeAssistant.name}`}
              >
                <Globe className="w-3.5 h-3.5 text-sky-600" />
                <span>
                  Kết nối Web
                  {projectWebsites.length > 0 ? ` (${projectWebsites.length})` : ""}
                </span>
              </button>
            )}
            {canManageProjects &&
              activeProject &&
              activeProject.kind !== "master" &&
              onEditProject && (
                <button
                  type="button"
                  onClick={() => onEditProject(activeProject)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300/70 bg-amber-50 hover:bg-amber-100 px-2.5 py-1 text-[11px] font-medium text-amber-900 transition cursor-pointer"
                  title="Chọn các dự án để kéo não 1 chiều về dự án này"
                >
                  <Link2 className="w-3 h-3" />
                  {linkedProjectNames.length > 0
                    ? `Kéo não 1 chiều (${linkedProjectNames.length})`
                    : "Kéo não 1 chiều"}
                </button>
              )}
            {onChangeAppearance && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowPaneTheme((v) => !v);
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                  isCustomPaneTheme || hasPaneWallpaper
                    ? "border-amber-400 bg-amber-50 text-amber-900"
                    : "border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] text-stone-700"
                }`}
                title="Đổi màu sắc & hình nền riêng cho khung chat này"
              >
                <Palette className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Nền khung</span>
              </button>
            )}
            {showPaneTheme && onChangeAppearance && (
              <PaneThemePopover
                paneLabel={`Màn ${paneIndex + 1}`}
                projectId={activeAssistant.projectId || "global"}
                projectLabel={
                  activeAssistant.kind === "free"
                    ? "Không gian Tự Do"
                    : activeAssistant.name
                }
                appearance={paneAppearance}
                onChange={onChangeAppearance}
                onOpenSettings={onOpenSettings}
                onClose={() => setShowPaneTheme(false)}
              />
            )}
          </div>
        </div>
      )}

      {/* 1-Way Brain Link Status Strip */}
      {activeAssistant.kind === "free" ? (
        <div className="px-4 py-1.5 bg-stone-100 border-b border-[#E7E2DA] text-[11px] text-stone-600 flex items-center justify-between gap-2">
          <span>
            💬 <strong>Chế độ Tự Do (Ngoài lề)</strong> · Không đọc tài liệu dự
            án và không lưu vào Não chung.
          </span>
        </div>
      ) : linkedProjectNames.length > 0 ? (
        <div className="px-4 py-1.5 bg-amber-50/90 border-b border-amber-200/70 text-[11px] text-amber-950 flex items-center justify-between gap-2 flex-wrap">
          <span className="flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              Đang kéo não <strong>1 chiều</strong> từ:{" "}
              <strong>{linkedProjectNames.join(", ")}</strong> (chỉ đọc về cho{" "}
              {activeAssistant.name}, không nhiễu ngược)
            </span>
          </span>
          {canManageProjects && activeProject && onEditProject && (
            <button
              type="button"
              onClick={() => onEditProject(activeProject)}
              className="text-[11px] font-semibold text-amber-800 hover:underline cursor-pointer"
            >
              Chỉnh liên kết
            </button>
          )}
        </div>
      ) : null}

      {/* Connected Websites Status Strip for this Project */}
      {projectWebsites.length > 0 && (
        <div className="relative z-10 px-4 py-1.5 bg-sky-50/90 border-b border-sky-200/70 text-[11px] text-sky-950 flex items-center justify-between gap-2 flex-wrap">
          <span className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <Globe className="w-3.5 h-3.5 text-sky-700 shrink-0" />
            <span className="font-semibold">Web đang kết nối:</span>
            {projectWebsites.slice(0, 3).map((w) => (
              <span
                key={w.id}
                className="inline-flex items-center gap-1 rounded-md bg-white/85 border border-sky-200 px-1.5 py-0.5 text-[10px] font-medium text-sky-950"
              >
                <span>{w.role === "own" ? "🏠" : w.role === "competitor" ? "🎯" : "📰"}</span>
                <span className="truncate max-w-[140px]">{w.name}</span>
                {w.lastScannedAt && (
                  <span className="font-mono text-sky-700">
                    {w.lastScore}/100
                  </span>
                )}
              </span>
            ))}
            {projectWebsites.length > 3 && (
              <span className="text-[10px] text-sky-700">
                +{projectWebsites.length - 3} web khác
              </span>
            )}
          </span>
          {canManageProjects && onOpenWebsites && (
            <button
              type="button"
              onClick={onOpenWebsites}
              className="text-[11px] font-semibold text-sky-800 hover:underline cursor-pointer shrink-0"
            >
              Quản lý / Quét lại
            </button>
          )}
        </div>
      )}

      {/* In-Chat Search Bar */}
      {showChatSearch && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="pane-header-surface relative z-20 px-3.5 py-2 bg-white/95 backdrop-blur-xs border-b border-[#E7E2DA] flex items-center gap-2"
        >
          <Search className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={chatSearchQuery}
            onChange={(e) => setChatSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                jumpMatch(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                setShowChatSearch(false);
                setChatSearchQuery("");
              }
            }}
            placeholder="Tìm từ khóa trong đoạn chat này... (Enter nhảy kết quả)"
            className="flex-1 min-w-0 bg-transparent text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none"
          />
          {trimmedQuery && (
            <span className="text-[11px] font-mono text-stone-500 shrink-0">
              {matchedMsgIds.length > 0
                ? `${Math.min(activeMatchIdx + 1, matchedMsgIds.length)}/${matchedMsgIds.length}`
                : "0 kết quả"}
            </span>
          )}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={matchedMsgIds.length === 0}
              onClick={() => jumpMatch(-1)}
              className="p-1 rounded hover:bg-stone-100 disabled:opacity-35 text-stone-600 cursor-pointer"
              title="Kết quả trước (Shift+Enter)"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={matchedMsgIds.length === 0}
              onClick={() => jumpMatch(1)}
              className="p-1 rounded hover:bg-stone-100 disabled:opacity-35 text-stone-600 cursor-pointer"
              title="Kết quả tiếp (Enter)"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowChatSearch(false);
                setChatSearchQuery("");
              }}
              className="p-1 rounded hover:bg-stone-100 text-stone-500 cursor-pointer"
              title="Đóng tìm kiếm (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Pinned Project Header + Daily Muse Briefing (always stays on top while chat flows underneath) */}
      <div
        className={`relative z-10 shrink-0 ${
          isMultiPane
            ? "px-3.5 pt-3 pb-2.5"
            : wideMode
            ? "px-5 sm:px-8 lg:px-10 pt-4 pb-3"
            : "px-6 pt-4 pb-3"
        } ${
          pane.messages.length > 0
            ? isPaneDark
              ? "border-b border-white/10 bg-gradient-to-b from-black/30 via-black/15 to-transparent"
              : "border-b border-[#E7E2DA]/70 bg-gradient-to-b from-white/40 via-white/20 to-transparent"
            : ""
        }`}
      >
        <div
          className={
            isMultiPane
              ? "w-full"
              : wideMode
              ? "w-full max-w-[1600px] mx-auto"
              : "w-full max-w-3xl mx-auto"
          }
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-medium mb-1.5">
                <Sparkles className="w-3 h-3" />
                {activeAssistant.roleLabel}
              </div>
              <h2
                className={`pane-title-text font-semibold text-stone-900 leading-tight ${
                  isMultiPane ? "text-base" : "text-2xl"
                }`}
              >
                {activeAssistant.name}
              </h2>
              <p
                className={`pane-muted-text text-stone-600 mt-0.5 ${
                  isMultiPane
                    ? "text-xs"
                    : wideMode
                    ? "text-sm max-w-4xl"
                    : "text-sm max-w-xl"
                }`}
              >
                {activeAssistant.description}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 mt-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const relPath =
                    activeAssistant.kind === "free"
                      ? "00-ecosystem/internal/FREE-ACTION-PLAYBOOK.md"
                      : "00-ecosystem/internal/ACTION-PLAYBOOK.md";
                  onOpenCitation(relPath);
                }}
                className="pane-starter-card inline-flex items-center gap-1 rounded-lg border border-amber-300/80 bg-amber-50/90 hover:bg-amber-100 px-2 py-1 text-[10px] font-semibold text-amber-900 transition cursor-pointer shrink-0"
                title={
                  activeAssistant.kind === "free"
                    ? "Mở & sửa Sổ tay Dạy Brain (Ngoài lề / Chat Tự Do)"
                    : "Mở & sửa Sổ tay Dạy Brain (Não Tổng & Dự án)"
                }
              >
                <Brain className="w-3 h-3" />
                <span>Sổ tay Brain</span>
              </button>

              {pane.messages.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setBriefingCollapsed((v) => !v);
                  }}
                  className="pane-starter-card inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] bg-white/85 hover:bg-amber-50 px-2 py-1 text-[10px] font-medium text-stone-600 transition cursor-pointer shrink-0"
                  title={
                    briefingCollapsed
                      ? "Mở rộng bản tin Muse phía trên"
                      : "Thu gọn tạm phần bản tin để xem thêm tin nhắn"
                  }
                >
                  {briefingCollapsed ? (
                    <>
                      <ChevronDown className="w-3 h-3" />
                      <span>Hiện bản tin</span>
                    </>
                  ) : (
                    <>
                      <ChevronUp className="w-3 h-3" />
                      <span>Thu gọn</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {!briefingCollapsed && (
            <DailyMuseBriefing
              projectId={activeAssistant.projectId || activeAssistant.id}
              projectLabel={activeAssistant.name}
              isMultiPane={isMultiPane}
              chatSyncTick={chatSyncTick}
              websitesVersion={websitesVersion}
              connectedWebsitesCount={projectWebsites.length}
              onOpenWebsites={onOpenWebsites}
              onOpenBrainFile={onOpenCitation}
              starterPrompts={activeAssistant.starterPrompts}
              onAskInChat={(prompt) => onSend(prompt)}
              onSaveToVault={(md) =>
                onProposeDraft(md, activeAssistant.focusBu)
              }
              onOpenSettings={onOpenSettings}
            />
          )}
        </div>
      </div>

      {/* Scrollable Chat Messages Underneath */}
      <div
        ref={messagesScrollRef}
        className={`relative z-10 flex-1 min-h-0 overflow-y-auto ${
          isMultiPane
            ? "px-3.5 py-3"
            : wideMode
            ? "px-5 sm:px-8 lg:px-10 py-4"
            : "px-6 py-4"
        }`}
      >
        <div
          className={`${
            isMultiPane
              ? "space-y-3.5"
              : wideMode
              ? "w-full max-w-[1600px] mx-auto space-y-4"
              : "max-w-3xl mx-auto space-y-4"
          }`}
        >
          {pane.messages.map((m) => {
            const isMatched = matchedMsgIds.includes(m.id);
            const isActiveMatch =
              isMatched &&
              matchedMsgIds[
                Math.min(activeMatchIdx, matchedMsgIds.length - 1)
              ] === m.id;
            return (
              <div
                key={m.id}
                ref={(el) => {
                  msgRefs.current[m.id] = el;
                }}
                className={`flex ${
                  m.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  style={
                    m.role === "user"
                      ? { backgroundColor: effectiveUserBubbleBg }
                      : undefined
                  }
                  className={`rounded-2xl leading-relaxed transition ${
                    isMultiPane
                      ? "max-w-[95%] px-3.5 py-2.5 text-xs"
                      : wideMode
                      ? m.role === "user"
                        ? "max-w-[76%] px-4 py-3 text-sm"
                        : "max-w-[86%] px-5 py-3.5 text-sm"
                      : "max-w-[88%] px-4 py-3.5 text-sm"
                  } ${
                    m.role === "user"
                      ? "text-white shadow-xs"
                      : "pane-assistant-bubble bg-white/95 backdrop-blur-xs border border-[#E7E2DA] text-stone-800 shadow-2xs"
                  } ${
                    isActiveMatch
                      ? "ring-2 ring-amber-500 shadow-md"
                      : isMatched
                      ? "ring-1 ring-amber-400/70"
                      : ""
                  }`}
                >
                  {m.attachments &&
                    m.attachments.length > 0 &&
                    renderAttachmentGallery(m.attachments, m.role === "user")}
                  {renderMessageContent(m.content, isActiveMatch)}

                  {m.role === "assistant" && (
                    <div className="mt-2.5 pt-2 border-t border-[#EFECE6] flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap gap-1">
                        {typeof m.working_memory_used === "number" &&
                          m.working_memory_used > 0 && (
                            <span
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-900"
                              title="Đã nối ngữ cảnh từ Trí nhớ công việc chéo màn (Tầng 2)"
                            >
                              <Brain className="w-3 h-3" />
                              Nối {m.working_memory_used} việc màn khác
                            </span>
                          )}
                        {m.citations && m.citations.length > 0
                          ? m.citations
                              .slice(0, isMultiPane ? 2 : 5)
                              .map((c) => (
                                <button
                                  key={c.relPath}
                                  type="button"
                                  onClick={() => onOpenCitation(c.relPath)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#F5F1EB] hover:bg-amber-100/80 border border-[#E7E2DA] px-2 py-0.5 text-[10px] text-stone-700 transition cursor-pointer"
                                  title={`Mở file ${c.relPath}`}
                                >
                                  <FileText className="w-2.5 h-2.5 text-amber-700" />
                                  <span className="truncate max-w-[140px]">
                                    {c.sectionLabel}: {c.title}
                                  </span>
                                </button>
                              ))
                          : null}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onProposeDraft(m.content, activeAssistant.focusBu)
                        }
                        className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 hover:text-amber-950 px-1.5 py-0.5 rounded-lg hover:bg-amber-50 transition cursor-pointer"
                      >
                        <BookmarkPlus className="w-3 h-3" />
                        Lưu tri thức
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {pane.sending && (
            <div className="flex justify-start">
              {isRenderingImage ? (
                /* Sleek Image Rendering Progress Card with live % + shimmer canvas */
                <div className="pane-assistant-bubble w-full max-w-md rounded-2xl bg-white/95 backdrop-blur-xs border border-amber-500/40 p-3.5 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
                      <Sparkles className="w-4 h-4 animate-spin shrink-0" />
                      <span>ChatGPT đang vẽ ảnh cho anh...</span>
                    </div>
                    <span className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400">
                      {Math.round(progressPct)}% · {elapsedSec}s
                    </span>
                  </div>

                  {/* Shimmering 16:9 Canvas Preview */}
                  <div className="relative h-44 w-full rounded-xl overflow-hidden border border-amber-500/25 bg-gradient-to-br from-amber-500/15 via-stone-500/15 to-sky-500/15 animate-pulse flex flex-col items-center justify-center gap-2 px-4 text-center">
                    <ImageIcon className="w-8 h-8 text-amber-500/75" />
                    <div className="text-[11px] font-medium opacity-85">
                      {progressPct < 25
                        ? "Đang phân tích ý tưởng & phác thảo bố cục..."
                        : progressPct < 58
                        ? "Đang dựng chủ thể & bối cảnh thực tế..."
                        : progressPct < 84
                        ? "Đang tinh chỉnh ánh sáng, màu sắc & chi tiết..."
                        : "Đang hoàn thiện & xuất ảnh sắc nét..."}
                    </div>
                  </div>

                  {/* Smooth % Progress Bar */}
                  <div className="space-y-1">
                    <div className="h-2 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-600 to-amber-400 transition-all duration-500"
                        style={{ width: `${Math.min(98, Math.round(progressPct))}%` }}
                      />
                    </div>
                    <div className="text-[10px] opacity-65 flex items-center justify-between">
                      <span>ChatGPT Image · 0đ gói sẵn</span>
                      <span>Khoảng 15–30 giây</span>
                    </div>
                  </div>
                </div>
              ) : (
                /* Live Typing / Thinking Bubble with animated bouncing dots + % bar */
                <div className="pane-assistant-bubble rounded-2xl bg-white/95 backdrop-blur-xs border border-[#E7E2DA] px-4 py-3 shadow-2xs min-w-[260px] max-w-sm space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce"
                          style={{ animationDelay: "0ms" }}
                        />
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce"
                          style={{ animationDelay: "150ms" }}
                        />
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce"
                          style={{ animationDelay: "300ms" }}
                        />
                      </span>
                      <span className="text-xs font-medium">
                        {progressPct < 35
                          ? activeAssistant.kind === "free"
                            ? "AI đang đọc câu hỏi..."
                            : "Đang tra cứu Second Brain..."
                          : progressPct < 72
                          ? "AI đang suy luận..."
                          : "Đang soạn câu trả lời..."}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                      {Math.round(progressPct)}% · {elapsedSec}s
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all duration-500"
                      style={{ width: `${Math.min(96, Math.round(progressPct))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {pane.error && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
              {pane.error}
            </div>
          )}
        </div>
      </div>

      {/* Composer Box inside Pane */}
      <div
        className={`relative z-10 ${
          isMultiPane
            ? "px-3 pb-3 pt-1.5"
            : wideMode
            ? "px-5 sm:px-8 lg:px-10 pb-4 pt-2"
            : "px-4 pb-4 pt-2"
        }`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSend();
          }}
          className={`pane-input-box ${
            isMultiPane
              ? ""
              : wideMode
              ? "w-full max-w-[1600px] mx-auto"
              : "max-w-3xl mx-auto"
          } rounded-2xl border border-[#DDD6CC] bg-white/95 backdrop-blur-xs shadow-sm focus-within:border-amber-700 transition`}
        >
          {/* Real-time Upload & Data Decomposition Progress Bar */}
          {uploadingState && (
            <div className="px-3.5 pt-2.5 pb-1 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-amber-600 dark:text-amber-400">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">
                    {uploadingState.phase === "decomposing"
                      ? `Đang phân rã & lập chỉ mục "${uploadingState.fileName}"...`
                      : `Đang tải lên "${uploadingState.fileName}"...`}
                  </span>
                </span>
                <span className="font-mono font-bold shrink-0">
                  {uploadingState.percent}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-200"
                  style={{ width: `${uploadingState.percent}%` }}
                />
              </div>
            </div>
          )}

          {uploadError && (
            <div className="mx-3 mt-2 rounded-lg bg-red-500/15 border border-red-400/40 px-2.5 py-1.5 text-[11px] text-red-500 flex items-center justify-between gap-2">
              <span>{uploadError}</span>
              <button
                type="button"
                onClick={() => setUploadError("")}
                className="cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Pending Attachments Preview Strip */}
          {pane.pendingAttachments && pane.pendingAttachments.length > 0 && (
            <div className="px-3 pt-2.5 flex flex-wrap gap-2">
              {pane.pendingAttachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2 py-1.5 text-[11px] max-w-[260px]"
                >
                  {att.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={att.url}
                      alt={att.fileName}
                      className="w-7 h-7 rounded-md object-cover shrink-0"
                    />
                  ) : att.kind === "video" ? (
                    <Film className="w-4 h-4 text-amber-500 shrink-0" />
                  ) : att.kind === "data" ? (
                    <FileSpreadsheet className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium truncate max-w-[140px]">
                      {att.fileName}
                    </div>
                    <div className="text-[9px] opacity-75 truncate">
                      {formatFileSize(att.sizeBytes)}
                      {att.totalChunks > 1
                        ? ` · 🧩 ${att.totalChunks} mảnh`
                        : ""}
                    </div>
                  </div>
                  {onRemoveAttachment && (
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.id)}
                      className="p-0.5 rounded hover:bg-black/15 cursor-pointer shrink-0"
                      title="Gỡ tệp này"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <input
            ref={attachInputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.tsv,.txt,.md,.json,.jsonl,.log,.zip,.rar,.html,.xml"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleFilesSelected(e.target.files);
                e.target.value = "";
              }
            }}
            className="hidden"
          />

          <textarea
            rows={isMultiPane ? 2 : 2}
            value={pane.input}
            onChange={(e) => onChangeInput(e.target.value)}
            onPaste={(e) => {
              const items = e.clipboardData?.files;
              if (items && items.length > 0) {
                e.preventDefault();
                void handleFilesSelected(items);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder={
              isMultiPane
                ? `Màn ${paneIndex + 1} (${activeAssistant.name.replace(
                    "Potato ",
                    ""
                  )})... (có thể thả/dán ảnh, video, file lớn)`
                : `Nhắn cho ${activeAssistant.name}... (kéo thả / Ctrl+V ảnh, video hoặc tệp lớn tới 500MB)`
            }
            className={`w-full resize-none bg-transparent text-stone-900 placeholder:text-stone-400 focus:outline-none ${
              isMultiPane ? "px-3 pt-2.5 pb-1.5 text-xs" : "px-4 pt-3.5 pb-2 text-sm"
            }`}
          />

          <div className="px-2.5 pb-2 pt-1.5 border-t border-[#F3EFE9] flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={Boolean(uploadingState)}
                onClick={() => attachInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] hover:bg-amber-50 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-medium text-stone-700 transition cursor-pointer"
                title="Đính kèm ảnh, video, Excel/CSV, PDF, Word hoặc tệp dung lượng cao (tới 500MB, tự phân rã dữ liệu)"
              >
                <Paperclip className="w-3.5 h-3.5 text-amber-600" />
                {!isMultiPane && <span>Đính kèm</span>}
              </button>

              <button
                type="button"
                onClick={() => {
                  const cur = pane.input.trim();
                  if (!cur.toLowerCase().startsWith("/day ")) {
                    onChangeInput(cur ? `/day ${cur}` : "/day ");
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-300/80 bg-amber-50/80 hover:bg-amber-100 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 transition cursor-pointer"
                title='Dạy Brain nhớ biệt danh, mẫu tin hoặc quy tắc hành động (VD: /day Từ sau anh nói "nhóm anh em" là Nhóm Dự án) — hoặc nhắn tự nhiên "Từ sau anh nói..."'
              >
                <Brain className="w-3.5 h-3.5 text-amber-700" />
                {!isMultiPane && <span>Dạy Brain</span>}
              </button>

              {pickerTabs.length > 0 && (
                <ModelPicker
                  tabs={pickerTabs}
                  modelId={pane.modelId}
                  reasoningEffort={pane.reasoningEffort}
                  quota={quota}
                  onChange={onChangeModel}
                />
              )}

              {!isMultiPane && (
                <ChatQuotaPill
                  quota={quota}
                  modelId={pane.modelId}
                  onRefresh={onRefreshQuota}
                  openDirection="up"
                />
              )}
            </div>

            <button
              type="submit"
              disabled={
                pane.sending ||
                Boolean(uploadingState) ||
                (!pane.input.trim() &&
                  !(pane.pendingAttachments && pane.pendingAttachments.length > 0))
              }
              style={{ backgroundColor: effectiveAccent }}
              className={`rounded-xl hover:opacity-90 disabled:opacity-45 text-white inline-flex items-center gap-1.5 font-medium transition cursor-pointer ${
                isMultiPane ? "h-8 px-3 text-[11px]" : "h-9 px-4 text-xs"
              }`}
            >
              {pane.sending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {pane.sending ? `${Math.round(progressPct)}%` : "Gửi"}
            </button>
          </div>
        </form>
      </div>

      {/* Data Decomposition Chunk Inspector Modal */}
      {inspectingAttachment && (
        <AttachmentChunksModal
          attachment={inspectingAttachment}
          onClose={() => setInspectingAttachment(null)}
          onAskChunkInChat={(prompt) => onSend(prompt)}
        />
      )}

      {/* Full-Screen Image Lightbox (portaled to document.body) */}
      {mounted &&
        lightboxImg &&
        createPortal(
          <div
            className="fixed inset-0 z-[110] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setLightboxImg(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-5xl w-full flex flex-col items-center gap-3"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxImg.url}
                alt={lightboxImg.alt}
                className="max-h-[82vh] w-auto rounded-2xl shadow-2xl border border-white/15 object-contain"
              />
              <div className="flex items-center gap-3">
                <a
                  href={lightboxImg.url}
                  download
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-xs font-semibold transition"
                >
                  <Download className="w-4 h-4" />
                  Tải ảnh gốc về máy
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImg(null)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white px-4 py-2 text-xs font-medium transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  Đóng (Esc)
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
