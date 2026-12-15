"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  CheckCircle2,
  Copy,
  Edit3,
  MessageCircle,
  Newspaper,
  Play,
  Plus,
  Power,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  AlertTriangle,
  Link2,
} from "lucide-react";
import type { DynamicAssistantDef, ProjectRecord } from "@/lib/projects";
import ZaloPersonalPanel from "./ZaloPersonalPanel";
import type {
  BotChannelRecord,
  BotLogRecord,
  BotPlatform,
  BotRoutingMode,
  BotSessionRecord,
} from "@/lib/bots";

interface BotsApiResponse {
  channels: BotChannelRecord[];
  summary: {
    total: number;
    running: number;
    telegramRunning: number;
    zaloRunning: number;
  };
  sessions: BotSessionRecord[];
  logs: BotLogRecord[];
}

const PLATFORM_META: Record<
  BotPlatform,
  {
    label: string;
    shortLabel: string;
    badge: string;
    color: string;
    desc: string;
    tokenLabel: string;
    tokenPlaceholder: string;
    steps: string[];
  }
> = {
  telegram: {
    label: "Telegram Bot",
    shortLabel: "Telegram",
    badge: "Chạy thẳng trên máy Windows",
    color: "bg-sky-500/15 text-sky-700 border-sky-300",
    desc: "Kết nối trực tiếp qua Long Polling — không cần mở cổng mạng hay thuê server. Hỗ trợ hỏi đáp Second Brain, đổi dự án (/duan), xem Bản tin Muse (/tin) và tạo ảnh 0đ gửi thẳng về Telegram.",
    tokenLabel: "Telegram Bot Token (từ @BotFather) *",
    tokenPlaceholder: "VD: 7123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    steps: [
      "Mở Telegram, tìm @BotFather → nhắn /newbot → đặt tên & username kết thúc bằng 'bot'.",
      "Copy chuỗi HTTP API Token mà @BotFather trả về rồi dán vào ô bên dưới.",
      "Chọn Dự án / Não muốn gắn (VD: Não Tổng hoặc Mobility) rồi bấm Lưu & Bật Bot — xong nhắn /start cho bot là chạy ngay!",
    ],
  },
  zalo_bot: {
    label: "Zalo Bot (bot.zapps.me)",
    shortLabel: "Zalo Bot",
    badge: "Chạy thẳng trên máy Windows",
    color: "bg-blue-500/15 text-blue-700 border-blue-300",
    desc: "Dùng nền tảng Zalo Bot Creator (bot.zapps.me / bot-api.zaloplatforms.com) theo cơ chế Polling giống Telegram — chạy trực tiếp trên máy tính Windows không cần domain.",
    tokenLabel: "Zalo Bot Token (từ Zalo Bot Creator) *",
    tokenPlaceholder: "VD: 123456789012345:xxxxxxxxxxxxxxxxxxxxxxxx",
    steps: [
      "Truy cập bot.zapps.me (Zalo Bot Creator) → tạo Bot mới và sao chép Bot Token.",
      "Đảm bảo bot chưa gắn Webhook để Potato OS tự kéo tin nhắn bằng Long Polling.",
      "Dán Token vào ô bên dưới, chọn Dự án kết nối rồi bấm Lưu & Bật Bot.",
    ],
  },
  zalo_oa: {
    label: "Zalo Official Account (OA)",
    shortLabel: "Zalo OA",
    badge: "OA Doanh nghiệp · Webhook + CS",
    color: "bg-indigo-500/15 text-indigo-700 border-indigo-300",
    desc: "Kết nối Zalo OA chính thức để chăm sóc khách hàng Doanh nghiệp tự động qua Second Brain. Hỗ trợ tự động gia hạn Refresh Token và Webhook nhận tin theo thời gian thực.",
    tokenLabel: "Zalo OA Access Token *",
    tokenPlaceholder: "Dán OA Access Token từ Zalo Developers (developers.zalo.me)",
    steps: [
      "Vào developers.zalo.me → chọn Ứng dụng đã liên kết OA → lấy OA Access Token (và Refresh Token + App ID + Secret Key để tự gia hạn).",
      "Gửi tin chủ động (CS) hoạt động ngay trên máy tính. Để tự động nhận tin khách gửi đến OA, trỏ Webhook Zalo về đường dẫn /api/bots/zalo/webhook qua Cloudflare Tunnel hoặc ngrok.",
      "Có sẵn nút 'Mô phỏng khách nhắn tin' ngay dưới đây để anh test thử luồng trả lời bằng Second Brain trước khi nối mạng ngoài!",
    ],
  },
};

