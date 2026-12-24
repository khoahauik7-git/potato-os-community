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
  Download,
  FileText,
  Film,
  Mic,
  Smile,
  RotateCcw,
  Trash2,
  ThumbsUp,
  Image as ImageIcon,
  Heart,
  Upload,
} from "lucide-react";
import type {
  ZaloMediaInfo,
  ZaloMessageReaction,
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

const AVATAR_BG_PALETTE = [
  "bg-[#0068FF]",
  "bg-indigo-600",
  "bg-emerald-600",
  "bg-amber-600",
  "bg-rose-600",
  "bg-cyan-600",
  "bg-violet-600",
  "bg-teal-600",
];

function getAvatarBg(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_BG_PALETTE[hash % AVATAR_BG_PALETTE.length];
}

const QUICK_REACTIONS = [
  { key: "heart", emoji: "❤️", label: "Tim" },
  { key: "like", emoji: "👍", label: "Thích" },
  { key: "haha", emoji: "😂", label: "Haha" },
  { key: "wow", emoji: "😮", label: "Wow" },
  { key: "cry", emoji: "😢", label: "Buồn" },
  { key: "angry", emoji: "😠", label: "Phẫn nộ" },
] as const;

const EMOJI_CATEGORIES: Array<{
  id: string;
  label: string;
  emojis: string[];
}> = [
  {
    id: "popular",
    label: "Phổ biến",
    emojis: [
      "😀", "😁", "😂", "🤣", "😊", "🥰", "😍", "😘",
      "😉", "😎", "🤔", "😅", "😭", "😮", "😡", "🙏",
      "👍", "👌", "👏", "🤝", "❤️", "🔥", "🎉", "✅",
    ],
  },
  {
    id: "faces",
    label: "Mặt cười",
    emojis: [
      "🙂", "🙃", "😌", "😇", "🤩", "🥳", "😋", "😜",
      "🤪", "🧐", "🤓", "😏", "😒", "😞", "😔", "😢",
      "🥺", "😤", "🤬", "🤯", "😱", "😴", "🤧", "🤒",
    ],
  },
  {
    id: "gestures",
    label: "Cử chỉ & Tim",
    emojis: [
      "👍", "👎", "👊", "✊", "🤞", "✌️", "🤟", "🤘",
      "👋", "🤚", "🖐️", "✋", "💪", "🙌", "👏", "🙏",
      "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔",
    ],
  },
  {
    id: "work",
    label: "Công việc",
    emojis: [
      "✅", "❌", "⚠️", "📌", "📍", "📎", "📄", "📊",
      "📈", "📅", "⏰", "🔔", "💡", "🚀", "🎯", "💼",
      "📞", "📧", "💻", "🛵", "☕", "🍻", "🎁", "💯",
    ],
  },
];

function buildZaloMediaProxyUrl(
  rawUrl: string,
  options?: { download?: boolean; name?: string }
): string {
  const qs = new URLSearchParams({ url: rawUrl });
  if (options?.download) qs.set("download", "1");
  if (options?.name) qs.set("name", options.name);
  return `/api/zalo-personal/media?${qs.toString()}`;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const total = sec > 3600 ? Math.round(sec / 1000) : Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function getFileExtBadge(fileName?: string): {
  label: string;
  color: string;
} {
  const ext = (fileName || "").split(".").pop()?.toLowerCase() || "";
  if (ext === "pdf") return { label: "PDF", color: "bg-red-100 text-red-700" };
  if (ext === "doc" || ext === "docx")
    return { label: "DOC", color: "bg-blue-100 text-blue-700" };
  if (ext === "xls" || ext === "xlsx" || ext === "csv")
    return { label: "XLS", color: "bg-emerald-100 text-emerald-700" };
  if (ext === "ppt" || ext === "pptx")
    return { label: "PPT", color: "bg-orange-100 text-orange-700" };
  if (ext === "zip" || ext === "rar" || ext === "7z")
    return { label: "ZIP", color: "bg-amber-100 text-amber-800" };
  return {
    label: ext ? ext.toUpperCase().slice(0, 4) : "FILE",
    color: "bg-stone-200 text-stone-700",
  };
}

function groupReactions(
  list: ZaloMessageReaction[],
  ownId: string
): Array<{ key: string; emoji: string; count: number; reactedByMe: boolean; names: string[] }> {
  const map = new Map<
    string,
    { key: string; emoji: string; count: number; reactedByMe: boolean; names: string[] }
  >();
  for (const r of list || []) {
    const k = r.emoji || r.key;
    const cur = map.get(k) || {
      key: r.key,
      emoji: r.emoji || "👍",
      count: 0,
      reactedByMe: false,
      names: [],
    };
    cur.count += 1;
    if (ownId && r.userId === ownId) cur.reactedByMe = true;
    if (r.userName) cur.names.push(r.userName);
    map.set(k, cur);
  }
  return Array.from(map.values());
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
  const [zoomImage, setZoomImage] = useState<{
    src: string;
    downloadUrl: string;
    fileName?: string;
  } | null>(null);
  const [openReactMsgId, setOpenReactMsgId] = useState<string | null>(null);
  const [openReactDetailMsgId, setOpenReactDetailMsgId] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [busyMsgId, setBusyMsgId] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState<string>("popular");
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef<number>(0);
  const prevThreadRef = useRef<string>("");
  const selectedThreadIdRef = useRef<string>("");
  const dragCounterRef = useRef<number>(0);
  const autoLoadedGroupsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    selectedThreadIdRef.current = selectedThreadId;
  }, [selectedThreadId]);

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

  // Real-time SSE push stream (instant updates) + lightweight fallback polling
  useEffect(() => {
    if (!isActive || !activeAccount) return;
    const accountId = activeAccount.id;

    let msgRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let threadRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleMsgRefresh = (tid: string) => {
      if (msgRefreshTimer) return;
      msgRefreshTimer = setTimeout(() => {
        msgRefreshTimer = null;
        if (selectedThreadIdRef.current === tid) {
          void fetchMessages(accountId, tid, true);
        }
      }, 120);
    };

    const scheduleThreadRefresh = () => {
      if (threadRefreshTimer) return;
      threadRefreshTimer = setTimeout(() => {
        threadRefreshTimer = null;
        void fetchThreads(true);
      }, 300);
    };

    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/zalo-personal/stream");
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data) as {
            type?: string;
            accountId?: string;
            threadId?: string;
          };
          if (!data || data.type === "ready") return;
          if (data.accountId && data.accountId !== accountId) return;
          if (data.threadId && data.threadId === selectedThreadIdRef.current) {
            scheduleMsgRefresh(data.threadId);
          }
          scheduleThreadRefresh();
        } catch {
          // ignore malformed event
        }
      };
    } catch {
      // fallback to polling below
    }

    const msgTimer = setInterval(() => {
      if (selectedThreadIdRef.current) {
        void fetchMessages(accountId, selectedThreadIdRef.current, true);
      }
    }, 8000);
    const listTimer = setInterval(() => {
      void fetchThreads(true);
    }, 15000);

    return () => {
      if (es) es.close();
      if (msgRefreshTimer) clearTimeout(msgRefreshTimer);
      if (threadRefreshTimer) clearTimeout(threadRefreshTimer);
      clearInterval(msgTimer);
      clearInterval(listTimer);
    };
  }, [isActive, activeAccount, fetchMessages, fetchThreads]);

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
        showToast(
          "ok",
          `Đã đính kèm ${added.length} tệp — bấm Gửi (hoặc Enter) để gửi sang Zalo!`,
          3000
        );
        textareaRef.current?.focus();
      }
    } finally {
      setUploadingFile(false);
    }
  }

  function hasDraggedFiles(e: React.DragEvent): boolean {
    const types = Array.from(e.dataTransfer?.types || []);
    return types.includes("Files");
  }

  function handleDragEnter(e: React.DragEvent) {
    if (!selectedThread || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  }

  function handleDragOver(e: React.DragEvent) {
    if (!selectedThread || !hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!isDraggingFiles) setIsDraggingFiles(true);
  }

  function handleDragLeave(e: React.DragEvent) {
    if (!selectedThread) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFiles(false);
    }
  }

  function handleDropFiles(e: React.DragEvent) {
    if (!selectedThread) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      void handleUploadFiles(files);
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

    // Instant optimistic message for snappy UX when sending text
    const tempId = `temp-${Date.now()}`;
    if (filesToSend.length === 0 && text) {
      setMessages((prev) => [
        ...prev,
        {
          id: tempId,
          accountId: activeAccount.id,
          threadId: selectedThread.threadId,
          threadType: selectedThread.threadType,
          msgId: "",
          cliMsgId: "",
          senderId: activeAccount.ownId || "",
          senderName: activeAccount.displayName || activeAccount.name || "Bạn",
          senderAvatar: activeAccount.avatarUrl || "",
          isSelf: true,
          content: text,
          msgType: "webchat",
          media: null,
          reactions: [],
          isRecalled: false,
          createdAt: new Date().toISOString(),
        },
      ]);
    }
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
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          setComposerText(text);
          showToast("err", data.error || "Không gửi được tin nhắn Zalo.");
          return;
        }
      }
      await fetchMessages(activeAccount.id, selectedThread.threadId, true);
      void fetchThreads(true);
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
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

  async function handleReactMessage(messageId: string, reactionKey: string) {
    if (!activeAccount || busyMsgId === messageId) return;
    setOpenReactMsgId(null);
    setBusyMsgId(messageId);
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "react",
          messageId,
          reaction: reactionKey,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        reactions?: ZaloMessageReaction[];
        error?: string;
      };
      if (res.ok && data.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, reactions: data.reactions || [] }
              : m
          )
        );
      } else {
        showToast("err", data.error || "Không thả cảm xúc được cho tin nhắn này.");
      }
    } catch {
      showToast("err", "Lỗi kết nối khi thả cảm xúc Zalo.");
    } finally {
      setBusyMsgId(null);
    }
  }

  async function handleRecallMessage(messageId: string) {
    if (!activeAccount || busyMsgId === messageId) return;
    if (messageId.startsWith("temp-")) {
      showToast("info", "Tin nhắn đang gửi lên Zalo — anh đợi 1 giây rồi bấm Thu hồi nhé!");
      return;
    }
    setOpenReactMsgId(null);
    setBusyMsgId(messageId);
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "recall",
          messageId,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  isRecalled: true,
                  content: "Tin nhắn đã được thu hồi",
                  media: null,
                  reactions: [],
                }
              : m
          )
        );
        showToast("ok", "Đã thu hồi tin nhắn trên Zalo!");
      } else {
        showToast("err", data.error || "Không thu hồi được tin nhắn này.");
      }
    } catch {
      showToast("err", "Lỗi kết nối khi thu hồi tin nhắn.");
    } finally {
      setBusyMsgId(null);
    }
  }

  async function handleDeleteMessage(messageId: string) {
    if (!activeAccount || busyMsgId === messageId) return;
    setOpenReactMsgId(null);
    setBusyMsgId(messageId);
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete_message",
          messageId,
          onlyMe: true,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        remoteDeleted?: boolean;
        error?: string;
      };
      if (res.ok && data.ok) {
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
        showToast(
          "ok",
          data.remoteDeleted
            ? "Đã xóa tin nhắn ở phía anh trên Zalo!"
            : "Đã xóa tin nhắn khỏi khung chat."
        );
      } else {
        showToast("err", data.error || "Không xóa được tin nhắn này.");
      }
    } catch {
      showToast("err", "Lỗi kết nối khi xóa tin nhắn.");
    } finally {
      setBusyMsgId(null);
    }
  }

  async function handleSendQuickLike() {
    if (!activeAccount || !selectedThread || sending) return;
    setSending(true);
    try {
      const res = await fetch(`/api/zalo-personal/${activeAccount.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send",
          threadId: selectedThread.threadId,
          threadType: selectedThread.threadType,
          text: "👍",
        }),
      });
      if (res.ok) {
        await fetchMessages(activeAccount.id, selectedThread.threadId, true);
        void fetchThreads(true);
      }
    } finally {
      setSending(false);
    }
  }

  function insertEmoji(emoji: string) {
    const el = textareaRef.current;
    if (!el) {
      setComposerText((prev) => prev + emoji);
      return;
    }
    const start = el.selectionStart ?? composerText.length;
    const end = el.selectionEnd ?? composerText.length;
    const next =
      composerText.slice(0, start) + emoji + composerText.slice(end);
    setComposerText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  }

  function renderMediaContent(media: ZaloMediaInfo, isSelf: boolean) {
    const proxyViewUrl = buildZaloMediaProxyUrl(media.url, {
      name: media.fileName,
    });
    const proxyDownloadUrl = buildZaloMediaProxyUrl(media.url, {
      download: true,
      name: media.fileName,
    });

    if (media.kind === "sticker") {
      return (
        <div className="py-0.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={proxyViewUrl}
            alt="Sticker Zalo"
            onError={(e) => {
              const img = e.currentTarget;
              if (img.dataset.fallback !== "1") {
                img.dataset.fallback = "1";
                img.src = media.url;
              }
            }}
            className="w-28 h-28 object-contain select-none"
          />
        </div>
      );
    }

    if (media.kind === "image") {
      const proxyThumbUrl = media.thumb
        ? buildZaloMediaProxyUrl(media.thumb)
        : "";
      const imgFailed = Boolean(failedImages[media.url]);

      return (
        <div className="space-y-1.5">
          {imgFailed ? (
            <div
              className={`rounded-xl border px-3 py-2 text-xs space-y-1.5 ${
                isSelf
                  ? "bg-white/15 border-white/25 text-white"
                  : "bg-[#FAF8F5] border-[#E7E2DA] text-stone-700"
              }`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                <ImageIcon className="w-4 h-4 shrink-0" />
                <span>Không hiển thị được ảnh xem trước</span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={media.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline font-semibold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  Mở ảnh gốc
                </a>
                <a
                  href={proxyDownloadUrl}
                  download={media.fileName || "zalo-image.jpg"}
                  className="underline font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  Tải về
                </a>
              </div>
            </div>
          ) : (
            <div className="relative group/media inline-block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={proxyViewUrl}
                alt={media.fileName || "Hình ảnh Zalo"}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const img = e.currentTarget;
                  const step = Number(img.dataset.fallbackStep || "0");
                  const candidates = [
                    proxyThumbUrl,
                    media.url,
                    media.thumb || "",
                  ].filter((u) => Boolean(u) && u !== img.src);
                  if (step < candidates.length) {
                    img.dataset.fallbackStep = String(step + 1);
                    img.src = candidates[step];
                  } else {
                    setFailedImages((prev) => ({ ...prev, [media.url]: true }));
                  }
                }}
                onClick={() =>
                  setZoomImage({
                    src: proxyViewUrl,
                    downloadUrl: proxyDownloadUrl,
                    fileName: media.fileName,
                  })
                }
                className="max-w-[260px] sm:max-w-[320px] max-h-[300px] rounded-xl object-cover cursor-zoom-in border border-black/10 bg-black/5"
              />
              <a
                href={proxyDownloadUrl}
                download={media.fileName || "zalo-image.jpg"}
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-2 right-2 opacity-0 group-hover/media:opacity-100 transition inline-flex items-center gap-1 rounded-lg bg-black/70 hover:bg-black/85 text-white px-2 py-1 text-[11px] font-medium shadow-sm"
                title="Tải ảnh về máy"
              >
                <Download className="w-3 h-3" />
                <span>Tải</span>
              </a>
            </div>
          )}
          {media.caption?.trim() && (
            <div className="whitespace-pre-wrap break-words text-[13px]">
              {media.caption.trim()}
            </div>
          )}
        </div>
      );
    }

    if (media.kind === "video") {
      const posterUrl = media.thumb
        ? buildZaloMediaProxyUrl(media.thumb)
        : undefined;
      return (
        <div className="space-y-1.5">
          <div className="rounded-xl overflow-hidden border border-black/15 bg-black max-w-[300px] sm:max-w-[360px]">
            <video
              controls
              preload="metadata"
              poster={posterUrl}
              className="w-full max-h-[280px] bg-black"
            >
              <source src={proxyViewUrl} />
            </video>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span
              className={`inline-flex items-center gap-1 truncate ${
                isSelf ? "text-sky-100" : "text-stone-500"
              }`}
            >
              <Film className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{media.fileName || "Video Zalo"}</span>
              {media.duration ? <span>· {formatDuration(media.duration)}</span> : null}
              {media.fileSize ? <span>· {formatFileSize(media.fileSize)}</span> : null}
            </span>
            <a
              href={proxyDownloadUrl}
              download={media.fileName || "zalo-video.mp4"}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold shrink-0 transition ${
                isSelf
                  ? "bg-white/20 hover:bg-white/30 text-white"
                  : "bg-sky-50 hover:bg-sky-100 text-sky-700"
              }`}
            >
              <Download className="w-3 h-3" />
              Tải video
            </a>
          </div>
          {media.caption?.trim() && (
            <div className="whitespace-pre-wrap break-words text-[13px]">
              {media.caption.trim()}
            </div>
          )}
        </div>
      );
    }

    if (media.kind === "voice") {
      return (
        <div className="space-y-1.5 min-w-[230px]">
          <div className="flex items-center gap-1.5 text-[11px] font-medium">
            <Mic className="w-3.5 h-3.5 shrink-0" />
            <span>Tin nhắn thoại</span>
            {media.duration ? <span>({formatDuration(media.duration)})</span> : null}
          </div>
          <audio
            controls
            preload="metadata"
            src={proxyViewUrl}
            className="w-full max-w-[260px] h-9"
          />
          <div className="flex justify-end">
            <a
              href={proxyDownloadUrl}
              download={media.fileName || "zalo-voice.m4a"}
              className={`inline-flex items-center gap-1 text-[11px] font-medium underline ${
                isSelf ? "text-sky-100 hover:text-white" : "text-sky-700"
              }`}
            >
              <Download className="w-3 h-3" />
              Tải ghi âm
            </a>
          </div>
        </div>
      );
    }

    // File attachment card (PDF, Word, Excel, ZIP, etc.)
    const badge = getFileExtBadge(media.fileName);
    const sizeText = formatFileSize(media.fileSize);
    return (
      <div className="space-y-1.5 min-w-[220px] max-w-[320px]">
        <div
          className={`flex items-center gap-2.5 rounded-xl p-2.5 border ${
            isSelf
              ? "bg-white/15 border-white/25"
              : "bg-[#FAF8F5] border-[#E7E2DA]"
          }`}
        >
          <div
            className={`w-10 h-10 rounded-xl flex flex-col items-center justify-center font-bold text-[10px] shrink-0 ${badge.color}`}
          >
            <FileText className="w-4 h-4 mb-0.5" />
            <span>{badge.label}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div
              className={`text-xs font-semibold truncate ${
                isSelf ? "text-white" : "text-stone-900"
              }`}
              title={media.fileName || "Tệp đính kèm"}
            >
              {media.fileName || "Tệp đính kèm Zalo"}
            </div>
            <div
              className={`text-[10px] mt-0.5 ${
                isSelf ? "text-sky-100/80" : "text-stone-500"
              }`}
            >
              {sizeText ? `${sizeText} · ` : ""}Tệp Zalo
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <a
              href={proxyViewUrl}
              target="_blank"
              rel="noreferrer"
              className={`p-1.5 rounded-lg transition ${
                isSelf
                  ? "bg-white/20 hover:bg-white/30 text-white"
                  : "bg-white hover:bg-sky-50 text-stone-700 border border-[#DDD6CC]"
              }`}
              title="Mở xem tệp"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href={proxyDownloadUrl}
              download={media.fileName || "zalo-file"}
              className={`p-1.5 rounded-lg transition ${
                isSelf
                  ? "bg-white text-[#0068FF] hover:bg-sky-50"
                  : "bg-[#0068FF] hover:bg-blue-700 text-white"
              }`}
              title="Tải tệp về máy"
            >
              <Download className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
        {media.caption?.trim() && (
          <div className="whitespace-pre-wrap break-words text-[13px]">
            {media.caption.trim()}
          </div>
        )}
      </div>
    );
  }

  function renderMessageBody(msg: ZaloPersonalMessageRecord) {
    if (msg.isRecalled) {
      return (
        <div
          className={`flex items-center gap-1.5 italic text-xs ${
            msg.isSelf ? "text-sky-100/85" : "text-stone-400"
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
          <span>Tin nhắn đã được thu hồi</span>
        </div>
      );
    }

    if (msg.media) {
      return renderMediaContent(msg.media, msg.isSelf);
    }

    const content = msg.content;
    const isSelf = msg.isSelf;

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
                  className={`inline-flex items-center gap-1.5 rounded-full pl-1 pr-2 py-0.5 text-[10px] font-semibold truncate max-w-[180px] ${
                    activeAccount.connectedLive
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {activeAccount.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={activeAccount.avatarUrl}
                      alt={activeAccount.displayName || activeAccount.name}
                      className="w-4 h-4 rounded-full object-cover shrink-0 border border-black/10"
                    />
                  ) : (
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ml-1 ${
                        activeAccount.connectedLive ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                      }`}
                    />
                  )}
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

        {/* RIGHT COLUMN: Live Zalo Conversation Stream (supports Drag & Drop from Desktop) */}
        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDropFiles}
          className="relative flex-1 min-w-0 flex flex-col bg-[#FAF8F5] min-h-0"
        >
          {isDraggingFiles && selectedThread && (
            <div className="absolute inset-0 z-40 bg-[#0068FF]/15 backdrop-blur-[2px] border-2 border-dashed border-[#0068FF] rounded-xl m-2 flex flex-col items-center justify-center gap-2 pointer-events-none">
              <div className="w-14 h-14 rounded-2xl bg-[#0068FF] text-white flex items-center justify-center shadow-lg">
                <Upload className="w-7 h-7" />
              </div>
              <div className="text-sm font-bold text-[#0068FF] bg-white/95 px-4 py-1.5 rounded-full shadow-sm">
                Thả ảnh, video hoặc tệp vào đây để gửi tới {getThreadDisplayName(selectedThread)}
              </div>
            </div>
          )}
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
                    const next = idx < messages.length - 1 ? messages[idx + 1] : null;
                    const dayCur = formatDayLabel(m.createdAt);
                    const dayPrev = prev ? formatDayLabel(prev.createdAt) : "";
                    const dayNext = next ? formatDayLabel(next.createdAt) : "";
                    const showDay = dayCur && dayCur !== dayPrev;
                    const showSenderName =
                      !m.isSelf &&
                      selectedThread.threadType === 1 &&
                      (!prev || prev.senderId !== m.senderId || showDay);

                    // Show sender avatar on the last bubble of each consecutive run (Zalo PC/Web style)
                    const isLastInSenderGroup =
                      !next ||
                      next.isSelf !== m.isSelf ||
                      next.senderId !== m.senderId ||
                      (dayNext && dayNext !== dayCur);

                    const resolvedAvatar = m.isSelf
                      ? m.senderAvatar || activeAccount?.avatarUrl || ""
                      : m.senderAvatar ||
                        (selectedThread.threadType === 0 ? selectedThread.avatarUrl || "" : "");

                    const isSticker = m.media?.kind === "sticker" && !m.isRecalled;
                    const groupedReacts = groupReactions(
                      m.reactions || [],
                      activeAccount?.ownId || ""
                    );
                    const isReactOpen = openReactMsgId === m.id;
                    const isBusy = busyMsgId === m.id;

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
                          className={`group/msg flex items-end gap-2 ${
                            m.isSelf ? "justify-end" : "justify-start"
                          } ${groupedReacts.length > 0 ? "mb-2.5" : ""}`}
                        >
                          {/* Incoming Sender Avatar on LEFT */}
                          {!m.isSelf && (
                            <div className="w-7 shrink-0 flex items-end">
                              {isLastInSenderGroup ? (
                                resolvedAvatar ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={resolvedAvatar}
                                    alt={m.senderName}
                                    title={m.senderName}
                                    className="w-7 h-7 rounded-full object-cover border border-black/10 shadow-2xs"
                                  />
                                ) : (
                                  <div
                                    title={m.senderName}
                                    className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white shadow-2xs ${getAvatarBg(
                                      m.senderId || m.senderName
                                    )}`}
                                  >
                                    {getInitials(m.senderName)}
                                  </div>
                                )
                              ) : null}
                            </div>
                          )}

                          {/* Hover Actions on LEFT side for self messages */}
                          {m.isSelf && !m.isRecalled && (
                            <div className="relative flex items-center gap-0.5 opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 transition shrink-0 pb-1">
                              {isReactOpen && (
                                <div className="absolute bottom-full right-0 mb-1.5 z-30 flex items-center gap-0.5 rounded-full border border-[#DDD6CC] bg-white px-2 py-1 shadow-lg">
                                  {QUICK_REACTIONS.map((rx) => (
                                    <button
                                      key={rx.key}
                                      type="button"
                                      onClick={() =>
                                        void handleReactMessage(m.id, rx.key)
                                      }
                                      className="w-7 h-7 rounded-full hover:bg-stone-100 hover:scale-125 transition flex items-center justify-center text-base cursor-pointer"
                                      title={rx.label}
                                    >
                                      {rx.emoji}
                                    </button>
                                  ))}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleReactMessage(m.id, "none")
                                    }
                                    className="w-6 h-6 rounded-full hover:bg-red-50 text-stone-400 hover:text-red-500 flex items-center justify-center text-xs cursor-pointer"
                                    title="Bỏ biểu cảm"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  setOpenReactMsgId(isReactOpen ? null : m.id)
                                }
                                className="p-1.5 rounded-full border border-[#E7E2DA] bg-white hover:bg-rose-50 hover:text-rose-500 text-stone-500 shadow-2xs transition cursor-pointer"
                                title="Thả tim / cảm xúc"
                              >
                                <Heart className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRecallMessage(m.id)}
                                className="p-1.5 rounded-full border border-[#E7E2DA] bg-white hover:bg-amber-50 hover:text-amber-700 text-stone-500 shadow-2xs transition cursor-pointer"
                                title="Thu hồi tin nhắn trên Zalo"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteMessage(m.id)}
                                className="p-1.5 rounded-full border border-[#E7E2DA] bg-white hover:bg-red-50 hover:text-red-600 text-stone-500 shadow-2xs transition cursor-pointer"
                                title="Xóa tin nhắn"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}

                          <div
                            className={`relative max-w-[78%] sm:max-w-[70%] ${
                              isSticker
                                ? "px-1 py-0.5"
                                : `rounded-2xl px-3.5 py-2 shadow-2xs ${
                                    m.isSelf
                                      ? "bg-[#0068FF] text-white rounded-br-md"
                                      : "bg-white border border-[#E7E2DA] text-stone-900 rounded-bl-md"
                                  }`
                            }`}
                          >
                            {showSenderName && (
                              <div className="text-[11px] font-semibold text-[#0068FF] mb-0.5">
                                {m.senderName}
                              </div>
                            )}
                            {renderMessageBody(m)}
                            <div
                              className={`text-[10px] mt-1 text-right ${
                                isSticker
                                  ? "text-stone-400"
                                  : m.isSelf
                                  ? "text-sky-100/80"
                                  : "text-stone-400"
                              }`}
                            >
                              {formatShortTime(m.createdAt)}
                            </div>

                            {/* Reaction Pills + Click to see WHO reacted */}
                            {groupedReacts.length > 0 && (
                              <div
                                className={`absolute -bottom-3 ${
                                  m.isSelf ? "right-2" : "left-2"
                                } flex items-center gap-1 z-10`}
                              >
                                {groupedReacts.map((gr) => (
                                  <button
                                    key={gr.emoji}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setOpenReactDetailMsgId((cur) =>
                                        cur === m.id ? null : m.id
                                      );
                                    }}
                                    className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] border shadow-xs transition cursor-pointer ${
                                      gr.reactedByMe
                                        ? "bg-sky-50 border-sky-300 text-sky-900"
                                        : "bg-white border-[#DDD6CC] text-stone-700"
                                    }`}
                                    title={
                                      gr.names.length > 0
                                        ? `${gr.names.join(", ")} — Bấm để xem chi tiết`
                                        : "Bấm để xem ai đã thả cảm xúc"
                                    }
                                  >
                                    <span>{gr.emoji}</span>
                                    {gr.count > 1 && (
                                      <span className="font-semibold text-[10px]">
                                        {gr.count}
                                      </span>
                                    )}
                                  </button>
                                ))}

                                {openReactDetailMsgId === m.id && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className={`absolute bottom-full ${
                                      m.isSelf ? "right-0" : "left-0"
                                    } mb-2 z-40 w-60 rounded-2xl border border-[#DDD6CC] bg-white text-stone-900 shadow-xl overflow-hidden`}
                                  >
                                    <div className="flex items-center justify-between px-3 py-2 border-b border-[#EFECE6] bg-[#FAF8F5]">
                                      <span className="text-[11px] font-bold text-stone-800">
                                        Biểu cảm ({(m.reactions || []).length})
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setOpenReactDetailMsgId(null)}
                                        className="text-stone-400 hover:text-stone-700 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                    <div className="max-h-48 overflow-y-auto divide-y divide-[#F2EFE9]">
                                      {(m.reactions || []).map((rx, rxIdx) => (
                                        <div
                                          key={`${rx.userId}-${rxIdx}`}
                                          className="flex items-center justify-between gap-2 px-3 py-1.5"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            {rx.userAvatar ? (
                                              // eslint-disable-next-line @next/next/no-img-element
                                              <img
                                                src={rx.userAvatar}
                                                alt={rx.userName || "Thành viên"}
                                                className="w-6 h-6 rounded-full object-cover border border-black/10 shrink-0"
                                              />
                                            ) : (
                                              <div
                                                className={`w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold text-white shrink-0 ${getAvatarBg(
                                                  rx.userId || rx.userName || "U"
                                                )}`}
                                              >
                                                {getInitials(rx.userName || "Z")}
                                              </div>
                                            )}
                                            <span className="text-xs font-medium text-stone-800 truncate">
                                              {rx.userName || `Zalo ${rx.userId.slice(-4)}`}
                                            </span>
                                          </div>
                                          <span className="text-sm shrink-0">
                                            {rx.emoji || "👍"}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="px-2.5 py-1.5 border-t border-[#EFECE6] bg-[#FAF8F5] flex items-center justify-between gap-1">
                                      <div className="flex items-center gap-0.5">
                                        {QUICK_REACTIONS.map((qrx) => (
                                          <button
                                            key={qrx.key}
                                            type="button"
                                            onClick={() => {
                                              setOpenReactDetailMsgId(null);
                                              void handleReactMessage(m.id, qrx.key);
                                            }}
                                            className="w-6 h-6 rounded-full hover:bg-stone-200/70 flex items-center justify-center text-xs cursor-pointer"
                                            title={qrx.label}
                                          >
                                            {qrx.emoji}
                                          </button>
                                        ))}
                                      </div>
                                      {(m.reactions || []).some(
                                        (rx) => rx.userId === activeAccount?.ownId
                                      ) && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenReactDetailMsgId(null);
                                            void handleReactMessage(m.id, "none");
                                          }}
                                          className="text-[10px] font-semibold text-red-600 hover:underline cursor-pointer"
                                        >
                                          Bỏ
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Hover Actions on RIGHT side for received messages */}
                          {!m.isSelf && !m.isRecalled && (
                            <div className="relative flex items-center gap-0.5 opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 transition shrink-0 pb-1">
                              {isReactOpen && (
                                <div className="absolute bottom-full left-0 mb-1.5 z-30 flex items-center gap-0.5 rounded-full border border-[#DDD6CC] bg-white px-2 py-1 shadow-lg">
                                  {QUICK_REACTIONS.map((rx) => (
                                    <button
                                      key={rx.key}
                                      type="button"
                                      onClick={() =>
                                        void handleReactMessage(m.id, rx.key)
                                      }
                                      className="w-7 h-7 rounded-full hover:bg-stone-100 hover:scale-125 transition flex items-center justify-center text-base cursor-pointer"
                                      title={rx.label}
                                    >
                                      {rx.emoji}
                                    </button>
                                  ))}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleReactMessage(m.id, "none")
                                    }
                                    className="w-6 h-6 rounded-full hover:bg-red-50 text-stone-400 hover:text-red-500 flex items-center justify-center text-xs cursor-pointer"
                                    title="Bỏ biểu cảm"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  setOpenReactMsgId(isReactOpen ? null : m.id)
                                }
                                className="p-1.5 rounded-full border border-[#E7E2DA] bg-white hover:bg-rose-50 hover:text-rose-500 text-stone-500 shadow-2xs transition cursor-pointer"
                                title="Thả tim / cảm xúc"
                              >
                                <Heart className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleReactMessage(m.id, "like")}
                                className="p-1.5 rounded-full border border-[#E7E2DA] bg-white hover:bg-sky-50 hover:text-[#0068FF] text-stone-500 shadow-2xs transition cursor-pointer"
                                title="Thả Like nhanh"
                              >
                                <ThumbsUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteMessage(m.id)}
                                className="p-1.5 rounded-full border border-[#E7E2DA] bg-white hover:bg-red-50 hover:text-red-600 text-stone-500 shadow-2xs transition cursor-pointer"
                                title="Xóa tin nhắn ở phía mình"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}

                          {/* Self Account Avatar on RIGHT */}
                          {m.isSelf && (
                            <div className="w-7 shrink-0 flex items-end">
                              {isLastInSenderGroup ? (
                                resolvedAvatar ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={resolvedAvatar}
                                    alt={m.senderName}
                                    title={m.senderName}
                                    className="w-7 h-7 rounded-full object-cover border border-black/10 shadow-2xs"
                                  />
                                ) : (
                                  <div
                                    title={m.senderName}
                                    className="w-7 h-7 rounded-full bg-[#0068FF] flex items-center justify-center text-[10px] font-bold text-white shadow-2xs"
                                  >
                                    {getInitials(
                                      activeAccount?.displayName ||
                                        m.senderName ||
                                        "Tôi"
                                    )}
                                  </div>
                                )
                              ) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Zalo Composer Box with Zalo-Style Bottom Action Toolbar */}
              <div className="shrink-0 relative px-3 sm:px-4 pb-3 pt-1.5 bg-white border-t border-[#E7E2DA]">
                {/* Emoji Picker Popover */}
                {showEmojiPicker && (
                  <div className="absolute bottom-full left-3 mb-2 z-40 w-[300px] sm:w-[330px] rounded-2xl border border-[#DDD6CC] bg-white shadow-xl overflow-hidden">
                    <div className="flex items-center justify-between px-3 py-2 border-b border-[#EFECE6] bg-[#FAF8F5]">
                      <div className="flex items-center gap-1">
                        {EMOJI_CATEGORIES.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setEmojiCategory(cat.id)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                              emojiCategory === cat.id
                                ? "bg-[#0068FF] text-white"
                                : "text-stone-600 hover:bg-stone-200/70"
                            }`}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowEmojiPicker(false)}
                        className="p-1 rounded-lg text-stone-400 hover:text-stone-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="p-2.5 grid grid-cols-8 gap-1 max-h-48 overflow-y-auto">
                      {(
                        EMOJI_CATEGORIES.find((c) => c.id === emojiCategory) ||
                        EMOJI_CATEGORIES[0]
                      ).emojis.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => insertEmoji(em)}
                          className="w-8 h-8 rounded-lg hover:bg-sky-50 hover:scale-115 transition flex items-center justify-center text-lg cursor-pointer"
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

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
                <input
                  ref={mediaInputRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleUploadFiles(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />

                {/* Zalo-style Icon Toolbar Row */}
                <div className="flex items-center justify-between gap-2 pb-1.5 mb-1 border-b border-[#F2EFE9]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker((v) => !v)}
                      className={`p-1.5 rounded-lg transition cursor-pointer ${
                        showEmojiPicker
                          ? "bg-sky-100 text-[#0068FF]"
                          : "text-stone-600 hover:bg-stone-100"
                      }`}
                      title="Chèn biểu cảm / Emoji"
                    >
                      <Smile className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      disabled={uploadingFile}
                      onClick={() => mediaInputRef.current?.click()}
                      className="p-1.5 rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-50 transition cursor-pointer"
                      title="Gửi hình ảnh hoặc video"
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      disabled={uploadingFile}
                      onClick={() => fileInputRef.current?.click()}
                      className="p-1.5 rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-50 transition cursor-pointer"
                      title="Đính kèm tệp PDF, Word, Excel, ZIP..."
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
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold transition cursor-pointer ml-1"
                      title="AI đọc tin nhắn gần nhất + Second Brain rồi soạn sẵn câu trả lời cho anh duyệt trước khi gửi"
                    >
                      {draftingAi ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="w-3.5 h-3.5" />
                      )}
                      <span>AI gợi ý</span>
                    </button>
                  </div>

                  {/* Quick Emoji Strip */}
                  <div className="hidden sm:flex items-center gap-0.5">
                    {["👍", "❤️", "😂", "🙏", "🔥", "👌"].map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => insertEmoji(em)}
                        className="w-7 h-7 rounded-lg hover:bg-stone-100 transition text-sm flex items-center justify-center cursor-pointer"
                        title={`Chèn ${em}`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-end gap-2">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    onFocus={() => setShowEmojiPicker(false)}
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
                    )}... (Enter gửi · Kéo thả file / Ctrl+V dán ảnh)`}
                    className="flex-1 resize-none rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] px-3.5 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-[#0068FF] max-h-32"
                  />

                  {!composerText.trim() && pendingFiles.length === 0 ? (
                    <button
                      type="button"
                      disabled={sending || uploadingFile}
                      onClick={() => void handleSendQuickLike()}
                      className="inline-flex items-center justify-center rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[#0068FF] px-3.5 py-2 text-base transition cursor-pointer shrink-0"
                      title="Gửi nhanh biểu tượng Thích (👍) như Zalo"
                    >
                      {sending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ThumbsUp className="w-4 h-4 fill-current" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={sending || uploadingFile}
                      onClick={() => void handleSend()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0068FF] hover:bg-blue-700 disabled:opacity-45 text-white px-4 py-2 text-sm font-semibold transition cursor-pointer shrink-0"
                    >
                      {sending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      <span className="hidden sm:inline">Gửi</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Click-to-zoom Image Lightbox with Download */}
      {zoomImage && (
        <div
          onClick={() => setZoomImage(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex flex-col items-center justify-center p-4 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-2 mb-3"
          >
            <a
              href={zoomImage.downloadUrl}
              download={zoomImage.fileName || "zalo-image.jpg"}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0068FF] hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-semibold shadow-lg transition"
            >
              <Download className="w-4 h-4" />
              Tải ảnh về máy
            </a>
            <button
              type="button"
              onClick={() => setZoomImage(null)}
              className="inline-flex items-center gap-1 rounded-xl bg-white/15 hover:bg-white/25 text-white px-3 py-2 text-xs font-medium cursor-pointer transition"
            >
              <X className="w-4 h-4" />
              Đóng
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomImage.src}
            alt={zoomImage.fileName || "Phóng to ảnh Zalo"}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[82vh] rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}
    </div>
  );
}
