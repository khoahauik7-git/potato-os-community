"use client";

import { useState } from "react";
import { RefreshCw, Gauge } from "lucide-react";
import type { QuotaPayload, RateWindowInfo } from "@/lib/quota";

export function formatTokens(n: number): string {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatResetCountdown(resetsAt: number | null): string {
  if (!resetsAt) return "";
  const diffSec = resetsAt - Math.floor(Date.now() / 1000);
  if (diffSec <= 0) return "Đã reset chu kỳ mới";
  const mins = Math.floor(diffSec / 60);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) {
    const remH = hours % 24;
    return `Reset sau ${days}n ${remH}g`;
  }
  if (hours >= 1) {
    const remM = mins % 60;
    return `Reset sau ${hours}g ${remM}p`;
  }
  return `Reset sau ${Math.max(1, mins)}p`;
}

// Color by % remaining (matches Codex App: red when <= 15% left, amber <= 30%, green > 30%)
export function remainingRingColor(leftPct: number): string {
  if (leftPct <= 15) return "#DC2626";
  if (leftPct <= 30) return "#D97706";
  return "#059669";
}

export function remainingBarBg(leftPct: number): string {
  if (leftPct <= 15) return "bg-red-500";
  if (leftPct <= 30) return "bg-amber-500";
  return "bg-emerald-500";
}

function usedBarBg(usedPct: number): string {
  if (usedPct >= 90) return "bg-red-500";
  if (usedPct >= 70) return "bg-amber-500";
  return "bg-emerald-500";
}

function MiniRing({ leftPct }: { leftPct: number }) {
  const r = 7;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, leftPct));
  const offset = c - (clamped / 100) * c;
  return (
    <svg className="w-4 h-4 -rotate-90 shrink-0" viewBox="0 0 18 18">
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke="#E7E2DA"
        strokeWidth="2.5"
      />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke={remainingRingColor(clamped)}
        strokeWidth="2.5"
        strokeDasharray={c}
        strokeDashoffset={offset}
        strokeLinecap="round"
      />
    </svg>
  );
}