export default function BotsView({
  assistants,
  projects = [],
  onBotsChanged,
}: {
  assistants: DynamicAssistantDef[];
  projects?: ProjectRecord[];
  onBotsChanged?: (runningCount: number) => void;
}) {
  const [data, setData] = useState<BotsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Add / Edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [platform, setPlatform] = useState<BotPlatform>("telegram");
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [assistantId, setAssistantId] = useState("00-ecosystem");
  const [routingMode, setRoutingMode] = useState<BotRoutingMode>("auto");
  const [modelId, setModelId] = useState("");
  const [allowedChatIds, setAllowedChatIds] = useState("");
  const [welcomeMessage, setWelcomeMessage] = useState("");
  const [apiBaseUrl, setApiBaseUrl] = useState(
    "https://bot-api.zaloplatforms.com"
  );
  const [oaId, setOaId] = useState("");
  const [appId, setAppId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [saving, setSaving] = useState(false);

  // Per-channel test / simulate panel
  const [testingChannelId, setTestingChannelId] = useState<string | null>(null);
  const [testChatId, setTestChatId] = useState("");
  const [testText, setTestText] = useState("");
  const [testBusy, setTestBusy] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<string>("");
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadBots = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch("/api/bots", { cache: "no-store" });
        if (res.ok) {
          const json = (await res.json()) as BotsApiResponse;
          setData(json);
          onBotsChanged?.(json.summary.running);
        }
      } catch {
        // ignore transient errors
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBotsChanged]
  );

  useEffect(() => {
    loadBots();
    const timer = setInterval(() => loadBots(true), 6000);
    return () => clearInterval(timer);
  }, [loadBots]);

  function openCreateForm(targetPlatform: BotPlatform) {
    setEditingId(null);
    setPlatform(targetPlatform);
    setName(
      targetPlatform === "telegram"
        ? "Bot Telegram Potato OS"
        : targetPlatform === "zalo_bot"
        ? "Bot Zalo Potato OS"
        : "Zalo OA Potato OS"
    );
    setToken("");
    setAssistantId("00-ecosystem");
    setRoutingMode(targetPlatform === "zalo_oa" ? "public_only" : "auto");
    setModelId("");
    setAllowedChatIds("");
    setWelcomeMessage("");
    setApiBaseUrl("https://bot-api.zaloplatforms.com");
    setOaId("");
    setAppId("");
    setSecretKey("");
    setRefreshToken("");
    setNotice(null);
    setFormOpen(true);
  }

  function openEditForm(ch: BotChannelRecord) {
    setEditingId(ch.id);
    setPlatform(ch.platform);
    setName(ch.name);
    setToken(""); // keep blank unless user wants to rotate token
    setAssistantId(ch.assistantId || "00-ecosystem");
    setRoutingMode(ch.routingMode || "auto");
    setModelId(ch.modelId || "");
    setAllowedChatIds(ch.allowedChatIds || "");
    setWelcomeMessage(ch.extraConfig.welcomeMessage || "");
    setApiBaseUrl(
      ch.extraConfig.apiBaseUrl || "https://bot-api.zaloplatforms.com"
    );
    setOaId(ch.extraConfig.oaId || "");
    setAppId(ch.extraConfig.appId || "");
    setSecretKey("");
    setRefreshToken("");
    setNotice(null);
    setFormOpen(true);
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault();
    if (!editingId && !token.trim()) {
      setNotice({
        type: "err",
        text: "Anh vui lòng dán Token vào trước khi lưu nhé.",
      });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const payload = {
        platform,
        name: name.trim(),
        token: token.trim() || undefined,
        assistantId,
        routingMode,
        modelId: modelId.trim(),
        allowedChatIds: allowedChatIds.trim(),
        enabled: true,
        extraConfig: {
          apiBaseUrl: platform === "zalo_bot" ? apiBaseUrl.trim() : undefined,
          oaId: platform === "zalo_oa" ? oaId.trim() : undefined,
          appId: platform === "zalo_oa" ? appId.trim() : undefined,
          secretKey:
            platform === "zalo_oa" && secretKey.trim()
              ? secretKey.trim()
              : undefined,
          refreshToken:
            platform === "zalo_oa" && refreshToken.trim()
              ? refreshToken.trim()
              : undefined,
          welcomeMessage: welcomeMessage.trim(),
        },
      };

      const url = editingId ? `/api/bots/${editingId}` : "/api/bots";
      const method = editingId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        channel?: BotChannelRecord;
        error?: string;
      };
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Không thể lưu cấu hình bot." });
        return;
      }

      setFormOpen(false);
      await loadBots(true);

      // Auto-verify right after creating/updating token
      const savedId = json.channel?.id || editingId;
      if (savedId && token.trim()) {
        setVerifyingId(savedId);
        try {
          const vRes = await fetch(`/api/bots/${savedId}/test`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "verify" }),
          });
          const vJson = (await vRes.json()) as {
            ok?: boolean;
            message?: string;
            error?: string;
          };
          if (vRes.ok && vJson.ok) {
            setNotice({
              type: "ok",
              text: `${vJson.message} Bot đã bật và sẵn sàng nhận tin nhắn!`,
            });
          } else {
            setNotice({
              type: "err",
              text: `Đã lưu bot, nhưng kiểm tra Token báo lỗi: ${vJson.error || "Kiểm tra lại Token giúp em nhé."}`,
            });
          }
        } finally {
          setVerifyingId(null);
          await loadBots(true);
        }
      } else {
        setNotice({
          type: "ok",
          text: editingId
            ? "Đã cập nhật cấu hình Bot thành công!"
            : "Đã thêm Bot mới thành công!",
        });
      }
    } catch {
      setNotice({ type: "err", text: "Lỗi kết nối tới server Potato OS." });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleEnabled(ch: BotChannelRecord) {
    setNotice(null);
    const res = await fetch(`/api/bots/${ch.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !ch.enabled }),
    });
    if (res.ok) {
      setNotice({
        type: "ok",
        text: !ch.enabled
          ? `Đã bật "${ch.name}" — đang lắng nghe tin nhắn trực tiếp.`
          : `Đã tạm dừng "${ch.name}".`,
      });
      await loadBots(true);
    }
  }

  async function handleVerify(ch: BotChannelRecord) {
    setVerifyingId(ch.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/bots/${ch.id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify" }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (res.ok && json.ok) {
        setNotice({ type: "ok", text: json.message || "Kết nối thành công!" });
      } else {
        setNotice({
          type: "err",
          text: json.error || "Token chưa hợp lệ hoặc không kết nối được.",
        });
      }
      await loadBots(true);
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleDelete(ch: BotChannelRecord) {
    if (
      !window.confirm(
        `Anh chắc chắn muốn xóa kết nối bot "${ch.name}"? (Lịch sử chat đã lưu trong Potato OS vẫn giữ nguyên.)`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/bots/${ch.id}`, { method: "DELETE" });
    if (res.ok) {
      setNotice({ type: "ok", text: `Đã xóa bot "${ch.name}".` });
      if (testingChannelId === ch.id) setTestingChannelId(null);
      await loadBots(true);
    }
  }

  async function handleAllowChatId(channelId: string, chatId: string) {
    const res = await fetch(`/api/bots/${channelId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ addAllowedChatId: chatId }),
    });
    if (res.ok) {
      setNotice({
        type: "ok",
        text: `Đã thêm Chat ID "${chatId}" vào danh sách cho phép!`,
      });
      await loadBots(true);
    }
  }

  async function handleTestAction(
    channelId: string,
    action: "send" | "briefing" | "simulate"
  ) {
    setTestBusy(action);
    setSimResult("");
    setNotice(null);
    try {
      const body =
        action === "briefing"
          ? { action: "send", chatId: testChatId.trim(), sendBriefing: true }
          : action === "send"
          ? { action: "send", chatId: testChatId.trim(), text: testText.trim() }
          : {
              action: "simulate",
              chatId: testChatId.trim() || "sim-founder",
              text:
                testText.trim() ||
                "Xin chào, tóm tắt ngắn dịch vụ nổi bật của dự án này giúp tôi.",
            };

      const res = await fetch(`/api/bots/${channelId}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        replyText?: string;
        sentPreview?: string;
        error?: string;
      };
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Gửi thử thất bại." });
      } else if (action === "simulate") {
        setSimResult(json.replyText || "(Không có phản hồi)");
        setNotice({
          type: "ok",
          text: "Mô phỏng thành công — AI đã trả lời bằng Second Brain của dự án!",
        });
      } else {
        setNotice({
          type: "ok",
          text:
            action === "briefing"
              ? "Đã gửi Bản tin Muse hôm nay tới bot thành công!"
              : "Đã gửi tin nhắn thử tới bot thành công!",
        });
      }
      await loadBots(true);
    } finally {
      setTestBusy(null);
    }
  }

  function copyText(key: string, value: string) {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  const origin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";

  const channels = data?.channels || [];
  const logs = data?.logs || [];
  const sessions = data?.sessions || [];
  const meta = PLATFORM_META[platform];

  const getAssistantName = (id: string) => {
    const found = assistants.find((a) => a.id === id);
    return found ? `${found.name}` : id;
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-6 md:px-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-xs font-semibold text-amber-700 mb-2">
              <Bot className="w-3.5 h-3.5" />
              Kết nối Bot Telegram & Zalo vào Second Brain
            </div>
            <h1 className="text-2xl font-bold text-stone-900 tracking-tight">
              Bot Zalo & Telegram
            </h1>
            <p className="text-sm text-stone-600 mt-1 max-w-2xl">
              Nối trực tiếp bot Telegram hoặc Zalo vào từng dự án trên Potato OS
              (Não Tổng, các dự án của bạn) — nhắn tin từ điện thoại
              để hỏi đáp, nhận Bản tin Muse, tạo ảnh 0đ hoặc tự động tiếp khách.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadBots(false)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E2DA] bg-white hover:bg-stone-50 px-3 py-2 text-xs font-medium text-stone-700 transition cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Làm mới
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-white border border-[#E7E2DA] p-4 flex items-center justify-between">
            <div>
              <div className="text-xs text-stone-500">Bot đang chạy Live</div>
              <div className="text-2xl font-bold text-emerald-700 mt-0.5">
                {data?.summary.running ?? 0}
                <span className="text-xs font-normal text-stone-400 ml-1">
                  / {data?.summary.total ?? 0} kênh
                </span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <Power className="w-5 h-5" />
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-[#E7E2DA] p-4 flex items-center justify-between">
            <div>
              <div className="text-xs text-stone-500">Phiên chat đang nhớ</div>
              <div className="text-2xl font-bold text-stone-900 mt-0.5">
                {sessions.length}
                <span className="text-xs font-normal text-stone-400 ml-1">
                  cuộc trò chuyện
                </span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-700">
              <MessageCircle className="w-5 h-5" />
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-[#E7E2DA] p-4 flex items-center justify-between">
            <div>
              <div className="text-xs text-stone-500">Lệnh nhanh trong Bot</div>
              <div className="text-xs font-mono text-stone-800 mt-1 space-y-0.5">
                <div>🧭 Tự phân loại não · Giao việc · Lưu Brain</div>
                <div>/viec · /xong T-01 · /duan · /tin · /moi</div>
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
              <Sparkles className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Notice Banner */}
        {notice && (
          <div
            className={`rounded-2xl px-4 py-3 text-sm flex items-start justify-between gap-3 border ${
              notice.type === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-red-50 border-red-200 text-red-900"
            }`}
          >
            <div className="flex items-start gap-2">
              {notice.type === "ok" ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
              )}
              <span>{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Zalo Personal (QR · zca-js) Group & Personal Chat Monitor */}
        <ZaloPersonalPanel projects={projects} />

        {/* Quick-Add Platform Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {(["telegram", "zalo_bot", "zalo_oa"] as BotPlatform[]).map((p) => {
            const pm = PLATFORM_META[p];
            return (
              <div
                key={p}
                className="rounded-2xl bg-white border border-[#E7E2DA] p-4 flex flex-col justify-between gap-3 hover:border-amber-400/70 transition"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-stone-900">
                      {pm.label}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${pm.color}`}
                    >
                      {pm.shortLabel}
                    </span>
                  </div>
                  <div className="text-[11px] font-medium text-emerald-700">
                    ✓ {pm.badge}
                  </div>
                  <p className="text-xs text-stone-600 leading-relaxed">
                    {pm.desc}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => openCreateForm(p)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white py-2 text-xs font-semibold transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Kết nối {pm.shortLabel}
                </button>
              </div>
            );
          })}
        </div>

        {/* Create / Edit Form Panel */}
        {formOpen && (
          <form
            onSubmit={handleSaveForm}
            autoComplete="off"
            className="rounded-2xl bg-white border-2 border-amber-400/60 shadow-lg p-5 space-y-4"
          >
            {/* Hidden decoy fields so Chrome password manager never autofills admin@potato.os into Chat ID or Token */}
            <input
              type="text"
              name="fake-username-decoy"
              autoComplete="username"
              tabIndex={-1}
              aria-hidden="true"
              className="hidden"
            />
            <input
              type="password"
              name="fake-password-decoy"
              autoComplete="current-password"
              tabIndex={-1}
              aria-hidden="true"
              className="hidden"
            />

            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-stone-900">
                  {editingId
                    ? `Chỉnh sửa ${meta.label}`
                    : `Thêm kết nối ${meta.label}`}
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">{meta.badge}</p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Step-by-step non-technical guide */}
            <div className="rounded-xl bg-[#FAF8F5] border border-[#EFECE6] p-3.5 space-y-1.5">
              <div className="text-xs font-semibold text-amber-900">
                Hướng dẫn lấy Token nhanh (3 bước):
              </div>
              <ol className="list-decimal list-inside space-y-1 text-xs text-stone-700">
                {meta.steps.map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ol>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Tên gợi nhớ cho Bot
                </label>
                <input
                  type="text"
                  name="potato_bot_display_name"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="VD: Bot Telegram Trợ lý Founder"
                  className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Chế độ phân loại yêu cầu & phân việc
                </label>
                <select
                  value={routingMode}
                  onChange={(e) =>
                    setRoutingMode(e.target.value as BotRoutingMode)
                  }
                  className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                >
                  <option value="auto">
                    🧭 Tự phân loại thông minh (Auto-Router) — Khuyên dùng
                  </option>
                  <option value="pinned">
                    📌 Ghim cứng 1 dự án riêng
                  </option>
                  <option value="public_only">
                    🛡️ Tiếp khách Public (Zalo OA · không lộ nội bộ)
                  </option>
                </select>
              </div>
            </div>

            {routingMode === "auto" ? (
              <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
                <strong>🧭 Đang bật Tự phân loại thông minh:</strong> Không cần gắn cứng vào 1 não —
                mỗi tin nhắn đến sẽ tự nhận diện đúng dự án (các dự án của bạn, Não Tổng,
                Chat Tự Do hoặc việc Ngoài luồng) mà không làm nhiễu chéo các bộ não.
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Chọn Dự án / Não muốn ghim cứng cho Bot này
                </label>
                <select
                  value={assistantId}
                  onChange={(e) => setAssistantId(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                >
                  {assistants.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} — {a.roleLabel}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                {meta.tokenLabel}
              </label>
              <input
                type="password"
                name="potato_bot_api_token"
                autoComplete="new-password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={
                  editingId
                    ? "Để trống nếu giữ nguyên Token hiện tại..."
                    : meta.tokenPlaceholder
                }
                className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-sm font-mono text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            {platform === "zalo_bot" && (
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Zalo Bot API Base URL (mặc định của Zalo Bot Creator)
                </label>
                <input
                  type="text"
                  value={apiBaseUrl}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                  placeholder="https://bot-api.zaloplatforms.com"
                  className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
            )}

            {platform === "zalo_oa" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 rounded-xl bg-[#FAF8F5] border border-[#EFECE6] p-3.5">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    OA ID (tùy chọn — tự lấy khi kiểm tra)
                  </label>
                  <input
                    type="text"
                    value={oaId}
                    onChange={(e) => setOaId(e.target.value)}
                    placeholder="VD: 1234567890123456789"
                    className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    App ID (để tự động gia hạn Token)
                  </label>
                  <input
                    type="text"
                    value={appId}
                    onChange={(e) => setAppId(e.target.value)}
                    placeholder="Zalo App ID"
                    className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    App Secret Key (tùy chọn)
                  </label>
                  <input
                    type="password"
                    value={secretKey}
                    onChange={(e) => setSecretKey(e.target.value)}
                    placeholder={
                      editingId ? "Để trống nếu giữ nguyên" : "Zalo App Secret Key"
                    }
                    className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    OA Refresh Token (tự gia hạn khi hết hạn)
                  </label>
                  <input
                    type="password"
                    value={refreshToken}
                    onChange={(e) => setRefreshToken(e.target.value)}
                    placeholder={
                      editingId ? "Để trống nếu giữ nguyên" : "Zalo OA Refresh Token"
                    }
                    className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Giới hạn Chat ID được phép (tùy chọn — để trống khi mới kết nối)
                </label>
                <input
                  type="text"
                  name="potato_bot_whitelist_ids"
                  autoComplete="off"
                  value={allowedChatIds}
                  onChange={(e) => setAllowedChatIds(e.target.value)}
                  placeholder="Để trống = ai nhắn cũng trả lời; hoặc điền ID số cách nhau bởi dấu phẩy"
                  className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
                <div className="text-[11px] text-stone-500 mt-1">
                  Mẹo: nếu chưa biết Chat ID của anh, cứ để trống → nhắn /start cho bot,
                  bot sẽ báo ngay Chat ID của anh!
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Model AI cho Bot (để trống = dùng mặc định Potato OS 0đ)
                </label>
                <input
                  type="text"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  placeholder="Mặc định: model đang chọn trên Potato OS (0đ)"
                  className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Lời chào tùy chỉnh khi khách nhắn /start (tùy chọn)
              </label>
              <textarea
                rows={2}
                value={welcomeMessage}
                onChange={(e) => setWelcomeMessage(e.target.value)}
                placeholder="Để trống để dùng lời chào mặc định kèm danh sách lệnh nhanh (/duan, /tin, /moi)..."
                className="w-full rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EFECE6]">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-xl border border-[#E7E2DA] px-4 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold transition cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saving
                  ? "Đang lưu & kiểm tra..."
                  : editingId
                  ? "Lưu thay đổi"
                  : "Lưu & Bật Bot ngay"}
              </button>
            </div>
          </form>
        )}

        {/* Connected Bots List */}
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-stone-800 uppercase tracking-wider">
            Danh sách Bot đã kết nối ({channels.length})
          </h2>

          {channels.length === 0 && !loading ? (
            <div className="rounded-2xl border border-dashed border-[#D8D1C7] bg-white/80 p-8 text-center space-y-2">
              <Bot className="w-8 h-8 text-stone-400 mx-auto" />
              <div className="text-sm font-semibold text-stone-800">
                Chưa có Bot Telegram hay Zalo nào được kết nối
              </div>
              <p className="text-xs text-stone-500 max-w-md mx-auto">
                Anh chọn 1 trong 3 thẻ ở trên (nhanh nhất là{" "}
                <strong>Telegram Bot</strong> hoặc{" "}
                <strong>Zalo Bot bot.zapps.me</strong> — chỉ cần dán Token là chạy
                ngay trên máy Windows!).
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {channels.map((ch) => {
                const pm = PLATFORM_META[ch.platform];
                const isTestOpen = testingChannelId === ch.id;
                const webhookUrl = `${origin}/api/bots/zalo/webhook?channelId=${ch.id}`;

                return (
                  <div
                    key={ch.id}
                    className="rounded-2xl bg-white border border-[#E7E2DA] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-stone-900">
                            {ch.name}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${pm.color}`}
                          >
                            {pm.shortLabel}
                          </span>
                          {ch.running ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              {ch.platform === "zalo_oa"
                                ? "Sẵn sàng Webhook"
                                : "Đang chạy Live (Polling)"}
                            </span>
                          ) : (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 border border-stone-200">
                              Đang tắt
                            </span>
                          )}
                          {ch.botUsername && (
                            <span className="text-xs font-mono text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg">
                              {ch.botUsername}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-600">
                          <span>
                            Chế độ:{" "}
                            <strong className="text-stone-900">
                              {ch.routingMode === "auto"
                                ? "🧭 Tự phân loại (Auto-Router)"
                                : ch.routingMode === "public_only"
                                ? "🛡️ Tiếp khách Public"
                                : `📌 Ghim ${getAssistantName(ch.assistantId)}`}
                            </strong>
                          </span>
                          <span>
                            Não mặc định:{" "}
                            <strong className="text-stone-900">
                              {getAssistantName(ch.assistantId)}
                            </strong>
                          </span>
                          <span>
                            Token:{" "}
                            <code className="text-[11px] bg-stone-100 px-1.5 py-0.5 rounded">
                              {ch.maskedToken || "(trống)"}
                            </code>
                          </span>
                          <span>
                            Đã xử lý: <strong>{ch.totalMessages}</strong> tin
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5 text-stone-400" />
                            {ch.allowedChatIds
                              ? `Riêng tư (${ch.allowedChatIds.split(/[\s,;]+/).filter(Boolean).length} ID)`
                              : "Mở cho tất cả"}
                          </span>
                        </div>

                        {ch.lastError && (
                          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 mt-1">
                            Lỗi gần nhất: {ch.lastError}
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleEnabled(ch)}
                          className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                            ch.enabled
                              ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                              : "bg-stone-200 hover:bg-stone-300 text-stone-800"
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          {ch.enabled ? "Đang bật" : "Bật Bot"}
                        </button>
                        <button
                          type="button"
                          disabled={verifyingId === ch.id}
                          onClick={() => handleVerify(ch)}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] px-2.5 py-1.5 text-xs font-medium text-stone-700 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              verifyingId === ch.id ? "animate-spin" : ""
                            }`}
                          />
                          Kiểm tra
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isTestOpen) {
                              setTestingChannelId(null);
                            } else {
                              setTestingChannelId(ch.id);
                              setSimResult("");
                              const latestSess = sessions.find(
                                (s) => s.channelId === ch.id
                              );
                              setTestChatId(
                                latestSess?.externalChatId ||
                                  ch.allowedChatIds.split(/[\s,;]+/)[0] ||
                                  ""
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-2.5 py-1.5 text-xs font-semibold text-amber-900 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Gửi thử / Test
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditForm(ch)}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E7E2DA] hover:bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 cursor-pointer"
                          title="Chỉnh sửa"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(ch)}
                          className="inline-flex items-center gap-1 rounded-xl border border-red-200 hover:bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-600 cursor-pointer"
                          title="Xóa bot"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Zalo OA Webhook Box */}
                    {ch.platform === "zalo_oa" && (
                      <div className="rounded-xl bg-[#FAF8F5] border border-[#EFECE6] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <Link2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          <span className="text-stone-600 shrink-0">
                            Đường dẫn Webhook OA:
                          </span>
                          <code className="font-mono text-[11px] bg-white border border-stone-200 px-2 py-0.5 rounded truncate">
                            {webhookUrl}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(`wh-${ch.id}`, webhookUrl)}
                          className="inline-flex items-center gap-1 rounded-lg bg-white border border-stone-200 hover:bg-stone-50 px-2.5 py-1 text-[11px] font-semibold text-stone-700 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          {copiedKey === `wh-${ch.id}` ? "Đã copy!" : "Copy URL"}
                        </button>
                      </div>
                    )}

                    {/* Inline Test & Simulator Panel */}
                    {isTestOpen && (
                      <div className="rounded-xl bg-[#FAF8F5] border border-amber-300/60 p-3.5 space-y-3">
                        <div className="text-xs font-bold text-stone-900">
                          Kiểm thử trực tiếp cho "{ch.name}"
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                          <input
                            type="text"
                            value={testChatId}
                            onChange={(e) => setTestChatId(e.target.value)}
                            placeholder="Chat ID / User ID nhận tin (VD: 123456789)"
                            className="rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs font-mono text-stone-900"
                          />
                          <input
                            type="text"
                            value={testText}
                            onChange={(e) => setTestText(e.target.value)}
                            placeholder="Nội dung tin nhắn thử hoặc câu hỏi mô phỏng..."
                            className="md:col-span-2 rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs text-stone-900"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={testBusy !== null}
                            onClick={() => handleTestAction(ch.id, "send")}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-50 text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {testBusy === "send"
                              ? "Đang gửi..."
                              : "Gửi tin thật tới Chat ID"}
                          </button>
                          <button
                            type="button"
                            disabled={testBusy !== null}
                            onClick={() => handleTestAction(ch.id, "briefing")}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                          >
                            <Newspaper className="w-3.5 h-3.5" />
                            {testBusy === "briefing"
                              ? "Đang gửi..."
                              : "Đẩy Bản tin Muse hôm nay"}
                          </button>
                          <button
                            type="button"
                            disabled={testBusy !== null}
                            onClick={() => handleTestAction(ch.id, "simulate")}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-900 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            {testBusy === "simulate"
                              ? "AI đang trả lời..."
                              : "Mô phỏng khách nhắn tin (Local)"}
                          </button>
                        </div>

                        {simResult && (
                          <div className="rounded-xl bg-white border border-emerald-200 p-3 text-xs text-stone-800 whitespace-pre-wrap leading-relaxed">
                            <div className="text-[11px] font-bold text-emerald-700 mb-1">
                              Phản hồi thực tế từ Second Brain Potato OS:
                            </div>
                            {simResult}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Activity Logs */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-stone-900">
              Nhật ký tin nhắn & hoạt động trực tiếp (tự cập nhật mỗi 6 giây)
            </h2>
            <span className="text-[11px] text-stone-500">
              {logs.length} sự kiện gần nhất
            </span>
          </div>

          {logs.length === 0 ? (
            <div className="text-xs text-stone-500 py-4 text-center">
              Chưa có hoạt động nào. Khi anh kết nối và nhắn tin cho bot, toàn bộ
              tin đến/đi và Chat ID sẽ hiện trực tiếp tại đây.
            </div>
          ) : (
            <div className="divide-y divide-[#EFECE6] max-h-80 overflow-y-auto">
              {logs.map((log) => {
                const ch = channels.find((c) => c.id === log.channelId);
                return (
                  <div
                    key={log.id}
                    className="py-2 flex flex-wrap items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                            log.direction === "in"
                              ? "bg-sky-100 text-sky-800"
                              : log.direction === "out"
                              ? "bg-emerald-100 text-emerald-800"
                              : log.direction === "error"
                              ? "bg-red-100 text-red-800"
                              : "bg-stone-100 text-stone-700"
                          }`}
                        >
                          {log.direction === "in"
                            ? "Nhận"
                            : log.direction === "out"
                            ? "Gửi"
                            : log.direction === "error"
                            ? "Lỗi"
                            : "Hệ thống"}
                        </span>
                        <span className="font-semibold text-stone-800">
                          {ch?.name || log.channelId}
                        </span>
                        {log.senderName && (
                          <span className="text-stone-500">
                            · {log.senderName}
                          </span>
                        )}
                        {log.externalChatId && (
                          <button
                            type="button"
                            onClick={() =>
                              copyText(`cid-${log.id}`, log.externalChatId)
                            }
                            className="font-mono text-[10px] bg-stone-100 hover:bg-stone-200 px-1.5 py-0.5 rounded text-stone-700 cursor-pointer"
                            title="Bấm để copy Chat ID"
                          >
                            ID: {log.externalChatId}
                            {copiedKey === `cid-${log.id}` ? " ✓" : ""}
                          </button>
                        )}
                      </div>
                      <div className="text-stone-700 break-words">
                        {log.preview}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {log.status === "blocked" && log.externalChatId && (
                        <button
                          type="button"
                          onClick={() =>
                            handleAllowChatId(log.channelId, log.externalChatId)
                          }
                          className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-1 text-[10px] font-semibold cursor-pointer"
                        >
                          + Cho phép
                        </button>
                      )}
                      <span className="text-[10px] font-mono text-stone-400">
                        {new Date(log.createdAt).toLocaleTimeString("vi-VN", {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
