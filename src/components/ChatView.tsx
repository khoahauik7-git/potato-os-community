"use client";

import { useEffect, useRef, useState } from "react";
import {
  Plus,
  Trash2,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Square,
  Columns2,
  Columns3,
  Brain,
  Radio,
  Send,
  Palette,
  Search,
  RefreshCw,
  MoveHorizontal,
  MessagesSquare,
} from "lucide-react";
import { ASSISTANTS, BUSINESS_UNITS, DEFAULT_MODELS } from "@/lib/constants";
import type { PickerProviderTab } from "@/lib/ai";
import type { UserRecord } from "@/lib/db";
import type { QuotaPayload } from "@/lib/quota";
import type { DynamicAssistantDef, ProjectRecord } from "@/lib/projects";
import type { ProjectWebsiteRecord } from "@/lib/websites";
import {
  DEFAULT_PANE_APPEARANCE,
  DEFAULT_THEME_CONFIG,
  type PaneAppearance,
  type UserThemeConfig,
} from "@/lib/theme";
import type { WorkingMemoryItem } from "@/lib/working-memory";
import type { ChatAttachmentMeta } from "@/lib/attachments";
import ChatPane, { type ChatMessage, type PaneState } from "./ChatPane";
import ZaloChatView from "./ZaloChatView";

interface ConversationSummary {
  id: string;
  assistant_id: string;
  model_id: string;
  title: string;
  updated_at: string;
  matchSnippet?: string;
}

type LayoutMode = 1 | 2 | 3;

function pickDefaultFromTab(tab?: PickerProviderTab): {
  modelId: string;
  reasoningEffort?: string;
} {
  if (!tab || tab.families.length === 0) {
    return { modelId: DEFAULT_MODELS[0].id };
  }
  const fam = tab.families[0];
  const v =
    fam.variants.find((x) => x.key === fam.defaultVariantKey) ||
    fam.variants[0];
  return {
    modelId: v?.modelId || DEFAULT_MODELS[0].id,
    reasoningEffort: v?.reasoningEffort,
  };
}

function makeInitialPanes(): PaneState[] {
  return [
    {
      paneId: "pane-1",
      conversationId: null,
      assistantId: "ecosystem",
      modelId: DEFAULT_MODELS[0].id,
      messages: [],
      pendingAttachments: [],
      input: "",
      sending: false,
      error: "",
    },
    {
      paneId: "pane-2",
      conversationId: null,
      assistantId: "demo",
      modelId: DEFAULT_MODELS[0].id,
      messages: [],
      pendingAttachments: [],
      input: "",
      sending: false,
      error: "",
    },
    {
      paneId: "pane-3",
      conversationId: null,
      assistantId: "free",
      modelId: DEFAULT_MODELS[0].id,
      messages: [],
      pendingAttachments: [],
      input: "",
      sending: false,
      error: "",
    },
  ];
}

