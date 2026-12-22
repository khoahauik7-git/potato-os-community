"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Send,
  RefreshCw,
  Users,
  User,
  Eye,
  EyeOff,
  Sparkles,
  Paperclip,
  Loader2,
  Smartphone,
  QrCode,
  X,
  History,
  Wand2,
  MessageCircle,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import type {
  ZaloPersonalAccountRecord,
  ZaloPersonalMessageRecord,
  ZaloPersonalThreadRecord,
} from "@/lib/zalo-personal";

type FilterTab = "recent" | "groups" | "friends" | "monitored";

interface PendingFile {
  id: string;
  fileName: string;
  kind: string;
  previewUrl?: string;
}

function normalizeSearch(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .trim();
}

function formatShortTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return d.toLocaleTimeString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

function formatDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) return "Hôm nay";
  const yesterday = new Date(now.getTime() - 86400_000);
  if (
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear()
  ) {
    return "Hôm qua";
  }
  return d.toLocaleDateString("vi-VN", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function getThreadDisplayName(t: ZaloPersonalThreadRecord): string {
  return (t.aliasName && t.aliasName.trim()) || t.title || `Zalo ${t.threadId.slice(-6)}`;
}

function getInitials(name: string): string {
  const parts = (name || "Z").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[parts.length - 1][0] || ""}`.toUpperCase();
}

export default function ZaloChatView({
  isActive = true,
  compact = false,
  isFullScreen = false,
  onToggleFullScreen,
  onClose,
  onOpenBotsSetup,
}: {
  isActive?: boolean;
  compact?: boolean;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  onClose?: () => void;
  onOpenBotsSetup?: () => void;
}) {
  const [accounts, setAccounts] = useState<ZaloPersonalAccountRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [threads, setThreads] = useState<ZaloPersonalThreadRecord[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [showThreadList, setShowThreadList] = useState(true);

  const [filterTab, setFilterTab] = useState<FilterTab>("recent");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedThreadId, setSelectedThreadId] = useState<string>("");

  const [messages, setMessages] = useState<ZaloPersonalMessageRecord[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [loadingGroupHistory, setLoadingGroupHistory] = useState(false);

  const [composerText, setComposerText] = useState("");
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [sending, setSending] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [aiSummary, setAiSummary] = useState<{
    threadId: string;
    text: string;
  } | null>(null);

  const [syncingContacts, setSyncingContacts] = useState(false);
  const [syncingPhoneHistory, setSyncingPhoneHistory] = useState(false);
  const [toast, setToast] = useState<{
    type: "ok" | "err" | "info";
    text: string;
  } | null>(null);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef<number>(0);
  const prevThreadRef = useRef<string>("");
  const autoLoadedGroupsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const showToast = useCallback(
    (type: "ok" | "err" | "info", text: string, ms = 4500) => {
      setToast({ type, text });
      if (ms > 0) {
        setTimeout(() => {
          setToast((cur) => (cur?.text === text ? null : cur));
        }, ms);
      }
    },
    []
  );

  const fetchThreads = useCallback(async (silent = false) => {
    if (!silent) setLoadingThreads(true);
    try {
      const res = await fetch("/api/zalo-personal", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        accounts?: ZaloPersonalAccountRecord[];
        threads?: ZaloPersonalThreadRecord[];
      };
      const accs = data.accounts || [];
      const thr = data.threads || [];
      setAccounts(accs);
      setThreads(thr);
      setSelectedAccountId((prev) => {
        if (prev && accs.some((a) => a.id === prev)) return prev;
        return accs[0]?.id || "";
      });
    } catch {
      // ignore transient network errors
    } finally {
      if (!silent) setLoadingThreads(false);
    }
  }, []);

  useEffect(() => {
    void fetchThreads(false);
  }, [fetchThreads]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) || accounts[0] || null,
    [accounts, selectedAccountId]
  );

  const accountThreads = useMemo(() => {
    if (!activeAccount) return [];
    return threads.filter((t) => t.accountId === activeAccount.id);
  }, [threads, activeAccount]);

  const selectedThread = useMemo(
    () => accountThreads.find((t) => t.threadId === selectedThreadId) || null,
    [accountThreads, selectedThreadId]
  );

  // Auto-select first active conversation when account loads
  useEffect(() => {
    if (!selectedThreadId && accountThreads.length > 0) {
      const firstActive =
        accountThreads.find((t) => Boolean(t.lastMessageAt)) || accountThreads[0];
      if (firstActive) setSelectedThreadId(firstActive.threadId);
    }
  }, [accountThreads, selectedThreadId]);

  const filteredThreads = useMemo(() => {
    const q = normalizeSearch(searchQuery);
    let list = accountThreads;

    if (q) {
      list = list.filter((t) => {
        const hay = normalizeSearch(
          `${t.aliasName || ""} ${t.title || ""} ${t.lastMessagePreview || ""}`
        );
        return hay.includes(q);
      });
    } else if (filterTab === "groups") {
      list = list.filter((t) => t.threadType === 1);
    } else if (filterTab === "friends") {
      list = list.filter((t) => t.threadType === 0);
    } else if (filterTab === "monitored") {
      list = list.filter((t) => t.monitored);
    }

    const sorted = [...list].sort((a, b) => {
      const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
      const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
      if (tb !== ta) return tb - ta;
      if (a.monitored !== b.monitored) return a.monitored ? -1 : 1;
      return getThreadDisplayName(a).localeCompare(getThreadDisplayName(b), "vi");
    });

    return sorted.slice(0, 200);
  }, [accountThreads, filterTab, searchQuery]);

  const fetchMessages = useCallback(
    async (accountId: string, threadId: string, silent = false) => {
      if (!accountId || !threadId) return;
      if (!silent) setLoadingMsgs(true);
      try {
        const res = await fetch(`/api/zalo-personal/${accountId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "messages", threadId, limit: 120 }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            messages?: ZaloPersonalMessageRecord[];
          };
          setMessages(data.messages || []);
        }
      } catch {
        // ignore
      } finally {
        if (!silent) setLoadingMsgs(false);
      }
    },
    []
  );

  const handleLoadGroupHistory = useCallback(
    async (accountId: string, threadId: string, quiet = false) => {
      if (!accountId || !threadId) return;
      setLoadingGroupHistory(true);
      try {
        const res = await fetch(`/api/zalo-personal/${accountId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "load_group_history",
            threadId,
            limit: 35,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          fetched?: number;
          messages?: ZaloPersonalMessageRecord[];
          error?: string;
        };
        if (res.ok && data.ok) {
          setMessages(data.messages || []);
          if (!quiet) {
            showToast(
              "ok",
              data.fetched
                ? `Đã tải thêm ${data.fetched} tin nhắn gần nhất của nhóm!`
                : "Đã đồng bộ tin nhắn mới nhất của nhóm."
            );
          }
          void fetchThreads(true);
        } else if (!quiet) {
          showToast("err", data.error || "Không tải được lịch sử nhóm.");
        }
      } catch {
        if (!quiet) showToast("err", "Lỗi kết nối khi tải tin cũ của nhóm.");
      } finally {
        setLoadingGroupHistory(false);
      }
    },
    [fetchThreads, showToast]
  );

  // Load messages whenever user selects a thread (and auto-fetch group history once if empty!)
  useEffect(() => {
    if (!activeAccount || !selectedThread) {
      setMessages([]);
      return;
    }
    setAiSummary((cur) => (cur?.threadId === selectedThread.threadId ? cur : null));
    void fetchMessages(activeAccount.id, selectedThread.threadId, false).then(
      () => {
        const key = `${activeAccount.id}:${selectedThread.threadId}`;
        if (
          selectedThread.threadType === 1 &&
          selectedThread.messageCount === 0 &&
          !autoLoadedGroupsRef.current.has(key)
        ) {
          autoLoadedGroupsRef.current.add(key);
          void handleLoadGroupHistory(
            activeAccount.id,
            selectedThread.threadId,
            true
          );
        }
      }
    );
  }, [activeAccount, selectedThread, fetchMessages, handleLoadGroupHistory]);

  // Real-time live polling while Zalo Chat tab is active
  useEffect(() => {
    if (!isActive || !activeAccount) return;
    const msgTimer = setInterval(() => {
      if (selectedThreadId) {
        void fetchMessages(activeAccount.id, selectedThreadId, true);
      }
    }, 2500);
    const listTimer = setInterval(() => {
      void fetchThreads(true);
    }, 6000);
    return () => {
      clearInterval(msgTimer);
      clearInterval(listTimer);
    };
  }, [isActive, activeAccount, selectedThreadId, fetchMessages, fetchThreads]);

  // Smooth auto-scroll on thread change or newly arrived messages
  useEffect(() => {
    const threadChanged = prevThreadRef.current !== selectedThreadId;
    const countIncreased = messages.length > prevMsgCountRef.current;
    if (threadChanged || countIncreased) {
      messagesEndRef.current?.scrollIntoView({
        behavior: threadChanged ? "auto" : "smooth",
      });
    }
    prevThreadRef.current = selectedThreadId;
    prevMsgCountRef.current = messages.length;
  }, [messages, selectedThreadId]);

  async function handleUploadFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploadingFile(true);
    try {
      const added: PendingFile[] = [];
      for (const file of files) {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/chat/upload", {
          method: "POST",
          body: form,
        });
        const data = (await res.json()) as {
          attachment?: { id: string; fileName: string; kind: string; url?: string };
          attachments?: Array<{ id: string; fileName: string; kind: string; url?: string }>;
          error?: string;
        };
        const att = data.attachment || data.attachments?.[0];
        if (!res.ok || !att) {
          showToast("err", data.error || `Không tải lên được ${file.name}`);
          continue;
        }
        added.push({
          id: att.id,
          fileName: att.fileName,
          kind: att.kind,
          previewUrl: att.kind === "image" ? att.url : undefined,
        });
      }
      if (added.length > 0) {
        setPendingFiles((prev) => [...prev, ...added]);
      }
    } finally {
      setUploadingFile(false);
    }
  }

  async function handleSend() {
    if (!activeAccount || !selectedThread || sending) return;
    const text = composerText.trim();
    const filesToSend = [...pendingFiles];
    if (!text && filesToSend.length === 0) return;

    setSending(true);
    setComposerText("");
    setPendingFiles([]);
    try {
      if (filesToSend.length > 0) {
        const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "send_file",
            threadId: selectedThread.threadId,
            threadType: selectedThread.threadType,
            attachmentIds: filesToSend.map((f) => f.id),
            caption: text,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          setComposerText(text);
          setPendingFiles(filesToSend);
          showToast("err", data.error || "Không gửi được tệp sang Zalo.");
          return;
        }
      } else {
        const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "send",
            threadId: selectedThread.threadId,
            threadType: selectedThread.threadType,
            text,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          setComposerText(text);
          showToast("err", data.error || "Không gửi được tin nhắn Zalo.");
          return;
        }
      }
      await fetchMessages(activeAccount.id, selectedThread.threadId, true);
      void fetchThreads(true);
    } catch {
      setComposerText(text);
      setPendingFiles(filesToSend);
      showToast("err", "Lỗi kết nối khi gửi tin Zalo.");
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  }

  async function handleToggleMonitored() {
    if (!activeAccount || !selectedThread) return;
    const nextVal = !selectedThread.monitored;
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadId: selectedThread.threadId,
          monitored: nextVal,
        }),
      });
      if (res.ok) {
        setThreads((prev) =>
          prev.map((t) =>
            t.id === selectedThread.id ? { ...t, monitored: nextVal } : t
          )
        );
        showToast(
          "ok",
          nextVal
            ? `Đã bật theo dõi AI cho "${getThreadDisplayName(selectedThread)}".`
            : `Đã tắt theo dõi AI cho "${getThreadDisplayName(selectedThread)}".`
        );
      }
    } catch {
      // ignore
    }
  }

  async function handleSummarize() {
    if (!activeAccount || !selectedThread || summarizing) return;
    setSummarizing(true);
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "summarize",
          threadId: selectedThread.threadId,
          limit: 80,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        summary?: string;
        error?: string;
      };
      if (res.ok && data.summary) {
        setAiSummary({ threadId: selectedThread.threadId, text: data.summary });
      } else {
        showToast("err", data.error || "Chưa tóm tắt được cuộc trò chuyện này.");
      }
    } catch {
      showToast("err", "Lỗi khi gọi AI tóm tắt.");
    } finally {
      setSummarizing(false);
    }
  }

  async function handleDraftAiReply() {
    if (!activeAccount || !selectedThread || draftingAi) return;
    setDraftingAi(true);
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "draft_reply",
          threadId: selectedThread.threadId,
          instruction: composerText.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        draft?: string;
        assistantName?: string;
        error?: string;
      };
      if (res.ok && data.draft) {
        setComposerText(data.draft);
        showToast("ok", `${data.assistantName || "Potato AI"} đã soạn sẵn — anh xem lại rồi bấm Gửi nhé!`);
        textareaRef.current?.focus();
      } else {
        showToast("err", data.error || "AI chưa tạo được gợi ý trả lời.");
      }
    } catch {
      showToast("err", "Lỗi khi gọi AI gợi ý trả lời.");
    } finally {
      setDraftingAi(false);
    }
  }

  async function handleSyncContacts() {
    if (!activeAccount || syncingContacts) return;
    setSyncingContacts(true);
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        groupsSynced?: number;
        friendsSynced?: number;
        aliasesSynced?: number;
        error?: string;
      };
      if (res.ok && data.ok) {
        await fetchThreads(true);
        showToast(
          "ok",
          `Đã đồng bộ ${data.groupsSynced || 0} nhóm · ${data.friendsSynced || 0} bạn bè · ${data.aliasesSynced || 0} tên gợi nhớ!`
        );
      } else {
        showToast("err", data.error || "Đồng bộ danh bạ thất bại.");
      }
    } finally {
      setSyncingContacts(false);
    }
  }

  async function handleSyncPhoneHistory() {
    if (!activeAccount || syncingPhoneHistory) return;
    setSyncingPhoneHistory(true);
    showToast(
      "info",
      "📲 Đang gửi yêu cầu đồng bộ lịch sử 14 ngày — anh mở điện thoại Zalo bấm 'Đồng ý / Xác nhận đồng bộ' nhé!",
      15000
    );
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_history", days: 14 }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        conversationsSynced?: number;
        messagesSynced?: number;
        error?: string;
      };
      if (res.ok && data.ok) {
        await fetchThreads(true);
        if (selectedThreadId) {
          await fetchMessages(activeAccount.id, selectedThreadId, true);
        }
        showToast(
          "ok",
          `✅ Đã đồng bộ ${data.messagesSynced || 0} tin nhắn từ ${data.conversationsSynced || 0} cuộc trò chuyện trong 14 ngày qua!`
        );
      } else {
        showToast(
          "err",
          data.error ||
            "Chưa đồng bộ được từ điện thoại (hãy chắc chắn anh đã bấm Đồng ý trên app Zalo điện thoại)."
        );
      }
    } catch {
      showToast("err", "Lỗi kết nối khi đồng bộ lịch sử từ điện thoại.");
    } finally {
      setSyncingPhoneHistory(false);
    }
  }

  function renderMessageBody(content: string, isSelf: boolean) {
    const imgMatch = content.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)(?:\n([\s\S]*))?$/);
    if (imgMatch) {
      const [, alt, url, caption] = imgMatch;
      return (
        <div className="space-y-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={alt || "Hình ảnh Zalo"}
            onClick={() => setZoomImageUrl(url)}
            className="max-w-[280px] sm:max-w-[340px] max-h-[300px] rounded-xl object-cover cursor-zoom-in border border-black/10"
          />
          {caption?.trim() && (
            <div className="whitespace-pre-wrap break-words text-[13px]">
              {caption.trim()}
            </div>
          )}
        </div>
      );
    }

    // Linkify URLs inside regular text
    const parts = content.split(/(https?:\/\/[^\s<>]+)/gi);
    return (
      <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed">
        {parts.map((part, idx) =>
          /^https?:\/\//i.test(part) ? (
            <a
              key={idx}
              href={part}
              target="_blank"
              rel="noreferrer"
              className={`underline inline-flex items-center gap-0.5 break-all ${
                isSelf ? "text-sky-100 hover:text-white" : "text-sky-600 hover:text-sky-700"
              }`}
            >
              {part}
              <ExternalLink className="w-3 h-3 inline shrink-0" />
            </a>
          ) : (
            <span key={idx}>{part}</span>
          )
        )}
      </div>
    );
  }

  // Empty state if no Zalo Personal account is linked yet
  if (!loadingThreads && accounts.length === 0) {
    return (
      <div className="h-full w-full flex items-center justify-center p-6 bg-[#FAF8F5]">
        <div className="max-w-md w-full rounded-2xl border border-[#E7E2DA] bg-white p-7 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-sky-100 text-sky-700 mx-auto flex items-center justify-center">
            <QrCode className="w-7 h-7" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-stone-900">
              Chưa kết nối Zalo Cá Nhân (QR)
            </h2>
            <p className="text-xs text-stone-500 mt-1 leading-relaxed">
              Quét mã QR Zalo 1 lần trong mục <strong>Bot Zalo / Tele</strong> là anh có thể nhắn tin Zalo trực tiếp ngay trên Potato OS (không bị đá phiên Zalo Web), kèm AI tóm tắt &amp; gợi ý trả lời từ Second Brain.
            </p>
          </div>
          {onOpenBotsSetup && (
            <button
              type="button"
              onClick={onOpenBotsSetup}
              className="inline-flex items-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white px-4 py-2.5 text-xs font-semibold transition cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              Mở kết nối Zalo QR ngay
            </button>
          )}
        </div>
      </div>
    );
  }

  const groupCount = accountThreads.filter((t) => t.threadType === 1).length;
  const friendCount = accountThreads.filter((t) => t.threadType === 0).length;
  const monitoredCount = accountThreads.filter((t) => t.monitored).length;

  return (
    <div className="h-full w-full flex flex-col bg-[#FAF8F5] overflow-hidden">
      {/* Top Zalo Bar */}
      <div className="shrink-0 px-3 py-2 bg-[#F5F1EB] border-b border-[#E7E2DA] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setShowThreadList((v) => !v)}
            className="p-1.5 rounded-lg border border-[#DDD6CC] bg-white hover:bg-sky-50 text-stone-700 transition cursor-pointer shrink-0"
            title={showThreadList ? "Ẩn danh sách hội thoại để khung chat rộng hơn" : "Hiện danh sách hội thoại Zalo"}
          >
            {showThreadList ? (
              <PanelLeftClose className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftOpen className="w-3.5 h-3.5" />
            )}
          </button>
          <div className="w-7 h-7 rounded-lg bg-[#0068FF] text-white flex items-center justify-center font-bold text-xs shadow-xs shrink-0">
            Z
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-xs sm:text-sm text-stone-900 truncate">
                Zalo Chat
              </span>
              {activeAccount && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold truncate max-w-[160px] ${
                    activeAccount.connectedLive
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      activeAccount.connectedLive ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                    }`}
                  />
                  <span className="truncate">{activeAccount.displayName || activeAccount.name}</span>
                </span>
              )}
            </div>
            {!compact && (
              <div className="text-[11px] text-stone-500">
                Dùng chung phiên Live với Potato OS — không xung đột Zalo Web · {groupCount} nhóm · {friendCount} bạn bè
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {accounts.length > 1 && (
            <select
              value={selectedAccountId}
              onChange={(e) => {
                setSelectedAccountId(e.target.value);
                setSelectedThreadId("");
              }}
              className="rounded-lg border border-[#DDD6CC] bg-white px-2 py-1 text-[11px] font-medium text-stone-800"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName || a.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={syncingPhoneHistory || !activeAccount}
            onClick={() => void handleSyncPhoneHistory()}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 px-2 py-1.5 text-[11px] font-medium text-sky-800 transition cursor-pointer"
            title="Đồng bộ tin nhắn 14 ngày gần nhất từ Zalo điện thoại vào Potato OS (xác nhận trên điện thoại)"
          >
            {syncingPhoneHistory ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Smartphone className="w-3.5 h-3.5" />
            )}
            {!compact && <span className="hidden xl:inline">Đồng bộ 14 ngày</span>}
          </button>

          <button
            type="button"
            disabled={syncingContacts || !activeAccount}
            onClick={() => void handleSyncContacts()}
            className="inline-flex items-center gap-1 rounded-lg border border-[#DDD6CC] bg-white hover:bg-amber-50 disabled:opacity-50 px-2 py-1.5 text-[11px] font-medium text-stone-700 transition cursor-pointer"
            title="Đồng bộ lại danh sách nhóm, bạn bè và tên gợi nhớ"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${syncingContacts ? "animate-spin text-amber-600" : ""}`}
            />
            {!compact && <span className="hidden xl:inline">Danh bạ</span>}
          </button>

          {onToggleFullScreen && (
            <button
              type="button"
              onClick={onToggleFullScreen}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DDD6CC] bg-white hover:bg-sky-50 px-2 py-1.5 text-[11px] font-medium text-stone-700 transition cursor-pointer"
              title={isFullScreen ? "Thu về chia màn song song với Chat AI" : "Mở rộng Zalo Chat toàn màn hình"}
            >
              {isFullScreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Chia màn</span>
                </>
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg border border-[#DDD6CC] bg-white hover:bg-red-50 hover:text-red-600 text-stone-600 transition cursor-pointer"
              title="Đóng khung Zalo Chat"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Optional Toast Banner */}
      {toast && (
        <div
          className={`shrink-0 mx-4 mt-2 rounded-xl px-3.5 py-2 text-xs font-medium flex items-center justify-between gap-2 border ${
            toast.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : toast.type === "err"
              ? "bg-red-50 border-red-200 text-red-800"
              : "bg-sky-50 border-sky-200 text-sky-900"
          }`}
        >
          <span className="flex items-center gap-1.5">
            {toast.type === "ok" ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{toast.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 2-Column Zalo Web Layout */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT COLUMN: Search + Filter Tabs + Conversations */}
        {showThreadList && (
        <div
          className={`${
            compact ? "w-56 xl:w-64" : "w-80 lg:w-[340px]"
          } shrink-0 border-r border-[#E7E2DA] bg-white flex flex-col min-h-0`}
        >
          <div className="p-3 border-b border-[#EFECE6] space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên gợi nhớ, tên Zalo, nhóm..."
                className="w-full rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] pl-8 pr-8 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-[#0068FF]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1 text-[11px]">
              {(
                [
                  { id: "recent" as FilterTab, label: "Gần đây" },
                  { id: "groups" as FilterTab, label: `Nhóm` },
                  { id: "friends" as FilterTab, label: "Cá nhân" },
                  { id: "monitored" as FilterTab, label: `AI (${monitoredCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`py-1.5 px-1 rounded-lg font-medium transition cursor-pointer truncate ${
                    filterTab === tab.id
                      ? "bg-[#0068FF] text-white shadow-2xs"
                      : "bg-[#F5F1EB] text-stone-600 hover:bg-[#EAE3D9]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#EFECE6]/70">
            {loadingThreads ? (
              <div className="p-6 text-center text-xs text-stone-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#0068FF]" />
                Đang tải danh sách Zalo...
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-6 text-center text-xs text-stone-500">
                Không tìm thấy cuộc trò chuyện nào khớp.
              </div>
            ) : (
              filteredThreads.map((t) => {
                const active = t.threadId === selectedThreadId;
                const displayName = getThreadDisplayName(t);
                const hasAlias = Boolean(t.aliasName && t.aliasName !== t.title);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedThreadId(t.threadId)}
                    className={`w-full text-left px-3 py-2.5 flex items-center gap-2.5 transition cursor-pointer ${
                      active
                        ? "bg-sky-50 border-l-3 border-l-[#0068FF]"
                        : "hover:bg-[#FAF8F5]"
                    }`}
                  >
                    <div className="relative shrink-0">
                      {t.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={t.avatarUrl}
                          alt={displayName}
                          className="w-10 h-10 rounded-full object-cover border border-black/10"
                        />
                      ) : (
                        <div
                          className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold text-white ${
                            t.threadType === 1 ? "bg-indigo-600" : "bg-[#0068FF]"
                          }`}
                        >
                          {getInitials(displayName)}
                        </div>
                      )}
                      {t.threadType === 1 && (
                        <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-indigo-600 text-white flex items-center justify-center border border-white">
                          <Users className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold text-[13px] text-stone-900 truncate">
                          {displayName}
                        </span>
                        <span className="text-[10px] text-stone-400 shrink-0">
                          {formatShortTime(t.lastMessageAt)}
                        </span>
                      </div>

                      {hasAlias && (
                        <div className="text-[10px] text-stone-400 truncate">
                          Tên gốc: {t.title}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-1.5 mt-0.5">
                        <span className="text-[11px] text-stone-500 truncate">
                          {t.lastMessagePreview ||
                            (t.threadType === 1
                              ? `${t.memberCount || 0} thành viên`
                              : "Nhắn tin cá nhân")}
                        </span>
                        {t.monitored && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-semibold shrink-0"
                            title="AI đang theo dõi luồng này"
                          >
                            <Eye className="w-2.5 h-2.5" />
                            AI
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
        )}

        {/* RIGHT COLUMN: Live Zalo Conversation Stream */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#FAF8F5] min-h-0">
          {!selectedThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-stone-500 gap-3">
              <div className="w-16 h-16 rounded-2xl bg-sky-100 text-[#0068FF] flex items-center justify-center">
                <MessageCircle className="w-8 h-8" />
              </div>
              <div className="text-base font-semibold text-stone-800">
                Chọn một cuộc trò chuyện Zalo bên trái để nhắn ngay
              </div>
              <p className="text-xs max-w-md text-stone-500">
                Mọi tin nhắn đi và đến được cập nhật trực tiếp qua phiên Zalo Live trên Potato OS — kèm trợ lý AI tóm tắt &amp; gợi ý câu trả lời 1 chạm.
              </p>
            </div>
          ) : (
            <>
              {/* Active Chat Header */}
              <div className="shrink-0 px-4 py-2.5 bg-white border-b border-[#E7E2DA] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  {selectedThread.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={selectedThread.avatarUrl}
                      alt={getThreadDisplayName(selectedThread)}
                      className="w-9 h-9 rounded-full object-cover border border-black/10 shrink-0"
                    />
                  ) : (
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 ${
                        selectedThread.threadType === 1
                          ? "bg-indigo-600"
                          : "bg-[#0068FF]"
                      }`}
                    >
                      {getInitials(getThreadDisplayName(selectedThread))}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-stone-900 truncate flex items-center gap-1.5">
                      <span>{getThreadDisplayName(selectedThread)}</span>
                      {selectedThread.aliasName &&
                        selectedThread.aliasName !== selectedThread.title && (
                          <span className="text-[11px] font-normal text-stone-400 truncate">
                            ({selectedThread.title})
                          </span>
                        )}
                    </div>
                    <div className="text-[11px] text-stone-500 flex items-center gap-1.5">
                      {selectedThread.threadType === 1 ? (
                        <>
                          <Users className="w-3 h-3" />
                          <span>
                            Hội nhóm · {selectedThread.memberCount || 0} thành viên
                          </span>
                        </>
                      ) : (
                        <>
                          <User className="w-3 h-3" />
                          <span>Chat cá nhân Zalo</span>
                        </>
                      )}
                      <span>· {messages.length} tin đang hiện</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedThread.threadType === 1 && activeAccount && (
                    <button
                      type="button"
                      disabled={loadingGroupHistory}
                      onClick={() =>
                        void handleLoadGroupHistory(
                          activeAccount.id,
                          selectedThread.threadId,
                          false
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5] hover:bg-sky-50 disabled:opacity-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 transition cursor-pointer"
                      title="Kéo 35 tin nhắn gần nhất trực tiếp từ máy chủ Zalo cho nhóm này"
                    >
                      {loadingGroupHistory ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0068FF]" />
                      ) : (
                        <History className="w-3.5 h-3.5 text-[#0068FF]" />
                      )}
                      <span>Tải tin cũ</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleToggleMonitored()}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                      selectedThread.monitored
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : "border-[#DDD6CC] bg-[#FAF8F5] text-stone-600 hover:bg-stone-100"
                    }`}
                    title="Bật để Bot /nhom và AI có thể theo dõi nhóm/chat này"
                  >
                    {selectedThread.monitored ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {selectedThread.monitored ? "AI đang theo dõi" : "Theo dõi AI"}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={summarizing}
                    onClick={() => void handleSummarize()}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 transition cursor-pointer"
                  >
                    {summarizing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>Tóm tắt AI</span>
                  </button>
                </div>
              </div>

              {/* Optional Collapsible AI Summary Card */}
              {aiSummary && aiSummary.threadId === selectedThread.threadId && (
                <div className="shrink-0 mx-4 mt-3 rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 space-y-1.5 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      Tóm tắt AI cho {getThreadDisplayName(selectedThread)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAiSummary(null)}
                      className="text-amber-800 hover:opacity-75 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="text-xs text-stone-800 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                    {aiSummary.text}
                  </div>
                </div>
              )}

              {/* Message Feed */}
              <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-2.5">
                {loadingMsgs && messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-stone-500 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0068FF]" />
                    Đang tải tin nhắn...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center text-xs text-stone-500 gap-2.5 max-w-md mx-auto">
                    <MessageCircle className="w-8 h-8 text-stone-300" />
                    <div className="font-medium text-stone-700">
                      Chưa có tin nhắn nào được lưu cục bộ cho cuộc trò chuyện này
                    </div>
                    <p className="leading-relaxed">
                      Mọi tin nhắn mới gửi/nhận từ bây giờ sẽ hiện ngay lập tức tại đây.
                      {selectedThread.threadType === 1
                        ? ' Anh có thể bấm "Tải tin cũ" ở góc trên để kéo 35 tin gần nhất của nhóm, hoặc bấm "Đồng bộ tin 14 ngày" để kéo toàn bộ lịch sử từ điện thoại.'
                        : ' Anh có thể nhắn tin trực tiếp bên dưới, hoặc bấm "Đồng bộ tin 14 ngày" ở góc trên để kéo lịch sử chat cá nhân từ điện thoại.'}
                    </p>
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const prev = idx > 0 ? messages[idx - 1] : null;
                    const dayCur = formatDayLabel(m.createdAt);
                    const dayPrev = prev ? formatDayLabel(prev.createdAt) : "";
                    const showDay = dayCur && dayCur !== dayPrev;
                    const showSenderName =
                      !m.isSelf &&
                      selectedThread.threadType === 1 &&
                      (!prev || prev.senderId !== m.senderId || showDay);

                    return (
                      <div key={m.id}>
                        {showDay && (
                          <div className="flex justify-center my-3">
                            <span className="px-3 py-0.5 rounded-full bg-stone-200/80 text-[10px] font-medium text-stone-600">
                              {dayCur}
                            </span>
                          </div>
                        )}
                        <div
                          className={`flex ${
                            m.isSelf ? "justify-end" : "justify-start"
                          }`}
                        >
                          <div
                            className={`max-w-[78%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 shadow-2xs ${
                              m.isSelf
                                ? "bg-[#0068FF] text-white rounded-br-md"
                                : "bg-white border border-[#E7E2DA] text-stone-900 rounded-bl-md"
                            }`}
                          >
                            {showSenderName && (
                              <div className="text-[11px] font-semibold text-[#0068FF] mb-0.5">
                                {m.senderName}
                              </div>
                            )}
                            {renderMessageBody(m.content, m.isSelf)}
                            <div
                              className={`text-[10px] mt-1 text-right ${
                                m.isSelf ? "text-sky-100/80" : "text-stone-400"
                              }`}
                            >
                              {formatShortTime(m.createdAt)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Zalo Composer Box */}
              <div className="shrink-0 px-4 pb-3 pt-2 bg-white border-t border-[#E7E2DA]">
                {pendingFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {pendingFiles.map((f) => (
                      <div
                        key={f.id}
                        className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-900"
                      >
                        {f.previewUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={f.previewUrl}
                            alt={f.fileName}
                            className="w-7 h-7 rounded object-cover"
                          />
                        )}
                        <span className="max-w-[180px] truncate font-medium">
                          {f.fileName}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingFiles((prev) =>
                              prev.filter((x) => x.id !== f.id)
                            )
                          }
                          className="text-sky-700 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleUploadFiles(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />

                <div className="flex items-end gap-2">
                  <div className="flex items-center gap-1 pb-1">
                    <button
                      type="button"
                      disabled={uploadingFile}
                      onClick={() => fileInputRef.current?.click()}
                      className="p-2 rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] hover:bg-sky-50 text-stone-700 transition cursor-pointer"
                      title="Đính kèm ảnh, video, PDF hoặc tài liệu gửi thẳng sang Zalo"
                    >
                      {uploadingFile ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#0068FF]" />
                      ) : (
                        <Paperclip className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={draftingAi}
                      onClick={() => void handleDraftAiReply()}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold transition cursor-pointer"
                      title="AI đọc tin nhắn gần nhất + Second Brain rồi soạn sẵn câu trả lời cho anh duyệt trước khi gửi"
                    >
                      {draftingAi ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="w-3.5 h-3.5" />
                      )}
                      <span className="hidden sm:inline">AI gợi ý</span>
                    </button>
                  </div>

                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    onPaste={(e) => {
                      const files = e.clipboardData?.files;
                      if (files && files.length > 0) {
                        e.preventDefault();
                        void handleUploadFiles(files);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={`Nhắn tin tới ${getThreadDisplayName(
                      selectedThread
                    )}... (Enter gửi · Shift+Enter xuống dòng · Ctrl+V dán ảnh)`}
                    className="flex-1 resize-none rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-[#0068FF] max-h-32"
                  />

                  <button
                    type="button"
                    disabled={
                      sending ||
                      uploadingFile ||
                      (!composerText.trim() && pendingFiles.length === 0)
                    }
                    onClick={() => void handleSend()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0068FF] hover:bg-blue-700 disabled:opacity-45 text-white px-4 py-2.5 text-sm font-semibold transition cursor-pointer shrink-0"
                  >
                    {sending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span className="hidden sm:inline">Gửi</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Click-to-zoom Image Lightbox */}
      {zoomImageUrl && (
        <div
          onClick={() => setZoomImageUrl(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-6 cursor-zoom-out"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomImageUrl}
            alt="Phóng to ảnh Zalo"
            className="max-w-full max-h-full rounded-2xl shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
