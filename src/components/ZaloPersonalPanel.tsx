"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  MessageSquare,
  Play,
  Power,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import type { ScheduledMessageRecord } from "@/lib/zalo-scheduler";
import type { ProjectRecord } from "@/lib/projects";
import type {
  ZaloPersonalAccountRecord,
  ZaloPersonalMessageRecord,
  ZaloPersonalThreadRecord,
  ZaloReplyMode,
} from "@/lib/zalo-personal";

interface QrSessionPublic {
  sessionId: string;
  accountName: string;
  status:
    | "starting"
    | "qr_ready"
    | "scanned"
    | "connected"
    | "expired"
    | "declined"
    | "error";
  qrDataUrl: string;
  scannedName: string;
  scannedAvatar: string;
  accountId: string | null;
  error: string;
}

export default function ZaloPersonalPanel({
  projects = [],
}: {
  projects?: ProjectRecord[];
}) {
  const [accounts, setAccounts] = useState<ZaloPersonalAccountRecord[]>([]);
  const [threads, setThreads] = useState<ZaloPersonalThreadRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [threadFilter, setThreadFilter] = useState<
    "monitored" | "groups" | "users" | "all"
  >("groups");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [notice, setNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // QR login state
  const [qrOpen, setQrOpen] = useState(false);
  const [qrAccountName, setQrAccountName] = useState("");
  const [qrSession, setQrSession] = useState<QrSessionPublic | null>(null);
  const [qrBusy, setQrBusy] = useState(false);

  // Sync / AI summary / Message viewer state
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [summarizingThreadId, setSummarizingThreadId] = useState<string | null>(
    null
  );
  const [summaryBox, setSummaryBox] = useState<{
    threadTitle: string;
    messageCount: number;
    summary: string;
  } | null>(null);

  const [viewingThread, setViewingThread] =
    useState<ZaloPersonalThreadRecord | null>(null);
  const [threadMessages, setThreadMessages] = useState<
    ZaloPersonalMessageRecord[]
  >([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [manualText, setManualText] = useState("");
  const [sendingManual, setSendingManual] = useState(false);
  const [schedules, setSchedules] = useState<ScheduledMessageRecord[]>([]);
  const [schedBusyId, setSchedBusyId] = useState<string | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [res, schedRes] = await Promise.all([
        fetch("/api/zalo-personal", { cache: "no-store" }),
        fetch("/api/schedules", { cache: "no-store" }),
      ]);
      if (res.ok) {
        const json = (await res.json()) as {
          accounts: ZaloPersonalAccountRecord[];
          threads: ZaloPersonalThreadRecord[];
        };
        setAccounts(json.accounts || []);
        setThreads(json.threads || []);
        setSelectedAccountId((prev) => {
          if (prev && json.accounts.some((a) => a.id === prev)) return prev;
          return json.accounts[0]?.id || "";
        });
      }
      if (schedRes.ok) {
        const sj = (await schedRes.json()) as {
          schedules?: ScheduledMessageRecord[];
        };
        setSchedules(sj.schedules || []);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const t = setInterval(() => loadData(true), 8000);
    return () => clearInterval(t);
  }, [loadData]);

  // Poll active QR session
  useEffect(() => {
    if (!qrSession?.sessionId) return;
    if (
      qrSession.status === "connected" ||
      qrSession.status === "expired" ||
      qrSession.status === "declined" ||
      qrSession.status === "error"
    ) {
      return;
    }

    const timer = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/zalo-personal/qr?sessionId=${encodeURIComponent(
            qrSession.sessionId
          )}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const json = (await res.json()) as { session?: QrSessionPublic };
        if (json.session) {
          setQrSession(json.session);
          if (json.session.status === "connected") {
            setNotice({
              type: "ok",
              text: "Đăng nhập Zalo Cá Nhân bằng mã QR thành công! Đang tự động tải danh sách Hội nhóm & Cá nhân...",
            });
            setQrOpen(false);
            setQrSession(null);
            await loadData(false);
          }
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1500);

    return () => clearInterval(timer);
  }, [qrSession, loadData]);

  async function handleStartQr() {
    setQrBusy(true);
    setNotice(null);
    try {
      if (qrSession?.sessionId) {
        await fetch(
          `/api/zalo-personal/qr?sessionId=${encodeURIComponent(
            qrSession.sessionId
          )}`,
          { method: "DELETE" }
        ).catch(() => undefined);
      }
      const res = await fetch("/api/zalo-personal/qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: qrAccountName.trim() || "Zalo Cá Nhân" }),
      });
      const json = (await res.json()) as { sessionId?: string; error?: string };
      if (!res.ok || !json.sessionId) {
        setNotice({
          type: "err",
          text: json.error || "Không khởi tạo được phiên mã QR.",
        });
        return;
      }
      setQrSession({
        sessionId: json.sessionId,
        accountName: qrAccountName.trim() || "Zalo Cá Nhân",
        status: "starting",
        qrDataUrl: "",
        scannedName: "",
        scannedAvatar: "",
        accountId: null,
        error: "",
      });
      setQrOpen(true);
    } finally {
      setQrBusy(false);
    }
  }

  async function handleCloseQr() {
    if (qrSession?.sessionId) {
      await fetch(
        `/api/zalo-personal/qr?sessionId=${encodeURIComponent(
          qrSession.sessionId
        )}`,
        { method: "DELETE" }
      ).catch(() => undefined);
    }
    setQrSession(null);
    setQrOpen(false);
  }

  async function handleAccountAction(
    accountId: string,
    action: "connect" | "disconnect" | "sync"
  ) {
    if (action === "sync") setSyncingId(accountId);
    setNotice(null);
    try {
      const res = await fetch(`/api/zalo-personal/${accountId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        groupsSynced?: number;
        friendsSynced?: number;
        error?: string;
      };
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Thao tác thất bại." });
      } else if (action === "sync") {
        setNotice({
          type: "ok",
          text: `Đã đồng bộ xong ${json.groupsSynced || 0} hội nhóm và ${json.friendsSynced || 0} liên hệ cá nhân!`,
        });
      } else if (action === "connect") {
        setNotice({ type: "ok", text: "Đã bật lắng nghe trực tiếp Zalo Cá Nhân." });
      } else {
        setNotice({ type: "ok", text: "Đã tạm ngắt kết nối Zalo Cá Nhân." });
      }
      await loadData(true);
    } finally {
      if (action === "sync") setSyncingId(null);
    }
  }

  async function handleDeleteAccount(acc: ZaloPersonalAccountRecord) {
    if (
      !window.confirm(
        `Xóa kết nối Zalo Cá Nhân "${acc.displayName}" khỏi Potato OS?`
      )
    ) {
      return;
    }
    await fetch(`/api/zalo-personal/${acc.id}`, { method: "DELETE" });
    if (viewingThread?.accountId === acc.id) setViewingThread(null);
    await loadData(true);
  }

  async function handleBulkMonitor(monitored: boolean) {
    const targetAccId = selectedAccountId || accounts[0]?.id;
    if (!targetAccId) return;
    setBulkBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/zalo-personal/${targetAccId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_all_monitored",
          monitored,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { changed?: number };
        setNotice({
          type: "ok",
          text: monitored
            ? `Đã bật theo dõi toàn bộ ${json.changed || 0} luồng.`
            : `Đã tắt theo dõi toàn bộ ${json.changed || 0} luồng! Giờ anh gõ tên nhóm vào ô tìm kiếm rồi tự bật tay từng nhóm cần theo dõi nhé.`,
        });
        await loadData(true);
      }
    } finally {
      setBulkBusy(false);
    }
  }

  async function handlePatchThread(
    th: ZaloPersonalThreadRecord,
    patch: { monitored?: boolean; replyMode?: ZaloReplyMode; projectId?: string }
  ) {
    const res = await fetch(`/api/zalo-personal/${th.accountId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threadId: th.threadId, ...patch }),
    });
    if (res.ok) {
      await loadData(true);
    }
  }

  async function handleSummarize(th: ZaloPersonalThreadRecord) {
    setSummarizingThreadId(th.id);
    setSummaryBox(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/zalo-personal/${th.accountId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "summarize", threadId: th.threadId }),
      });
      const json = (await res.json()) as {
        threadTitle?: string;
        messageCount?: number;
        summary?: string;
        error?: string;
      };
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Không tóm tắt được." });
      } else {
        setSummaryBox({
          threadTitle: json.threadTitle || th.title,
          messageCount: json.messageCount || 0,
          summary: json.summary || "",
        });
      }
    } finally {
      setSummarizingThreadId(null);
    }
  }

  async function handleOpenMessages(th: ZaloPersonalThreadRecord) {
    setViewingThread(th);
    setLoadingMsgs(true);
    try {
      const res = await fetch(`/api/zalo-personal/${th.accountId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "messages", threadId: th.threadId }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          messages: ZaloPersonalMessageRecord[];
        };
        setThreadMessages(json.messages || []);
      }
    } finally {
      setLoadingMsgs(false);
    }
  }

  async function handleSendManual(e: React.FormEvent) {
    e.preventDefault();
    if (!viewingThread || !manualText.trim()) return;
    setSendingManual(true);
    try {
      const res = await fetch(`/api/zalo-personal/${viewingThread.accountId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send",
          threadId: viewingThread.threadId,
          text: manualText.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Không gửi được tin." });
      } else {
        setManualText("");
        setTimeout(() => handleOpenMessages(viewingThread), 800);
      }
    } finally {
      setSendingManual(false);
    }
  }

  const accountThreads = threads.filter((t) =>
    selectedAccountId ? t.accountId === selectedAccountId : true
  );
  const monitoredTotal = accountThreads.filter((t) => t.monitored).length;
  const groupTotal = accountThreads.filter((t) => t.threadType === 1).length;
  const userTotal = accountThreads.filter((t) => t.threadType === 0).length;

  const normText = (s: string) =>
    (s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");

  const visibleThreads = accountThreads.filter((t) => {
    if (threadFilter === "monitored" && !t.monitored) return false;
    if (threadFilter === "groups" && t.threadType !== 1) return false;
    if (threadFilter === "users" && t.threadType !== 0) return false;
    if (searchQ.trim()) {
      const q = normText(searchQ.trim());
      return (
        normText(t.title).includes(q) ||
        normText(t.aliasName || "").includes(q) ||
        normText(t.lastMessagePreview).includes(q)
      );
    }
    return true;
  });

  return (
    <div className="rounded-2xl bg-white border-2 border-blue-200/90 p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 mb-1.5">
            <QrCode className="w-3.5 h-3.5" />
            Zalo Cá Nhân (Quét QR · zca-js) · Theo dõi Hội nhóm & Cá nhân không cần thêm Bot
          </div>
          <h2 className="text-base font-bold text-stone-900">
            Theo dõi Hội nhóm & Tin nhắn Zalo Cá Nhân
          </h2>
          <p className="text-xs text-stone-600 mt-0.5 max-w-2xl">
            Quét mã QR 1 lần như Zalo Web để theo dõi toàn bộ nhóm & cá nhân mà
            tài khoản đó tham gia. Mặc định ở chế độ{" "}
            <strong>👀 Chỉ theo dõi & Tóm tắt</strong> (không tự gửi tin ra ngoài
            nên cực kỳ an toàn). Trên điện thoại, anh nhắn{" "}
            <code className="bg-stone-100 px-1 rounded">/nhom</code> hoặc{" "}
            <code className="bg-stone-100 px-1 rounded">/tomtat tên-nhóm</code>{" "}
            cho Bot Potato OS để xem tóm tắt ngay!
          </p>
        </div>

        <button
          type="button"
          disabled={qrBusy}
          onClick={() => {
            setQrOpen(true);
            if (!qrSession) handleStartQr();
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold transition cursor-pointer shrink-0"
        >
          <QrCode className="w-4 h-4" />
          {qrBusy ? "Đang tạo QR..." : "+ Quét QR kết nối Zalo Cá Nhân"}
        </button>
      </div>

      {/* Safety reminder */}
      <div className="rounded-xl bg-amber-50/90 border border-amber-200 px-3.5 py-2.5 text-[11px] text-amber-900 flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
        <span>
          <strong>Lưu ý an toàn (giống Javis OS):</strong> Kết nối Zalo Cá Nhân
          dùng giao thức Zalo Web (`zca-js`). Anh nên dùng{" "}
          <strong>nick Zalo phụ</strong> và giữ chế độ mặc định{" "}
          <strong>👀 Chỉ theo dõi & Tóm tắt</strong> cho các nhóm lớn; tránh bật
          tự trả lời hàng loạt để bảo vệ tài khoản lâu dài nhé!
        </span>
      </div>

      {notice && (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-start justify-between gap-2 border ${
            notice.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-red-50 border-red-200 text-red-900"
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-60 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* QR Scanner Panel */}
      {qrOpen && (
        <div className="rounded-2xl bg-[#FAF8F5] border-2 border-blue-300 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-bold text-stone-900">
              Quét mã QR bằng app Zalo trên điện thoại
            </div>
            <button
              type="button"
              onClick={handleCloseQr}
              className="rounded-lg p-1 text-stone-500 hover:bg-stone-200/70 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="w-52 h-52 rounded-2xl bg-white border border-stone-200 flex items-center justify-center overflow-hidden shrink-0 shadow-xs">
              {qrSession?.qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrSession.qrDataUrl}
                  alt="Mã QR đăng nhập Zalo Cá Nhân"
                  className="w-full h-full object-contain p-2"
                />
              ) : (
                <div className="text-center text-xs text-stone-500 px-4 space-y-2">
                  <RefreshCw className="w-6 h-6 animate-spin mx-auto text-blue-600" />
                  <div>Đang tạo mã QR trực tiếp từ Zalo...</div>
                </div>
              )}
            </div>

            <div className="space-y-2.5 flex-1 text-xs text-stone-700">
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Tên gợi nhớ cho nick Zalo này (tùy chọn)
                </label>
                <input
                  type="text"
                  value={qrAccountName}
                  onChange={(e) => setQrAccountName(e.target.value)}
                  placeholder="VD: Zalo Trợ lý Potato (Nick phụ)"
                  className="w-full max-w-xs rounded-xl border border-[#E7E2DA] bg-white px-3 py-1.5 text-xs text-stone-900"
                />
              </div>

              <ol className="list-decimal list-inside space-y-1 text-stone-600">
                <li>Mở ứng dụng <strong>Zalo</strong> trên điện thoại.</li>
                <li>Bấm biểu tượng <strong>Quét mã QR</strong> ở góc trên bên phải.</li>
                <li>Quét mã bên cạnh rồi bấm <strong>Đăng nhập</strong> trên điện thoại.</li>
              </ol>

              {qrSession?.status === "scanned" && (
                <div className="rounded-xl bg-blue-50 border border-blue-200 px-3 py-2 text-blue-900 font-semibold">
                  📱 Đã quét bởi {qrSession.scannedName || "tài khoản Zalo"} —
                  Anh bấm <strong>Xác nhận đăng nhập</strong> trên điện thoại nhé!
                </div>
              )}

              {(qrSession?.status === "expired" ||
                qrSession?.status === "declined" ||
                qrSession?.status === "error") && (
                <div className="space-y-2">
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-red-800">
                    {qrSession.error || "Mã QR đã hết hạn."}
                  </div>
                  <button
                    type="button"
                    onClick={handleStartQr}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Tạo mã QR mới
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Connected Accounts List */}
      {accounts.length > 0 && (
        <div className="space-y-2.5">
          {accounts.map((acc) => (
            <div
              key={acc.id}
              onClick={() => setSelectedAccountId(acc.id)}
              className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer transition ${
                selectedAccountId === acc.id
                  ? "border-blue-400 bg-blue-50/40"
                  : "border-[#E7E2DA] bg-[#FAF8F5]/60 hover:border-stone-300"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                {acc.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={acc.avatarUrl}
                    alt={acc.displayName}
                    className="w-10 h-10 rounded-full object-cover border border-stone-200 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm shrink-0">
                    Z
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-stone-900 truncate">
                      {acc.displayName}
                    </span>
                    {acc.connectedLive ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Đang lắng nghe Live
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 border border-stone-200">
                        {acc.status === "connecting"
                          ? "Đang nối lại..."
                          : acc.status === "error"
                          ? "Cần quét lại QR"
                          : "Đang tắt"}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5">
                    {acc.groupCount} hội nhóm · {acc.monitoredCount} luồng đang
                    theo dõi · {acc.totalMessages} tin đã gom
                  </div>
                  {acc.lastError && (
                    <div className="text-[11px] text-red-600 mt-0.5">
                      {acc.lastError}
                    </div>
                  )}
                </div>
              </div>

              <div
                className="flex flex-wrap items-center gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={syncingId === acc.id || !acc.connectedLive}
                  onClick={() => handleAccountAction(acc.id, "sync")}
                  className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 disabled:opacity-45 px-2.5 py-1.5 text-xs font-semibold text-blue-800 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      syncingId === acc.id ? "animate-spin" : ""
                    }`}
                  />
                  Đồng bộ nhóm & bạn bè
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleAccountAction(
                      acc.id,
                      acc.connectedLive ? "disconnect" : "connect"
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                    acc.connectedLive
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                      : "bg-stone-200 hover:bg-stone-300 text-stone-800"
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  {acc.connectedLive ? "Đang bật" : "Bật lại"}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteAccount(acc)}
                  className="rounded-xl border border-red-200 hover:bg-red-50 p-1.5 text-red-600 cursor-pointer"
                  title="Xóa tài khoản Zalo Cá Nhân"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* AI Summary Result Card */}
      {summaryBox && (
        <div className="rounded-2xl bg-amber-50/70 border border-amber-300 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-700" />
              Tóm tắt AI — {summaryBox.threadTitle} ({summaryBox.messageCount} tin
              gần nhất)
            </div>
            <button
              type="button"
              onClick={() => setSummaryBox(null)}
              className="text-amber-800 hover:text-amber-950 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="text-xs text-stone-800 whitespace-pre-wrap leading-relaxed bg-white rounded-xl border border-amber-200/80 p-3">
            {summaryBox.summary}
          </div>
        </div>
      )}

      {/* Groups & Personal Chats Monitor Table */}
      {accounts.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setThreadFilter("monitored")}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  threadFilter === "monitored"
                    ? "bg-emerald-700 text-white"
                    : "bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Đang theo dõi ({monitoredTotal})
              </button>
              <button
                type="button"
                onClick={() => setThreadFilter("groups")}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  threadFilter === "groups"
                    ? "bg-stone-900 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Hội nhóm ({groupTotal})
              </button>
              <button
                type="button"
                onClick={() => setThreadFilter("users")}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  threadFilter === "users"
                    ? "bg-stone-900 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                }`}
              >
                <User className="w-3.5 h-3.5" />
                Cá nhân ({userTotal})
              </button>
              <button
                type="button"
                onClick={() => setThreadFilter("all")}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  threadFilter === "all"
                    ? "bg-stone-900 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                }`}
              >
                Tất cả ({accountThreads.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {monitoredTotal > 0 && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkMonitor(false)}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-red-700 cursor-pointer"
                  title="Tắt theo dõi toàn bộ nhóm & cá nhân để anh tìm và bật tay từng nhóm cần thiết"
                >
                  <X className="w-3.5 h-3.5" />
                  {bulkBusy ? "Đang tắt..." : "Tắt theo dõi tất cả"}
                </button>
              )}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Tìm tên nhóm hoặc người..."
                  className="pl-8 pr-3 py-1.5 rounded-xl border border-[#E7E2DA] bg-white text-xs text-stone-800 w-56"
                />
              </div>
            </div>
          </div>

          {visibleThreads.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 p-6 text-center text-xs text-stone-500">
              {loading
                ? "Đang tải danh sách hội nhóm..."
                : "Chưa thấy hội nhóm/liên hệ nào ở mục này. Bấm 'Đồng bộ nhóm & bạn bè' ở trên nhé!"}
            </div>
          ) : (
            <div className="divide-y divide-[#EFECE6] border border-[#E7E2DA] rounded-xl max-h-[380px] overflow-y-auto">
              {visibleThreads.map((th) => (
                <div
                  key={th.id}
                  className="p-3 flex flex-wrap items-center justify-between gap-2.5 hover:bg-[#FAF8F5]/70"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-stone-900 truncate">
                        {th.threadType === 1 ? "👥" : "👤"}{" "}
                        {th.aliasName || th.title}
                      </span>
                      {th.aliasName && th.aliasName !== th.title && (
                        <span className="text-[10px] text-stone-500">
                          (Tên gốc: {th.title})
                        </span>
                      )}
                      {th.memberCount > 0 && (
                        <span className="text-[10px] text-stone-500">
                          ({th.memberCount} thành viên)
                        </span>
                      )}
                      {th.messageCount > 0 && (
                        <span className="text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded">
                          {th.messageCount} tin
                        </span>
                      )}
                    </div>
                    {th.lastMessagePreview && (
                      <div className="text-[11px] text-stone-500 truncate max-w-md">
                        {th.lastMessagePreview}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {/* Monitor ON/OFF */}
                    <button
                      type="button"
                      onClick={() =>
                        handlePatchThread(th, { monitored: !th.monitored })
                      }
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold border cursor-pointer ${
                        th.monitored
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-stone-100 text-stone-500 border-stone-200"
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      {th.monitored ? "Đang theo dõi" : "Đã tắt"}
                    </button>

                    {/* Safe reply mode */}
                    <select
                      value={th.replyMode}
                      onChange={(e) =>
                        handlePatchThread(th, {
                          replyMode: e.target.value as ZaloReplyMode,
                        })
                      }
                      className="rounded-lg border border-[#E7E2DA] bg-white px-2 py-1 text-[11px] text-stone-800 cursor-pointer"
                      title="Chế độ phản hồi cho hội nhóm/chat này"
                    >
                      <option value="observe">👀 Chỉ theo dõi (An toàn)</option>
                      <option value="mention">🧭 Chỉ trả lời khi @gọi</option>
                      <option value="auto">🤖 Tự trả lời (Nhường chủ)</option>
                    </select>

                    {/* Project brain mapping */}
                    <select
                      value={th.projectId}
                      onChange={(e) =>
                        handlePatchThread(th, { projectId: e.target.value })
                      }
                      className="rounded-lg border border-[#E7E2DA] bg-white px-2 py-1 text-[11px] text-stone-800 cursor-pointer"
                      title="Gắn vào dự án / não"
                    >
                      <option value="auto">🧭 Tự phân loại</option>
                      <option value="free">💬 Ngoài lề (Chat Tự Do)</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.shortName}
                        </option>
                      ))}
                    </select>

                    {/* Summarize */}
                    <button
                      type="button"
                      disabled={summarizingThreadId === th.id}
                      onClick={() => handleSummarize(th)}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                      title="Nhờ AI tóm tắt nhanh các tin nhắn đã gom trong nhóm này"
                    >
                      <Sparkles className="w-3 h-3" />
                      {summarizingThreadId === th.id
                        ? "Đang tóm tắt..."
                        : "Tóm tắt AI"}
                    </button>

                    {/* View messages */}
                    <button
                      type="button"
                      onClick={() => handleOpenMessages(th)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] bg-white hover:bg-stone-50 px-2 py-1 text-[11px] font-medium text-stone-700 cursor-pointer"
                      title="Xem tin nhắn đã gom"
                    >
                      <MessageSquare className="w-3 h-3" />
                      Xem tin
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Inline Message Viewer Drawer for Selected Group/Person */}
      {viewingThread && (
        <div className="rounded-2xl bg-[#FAF8F5] border border-stone-300 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-stone-900">
              💬 Tin nhắn đã gom — {viewingThread.title} ({threadMessages.length}{" "}
              tin)
            </div>
            <button
              type="button"
              onClick={() => setViewingThread(null)}
              className="text-stone-500 hover:text-stone-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-white rounded-xl border border-[#E7E2DA] p-3 max-h-60 overflow-y-auto space-y-2 text-xs">
            {loadingMsgs ? (
              <div className="text-stone-500 text-center py-4">
                Đang tải tin nhắn...
              </div>
            ) : threadMessages.length === 0 ? (
              <div className="text-stone-500 text-center py-4">
                Chưa có tin nhắn nào được ghi nhận từ lúc kết nối. Khi nhóm/người
                này có tin nhắn mới sẽ hiện trực tiếp tại đây!
              </div>
            ) : (
              threadMessages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${
                    m.isSelf ? "items-end" : "items-start"
                  }`}
                >
                  <div className="text-[10px] text-stone-400 mb-0.5">
                    {m.senderName} ·{" "}
                    {new Date(m.createdAt).toLocaleTimeString("vi-VN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                  <div
                    className={`rounded-xl px-3 py-1.5 max-w-[85%] whitespace-pre-wrap break-words ${
                      m.isSelf
                        ? "bg-blue-600 text-white"
                        : "bg-stone-100 text-stone-800"
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSendManual} className="flex items-center gap-2">
            <input
              type="text"
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder={`Nhắn trực tiếp vào "${viewingThread.title}" qua nick Zalo đã quét QR...`}
              className="flex-1 rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs text-stone-900"
            />
            <button
              type="submit"
              disabled={sendingManual || !manualText.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingManual ? "Đang gửi..." : "Gửi"}
            </button>
          </form>
        </div>
      )}
      {/* Scheduled & Recurring Messages */}
      {schedules.length > 0 && (
        <div className="rounded-xl border border-[#E7E2DA] bg-[#FAF8F5]/70 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-stone-800">
              <Clock className="w-4 h-4 text-amber-600" />
              Lịch gửi tin tự động & định kỳ ({schedules.filter((s) => s.enabled).length} đang bật / {schedules.length})
            </div>
            <span className="text-[11px] text-stone-500">
              Quản lý trên Zalo: <code>/lich</code> · <code>/huylich L-01</code>
            </span>
          </div>
          <div className="space-y-2">
            {schedules.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-[#E7E2DA] bg-white px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-bold text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                      {s.shortCode}
                    </span>
                    <span className="font-semibold text-stone-900 truncate">
                      {s.targetLabel}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        s.enabled
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-stone-100 text-stone-500 border-stone-200"
                      }`}
                    >
                      {s.enabled ? "Đang bật" : "Đã tắt / Xong"}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-600">
                    ⏱ {s.scheduleLabel} · Kế tiếp:{" "}
                    <strong>
                      {new Date(s.nextRunAt).toLocaleString("vi-VN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        day: "2-digit",
                        month: "2-digit",
                      })}
                    </strong>
                    {s.runCount > 0 ? ` · Đã chạy ${s.runCount} lần` : ""}
                  </div>
                  <div className="text-[11px] text-stone-700 line-clamp-2">
                    💬 &ldquo;{s.messageText}&rdquo;
                  </div>
                  {s.lastError && (
                    <div className="text-[11px] text-red-600">⚠️ {s.lastError}</div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={schedBusyId === s.id}
                    onClick={async () => {
                      setSchedBusyId(s.id);
                      try {
                        const r = await fetch("/api/schedules", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "toggle",
                            id: s.id,
                            enabled: !s.enabled,
                          }),
                        });
                        if (r.ok) {
                          setNotice({
                            type: "ok",
                            text: !s.enabled
                              ? `Đã bật lại lịch ${s.shortCode}.`
                              : `Đã tắt lịch ${s.shortCode}.`,
                          });
                          await loadData(true);
                        }
                      } finally {
                        setSchedBusyId(null);
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold border cursor-pointer ${
                      s.enabled
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                        : "bg-stone-100 text-stone-600 border-stone-200 hover:bg-stone-200"
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    {s.enabled ? "Tắt" : "Bật"}
                  </button>
                  <button
                    type="button"
                    title="Chạy thử gửi ngay bây giờ"
                    disabled={schedBusyId === s.id}
                    onClick={async () => {
                      setSchedBusyId(s.id);
                      try {
                        const r = await fetch("/api/schedules", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "run_now", id: s.id }),
                        });
                        const j = (await r.json().catch(() => ({}))) as {
                          ok?: boolean;
                          error?: string;
                        };
                        setNotice({
                          type: j.ok ? "ok" : "err",
                          text: j.ok
                            ? `Đã chạy thử lịch ${s.shortCode} thành công!`
                            : j.error || "Chạy thử thất bại.",
                        });
                        await loadData(true);
                      } finally {
                        setSchedBusyId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    Chạy thử
                  </button>
                  <button
                    type="button"
                    title="Xóa lịch"
                    disabled={schedBusyId === s.id}
                    onClick={async () => {
                      setSchedBusyId(s.id);
                      try {
                        await fetch("/api/schedules", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "delete", id: s.id }),
                        });
                        await loadData(true);
                      } finally {
                        setSchedBusyId(null);
                      }
                    }}
                    className="inline-flex items-center justify-center rounded-lg p-1.5 border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
