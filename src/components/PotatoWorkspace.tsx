"use client";

import { useEffect, useRef, useState } from "react";
import {
  MessageSquare,
  BookOpen,
  CheckSquare,
  Users,
  Settings,
  LogOut,
  Sparkles,
  RefreshCw,
  FolderPlus,
  Palette,
  Sun,
  Moon,
  Globe,
  Bot,
  ClipboardList,
  Puzzle,
  MessagesSquare,
} from "lucide-react";
import { BU_MAP } from "@/lib/constants";
import type { UserRecord } from "@/lib/db";
import type { QuotaPayload } from "@/lib/quota";
import type { DynamicAssistantDef, ProjectRecord } from "@/lib/projects";
import type { ProjectWebsiteRecord } from "@/lib/websites";
import {
  DEFAULT_THEME_CONFIG,
  resolveGlobalSurface,
  resolveWallpaperRender,
  type PaneAppearance,
  type UserThemeConfig,
} from "@/lib/theme";
import { formatResetCountdown, formatTokens } from "./QuotaPill";
import ChatView from "./ChatView";
import ZaloChatView from "./ZaloChatView";
import VaultView from "./VaultView";
import DraftsView from "./DraftsView";
import TeamView from "./TeamView";
import SettingsView from "./SettingsView";
import BotsView from "./BotsView";
import TasksView from "./TasksView";
import SkillsView from "./SkillsView";
import ProjectModal from "./ProjectModal";
import ThemeDrawer from "./ThemeDrawer";
import WebsiteConnectorModal from "./WebsiteConnectorModal";

export type TabKey = "chat" | "zalo" | "vault" | "skills" | "drafts" | "tasks" | "bots" | "team" | "settings";