function WindowBar({
  label,
  win,
}: {
  label: string;
  win: RateWindowInfo | null;
}) {
  if (!win) {
    return (
      <div className="space-y-1">
        <div className="flex justify-between text-[11px]">
          <span className="text-stone-600 font-medium">{label}</span>
          <span className="text-stone-400">Chưa có dữ liệu</span>
        </div>
        <div className="h-1.5 rounded-full bg-stone-100" />
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <div className="flex justify-between items-baseline text-[11px]">
        <span className="text-stone-700 font-medium">{label}</span>
        <span className="font-mono font-semibold text-stone-900">
          còn {win.leftPercent}%
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${remainingBarBg(
            win.leftPercent
          )}`}
          style={{ width: `${win.leftPercent}%` }}
        />
      </div>
      {win.resetsAt && (
        <div className="text-[10px] text-stone-500">
          {formatResetCountdown(win.resetsAt)} · đã dùng {win.usedPercent}%
        </div>
      )}
    </div>
  );
}

export function ChatQuotaPill({
  quota,
  modelId,
  onRefresh,
  openDirection = "up",
}: {
  quota: QuotaPayload | null;
  modelId: string;
  onRefresh: (force?: boolean) => void;
  openDirection?: "up" | "down";
}) {
  const [open, setOpen] = useState(false);
  const [spinning, setSpinning] = useState(false);

  if (!quota) return null;

  const isCodex = modelId.startsWith("codex-cli:");
  const isAgy = modelId.startsWith("antigravity-cli:");
  const isClaude = modelId.startsWith("claude-cli:");
  const isMuse = modelId.startsWith("muse:");
  const isLocal = modelId.startsWith("ollama:");

  // Track Gemini 5h & weekly quota for Antigravity
  const agyGeminiGroup =
    quota.antigravity.groups.find((g) =>
      g.shortName.toLowerCase().includes("gemini")
    ) || null;
  const agyGroup = isAgy ? agyGeminiGroup : null;

  const ringLeftPct = isCodex
    ? quota.codex.primary5h?.leftPercent ?? 100
    : isAgy
    ? agyGroup?.fiveHour?.leftPercent ?? 100
    : isClaude || isMuse || isLocal
    ? 100
    : Math.max(0, 100 - quota.apiBudget.usedPercent);

  let pillText = "";
  if (isCodex) {
    if (quota.codex.primary5h) {
      pillText = `5g còn ${quota.codex.primary5h.leftPercent}%${
        quota.codex.secondary7d
          ? ` · Tuần còn ${quota.codex.secondary7d.leftPercent}%`
          : ""
      }`;
    } else {
      pillText = "Codex sẵn sàng";
    }
  } else if (isAgy) {
    if (!quota.antigravity.installed) {
      pillText = "Antigravity · Chưa cài agy";
    } else if (agyGroup?.fiveHour) {
      pillText = `${agyGroup.shortName} · 5g còn ${agyGroup.fiveHour.leftPercent}%${
        agyGroup.weekly ? ` · Tuần còn ${agyGroup.weekly.leftPercent}%` : ""
      }`;
    } else {
      pillText = "Antigravity · Gói Google";
    }
  } else if (isMuse) {
    if (quota.muse?.profileLocked) {
      pillText = "Muse · Đóng Chrome Muse để dùng";
    } else {
      pillText = `Muse · Hôm nay ${formatTokens(
        quota.muse?.todayTotalTokens ?? 0
      )} tok · Tháng ${formatTokens(quota.muse?.monthTotalTokens ?? 0)}`;
    }
  } else if (isClaude) {
    pillText = "Claude CLI · Gói sẵn";
  } else if (isLocal) {
    pillText = "Ollama Local · 0đ";
  } else {
    pillText = `$${quota.apiBudget.spentUsd.toFixed(2)} / $${quota.apiBudget.budgetUsd.toFixed(0)}`;
  }

  async function handleRefreshClick() {
    setSpinning(true);
    await onRefresh(true);
    setTimeout(() => setSpinning(false), 450);
  }

  const popoverPos =
    openDirection === "up"
      ? "bottom-full mb-2 left-0"
      : "top-full mt-2 right-0";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] px-2.5 py-1.5 text-xs font-medium text-stone-700 transition cursor-pointer"
        title="Xem chi tiết hạn mức gói & tài khoản đang đăng nhập"
      >
        <MiniRing leftPct={ringLeftPct} />
        <span className="font-mono text-[11px]">{pillText}</span>
      </button>

      {open && (
        <div
          className={`absolute ${popoverPos} w-80 z-40 rounded-2xl bg-white border border-[#E7E2DA] shadow-xl p-4 space-y-3`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
              <Gauge className="w-4 h-4 text-amber-700" />
              Hạn mức & Tài khoản đang chạy
            </div>
            <button
              type="button"
              onClick={handleRefreshClick}
              className="inline-flex items-center gap-1 text-[11px] text-amber-800 hover:text-amber-950 font-medium cursor-pointer"
            >
              <RefreshCw
                className={`w-3 h-3 ${spinning ? "animate-spin" : ""}`}
              />
              Làm mới
            </button>
          </div>

          {/* Codex live account + 5h/7d */}
          <div className="rounded-xl bg-[#FAF8F5] border border-[#EFECE6] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-stone-800">
                Codex CLI (ChatGPT)
              </div>
              <div className="flex items-center gap-1">
                {quota.codex.source === "live" && (
                  <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Live
                  </span>
                )}
                {quota.codex.planType && (
                  <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                    {quota.codex.planType}
                  </span>
                )}
              </div>
            </div>

            <div className="text-[11px] text-stone-600 truncate">
              Tài khoản máy:{" "}
              <strong className="text-stone-900">
                {quota.codex.email ||
                  (quota.codex.loggedIn ? "Đã đăng nhập" : "Chưa đăng nhập")}
              </strong>
            </div>

            <WindowBar label="Hạn mức 5 giờ" win={quota.codex.primary5h} />
            <WindowBar label="Hạn mức tuần (7 ngày)" win={quota.codex.secondary7d} />

            {quota.codex.creditsBalance !== null && (
              <div className="flex justify-between text-[11px] pt-1 border-t border-[#EFECE6]">
                <span className="text-stone-600">Credits</span>
                <span className="font-mono font-semibold text-stone-900">
                  {quota.codex.creditsBalance} credits
                </span>
              </div>
            )}
          </div>

          {/* Antigravity CLI live quota */}
          <div className="rounded-xl bg-[#FAF8F5] border border-[#EFECE6] p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-800">
                Antigravity CLI (agy)
              </span>
              <span
                className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                  quota.antigravity.installed
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-stone-100 text-stone-600"
                }`}
              >
                {quota.antigravity.installed
                  ? `Live · ${quota.antigravity.modelsCount} model`
                  : "Chưa cài agy"}
              </span>
            </div>
            {!quota.antigravity.installed ? (
              <div className="text-[10px] text-stone-500">
                Cài 1 lần trên PowerShell:{" "}
                <code className="bg-white px-1 py-0.5 rounded border border-stone-200 select-all">
                  {quota.antigravity.installCmd}
                </code>
              </div>
            ) : agyGeminiGroup ? (
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-stone-500">
                  Gemini
                </div>
                <WindowBar label="Hạn mức 5 giờ" win={agyGeminiGroup.fiveHour} />
                <WindowBar label="Hạn mức tuần" win={agyGeminiGroup.weekly} />
              </div>
            ) : (
              <div className="text-[10px] text-stone-500">
                Đã cài agy (bấm Làm mới sau khi đăng nhập Google).
              </div>
            )}
          </div>

          {/* Meta Muse AI live token usage */}
          {quota.muse?.installed && (
            <div className="rounded-xl bg-[#FAF8F5] border border-[#EFECE6] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-stone-800">
                  Meta Muse AI (muse.ai)
                </span>
                <span
                  className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                    quota.muse.profileLocked
                      ? "bg-amber-50 text-amber-800 border border-amber-200"
                      : quota.muse.running
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-rose-50 text-rose-700 border border-rose-200"
                  }`}
                >
                  {quota.muse.profileLocked
                    ? "Đang mở Chrome Muse"
                    : quota.muse.running
                    ? "Live · 0đ"
                    : quota.muse.profileReady
                    ? "Đã đăng nhập · 0đ"
                    : "Chưa đăng nhập"}
                </span>
              </div>

              {quota.muse.profileLocked && (
                <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                  Hãy đóng cửa sổ Chrome đăng nhập Muse để Potato OS nối vào
                  profile này nhé.
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-white border border-[#EFECE6] px-2.5 py-1.5">
                  <div className="text-[10px] text-stone-500">
                    Qua Potato (hôm nay)
                  </div>
                  <div className="font-mono font-semibold text-stone-900">
                    ~{formatTokens(quota.muse.todayTotalTokens)} tok
                  </div>
                  <div className="text-[9px] text-stone-400">
                    {quota.muse.todayTurns} lượt · In{" "}
                    {formatTokens(quota.muse.todayPromptTokens)} / Out{" "}
                    {formatTokens(quota.muse.todayCompletionTokens)}
                  </div>
                </div>
                <div className="rounded-lg bg-white border border-[#EFECE6] px-2.5 py-1.5">
                  <div className="text-[10px] text-stone-500">
                    Qua Potato (tháng)
                  </div>
                  <div className="font-mono font-semibold text-stone-900">
                    ~{formatTokens(quota.muse.monthTotalTokens)} tok
                  </div>
                  <div className="text-[9px] text-stone-400">
                    {quota.muse.monthTurns} lượt · 0đ API
                  </div>
                </div>
              </div>
              <div className="text-[10px] text-stone-500 leading-snug">
                Meta Muse chưa mở API đọc số dư trực tiếp trên web — số trên là
                token ước tính đã chạy qua Potato OS (tự cộng ngay sau mỗi lượt
                Muse trả lời).
              </div>
            </div>
          )}

          {/* API Budget */}
          <div className="rounded-xl bg-[#FAF8F5] border border-[#EFECE6] p-3 space-y-1.5">
            <div className="flex justify-between text-[11px]">
              <span className="font-semibold text-stone-800">
                Ngân sách API tháng này
              </span>
              <span className="font-mono font-semibold text-stone-900">
                ${quota.apiBudget.spentUsd.toFixed(2)} / $
                {quota.apiBudget.budgetUsd.toFixed(0)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden">
              <div
                className={`h-full rounded-full ${usedBarBg(
                  quota.apiBudget.usedPercent
                )}`}
                style={{ width: `${quota.apiBudget.usedPercent}%` }}
              />
            </div>
            <div className="text-[10px] text-stone-500">
              Áp dụng cho Gemini / OpenRouter / DeepSeek / OpenAI (
              {quota.apiBudget.monthTurns} lượt tháng này)
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
