"use client";

import { useEffect, useState } from "react";
import {
  KeyRound,
  Save,
  CheckCircle2,
  FolderOpen,
  Terminal,
  AlertTriangle,
  Cpu,
  Plus,
  Trash2,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { BUSINESS_UNITS, BU_MAP, DEFAULT_MODELS } from "@/lib/constants";
import type { MuseAccountLiveStatus } from "@/lib/muse";
import type { ProjectRecord } from "@/lib/projects";
import { formatTokens } from "./QuotaPill";
import SystemUpdaterCard from "./SystemUpdaterCard";

interface SettingsPayload {
  cliStatus: {
    codexInstalled: boolean;
    codexAuthFound?: boolean;
    codexInstallCmd?: string;
    claudeInstalled: boolean;
    agyInstalled: boolean;
    agyInstallCmd: string;
    museInstalled: boolean;
    museDir: string | null;
  };
  agyModels: { slug: string; label: string }[];
  providers: {
    codexCliEnabled: boolean;
    codexCliModel: string;
    antigravityCliEnabled: boolean;
    antigravityCliModel: string;
    claudeCliEnabled: boolean;
    claudeCliModel: string;
    museEnabled: boolean;
    museShimUrl: string;
    museDir: string;
    museRunning: boolean;
    ollamaEnabled: boolean;
    hasGeminiKey: boolean;
    maskedGeminiKey: string;
    nanoBananaModel?: string;
    hasOpenrouterKey: boolean;
    maskedOpenrouterKey: string;
    hasOpenaiKey: boolean;
    maskedOpenaiKey: string;
    hasAnthropicKey: boolean;
    maskedAnthropicKey: string;
    hasDeepseekKey: boolean;
    maskedDeepseekKey: string;
    ollamaBaseUrl: string;
    ollamaModel: string;
    customBaseUrl: string;
    customModel: string;
    hasCustomKey: boolean;
    maskedCustomKey: string;
  };
  defaultModel: string;
  enabledModels: string[];
  brandVoice: string;
}

export default function SettingsView({
  projects = [],
  onSaved,
}: {
  projects?: ProjectRecord[];
  onSaved: () => void;
}) {
  const projectList =
    projects.length > 0
      ? projects
      : BUSINESS_UNITS.map((b) => ({ id: b.id, shortName: b.shortName }));
  const projectName = (id: string) =>
    projects.find((p) => p.id === id)?.shortName || BU_MAP[id]?.shortName || id;
  const [data, setData] = useState<SettingsPayload | null>(null);

  // CLI settings
  const [codexCliEnabled, setCodexCliEnabled] = useState(true);
  const [codexCliModel, setCodexCliModel] = useState("");
  const [antigravityCliEnabled, setAntigravityCliEnabled] = useState(true);
  const [antigravityCliModel, setAntigravityCliModel] = useState("");
  const [claudeCliEnabled, setClaudeCliEnabled] = useState(true);
  const [claudeCliModel, setClaudeCliModel] = useState("");
  const [museEnabled, setMuseEnabled] = useState(true);
  const [museShimUrl, setMuseShimUrl] = useState("http://127.0.0.1:8787");
  const [museDir, setMuseDir] = useState("");
  const [museAccounts, setMuseAccounts] = useState<MuseAccountLiveStatus[]>([]);
  const [newMuseName, setNewMuseName] = useState("");
  const [newMuseBu, setNewMuseBu] = useState("");
  const [museActionMsg, setMuseActionMsg] = useState("");

  // API key inputs (only sent when user types a new key)
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [nanoBananaModel, setNanoBananaModel] = useState(
    "gemini-nano-banana-3"
  );
  const [openrouterApiKey, setOpenrouterApiKey] = useState("");
  const [deepseekApiKey, setDeepseekApiKey] = useState("");
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [anthropicApiKey, setAnthropicApiKey] = useState("");

  // Local & custom
  const [ollamaEnabled, setOllamaEnabled] = useState(false);
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState("http://127.0.0.1:11434");
  const [ollamaModel, setOllamaModel] = useState("qwen2.5:7b");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customModel, setCustomModel] = useState("");

  // Models & Brand voice
  const [defaultModel, setDefaultModel] = useState(DEFAULT_MODELS[0].id);
  const [enabledModels, setEnabledModels] = useState<string[]>(
    DEFAULT_MODELS.map((m) => m.id)
  );
  const [brandVoice, setBrandVoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  async function loadMuseAccounts() {
    const res = await fetch("/api/muse/accounts");
    if (res.ok) {
      const d = (await res.json()) as { accounts: MuseAccountLiveStatus[] };
      setMuseAccounts(d.accounts || []);
    }
  }

  async function load() {
    const res = await fetch("/api/settings");
    if (res.ok) {
      const payload = (await res.json()) as SettingsPayload;
      setData(payload);
      setCodexCliEnabled(payload.providers.codexCliEnabled);
      setCodexCliModel(payload.providers.codexCliModel);
      setAntigravityCliEnabled(payload.providers.antigravityCliEnabled);
      setAntigravityCliModel(payload.providers.antigravityCliModel);
      setClaudeCliEnabled(payload.providers.claudeCliEnabled);
      setClaudeCliModel(payload.providers.claudeCliModel);
      setMuseEnabled(Boolean(payload.providers.museEnabled));
      setMuseShimUrl(payload.providers.museShimUrl || "http://127.0.0.1:8787");
      setMuseDir(payload.providers.museDir || "");
      setNanoBananaModel(
        payload.providers.nanoBananaModel || "gemini-nano-banana-3"
      );
      setOllamaEnabled(Boolean(payload.providers.ollamaEnabled));
      setOllamaBaseUrl(payload.providers.ollamaBaseUrl);
      setOllamaModel(payload.providers.ollamaModel);
      setCustomBaseUrl(payload.providers.customBaseUrl);
      setCustomModel(payload.providers.customModel);
      setDefaultModel(payload.defaultModel);
      setEnabledModels(payload.enabledModels);
      setBrandVoice(payload.brandVoice);
    }
    await loadMuseAccounts();
  }

  async function handleAddMuseAccount() {
    setMuseActionMsg("");
    const res = await fetch("/api/muse/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newMuseName, assignedBu: newMuseBu }),
    });
    if (res.ok) {
      setNewMuseName("");
      setNewMuseBu("");
      setMuseActionMsg(
        "Đã thêm con Muse mới (tự cấp cổng và profile Chrome riêng)!"
      );
      await loadMuseAccounts();
      onSaved();
    }
  }

  async function handleLoginMuse(accId: string) {
    setMuseActionMsg("");
    const res = await fetch(`/api/muse/accounts/${accId}/login`, {
      method: "POST",
    });
    const d = (await res.json()) as { message?: string; error?: string };
    setMuseActionMsg(d.message || d.error || "");
  }

  async function handleToggleMuseAccount(acc: MuseAccountLiveStatus) {
    await fetch(`/api/muse/accounts/${acc.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !acc.enabled }),
    });
    await loadMuseAccounts();
    onSaved();
  }

  async function handleDeleteMuseAccount(accId: string) {
    const res = await fetch(`/api/muse/accounts/${accId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await loadMuseAccounts();
      onSaved();
    }
  }

  useEffect(() => {
    load();
  }, []);

  function toggleModel(id: string) {
    setEnabledModels((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg("");
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        codexCliEnabled,
        codexCliModel,
        antigravityCliEnabled,
        antigravityCliModel,
        claudeCliEnabled,
        claudeCliModel,
        museEnabled,
        museShimUrl,
        museDir,
        geminiApiKey: geminiApiKey.trim() || undefined,
        nanoBananaModel,
        openrouterApiKey: openrouterApiKey.trim() || undefined,
        deepseekApiKey: deepseekApiKey.trim() || undefined,
        openaiApiKey: openaiApiKey.trim() || undefined,
        anthropicApiKey: anthropicApiKey.trim() || undefined,
        ollamaEnabled,
        ollamaBaseUrl,
        ollamaModel,
        customBaseUrl,
        customApiKey: customApiKey.trim() || undefined,
        customModel,
        defaultModel,
        enabledModels,
        brandVoice,
      }),
    });
    setSaving(false);
    if (res.ok) {
      setGeminiApiKey("");
      setOpenrouterApiKey("");
      setDeepseekApiKey("");
      setOpenaiApiKey("");
      setAnthropicApiKey("");
      setCustomApiKey("");
      setSavedMsg("Đã lưu cài đặt bộ não & cổng kết nối thành công!");
      await load();
      onSaved();
    }
  }

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 bg-[#FAF8F5]">
      <form onSubmit={handleSave} className="max-w-4xl mx-auto space-y-6">
        <div>
          <h2 className="text-xl font-semibold text-stone-900">
            Cài đặt Potato OS & Bộ não AI
          </h2>
          <p className="text-xs text-stone-500 mt-1">
            Kiểm tra bản cập nhật tự động, kết nối gói AI sẵn có trên máy (Codex
            / Antigravity / Claude / Muse) hoặc gắn API Key (Gemini, OpenRouter,
            DeepSeek, OpenAI, Anthropic, Ollama).
          </p>
        </div>

        {/* Section 0: 1-Click Self-Install Auto-Updater */}
        <SystemUpdaterCard isAdmin={true} />

        {/* Section 1: Subscription CLIs ($0 extra API cost) */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Terminal className="w-4 h-4 text-amber-700" />
            1. Gói cước tháng sẵn có trên máy (0đ tiền API lẻ)
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Codex CLI */}
            <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-stone-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={codexCliEnabled}
                    onChange={(e) => setCodexCliEnabled(e.target.checked)}
                    className="accent-amber-700 w-4 h-4"
                  />
                  ChatGPT / Codex
                </label>
                {data?.cliStatus.codexInstalled ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="w-3 h-3" /> Đã cài
                  </span>
                ) : data?.cliStatus.codexAuthFound ? (
                  <span className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                    Đã đăng nhập · Thiếu CLI
                  </span>
                ) : (
                  <span className="text-[10px] text-stone-500 bg-stone-100 px-2 py-0.5 rounded-full">
                    Chưa cài
                  </span>
                )}
              </div>
              <p className="text-[11px] text-stone-600">
                Gọi trực tiếp gói ChatGPT/Codex trên máy. Đổi tài khoản là tự
                nhận ngay.
              </p>
              {!data?.cliStatus.codexInstalled && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-900 space-y-1">
                  <div>
                    {data?.cliStatus.codexAuthFound
                      ? "Đã thấy phiên đăng nhập Codex trên máy! Chỉ cần cài Codex CLI 1 lần là Potato OS tự nhận:"
                      : "Mở PowerShell/Terminal chạy 2 lệnh sau để cài & đăng nhập Codex:"}
                  </div>
                  <code className="block font-mono text-[10.5px] bg-white/90 border border-amber-200 rounded px-2 py-1 select-all text-stone-800">
                    {data?.cliStatus.codexAuthFound
                      ? data?.cliStatus.codexInstallCmd || "npm i -g @openai/codex"
                      : "npm i -g @openai/codex && codex login"}
                  </code>
                </div>
              )}
              <input
                type="text"
                value={codexCliModel}
                onChange={(e) => setCodexCliModel(e.target.value)}
                placeholder="Model tuỳ chọn (trống = mặc định)"
                className="w-full rounded-lg border border-[#DDD6CC] bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>

            {/* Antigravity CLI (agy) */}
            <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-stone-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={antigravityCliEnabled}
                    onChange={(e) => setAntigravityCliEnabled(e.target.checked)}
                    className="accent-amber-700 w-4 h-4"
                  />
                  Antigravity (agy)
                </label>
                {data?.cliStatus.agyInstalled ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="w-3 h-3" /> Đã cài
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                    Chưa cài agy
                  </span>
                )}
              </div>
              {data?.cliStatus.agyInstalled ? (
                <p className="text-[11px] text-stone-600">
                  Dùng trực tiếp gói Google / Antigravity trên máy (
                  {data.agyModels.length > 0
                    ? `nhận ${data.agyModels.length} model`
                    : "tự nhận phiên đăng nhập"}
                  ).
                </p>
              ) : (
                <div className="text-[10px] text-stone-600 space-y-1">
                  <div>
                    Cài 1 lần bằng PowerShell rồi gõ{" "}
                    <code className="bg-white px-1 rounded">agy</code> để đăng
                    nhập:
                  </div>
                  <code className="block bg-white border border-stone-200 rounded px-2 py-1 text-[10px] break-all select-all">
                    {data?.cliStatus.agyInstallCmd ||
                      "irm https://antigravity.google/cli/install.ps1 | iex"}
                  </code>
                </div>
              )}
              <input
                type="text"
                value={antigravityCliModel}
                onChange={(e) => setAntigravityCliModel(e.target.value)}
                placeholder="Model tuỳ chọn (trống = mặc định)"
                className="w-full rounded-lg border border-[#DDD6CC] bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>

            {/* Claude CLI */}
            <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-stone-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={claudeCliEnabled}
                    onChange={(e) => setClaudeCliEnabled(e.target.checked)}
                    className="accent-amber-700 w-4 h-4"
                  />
                  Claude Code
                </label>
                {data?.cliStatus.claudeInstalled ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="w-3 h-3" /> Đã cài
                  </span>
                ) : (
                  <span className="text-[10px] text-stone-500 bg-stone-100 px-2 py-0.5 rounded-full">
                    Chưa cài
                  </span>
                )}
              </div>
              <p className="text-[11px] text-stone-600">
                Gọi trực tiếp gói Claude Pro/Max anh đã đăng nhập trên Claude
                Code CLI.
              </p>
              <input
                type="text"
                value={claudeCliModel}
                onChange={(e) => setClaudeCliModel(e.target.value)}
                placeholder="Model tuỳ chọn (trống = mặc định)"
                className="w-full rounded-lg border border-[#DDD6CC] bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>

            {/* Meta Muse AI (Muse-Chat-MCP) */}
            <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-stone-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={museEnabled}
                    onChange={(e) => setMuseEnabled(e.target.checked)}
                    className="accent-amber-700 w-4 h-4"
                  />
                  Meta Muse AI
                </label>
                {data?.cliStatus.museInstalled || data?.providers.museRunning ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="w-3 h-3" />{" "}
                    {data?.providers.museRunning ? "Đang chạy" : "Sẵn sàng"}
                  </span>
                ) : (
                  <span className="text-[10px] text-stone-500 bg-stone-100 px-2 py-0.5 rounded-full">
                    Chưa tìm thấy
                  </span>
                )}
              </div>
              <p className="text-[11px] text-stone-600">
                Dùng tài khoản Meta Muse (muse.ai) sẵn có qua Muse-Chat-MCP — tự
                khởi động khi nhắn, 0đ tiền API.
              </p>
              <input
                type="text"
                value={museShimUrl}
                onChange={(e) => setMuseShimUrl(e.target.value)}
                placeholder="http://127.0.0.1:8787"
                className="w-full rounded-lg border border-[#DDD6CC] bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
          </div>

          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-900">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>
              <strong>Lưu ý thực tế cho công ty:</strong> Dùng gói tháng (Codex
              / Claude CLI) rất tiết kiệm khi 1–2 người test trên máy cá nhân.
              Khi mở cho cả 20 nhân sự dùng liên tục trên VPS, nên chuyển sang{" "}
              <strong>Google Gemini API</strong>, <strong>DeepSeek</strong> hoặc{" "}
              <strong>OpenRouter</strong> bên dưới để không bị giới hạn tốc độ
              hoặc rủi ro khóa tài khoản gói cá nhân.
            </span>
          </div>
        </div>

        {/* Section 1b: Multi-Muse Pool Manager (5+ parallel Muse accounts) */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-stone-900">
                1b. Đội hình Nhiều tài khoản Meta Muse (Multi-Muse Pool · Chạy
                song song)
              </div>
              <p className="text-[11px] text-stone-500 mt-0.5">
                Mỗi con Muse chạy 1 profile Chrome & 1 cổng riêng (8787, 8788,
                8789…). Gán riêng cho từng BU hoặc dùng{" "}
                <strong>Muse Auto-Pool</strong> để tự chia tải!
              </p>
            </div>
            <button
              type="button"
              onClick={loadMuseAccounts}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DDD6CC] bg-[#FAF8F5] hover:bg-[#F3EFE9] px-2.5 py-1.5 text-xs font-medium text-stone-700 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Làm mới
            </button>
          </div>

          <div className="space-y-2">
            {museAccounts.map((acc) => (
              <div
                key={acc.id}
                className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <input
                    type="checkbox"
                    checked={acc.enabled}
                    onChange={() => handleToggleMuseAccount(acc)}
                    className="accent-amber-700 w-4 h-4 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-stone-900">
                        {acc.name}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-stone-200 text-stone-600">
                        :{acc.port}
                      </span>
                      {acc.assignedBu && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                          {projectName(acc.assignedBu)}
                        </span>
                      )}
                      <span
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                          acc.running
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : acc.profileReady
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : "bg-stone-100 text-stone-600"
                        }`}
                      >
                        {acc.running
                          ? "Đang chạy (Live)"
                          : acc.profileReady
                          ? "Đã đăng nhập"
                          : "Chưa đăng nhập"}
                      </span>
                    </div>
                    <div className="text-[10px] text-stone-500 mt-0.5">
                      Profile: <code>{acc.profileFolder}</code> · Hôm nay{" "}
                      <strong>{formatTokens(acc.todayTokens)} tok</strong> ·
                      Tháng{" "}
                      <strong>{formatTokens(acc.monthTokens)} tok</strong>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleLoginMuse(acc.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1C1917] hover:bg-stone-800 text-white px-3 py-1.5 text-[11px] font-medium cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Mở Chrome đăng nhập
                  </button>
                  {museAccounts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteMuseAccount(acc.id)}
                      className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      title="Xóa con Muse này"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Add new Muse slot */}
          <div className="pt-2 border-t border-[#EFECE6] flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newMuseName}
              onChange={(e) => setNewMuseName(e.target.value)}
              placeholder="Tên con Muse mới (VD: Muse #2 - Stay)"
              className="flex-1 min-w-[200px] rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] px-3 py-2 text-xs focus:outline-none focus:border-amber-700 focus:bg-white"
            />
            <select
              value={newMuseBu}
              onChange={(e) => setNewMuseBu(e.target.value)}
              className="rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] px-3 py-2 text-xs"
            >
              <option value="">Dùng chung (Auto-Pool)</option>
              {projectList.map((b) => (
                <option key={b.id} value={b.id}>
                  Gán Dự án: {b.shortName}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleAddMuseAccount}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white px-3.5 py-2 text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm con Muse mới
            </button>
          </div>

          {museActionMsg && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-800">
              {museActionMsg}
            </div>
          )}
        </div>

        {/* Section 2: API Keys */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <KeyRound className="w-4 h-4 text-amber-700" />
            2. Cổng API Key (Ổn định cho cả 20 nhân sự & chia hạn mức USD)
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              {
                label: "Google Gemini API Key (Khuyên dùng · Rất rẻ)",
                has: data?.providers.hasGeminiKey,
                masked: data?.providers.maskedGeminiKey,
                val: geminiApiKey,
                set: setGeminiApiKey,
                placeholder: "AIzaSy...",
              },
              {
                label: "OpenRouter API Key (1 key dùng đa hãng)",
                has: data?.providers.hasOpenrouterKey,
                masked: data?.providers.maskedOpenrouterKey,
                val: openrouterApiKey,
                set: setOpenrouterApiKey,
                placeholder: "sk-or-v1-...",
              },
              {
                label: "DeepSeek API Key (Siêu rẻ)",
                has: data?.providers.hasDeepseekKey,
                masked: data?.providers.maskedDeepseekKey,
                val: deepseekApiKey,
                set: setDeepseekApiKey,
                placeholder: "sk-...",
              },
              {
                label: "OpenAI API Key (Trực tiếp)",
                has: data?.providers.hasOpenaiKey,
                masked: data?.providers.maskedOpenaiKey,
                val: openaiApiKey,
                set: setOpenaiApiKey,
                placeholder: "sk-proj-...",
              },
              {
                label: "Anthropic API Key (Claude trực tiếp)",
                has: data?.providers.hasAnthropicKey,
                masked: data?.providers.maskedAnthropicKey,
                val: anthropicApiKey,
                set: setAnthropicApiKey,
                placeholder: "sk-ant-...",
              },
            ].map((item) => (
              <div key={item.label} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-stone-700">
                    {item.label}
                  </label>
                  {item.has && (
                    <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      Đã lưu ({item.masked})
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={item.val}
                  onChange={(e) => item.set(e.target.value)}
                  placeholder={
                    item.has
                      ? "Để trống để giữ key cũ, hoặc dán key mới..."
                      : item.placeholder
                  }
                  className="w-full rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] px-3 py-2 text-xs font-mono focus:outline-none focus:border-amber-700 focus:bg-white"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Section 3: Local Ollama & Custom Endpoint */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Cpu className="w-4 h-4 text-amber-700" />
            3. Chạy Local (Ollama) & Endpoint Tùy Chỉnh (Proxy / Reseller)
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] p-3.5 space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-stone-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ollamaEnabled}
                  onChange={(e) => setOllamaEnabled(e.target.checked)}
                  className="accent-amber-700 w-4 h-4"
                />
                Bật Ollama Local (Miễn phí trên máy có GPU)
              </label>
              <input
                type="text"
                value={ollamaBaseUrl}
                onChange={(e) => setOllamaBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:11434"
                className="w-full rounded-lg border border-[#DDD6CC] bg-white px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={ollamaModel}
                onChange={(e) => setOllamaModel(e.target.value)}
                placeholder="Tên model (VD: qwen2.5:7b, llama3.2)"
                className="w-full rounded-lg border border-[#DDD6CC] bg-white px-3 py-1.5 text-xs font-mono"
              />
            </div>

            <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] p-3.5 space-y-2">
              <div className="text-xs font-semibold text-stone-800">
                Custom OpenAI-Compatible Endpoint
              </div>
              <input
                type="text"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder="Base URL (VD: https://api.example.com/v1)"
                className="w-full rounded-lg border border-[#DDD6CC] bg-white px-3 py-1.5 text-xs font-mono"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder="Tên model"
                  className="w-full rounded-lg border border-[#DDD6CC] bg-white px-3 py-1.5 text-xs font-mono"
                />
                <input
                  type="password"
                  value={customApiKey}
                  onChange={(e) => setCustomApiKey(e.target.value)}
                  placeholder={
                    data?.providers.hasCustomKey ? "Đã lưu key" : "API Key"
                  }
                  className="w-full rounded-lg border border-[#DDD6CC] bg-white px-3 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Section 4: Enabled Models */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] p-5 space-y-3">
          <div className="text-sm font-semibold text-stone-900">
            4. Danh sách Model hiển thị cho nhân sự & Model mặc định
          </div>

          <div className="space-y-2">
            {DEFAULT_MODELS.map((m) => {
              const on = enabledModels.includes(m.id);
              return (
                <label
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#EFECE6] px-3.5 py-2.5 hover:bg-[#FAF8F5] cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggleModel(m.id)}
                      className="accent-amber-700 w-4 h-4"
                    />
                    <div>
                      <div className="text-xs font-semibold text-stone-900 flex items-center gap-2">
                        <span>{m.label}</span>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-[#F3EFE9] text-stone-700">
                          {m.badge}
                        </span>
                      </div>
                      <div className="text-[11px] text-stone-500 font-mono">
                        {m.id}
                        {m.inputCostPer1M > 0
                          ? ` · $${m.inputCostPer1M}/1M in · $${m.outputCostPer1M}/1M out`
                          : " · 0đ tiền token lẻ"}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setDefaultModel(m.id);
                    }}
                    className={`text-[11px] px-2.5 py-1 rounded-full font-medium cursor-pointer shrink-0 ${
                      defaultModel === m.id
                        ? "bg-amber-700 text-white"
                        : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                    }`}
                  >
                    {defaultModel === m.id ? "Mặc định" : "Đặt mặc định"}
                  </button>
                </label>
              );
            })}
          </div>
        </div>

        {/* Section 5: Brand Voice */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] p-5 space-y-2.5">
          <div className="text-sm font-semibold text-stone-900">
            5. Brand Voice chung của Hệ sinh thái Potato
          </div>
          <textarea
            rows={4}
            value={brandVoice}
            onChange={(e) => setBrandVoice(e.target.value)}
            className="w-full rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] p-3.5 text-xs leading-relaxed text-stone-800 focus:outline-none focus:border-amber-700 focus:bg-white"
          />
        </div>

        {/* Obsidian & Backup reminder */}
        <div className="rounded-2xl bg-[#F5F1EB] border border-[#E7E2DA] p-5 flex items-start gap-3">
          <FolderOpen className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
          <div className="text-xs text-stone-700 space-y-1">
            <div className="font-semibold text-stone-900">
              Mở bằng Obsidian & Sao lưu an toàn
            </div>
            <p>
              Toàn bộ tri thức nằm trong thư mục{" "}
              <code className="bg-white px-1.5 py-0.5 rounded border border-stone-200">
                vault/
              </code>{" "}
              (mở thẳng bằng Obsidian) và dữ liệu quản trị nằm gọn trong 1 file{" "}
              <code className="bg-white px-1.5 py-0.5 rounded border border-stone-200">
                data/potato.db
              </code>
              .
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between pb-6">
          <div className="text-xs text-emerald-700 font-medium">{savedMsg}</div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white px-5 py-2.5 text-sm font-medium cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? "Đang lưu..." : "Lưu cài đặt"}
          </button>
        </div>
      </form>
    </div>
  );
}