export default function PotatoWorkspace({
  initialUser,
  initialSpendUsd,
}: {
  initialUser: UserRecord;
  initialSpendUsd: number;
}) {
  const [activeTab, setActiveTab] = useState<TabKey>("chat");
  const [runningBotsCount, setRunningBotsCount] = useState(0);
  const [openTasksCount, setOpenTasksCount] = useState(0);
  const [updateAvailable, setUpdateAvailable] = useState<{
    latestVersion: string;
    commitsBehind: number;
  } | null>(null);
  const [activeSkillsCount, setActiveSkillsCount] = useState(0);
  const [pendingSkillCandidates, setPendingSkillCandidates] = useState(0);
  const [spendUsd, setSpendUsd] = useState(initialSpendUsd);
  const [pendingDrafts, setPendingDrafts] = useState(0);
  const [hasLiveProvider, setHasLiveProvider] = useState<boolean | null>(null);
  const [activeProviderLabel, setActiveProviderLabel] = useState("");
  const [quota, setQuota] = useState<QuotaPayload | null>(null);
  const [vaultOpenPath, setVaultOpenPath] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [assistants, setAssistants] = useState<DynamicAssistantDef[]>([]);
  const [projectModalState, setProjectModalState] = useState<{
    mode: "create" | "edit";
    project?: ProjectRecord | null;
  } | null>(null);
  const [projectsVersion, setProjectsVersion] = useState(0);
  const [websites, setWebsites] = useState<ProjectWebsiteRecord[]>([]);
  const [websitesVersion, setWebsitesVersion] = useState(0);
  const [websiteModalProjectId, setWebsiteModalProjectId] = useState<
    string | null
  >(null);
  const [pendingWebsiteAsk, setPendingWebsiteAsk] = useState<{
    projectId: string;
    prompt: string;
    nonce: number;
  } | null>(null);

  // Global + Per-pane Theme & Wallpaper state
  const [theme, setTheme] = useState<UserThemeConfig>(DEFAULT_THEME_CONFIG);
  const [showThemeDrawer, setShowThemeDrawer] = useState(false);
  const themeSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function updateTheme(next: UserThemeConfig) {
    setTheme(next);
    try {
      localStorage.setItem(`potato_theme_${initialUser.id}`, JSON.stringify(next));
    } catch {
      // ignore
    }
    if (themeSaveTimer.current) clearTimeout(themeSaveTimer.current);
    themeSaveTimer.current = setTimeout(() => {
      fetch("/api/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: next }),
      }).catch(() => {});
    }, 250);
  }

  function updateProjectAppearance(
    projectKey: string,
    nextPane: PaneAppearance
  ) {
    updateTheme({
      ...theme,
      projects: {
        ...(theme.projects || {}),
        [projectKey]: nextPane,
      },
    });
  }

  useEffect(() => {
    // Load cached theme immediately for zero-flicker, then sync from SQLite
    try {
      const cached = localStorage.getItem(`potato_theme_${initialUser.id}`);
      if (cached) {
        const parsed = JSON.parse(cached) as Partial<UserThemeConfig>;
        setTheme({
          ...DEFAULT_THEME_CONFIG,
          ...parsed,
          panes: parsed.panes || {},
          projects: parsed.projects || {},
        });
      }
    } catch {
      // ignore
    }
    fetch("/api/theme")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { theme?: UserThemeConfig } | null) => {
        if (d?.theme) {
          setTheme(d.theme);
          try {
            localStorage.setItem(
              `potato_theme_${initialUser.id}`,
              JSON.stringify(d.theme)
            );
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});
  }, [initialUser.id]);

  async function refreshStatus(forceQuota = false) {
    try {
      const [sRes, dRes, qRes, pRes, wRes, bRes, tRes, skRes] = await Promise.all([
        fetch("/api/settings"),
        fetch("/api/drafts"),
        fetch(`/api/quota${forceQuota ? "?force=1" : ""}`),
        fetch("/api/projects"),
        fetch("/api/websites"),
        fetch("/api/bots"),
        fetch("/api/tasks"),
        fetch("/api/skills"),
      ]);
      if (sRes.ok) {
        const sData = (await sRes.json()) as {
          hasAnyLiveProvider: boolean;
          activeLabel: string;
        };
        setHasLiveProvider(sData.hasAnyLiveProvider);
        setActiveProviderLabel(sData.activeLabel || "");
      }
      if (dRes.ok) {
        const dData = (await dRes.json()) as {
          drafts: { status: string }[];
        };
        setPendingDrafts(
          dData.drafts.filter((d) => d.status === "pending").length
        );
      }
      if (qRes.ok) {
        const qData = (await qRes.json()) as QuotaPayload;
        setQuota(qData);
        setSpendUsd(qData.apiBudget.spentUsd);
      }
      if (pRes.ok) {
        const pData = (await pRes.json()) as {
          projects: ProjectRecord[];
          assistants: DynamicAssistantDef[];
        };
        setProjects(pData.projects || []);
        setAssistants(pData.assistants || []);
      }
      if (wRes.ok) {
        const wData = (await wRes.json()) as {
          websites: ProjectWebsiteRecord[];
        };
        setWebsites(wData.websites || []);
      }
      if (bRes.ok) {
        const bData = (await bRes.json()) as {
          summary?: { running?: number };
        };
        setRunningBotsCount(bData.summary?.running || 0);
      }
      if (tRes.ok) {
        const tData = (await tRes.json()) as { openCount?: number };
        setOpenTasksCount(tData.openCount || 0);
      }
      if (skRes.ok) {
        const skData = (await skRes.json()) as {
          skills?: { enabled: boolean }[];
          candidates?: { status: string }[];
        };
        setActiveSkillsCount(
          (skData.skills || []).filter((s) => s.enabled).length
        );
        setPendingSkillCandidates(
          (skData.candidates || []).filter((c) => c.status === "pending").length
        );
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    refreshStatus();
    const timer = setInterval(refreshStatus, 30_000);
    if (initialUser.role === "admin") {
      fetch("/api/system/update", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((u) => {
          if (u?.check?.hasUpdate) {
            setUpdateAvailable({
              latestVersion: u.check.latestVersion || "mới",
              commitsBehind: u.check.commitsBehind || 1,
            });
          } else {
            setUpdateAvailable(null);
          }
        })
        .catch(() => undefined);
    }
    return () => clearInterval(timer);
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.reload();
  }

  function handleOpenCitation(relPath: string) {
    setVaultOpenPath(relPath);
    setActiveTab("vault");
  }

  const navItems: {
    key: TabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
    badge?: number;
  }[] = [
    { key: "chat", label: "Chat AI", icon: MessageSquare },
    { key: "zalo", label: "Zalo Chat", icon: MessagesSquare },
    { key: "vault", label: "Second Brain", icon: BookOpen },
    {
      key: "skills",
      label: "Skills & Tự học",
      icon: Puzzle,
      adminOnly: true,
      badge: pendingSkillCandidates > 0 ? pendingSkillCandidates : activeSkillsCount,
    },
    {
      key: "drafts",
      label: "Duyệt Tri Thức",
      icon: CheckSquare,
      badge: pendingDrafts,
    },
    {
      key: "tasks",
      label: "Giao việc",
      icon: ClipboardList,
      badge: openTasksCount,
    },
    {
      key: "bots",
      label: "Bot Zalo / Tele",
      icon: Bot,
      badge: runningBotsCount,
    },
    { key: "team", label: "Nhân sự & Chi phí", icon: Users, adminOnly: true },
    { key: "settings", label: "Cài đặt", icon: Settings, adminOnly: true },
  ];

  const roleBadge =
    initialUser.role === "admin"
      ? "Founder / Admin"
      : initialUser.role === "manager"
      ? "Quản lý BU"
      : "Nhân sự";

  const budgetPct = Math.min(
    100,
    initialUser.monthly_budget_usd > 0
      ? (spendUsd / initialUser.monthly_budget_usd) * 100
      : 0
  );

  const globalSurface = resolveGlobalSurface(theme);
  const globalAccent = globalSurface.accent;
  const globalWp = resolveWallpaperRender(
    theme.wallpaperPresetId,
    theme.customWallpaperUrl
  );
  const hasGlobalWallpaper = globalWp.kind !== "none";

  return (
    <div
      data-potato-root="true"
      data-potato-dark={globalSurface.isDark ? "true" : "false"}
      data-potato-has-wallpaper={hasGlobalWallpaper ? "true" : "false"}
      style={
        {
          "--potato-accent": globalAccent,
          "--potato-surface": globalSurface.surfaceBg,
          "--potato-panel": globalSurface.panelBg,
          "--potato-tray": globalSurface.trayBg,
        } as React.CSSProperties
      }
      className="h-screen flex overflow-hidden bg-[#FAF8F5]"
    >
      {/* Left Navigation Rail */}
      <aside
        style={{ backgroundColor: globalSurface.sidebarBg }}
        className="w-64 shrink-0 text-[#FAF8F5] flex flex-col justify-between border-r border-white/10 overflow-y-auto"
      >
        <div>
          {/* Brand */}
          <div className="px-5 py-5 border-b border-white/10 flex items-center gap-3">
            <div
              style={{ backgroundColor: globalAccent }}
              className="w-9 h-9 rounded-xl text-white flex items-center justify-center font-bold text-base shadow-sm"
            >
              P
            </div>
            <div>
              <div className="font-semibold text-sm tracking-tight">
                Potato OS
              </div>
              <div className="text-[11px] text-stone-400">
                1 Não Tổng ·{" "}
                {Math.max(
                  0,
                  projects.filter((p) => p.kind !== "master").length || 5
                )}{" "}
                Dự án
              </div>
            </div>
          </div>

          {/* API Mode Pill */}
          <div className="px-4 pt-4">
            {hasLiveProvider === false ? (
              <button
                type="button"
                onClick={() =>
                  initialUser.role === "admin" && setActiveTab("settings")
                }
                className="w-full text-left rounded-xl bg-amber-500/15 border border-amber-400/30 px-3 py-2 text-[11px] text-amber-200 hover:bg-amber-500/20 transition cursor-pointer"
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Chế độ Vault Offline
                </div>
                <div className="text-amber-200/80 mt-0.5">
                  {initialUser.role === "admin"
                    ? "Bấm để kết nối bộ não AI →"
                    : "Admin chưa kết nối bộ não"}
                </div>
              </button>
            ) : hasLiveProvider === true ? (
              <button
                type="button"
                onClick={() =>
                  initialUser.role === "admin" && setActiveTab("settings")
                }
                className="w-full text-left rounded-xl bg-emerald-500/10 border border-emerald-400/25 px-3 py-2 text-[11px] text-emerald-200 hover:bg-emerald-500/15 transition cursor-pointer"
              >
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5" />
                {activeProviderLabel || "AI Engine Ready"}
              </button>
            ) : null}
          </div>

          {/* Nav items */}
          <nav className="p-3 space-y-1 mt-1">
            {navItems
              .filter((item) => !item.adminOnly || initialUser.role === "admin")
              .map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setActiveTab(item.key)}
                    style={active ? { backgroundColor: globalAccent } : undefined}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
                      active
                        ? "text-white shadow-xs"
                        : "text-stone-300 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge ? (
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-amber-500 text-stone-950"
                        }`}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
          </nav>

          {/* Quick +Add Project & Theme buttons in Sidebar */}
          <div className="px-3 pb-2 space-y-1.5">
            {(initialUser.role === "admin" || initialUser.role === "manager") && (
              <>
                <button
                  type="button"
                  onClick={() => setProjectModalState({ mode: "create" })}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-dashed border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-xs font-medium transition cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>+ Thêm dự án / chủ đề</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWebsiteModalProjectId("02-bu-mobility")}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-sky-400/35 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 text-xs font-medium transition cursor-pointer"
                  title="Kết nối website kinh doanh của anh hoặc web đối thủ vào đúng dự án"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>
                    Kết nối Website
                    {websites.length > 0 ? ` (${websites.length})` : ""}
                  </span>
                </button>
              </>
            )}
            {/* Quick 1-click Light / Dark mode toggle for whole site */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.06] border border-white/10">
              <button
                type="button"
                onClick={() => updateTheme({ ...theme, colorMode: "light" })}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  !globalSurface.isDark
                    ? "bg-white text-stone-900 shadow-xs"
                    : "text-stone-300 hover:text-white"
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Sáng</span>
              </button>
              <button
                type="button"
                onClick={() => updateTheme({ ...theme, colorMode: "dark" })}
                className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  globalSurface.isDark
                    ? "bg-amber-600 text-white shadow-xs"
                    : "text-stone-300 hover:text-white"
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Tối</span>
              </button>
            </div>

            {updateAvailable && initialUser.role === "admin" && (
              <button
                type="button"
                onClick={() => setActiveTab("settings")}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-400/50 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-xs font-semibold transition cursor-pointer"
                title={`Có ${updateAvailable.commitsBehind} thay đổi mới — bấm để tự động cập nhật 1 chạm`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Cập nhật v{updateAvailable.latestVersion}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowThemeDrawer(true)}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/12 text-stone-200 text-xs font-medium transition cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>Giao diện & Hình nền</span>
            </button>
          </div>
        </div>

        {/* Bottom User Profile & Live Quota Card */}
        <div className="p-3.5 border-t border-white/10 space-y-2.5">
          {/* Codex Live Quota Card in Sidebar */}
          {quota?.codex.installed && (
            <div className="rounded-xl bg-white/[0.06] border border-white/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                  Codex {quota.codex.planType ? `· ${quota.codex.planType}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => refreshStatus(true)}
                  title="Cập nhật hạn mức trực tiếp từ Codex"
                  className="text-stone-400 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>

              {quota.codex.email && (
                <div
                  className="text-[11px] text-stone-300 truncate"
                  title={quota.codex.email}
                >
                  {quota.codex.email}
                </div>
              )}

              <div className="space-y-1.5">
                {quota.codex.primary5h && (
                  <div>
                    <div className="flex justify-between text-[10px] text-stone-300">
                      <span>Hạn mức 5 giờ</span>
                      <span className="font-mono font-semibold text-white">
                        còn {quota.codex.primary5h.leftPercent}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/10 mt-0.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          quota.codex.primary5h.leftPercent <= 15
                            ? "bg-red-500"
                            : quota.codex.primary5h.leftPercent <= 30
                            ? "bg-amber-400"
                            : "bg-emerald-400"
                        }`}
                        style={{
                          width: `${quota.codex.primary5h.leftPercent}%`,
                        }}
                      />
                    </div>
                    {quota.codex.primary5h.resetsAt && (
                      <div className="text-[9px] text-stone-400 mt-0.5">
                        {formatResetCountdown(quota.codex.primary5h.resetsAt)}
                      </div>
                    )}
                  </div>
                )}

                {quota.codex.secondary7d && (
                  <div>
                    <div className="flex justify-between text-[10px] text-stone-300">
                      <span>Hạn mức tuần</span>
                      <span className="font-mono font-semibold text-white">
                        còn {quota.codex.secondary7d.leftPercent}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/10 mt-0.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          quota.codex.secondary7d.leftPercent <= 15
                            ? "bg-red-500"
                            : quota.codex.secondary7d.leftPercent <= 30
                            ? "bg-amber-400"
                            : "bg-emerald-400"
                        }`}
                        style={{
                          width: `${quota.codex.secondary7d.leftPercent}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Antigravity Live Quota Card in Sidebar — Gemini 5h & Weekly only */}
          {quota?.antigravity.installed &&
            (() => {
              const agyGemini =
                quota.antigravity.groups.find((g) =>
                  g.shortName.toLowerCase().includes("gemini")
                ) || null;
              if (!agyGemini) return null;
              return (
                <div className="rounded-xl bg-white/[0.06] border border-white/10 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                      Antigravity · Gemini
                    </span>
                    <button
                      type="button"
                      onClick={() => refreshStatus(true)}
                      title="Cập nhật hạn mức 5 giờ và tuần của Gemini"
                      className="text-stone-400 hover:text-white cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {agyGemini.fiveHour && (
                      <div>
                        <div className="flex justify-between text-[10px] text-stone-300">
                          <span>Hạn mức 5 giờ</span>
                          <span className="font-mono font-semibold text-white">
                            còn {agyGemini.fiveHour.leftPercent}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/10 mt-0.5 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              agyGemini.fiveHour.leftPercent <= 15
                                ? "bg-red-500"
                                : agyGemini.fiveHour.leftPercent <= 30
                                ? "bg-amber-400"
                                : "bg-sky-400"
                            }`}
                            style={{
                              width: `${agyGemini.fiveHour.leftPercent}%`,
                            }}
                          />
                        </div>
                        {agyGemini.fiveHour.resetsAt && (
                          <div className="text-[9px] text-stone-400 mt-0.5">
                            {formatResetCountdown(agyGemini.fiveHour.resetsAt)}
                          </div>
                        )}
                      </div>
                    )}

                    {agyGemini.weekly && (
                      <div>
                        <div className="flex justify-between text-[10px] text-stone-300">
                          <span>Hạn mức tuần</span>
                          <span className="font-mono font-semibold text-white">
                            còn {agyGemini.weekly.leftPercent}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/10 mt-0.5 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              agyGemini.weekly.leftPercent <= 15
                                ? "bg-red-500"
                                : agyGemini.weekly.leftPercent <= 30
                                ? "bg-amber-400"
                                : "bg-sky-400"
                            }`}
                            style={{
                              width: `${agyGemini.weekly.leftPercent}%`,
                            }}
                          />
                        </div>
                        {agyGemini.weekly.resetsAt && (
                          <div className="text-[9px] text-stone-400 mt-0.5">
                            {formatResetCountdown(agyGemini.weekly.resetsAt)}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

          {/* Meta Muse AI Live Token Card in Sidebar */}
          {quota?.muse?.installed && (
            <div className="rounded-xl bg-white/[0.06] border border-white/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                  Muse AI
                  {quota.muse.accountsCount > 1
                    ? ` (${quota.muse.accountsCount} con)`
                    : ""}{" "}
                  ·{" "}
                  {quota.muse.profileLocked
                    ? "Khóa Chrome"
                    : quota.muse.running
                    ? "Live"
                    : quota.muse.profileReady
                    ? "Sẵn sàng"
                    : "Chưa login"}
                </span>
                <button
                  type="button"
                  onClick={() => refreshStatus(true)}
                  title="Cập nhật thống kê token Muse AI"
                  className="text-stone-400 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>

              {quota.muse.profileLocked && (
                <div className="text-[10px] text-amber-300 leading-snug">
                  Đóng cửa sổ Chrome Muse để Potato OS gửi tin nhắn.
                </div>
              )}

              <div className="space-y-1 text-[10px]">
                <div className="flex justify-between text-stone-300">
                  <span>Hôm nay (Potato)</span>
                  <span className="font-mono font-semibold text-white">
                    ~{formatTokens(quota.muse.todayTotalTokens)} ({quota.muse.todayTurns} lượt)
                  </span>
                </div>
                <div className="flex justify-between text-stone-300">
                  <span>Tháng này</span>
                  <span className="font-mono font-semibold text-white">
                    ~{formatTokens(quota.muse.monthTotalTokens)} ({quota.muse.monthTurns} lượt)
                  </span>
                </div>
                <div className="text-[9px] text-stone-400">
                  Ước tính qua Potato OS · 0đ API
                </div>
              </div>
            </div>
          )}

          <div className="rounded-xl bg-white/[0.05] p-3">
            <div className="text-xs font-semibold text-white truncate">
              {initialUser.name}
            </div>
            <div className="text-[11px] text-amber-300 mt-0.5">{roleBadge}</div>

            {/* Project badges */}
            <div className="flex flex-wrap gap-1 mt-2">
              {initialUser.bus.map((buId) => {
                const proj = projects.find((p) => p.id === buId);
                return (
                  <span
                    key={buId}
                    className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/10 text-stone-200"
                  >
                    {proj?.code || BU_MAP[buId]?.code || buId}
                  </span>
                );
              })}
            </div>

            {/* Monthly spend bar */}
            <div className="mt-2.5">
              <div className="flex justify-between text-[10px] text-stone-400">
                <span>Ngân sách API</span>
                <span>
                  ${spendUsd.toFixed(2)} / $
                  {initialUser.monthly_budget_usd.toFixed(0)}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 mt-1 overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-400 transition-all"
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-white/15 py-2 text-xs text-stone-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Đăng xuất
          </button>
        </div>
      </aside>

      {/* Main Content Area with centered Global Wallpaper layer */}
      <main
        className="flex-1 min-w-0 h-full overflow-hidden relative"
        style={{ backgroundColor: globalSurface.surfaceBg }}
      >
        {globalWp.kind === "image" && globalWp.imageUrl && (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none z-0 overflow-hidden"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={globalWp.imageUrl}
              alt=""
              className="w-full h-full object-cover object-center select-none transition-all duration-200"
              style={{
                opacity: theme.wallpaperOpacity ?? 0.34,
                filter:
                  (theme.wallpaperBlur ?? 0) > 0
                    ? `blur(${theme.wallpaperBlur}px)`
                    : undefined,
                transform:
                  (theme.wallpaperBlur ?? 0) > 0 ? "scale(1.06)" : undefined,
              }}
            />
          </div>
        )}
        {globalWp.kind === "css" && globalWp.cssStyle && (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none z-0 transition-all duration-200"
            style={{
              ...globalWp.cssStyle,
              opacity: theme.wallpaperOpacity ?? 0.34,
              filter:
                (theme.wallpaperBlur ?? 0) > 0
                  ? `blur(${theme.wallpaperBlur}px)`
                  : undefined,
              transform:
                (theme.wallpaperBlur ?? 0) > 0 ? "scale(1.06)" : undefined,
            }}
          />
        )}

        <div className="relative z-10 h-full w-full">
          {/* Keep ChatView mounted across tab switches so active conversations & multi-pane state never reset */}
          <div className={activeTab === "chat" ? "h-full w-full" : "hidden"}>
            <ChatView
              user={initialUser}
              isActive={activeTab === "chat"}
              quota={quota}
              projects={projects}
              assistants={assistants}
              websites={websites}
              websitesVersion={websitesVersion}
              pendingWebsiteAsk={pendingWebsiteAsk}
              onOpenWebsites={(pid) => setWebsiteModalProjectId(pid)}
              theme={theme}
              globalAccent={globalAccent}
              globalIsDark={globalSurface.isDark}
              hasGlobalWallpaper={hasGlobalWallpaper}
              onChangePaneAppearance={updateProjectAppearance}
              onOpenThemeDrawer={() => setShowThemeDrawer(true)}
              onOpenSettings={() =>
                initialUser.role === "admin" && setActiveTab("settings")
              }
              onOpenNewProject={() => setProjectModalState({ mode: "create" })}
              onEditProject={(proj) =>
                setProjectModalState({ mode: "edit", project: proj })
              }
              onRefreshQuota={refreshStatus}
              onSpendUpdated={(val) => {
                setSpendUsd(val);
                refreshStatus();
              }}
              onOpenCitation={handleOpenCitation}
              onDraftSubmitted={refreshStatus}
            />
          </div>
          {/* Keep ZaloChatView mounted so live Zalo conversation & scroll state stay instant across tab switches */}
          <div className={activeTab === "zalo" ? "h-full w-full" : "hidden"}>
            <ZaloChatView
              isActive={activeTab === "zalo"}
              onOpenBotsSetup={() => setActiveTab("bots")}
            />
          </div>
          {activeTab === "vault" && (
            <VaultView
              user={initialUser}
              projects={projects}
              projectsVersion={projectsVersion}
              initialSelectedPath={vaultOpenPath}
              onOpenNewProject={() => setProjectModalState({ mode: "create" })}
              onEditProject={(proj) =>
                setProjectModalState({ mode: "edit", project: proj })
              }
              onDraftSubmitted={refreshStatus}
            />
          )}
          {activeTab === "skills" && initialUser.role === "admin" && (
            <SkillsView
              projects={projects}
              onSkillsChanged={() => void refreshStatus()}
            />
          )}
          {activeTab === "drafts" && (
            <DraftsView
              user={initialUser}
              projects={projects}
              onReviewed={refreshStatus}
            />
          )}
          {activeTab === "tasks" && (
            <TasksView
              projects={projects}
              onOpenCountChange={(n) => setOpenTasksCount(n)}
            />
          )}
          {activeTab === "bots" && (
            <BotsView
              assistants={assistants}
              projects={projects}
              onBotsChanged={(n) => setRunningBotsCount(n)}
            />
          )}
          {activeTab === "team" && initialUser.role === "admin" && (
            <TeamView projects={projects} />
          )}
          {activeTab === "settings" && initialUser.role === "admin" && (
            <SettingsView projects={projects} onSaved={refreshStatus} />
          )}
        </div>
      </main>

      {showThemeDrawer && (
        <ThemeDrawer
          theme={theme}
          projects={projects}
          onChange={updateTheme}
          onOpenSettings={() =>
            initialUser.role === "admin" && setActiveTab("settings")
          }
          onClose={() => setShowThemeDrawer(false)}
        />
      )}

      {websiteModalProjectId && (
        <WebsiteConnectorModal
          projects={projects}
          initialProjectId={websiteModalProjectId}
          allWebsites={websites}
          onClose={() => setWebsiteModalProjectId(null)}
          onChanged={() => {
            setWebsitesVersion((v) => v + 1);
            void refreshStatus();
          }}
          onOpenVaultFile={(relPath) => handleOpenCitation(relPath)}
          onAskAiAboutWebsite={(projectId, prompt) => {
            setActiveTab("chat");
            setPendingWebsiteAsk({ projectId, prompt, nonce: Date.now() });
          }}
        />
      )}

      {projectModalState && (
        <ProjectModal
          mode={projectModalState.mode}
          project={projectModalState.project}
          allProjects={projects}
          isAdmin={initialUser.role === "admin"}
          onClose={() => setProjectModalState(null)}
          onSaved={(createdId) => {
            setProjectsVersion((v) => v + 1);
            refreshStatus();
            if (createdId && projectModalState.mode === "create") {
              setVaultOpenPath(`${createdId}/public/00-tong-quan.md`);
            }
          }}
        />
      )}
    </div>
  );
}