export default function ChatView({
  user,
  isActive = true,
  quota,
  projects = [],
  assistants = [],
  websites = [],
  websitesVersion = 0,
  pendingWebsiteAsk = null,
  onOpenWebsites,
  theme = DEFAULT_THEME_CONFIG,
  globalAccent = "#B45309",
  globalIsDark = false,
  hasGlobalWallpaper = false,
  onChangePaneAppearance,
  onOpenThemeDrawer,
  onOpenSettings,
  onOpenBotsSetup,
  onOpenNewProject,
  onEditProject,
  onRefreshQuota,
  onSpendUpdated,
  onOpenCitation,
  onDraftSubmitted,
}: {
  user: UserRecord;
  isActive?: boolean;
  quota: QuotaPayload | null;
  projects?: ProjectRecord[];
  assistants?: DynamicAssistantDef[];
  websites?: ProjectWebsiteRecord[];
  websitesVersion?: number;
  pendingWebsiteAsk?: {
    projectId: string;
    prompt: string;
    nonce: number;
  } | null;
  onOpenWebsites?: (projectId: string) => void;
  theme?: UserThemeConfig;
  globalAccent?: string;
  globalIsDark?: boolean;
  hasGlobalWallpaper?: boolean;
  onChangePaneAppearance?: (paneId: string, next: PaneAppearance) => void;
  onOpenThemeDrawer?: () => void;
  onOpenSettings?: () => void;
  onOpenBotsSetup?: () => void;
  onOpenNewProject?: () => void;
  onEditProject?: (proj: ProjectRecord) => void;
  onRefreshQuota: (force?: boolean) => void;
  onSpendUpdated: (usd: number) => void;
  onOpenCitation: (relPath: string) => void;
  onDraftSubmitted: () => void;
}) {
  const projectList =
    projects.length > 0
      ? projects
      : BUSINESS_UNITS.map((b) => ({ id: b.id, name: b.name }));
  const canManageProjects = user.role === "admin" || user.role === "manager";
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [pickerTabs, setPickerTabs] = useState<PickerProviderTab[]>([]);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(1);
  const [wideMode, setWideMode] = useState(true);
  const [showZaloPane, setShowZaloPane] = useState(false);
  const [zaloFullScreen, setZaloFullScreen] = useState(false);
  const [showHistory, setShowHistory] = useState(true);
  const [focusedPaneIdx, setFocusedPaneIdx] = useState(0);
  const [panes, setPanes] = useState<PaneState[]>(makeInitialPanes);
  const restoredWorkspaceRef = useRef(false);
  const hasAssignedDefaultsRef = useRef(false);
  const storageKey = `potato_chat_workspace_${user.id}`;

  // Tier 2 Cross-Pane Working Memory
  const [useWorkingMemory, setUseWorkingMemory] = useState(true);
  const [wmItems, setWmItems] = useState<WorkingMemoryItem[]>([]);
  const [showWmDrawer, setShowWmDrawer] = useState(false);
  const [chatSyncTick, setChatSyncTick] = useState(0);

  // Broadcast bar for 2/3-pane mode
  const [showBroadcast, setShowBroadcast] = useState(false);
  const [broadcastInput, setBroadcastInput] = useState("");

  // Quick draft modal state
  const [draftModalContent, setDraftModalContent] = useState<string | null>(
    null
  );
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBu, setDraftBu] = useState("00-ecosystem");
  const [draftVis, setDraftVis] = useState<"public" | "internal">("public");
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftToast, setDraftToast] = useState("");

  async function loadConversations(
    q = historyQuery,
    attempt = 0
  ): Promise<ConversationSummary[] | null> {
    if (attempt === 0) {
      setHistoryLoading(true);
      setHistoryError(false);
    }
    const trimmed = (q || "").trim();
    const url = trimmed
      ? `/api/chat?q=${encodeURIComponent(trimmed)}`
      : "/api/chat";
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          conversations: ConversationSummary[];
        };
        const list = data.conversations || [];
        setConversations(list);
        setHistoryError(false);
        setHistoryLoading(false);
        return list;
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500));
        return loadConversations(q, attempt + 1);
      }
      setHistoryError(true);
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500));
        return loadConversations(q, attempt + 1);
      }
      setHistoryError(true);
    }
    setHistoryLoading(false);
    return null;
  }

  async function loadWorkingMemory() {
    try {
      const res = await fetch("/api/working-memory", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { items: WorkingMemoryItem[] };
        setWmItems(data.items || []);
      }
    } catch {
      // ignore
    }
  }

  async function loadSettings(attempt = 0, assignDefaultModels = false) {
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          defaultModel: string;
          pickerTabs?: PickerProviderTab[];
        };
        const tabs = data.pickerTabs || [];
        setPickerTabs(tabs);

        // Assign distinct connected providers to Panes 1, 2, 3 only once if pane hasn't restored a saved model
        if (tabs.length > 0 && assignDefaultModels && !hasAssignedDefaultsRef.current) {
          hasAssignedDefaultsRef.current = true;
          const codexTab = tabs.find((t) => t.id === "codex");
          const agyTab = tabs.find((t) => t.id === "antigravity");
          const museTab = tabs.find((t) => t.id === "muse");
          const orderedTabs = [
            codexTab || tabs[0],
            agyTab || tabs[1 % tabs.length],
            museTab || tabs[2 % tabs.length],
          ];

          setPanes((prev) =>
            prev.map((p, idx) => {
              if (p.conversationId || p.messages.length > 0) return p;
              const picked = pickDefaultFromTab(orderedTabs[idx]);
              return {
                ...p,
                modelId: picked.modelId,
                reasoningEffort: picked.reasoningEffort,
              };
            })
          );
        }
        return;
      }
      if (attempt < 2) {
        setTimeout(() => void loadSettings(attempt + 1, assignDefaultModels), 1500);
      }
    } catch {
      if (attempt < 2) {
        setTimeout(() => void loadSettings(attempt + 1, assignDefaultModels), 1500);
      }
    }
  }

  // Restore saved workspace & reload messages for open conversations on mount
  useEffect(() => {
    let savedPaneState: Array<{
      paneId: string;
      conversationId: string | null;
      assistantId: string;
      modelId: string;
      reasoningEffort?: string;
    }> | null = null;

    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          layoutMode?: LayoutMode;
          wideMode?: boolean;
          showZaloPane?: boolean;
          focusedPaneIdx?: number;
          panes?: Array<{
            paneId: string;
            conversationId: string | null;
            assistantId: string;
            modelId: string;
            reasoningEffort?: string;
          }>;
        };
        if (parsed.layoutMode === 1 || parsed.layoutMode === 2 || parsed.layoutMode === 3) {
          setLayoutMode(parsed.layoutMode);
          if (parsed.layoutMode > 1) setShowHistory(false);
        }
        if (typeof parsed.wideMode === "boolean") {
          setWideMode(parsed.wideMode);
        }
        if (typeof parsed.showZaloPane === "boolean") {
          setShowZaloPane(parsed.showZaloPane);
          if (parsed.showZaloPane) setShowHistory(false);
        }
        if (typeof parsed.focusedPaneIdx === "number") {
          setFocusedPaneIdx(Math.max(0, Math.min(2, parsed.focusedPaneIdx)));
        }
        if (Array.isArray(parsed.panes) && parsed.panes.length === 3) {
          savedPaneState = parsed.panes;
          setPanes((prev) =>
            prev.map((p, idx) => ({
              ...p,
              conversationId: savedPaneState?.[idx]?.conversationId || null,
              assistantId: savedPaneState?.[idx]?.assistantId || p.assistantId,
              modelId: savedPaneState?.[idx]?.modelId || p.modelId,
              reasoningEffort:
                savedPaneState?.[idx]?.reasoningEffort ?? p.reasoningEffort,
            }))
          );
        }
      }
    } catch {
      // ignore corrupt storage
    }

    restoredWorkspaceRef.current = true;

    void (async () => {
      const list = await loadConversations("", 0);
      await loadWorkingMemory();
      await loadSettings(0, !savedPaneState);

      // Rehydrate messages for any saved open conversation(s)
      if (savedPaneState) {
        await Promise.all(
          savedPaneState.map(async (sp, idx) => {
            if (!sp.conversationId) return;
            try {
              const res = await fetch(`/api/chat/${sp.conversationId}`, {
                cache: "no-store",
              });
              if (res.ok) {
                const data = (await res.json()) as {
                  conversation: ConversationSummary;
                  messages: ChatMessage[];
                };
                updatePane(idx, (p) => ({
                  ...p,
                  conversationId: sp.conversationId,
                  assistantId: data.conversation.assistant_id,
                  modelId: data.conversation.model_id,
                  messages: data.messages,
                  error: "",
                }));
              } else if (res.status === 404) {
                updatePane(idx, (p) => ({
                  ...p,
                  conversationId: null,
                  messages: [],
                }));
              }
            } catch {
              // keep conversationId so next reload can try again
            }
          })
        );
      } else if (list && list.length > 0) {
        // First time after update (no localStorage yet): auto-open the latest conversation if user was chatting recently
        const latest = list[0];
        try {
          const res = await fetch(`/api/chat/${latest.id}`, {
            cache: "no-store",
          });
          if (res.ok) {
            const data = (await res.json()) as {
              conversation: ConversationSummary;
              messages: ChatMessage[];
            };
            updatePane(0, (p) => ({
              ...p,
              conversationId: latest.id,
              assistantId: data.conversation.assistant_id,
              modelId: data.conversation.model_id,
              messages: data.messages,
              error: "",
            }));
          }
        } catch {
          // ignore
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist open pane layout & conversation IDs to localStorage whenever they change
  useEffect(() => {
    if (!restoredWorkspaceRef.current) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          layoutMode,
          wideMode,
          showZaloPane,
          focusedPaneIdx,
          panes: panes.map((p) => ({
            paneId: p.paneId,
            conversationId: p.conversationId,
            assistantId: p.assistantId,
            modelId: p.modelId,
            reasoningEffort: p.reasoningEffort,
          })),
        })
      );
    } catch {
      // ignore
    }
  }, [storageKey, layoutMode, wideMode, showZaloPane, focusedPaneIdx, panes]);

  // Gently refresh history & settings when returning to Chat tab from Settings/Vault
  const prevActiveRef = useRef(isActive);
  useEffect(() => {
    if (isActive && !prevActiveRef.current) {
      void loadConversations(historyQuery, 0);
      void loadWorkingMemory();
      void loadSettings(0, false);
    }
    prevActiveRef.current = isActive;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  // Handle "Nhờ AI phân tích web này" dispatched from WebsiteConnectorModal
  const lastAskNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!pendingWebsiteAsk || pendingWebsiteAsk.nonce === lastAskNonceRef.current) {
      return;
    }
    lastAskNonceRef.current = pendingWebsiteAsk.nonce;
    const idx = Math.min(focusedPaneIdx, layoutMode - 1);
    const matchedAsst = assistants.find(
      (a) => a.projectId === pendingWebsiteAsk.projectId
    );
    const targetAsstId = matchedAsst?.id || pendingWebsiteAsk.projectId;
    updatePane(idx, (p) => ({
      ...p,
      assistantId: targetAsstId,
    }));
    setTimeout(() => {
      void sendInPane(idx, pendingWebsiteAsk.prompt, targetAsstId);
    }, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingWebsiteAsk]);

  function switchLayout(mode: LayoutMode) {
    setLayoutMode(mode);
    if (mode > 1) {
      setShowHistory(false);
    } else {
      setShowHistory(true);
      setShowBroadcast(false);
      setFocusedPaneIdx(0);
    }
  }

  function updatePane(index: number, updater: (p: PaneState) => PaneState) {
    setPanes((prev) => prev.map((p, i) => (i === index ? updater(p) : p)));
  }

  async function openConversationInFocusedPane(id: string, paneIdx?: number) {
    const targetIdx =
      typeof paneIdx === "number"
        ? paneIdx
        : Math.min(focusedPaneIdx, layoutMode - 1);
    try {
      const res = await fetch(`/api/chat/${id}`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          conversation: ConversationSummary;
          messages: ChatMessage[];
        };
        updatePane(targetIdx, (p) => ({
          ...p,
          conversationId: id,
          assistantId: data.conversation.assistant_id,
          modelId: data.conversation.model_id,
          messages: data.messages,
          error: "",
        }));
      }
    } catch {
      // ignore
    }
  }

  async function handleChangeAssistant(idx: number, nextAssistantId: string) {
    const current = panes[idx];
    if (!current || current.assistantId === nextAssistantId) return;

    const targetAsst = assistants.find(
      (a) => a.id === nextAssistantId || a.projectId === nextAssistantId
    );
    const matchIds = new Set(
      [nextAssistantId, targetAsst?.id, targetAsst?.projectId].filter(
        Boolean
      ) as string[]
    );

    // Find the most recent saved conversation for the target project so switching Stay <-> Mobility keeps each project's chat cleanly separated!
    const existingForProject = conversations.find((c) =>
      matchIds.has(c.assistant_id)
    );

    if (existingForProject) {
      updatePane(idx, (p) => ({
        ...p,
        assistantId: nextAssistantId,
        conversationId: existingForProject.id,
        messages: [],
        error: "",
      }));
      await openConversationInFocusedPane(existingForProject.id, idx);
    } else {
      updatePane(idx, (p) => ({
        ...p,
        assistantId: nextAssistantId,
        conversationId: null,
        messages: [],
        error: "",
      }));
    }
  }

  async function deleteConversation(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    await fetch(`/api/chat/${id}`, { method: "DELETE" });
    setPanes((prev) =>
      prev.map((p) =>
        p.conversationId === id
          ? { ...p, conversationId: null, messages: [] }
          : p
      )
    );
    loadConversations();
  }

  async function sendInPane(
    index: number,
    overrideText?: string,
    overrideAssistantId?: string
  ) {
    const target = panes[index];
    if (!target || target.sending) return;
    const attached = overrideText ? [] : target.pendingAttachments || [];
    const rawText = (overrideText ?? target.input).trim();
    if (!rawText && attached.length === 0) return;
    const text =
      rawText ||
      (attached.length === 1
        ? `Phân tích tệp đính kèm "${attached[0].fileName}" giúp anh.`
        : `Phân tích ${attached.length} tệp đính kèm này giúp anh.`);
    const effectiveAssistantId = overrideAssistantId || target.assistantId;

    const optimisticUser: ChatMessage = {
      id: `tmp-${index}-${Date.now()}`,
      role: "user",
      content: text,
      attachments: attached.length > 0 ? attached : undefined,
    };

    updatePane(index, (p) => ({
      ...p,
      input: overrideText ? p.input : "",
      pendingAttachments: overrideText ? p.pendingAttachments : [],
      sending: true,
      error: "",
      messages: [...p.messages, optimisticUser],
    }));

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId:
            overrideAssistantId && overrideAssistantId !== target.assistantId
              ? null
              : target.conversationId,
          assistantId: effectiveAssistantId,
          modelId: target.modelId,
          reasoningEffort: target.reasoningEffort,
          useWorkingMemory,
          message: text,
          attachmentIds: attached.map((a) => a.id),
        }),
      });
      const data = (await res.json()) as {
        conversationId?: string;
        assistantMessage?: ChatMessage;
        monthSpendUsd?: number;
        error?: string;
      };
      if (!res.ok) {
        updatePane(index, (p) => ({
          ...p,
          sending: false,
          error: data.error || "Không gửi được tin nhắn.",
        }));
        void loadConversations();
        return;
      }

      updatePane(index, (p) => ({
        ...p,
        sending: false,
        conversationId: data.conversationId || p.conversationId,
        messages: data.assistantMessage
          ? [...p.messages, data.assistantMessage]
          : p.messages,
      }));

      if (typeof data.monthSpendUsd === "number") {
        onSpendUpdated(data.monthSpendUsd);
      }
      setChatSyncTick((t) => t + 1);
      void loadConversations();
      void loadWorkingMemory();
    } catch {
      updatePane(index, (p) => ({
        ...p,
        sending: false,
        error: "Lỗi kết nối máy chủ.",
      }));
      void loadConversations();
    }
  }

  function handleBroadcastSend(e: React.FormEvent) {
    e.preventDefault();
    const text = broadcastInput.trim();
    if (!text) return;
    setBroadcastInput("");
    for (let i = 0; i < layoutMode; i++) {
      void sendInPane(i, text);
    }
  }

  async function removeWorkingMemory(id?: string) {
    await fetch(
      `/api/working-memory${id ? `?id=${encodeURIComponent(id)}` : ""}`,
      { method: "DELETE" }
    );
    loadWorkingMemory();
  }

  async function submitDraftFromChat(e: React.FormEvent) {
    e.preventDefault();
    if (!draftModalContent || !draftTitle.trim()) return;
    setDraftSaving(true);
    try {
      const res = await fetch("/api/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buId: draftBu,
          visibility: draftVis,
          title: draftTitle.trim(),
          content: `# ${draftTitle.trim()}\n\n${draftModalContent}`,
          note: `Đề xuất từ hội thoại bởi ${user.name}`,
        }),
      });
      if (res.ok) {
        setDraftModalContent(null);
        setDraftTitle("");
        setDraftToast("Đã gửi đề xuất vào Hàng Chờ Duyệt Tri Thức!");
        onDraftSubmitted();
        setTimeout(() => setDraftToast(""), 3500);
      }
    } finally {
      setDraftSaving(false);
    }
  }

  const activeConvIdInFocused =
    panes[Math.min(focusedPaneIdx, layoutMode - 1)]?.conversationId;

  return (
    <div className="h-full flex overflow-hidden">
      {/* Collapsible Conversations Sidebar */}
      {showHistory && (
        <div className="w-60 shrink-0 border-r border-[#E7E2DA] bg-[#F5F1EB] flex flex-col">
          <div className="p-3 border-b border-[#E7E2DA] space-y-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const idx = Math.min(focusedPaneIdx, layoutMode - 1);
                  updatePane(idx, (p) => ({
                    ...p,
                    conversationId: null,
                    messages: [],
                    error: "",
                  }));
                }}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-[#1C1917] hover:bg-stone-800 text-white text-xs font-medium py-2.5 px-2 transition cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  Hội thoại mới{" "}
                  {layoutMode > 1 ? `(Màn ${focusedPaneIdx + 1})` : ""}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void loadConversations(historyQuery, 0)}
                className="p-2.5 rounded-xl border border-[#DDD6CC] bg-white hover:bg-amber-50 text-stone-600 transition cursor-pointer shrink-0"
                title="Làm mới danh sách lịch sử chat"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    historyLoading ? "animate-spin text-amber-700" : ""
                  }`}
                />
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => {
                  const next = e.target.value;
                  setHistoryQuery(next);
                  loadConversations(next);
                }}
                placeholder="Tìm trong lịch sử chat..."
                className="w-full rounded-lg border border-[#DDD6CC] bg-white pl-8 pr-6 py-1.5 text-[11px] focus:outline-none focus:border-amber-700"
              />
              {historyQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setHistoryQuery("");
                    loadConversations("");
                  }}
                  className="absolute right-2 top-2 text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
            {historyError && conversations.length === 0 ? (
              <div className="text-xs text-stone-600 px-2 py-6 text-center space-y-2">
                <div>Tạm chưa tải được lịch sử chat.</div>
                <button
                  type="button"
                  onClick={() => void loadConversations(historyQuery, 0)}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Tải lại
                </button>
              </div>
            ) : conversations.length === 0 ? (
              <div className="text-xs text-stone-500 px-2 py-6 text-center">
                {historyLoading
                  ? "Đang tải lịch sử chat..."
                  : historyQuery.trim()
                  ? `Không tìm thấy hội thoại nào chứa "${historyQuery}".`
                  : "Chưa có hội thoại nào."}
              </div>
            ) : (
              conversations.map((c) => {
                const active = c.id === activeConvIdInFocused;
                const asst =
                  assistants.find(
                    (a) => a.id === c.assistant_id || a.projectId === c.assistant_id
                  ) || ASSISTANTS.find((a) => a.id === c.assistant_id);
                return (
                  <div
                    key={c.id}
                    onClick={() => openConversationInFocusedPane(c.id)}
                    className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl cursor-pointer transition ${
                      active
                        ? "bg-white border border-[#E7E2DA] shadow-xs"
                        : "hover:bg-white/70"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-stone-900 truncate">
                        {c.title}
                      </div>
                      <div className="text-[10px] text-stone-500 mt-0.5 truncate">
                        {asst?.name.replace("Potato ", "") || c.assistant_id}
                      </div>
                      {c.matchSnippet && (
                        <div className="text-[10px] text-amber-800 mt-0.5 line-clamp-2 leading-snug">
                          {c.matchSnippet}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => deleteConversation(c.id, e)}
                      title="Xóa hội thoại"
                      className="opacity-0 group-hover:opacity-100 text-stone-400 hover:text-red-600 p-1 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Main Work-Mode Container */}
      <div className="flex-1 min-w-0 h-full flex flex-col bg-[#FAF8F5]">
        {/* Top Work-Mode Toolbar */}
        <div className="px-4 py-2 bg-[#F5F1EB] border-b border-[#E7E2DA] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD6CC] bg-white hover:bg-[#FAF8F5] px-2.5 py-1.5 text-xs font-medium text-stone-700 transition cursor-pointer"
              title={showHistory ? "Ẩn lịch sử chat" : "Hiện lịch sử chat"}
            >
              {showHistory ? (
                <PanelLeftClose className="w-3.5 h-3.5" />
              ) : (
                <PanelLeftOpen className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Lịch sử</span>
            </button>

            {/* 1 / 2 / 3 Panes Switcher */}
            <div className="inline-flex items-center rounded-lg border border-[#DDD6CC] bg-white p-0.5">
              {(
                [
                  { mode: 1 as LayoutMode, label: "1 màn", Icon: Square },
                  { mode: 2 as LayoutMode, label: "2 màn", Icon: Columns2 },
                  { mode: 3 as LayoutMode, label: "3 màn", Icon: Columns3 },
                ] as const
              ).map(({ mode, label, Icon }) => {
                const active = layoutMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => switchLayout(mode)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                      active
                        ? "bg-[#1C1917] text-white"
                        : "text-stone-600 hover:text-stone-900"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {layoutMode === 1 && !showZaloPane && (
              <button
                type="button"
                onClick={() => setWideMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  wideMode
                    ? "bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100"
                    : "bg-white text-stone-700 border-[#DDD6CC] hover:bg-[#FAF8F5]"
                }`}
                title={
                  wideMode
                    ? "Đang mở rộng khung chat sang 2 bên cho PC — bấm để thu gọn về giữa"
                    : "Đang thu gọn khung chat ở giữa — bấm để mở rộng sang 2 bên"
                }
              >
                <MoveHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {wideMode ? "Khung rộng" : "Khung gọn"}
                </span>
              </button>
            )}

            {/* Split-screen Zalo Chat button right on the working toolbar! */}
            <button
              type="button"
              onClick={() => {
                setShowZaloPane((prev) => {
                  const next = !prev;
                  if (next) {
                    setShowHistory(false);
                    setZaloFullScreen(false);
                  } else {
                    setZaloFullScreen(false);
                  }
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                showZaloPane
                  ? "bg-[#0068FF] text-white border-[#0068FF] shadow-xs hover:bg-blue-700"
                  : "bg-white text-stone-700 border-[#DDD6CC] hover:bg-sky-50 hover:text-sky-800 hover:border-sky-300"
              }`}
              title={
                showZaloPane
                  ? "Đang mở Zalo Chat chia màn cùng khung làm việc — bấm để ẩn"
                  : "Mở Zalo Chat trực tiếp chia đôi màn hình cùng khung làm việc AI"
              }
            >
              <MessagesSquare className="w-3.5 h-3.5" />
              <span>Zalo Chat</span>
            </button>

            {layoutMode > 1 && (
              <button
                type="button"
                onClick={() => setShowBroadcast((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  showBroadcast
                    ? "bg-amber-700 text-white border-amber-700"
                    : "bg-white text-stone-700 border-[#DDD6CC] hover:bg-amber-50"
                }`}
                title="Gửi cùng 1 câu hỏi cho cả 2 hoặc 3 màn cùng lúc để so sánh"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Hỏi cả {layoutMode} màn</span>
              </button>
            )}
          </div>

          {/* Tier 2 Cross-Pane Working Memory Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWmDrawer(true)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                useWorkingMemory
                  ? "bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100"
                  : "bg-white border-[#DDD6CC] text-stone-500 hover:text-stone-800"
              }`}
              title="Trí nhớ công việc chéo màn (Tầng 2) — giúp Antigravity / Codex / Muse tự hiểu việc làm ở các màn khác"
            >
              <Brain className="w-3.5 h-3.5" />
              <span>
                Nhớ chéo màn: {useWorkingMemory ? "BẬT" : "TẮT"}
                {wmItems.length > 0 ? ` (${wmItems.length})` : ""}
              </span>
            </button>

            {onOpenThemeDrawer && (
              <button
                type="button"
                onClick={onOpenThemeDrawer}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD6CC] bg-white hover:bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 transition cursor-pointer"
                title="Đổi màu sắc chủ đề & hình nền toàn trang"
              >
                <Palette className="w-3.5 h-3.5 text-amber-700" />
                <span className="hidden sm:inline">Giao diện</span>
              </button>
            )}
          </div>
        </div>

        {/* Optional Broadcast Bar (ask all 2/3 panes simultaneously) */}
        {layoutMode > 1 && showBroadcast && (
          <form
            onSubmit={handleBroadcastSend}
            className="px-4 py-2.5 bg-amber-50/90 border-b border-amber-200 flex items-center gap-2"
          >
            <span className="text-[11px] font-semibold text-amber-900 shrink-0">
              Gửi đồng thời cả {layoutMode} màn:
            </span>
            <input
              type="text"
              value={broadcastInput}
              onChange={(e) => setBroadcastInput(e.target.value)}
              placeholder="Gõ 1 câu hỏi để cả Codex, Antigravity và Muse cùng đọc Second Brain và trả lời song song..."
              className="flex-1 rounded-xl border border-amber-300 bg-white px-3.5 py-1.5 text-xs text-stone-900 focus:outline-none focus:border-amber-700"
            />
            <button
              type="submit"
              disabled={!broadcastInput.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white px-3.5 py-1.5 text-xs font-medium cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Gửi tất cả
            </button>
          </form>
        )}

        {draftToast && (
          <div className="mx-4 mt-2 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2 text-xs text-emerald-800 font-medium">
            {draftToast}
          </div>
        )}

        {/* 1 / 2 / 3 Independent Chat Panes (+ Optional Split-Screen or Full-Screen Zalo Chat!) */}
        <div
          style={
            layoutMode > 1 || (showZaloPane && !zaloFullScreen)
              ? {
                  backgroundColor: hasGlobalWallpaper
                    ? globalIsDark
                      ? "rgba(10, 11, 14, 0.35)"
                      : "rgba(28, 25, 23, 0.08)"
                    : "var(--potato-tray, #E4DDD2)",
                }
              : undefined
          }
          className={`flex-1 min-h-0 overflow-hidden grid grid-rows-[minmax(0,1fr)] ${
            showZaloPane && zaloFullScreen
              ? "grid-cols-1"
              : showZaloPane
              ? layoutMode === 1
                ? "grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] gap-2.5 p-2.5"
                : layoutMode === 2
                ? "grid-cols-3 gap-2.5 p-2.5"
                : "grid-cols-4 gap-2.5 p-2.5"
              : layoutMode === 1
              ? "grid-cols-1"
              : layoutMode === 2
              ? "grid-cols-2 gap-2.5 p-2.5"
              : "grid-cols-3 gap-2.5 p-2.5"
          }`}
        >
          {!(showZaloPane && zaloFullScreen) &&
            panes.slice(0, layoutMode).map((pane, idx) => {
            const matchedDyn = assistants.find(
              (a) =>
                a.id === pane.assistantId || a.projectId === pane.assistantId
            );
            const matchedStatic = ASSISTANTS.find(
              (a) => a.id === pane.assistantId
            );
            const topicKey: string =
              matchedDyn?.projectId ||
              matchedStatic?.focusBu ||
              (pane.assistantId === "ecosystem"
                ? "00-ecosystem"
                : pane.assistantId);
            const topicAppearance =
              theme.projects?.[topicKey] || DEFAULT_PANE_APPEARANCE;

            return (
            <ChatPane
              key={pane.paneId}
              paneIndex={idx}
              isMultiPane={layoutMode > 1 || showZaloPane}
              wideMode={wideMode}
              isFocused={focusedPaneIdx === idx}
              pane={pane}
              assistants={assistants}
              projects={projects}
              canManageProjects={canManageProjects}
              paneAppearance={topicAppearance}
              projectWebsites={websites.filter((w) => w.projectId === topicKey)}
              websitesVersion={websitesVersion}
              onOpenWebsites={
                topicKey !== "free" && onOpenWebsites
                  ? () => onOpenWebsites(topicKey)
                  : undefined
              }
              globalAccent={globalAccent}
              globalIsDark={globalIsDark}
              chatSyncTick={chatSyncTick}
              onChangeAppearance={(next) =>
                onChangePaneAppearance?.(topicKey, next)
              }
              onOpenSettings={onOpenSettings}
              pickerTabs={pickerTabs}
              quota={quota}
              onOpenNewProject={onOpenNewProject}
              onEditProject={onEditProject}
              onFocus={() => setFocusedPaneIdx(idx)}
              onNewChat={() =>
                updatePane(idx, (p) => ({
                  ...p,
                  conversationId: null,
                  messages: [],
                  error: "",
                }))
              }
              onChangeAssistant={(assistantId) =>
                void handleChangeAssistant(idx, assistantId)
              }
              onChangeModel={(next) =>
                updatePane(idx, (p) => ({
                  ...p,
                  modelId: next.modelId,
                  reasoningEffort: next.reasoningEffort,
                }))
              }
              onChangeInput={(val) =>
                updatePane(idx, (p) => ({ ...p, input: val }))
              }
              onAddAttachments={(items: ChatAttachmentMeta[]) =>
                updatePane(idx, (p) => ({
                  ...p,
                  pendingAttachments: [
                    ...(p.pendingAttachments || []),
                    ...items,
                  ],
                }))
              }
              onRemoveAttachment={(attId: string) =>
                updatePane(idx, (p) => ({
                  ...p,
                  pendingAttachments: (p.pendingAttachments || []).filter(
                    (a) => a.id !== attId
                  ),
                }))
              }
              onSend={(override) => sendInPane(idx, override)}
              onOpenCitation={onOpenCitation}
              onProposeDraft={(content, focusBu) => {
                setDraftModalContent(content);
                setDraftTitle("Ghi chú tri thức mới từ Chat");
                setDraftBu(focusBu || "00-ecosystem");
              }}
              onRefreshQuota={onRefreshQuota}
            />
            );
          })}

          {/* Side-by-Side (or Full-Screen) Live Zalo Chat Pane! */}
          {showZaloPane && (
            <div
              className={`min-w-0 min-h-0 h-full overflow-hidden ${
                zaloFullScreen
                  ? ""
                  : "rounded-2xl border border-[#DDD6CC] shadow-sm"
              }`}
            >
              <ZaloChatView
                isActive={isActive && showZaloPane}
                compact={!zaloFullScreen}
                isFullScreen={zaloFullScreen}
                onToggleFullScreen={() => setZaloFullScreen((v) => !v)}
                onClose={() => {
                  setShowZaloPane(false);
                  setZaloFullScreen(false);
                }}
                onOpenBotsSetup={onOpenBotsSetup}
              />
            </div>
          )}
        </div>
      </div>

      {/* Tier 2 Working Memory Drawer */}
      {showWmDrawer && (
        <div className="fixed inset-0 z-50 bg-black/35 flex justify-end">
          <div className="w-full max-w-md bg-white h-full shadow-2xl border-l border-[#E7E2DA] flex flex-col">
            <div className="px-5 py-4 border-b border-[#E7E2DA] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Brain className="w-5 h-5 text-amber-700" />
                <div>
                  <h3 className="text-sm font-semibold text-stone-900">
                    Trí nhớ chéo màn (Tầng 2 · Working Memory)
                  </h3>
                  <p className="text-[11px] text-stone-500">
                    Tự chia sẻ bối cảnh 72 giờ gần nhất giữa các màn & model của
                    bạn
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWmDrawer(false)}
                className="text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-5 py-3 bg-[#FAF8F5] border-b border-[#E7E2DA] flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-medium text-stone-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useWorkingMemory}
                  onChange={(e) => setUseWorkingMemory(e.target.checked)}
                  className="accent-amber-700 w-4 h-4"
                />
                Tự động nối nhớ việc giữa các màn
              </label>

              {wmItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => removeWorkingMemory()}
                  className="text-[11px] text-red-600 hover:text-red-800 font-medium cursor-pointer"
                >
                  Xóa tất cả
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {wmItems.length === 0 ? (
                <div className="text-xs text-stone-500 text-center py-10 leading-relaxed">
                  Chưa có ghi nhận công việc gần đây.
                  <br />
                  Khi anh làm việc ở màn <strong>Muse</strong>,{" "}
                  <strong>Codex</strong> hay <strong>Antigravity</strong>, hệ
                  thống sẽ tự lưu tóm tắt ngắn tại đây để các màn khác hiểu
                  nhau ngay!
                </div>
              ) : (
                wmItems.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-[#E7E2DA] bg-[#FAF8F5] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                          {item.bu_label}
                        </span>
                        <span className="text-[10px] font-mono text-stone-500">
                          {item.model_id}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeWorkingMemory(item.id)}
                        className="text-stone-400 hover:text-red-600 cursor-pointer"
                        title="Xóa ghi nhớ này"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-xs font-semibold text-stone-900">
                      {item.topic}
                    </div>
                    <div className="text-[11px] text-stone-600 leading-relaxed line-clamp-4">
                      {item.summary}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Propose Draft Modal */}
      {draftModalContent && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={submitDraftFromChat}
            className="w-full max-w-lg bg-white rounded-2xl border border-[#E7E2DA] shadow-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-stone-900">
                Đề xuất lưu vào Second Brain (Tầng 3)
              </h3>
              <button
                type="button"
                onClick={() => setDraftModalContent(null)}
                className="text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Não Tổng / Dự án
                </label>
                <select
                  value={draftBu}
                  onChange={(e) => setDraftBu(e.target.value)}
                  className="w-full rounded-lg border border-[#DDD6CC] px-3 py-2 text-xs"
                >
                  {projectList.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Phạm vi truy cập
                </label>
                <select
                  value={draftVis}
                  onChange={(e) =>
                    setDraftVis(e.target.value as "public" | "internal")
                  }
                  className="w-full rounded-lg border border-[#DDD6CC] px-3 py-2 text-xs"
                >
                  <option value="public">Public (5 BU đọc chéo)</option>
                  <option value="internal">Internal (Chỉ nội bộ BU)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Tiêu đề tài liệu
              </label>
              <input
                type="text"
                required
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="w-full rounded-lg border border-[#DDD6CC] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Nội dung Markdown (có thể chỉnh gọn trước khi gửi duyệt)
              </label>
              <textarea
                rows={7}
                value={draftModalContent}
                onChange={(e) => setDraftModalContent(e.target.value)}
                className="w-full rounded-lg border border-[#DDD6CC] px-3 py-2 text-xs font-mono"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDraftModalContent(null)}
                className="px-4 py-2 rounded-xl border border-[#DDD6CC] text-xs font-medium text-stone-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={draftSaving}
                className="px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-medium cursor-pointer"
              >
                {draftSaving ? "Đang gửi..." : "Gửi lên Hàng Chờ Duyệt"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
