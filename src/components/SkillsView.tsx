"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Lock,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { ProjectRecord } from "@/lib/projects";
import type { SkillRecord, SkillScope } from "@/lib/skills";
import type {
  SkillCandidateRecord,
  SkillLearnConfig,
} from "@/lib/skill-learner";

const SKILL_DESC_MAX = 150;

export default function SkillsView({
  projects = [],
  onSkillsChanged,
}: {
  projects?: ProjectRecord[];
  onSkillsChanged?: () => void;
}) {
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [candidates, setCandidates] = useState<SkillCandidateRecord[]>([]);
  const [learnConfig, setLearnConfig] = useState<SkillLearnConfig>({
    enabled: false,
    mode: "propose",
  });
  const [loading, setLoading] = useState(true);
  const [filterMode, setFilterMode] = useState<string>("all");
  const [searchQ, setSearchQ] = useState("");
  const [notice, setNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Self-learning controls
  const [voicePrompt, setVoicePrompt] = useState("");
  const [learningBusy, setLearningBusy] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formGroup, setFormGroup] = useState("Vận hành");
  const [formScope, setFormScope] = useState<SkillScope>("master");
  const [formProjectId, setFormProjectId] = useState("01-du-an-mau");
  const [formTriggers, setFormTriggers] = useState("");
  const [formBody, setFormBody] = useState("");
  const [formLearnLock, setFormLearnLock] = useState(false);
  const [formSystem, setFormSystem] = useState(false);
  const [formTier, setFormTier] = useState<"A" | "B" | "custom">("custom");
  const [savingForm, setSavingForm] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/skills", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          skills?: SkillRecord[];
          candidates?: SkillCandidateRecord[];
          learnConfig?: SkillLearnConfig;
        };
        setSkills(data.skills || []);
        setCandidates(data.candidates || []);
        if (data.learnConfig) setLearnConfig(data.learnConfig);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const groups = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of skills) {
      map.set(s.group, (map.get(s.group) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], "vi"));
  }, [skills]);

  const filteredSkills = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return skills.filter((s) => {
      if (filterMode === "tierA" && s.tier !== "A") return false;
      if (filterMode === "tierB" && s.tier !== "B") return false;
      if (filterMode === "custom" && s.tier !== "custom") return false;
      if (filterMode === "free" && s.scope !== "free") return false;
      if (filterMode.startsWith("group:") && s.group !== filterMode.slice(6)) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q) ||
        s.triggers.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [skills, filterMode, searchQ]);

  const activeCount = skills.filter((s) => s.enabled).length;
  const pendingCandidates = candidates.filter((c) => c.status === "pending");
  const recentLogs = candidates.filter((c) => c.status !== "pending").slice(0, 6);

  function openCreateModal() {
    setEditingSlug(null);
    setFormName("");
    setFormDesc("");
    setFormGroup("Vận hành");
    setFormScope("master");
    setFormProjectId(
      projects.find((p) => p.kind !== "master")?.id || "01-du-an-mau"
    );
    setFormTriggers("");
    setFormBody(
      `# Tên Skill\n\n## Khi nào dùng\n- Mô tả tình huống kích hoạt cụ thể...\n\n## Quy trình thực hiện\n1. Bước 1...\n2. Bước 2...\n\n## Nguyên tắc\n- Không bịa số liệu.\n`
    );
    setFormLearnLock(false);
    setFormSystem(false);
    setFormTier("custom");
    setModalOpen(true);
  }

  function openEditModal(s: SkillRecord) {
    setEditingSlug(s.slug);
    setFormName(s.name);
    setFormDesc(s.description);
    setFormGroup(s.group);
    setFormScope(s.scope);
    setFormProjectId(
      s.projectId !== "00-ecosystem"
        ? s.projectId
        : projects.find((p) => p.kind !== "master")?.id || "01-du-an-mau"
    );
    setFormTriggers(s.triggers.join(", "));
    setFormBody(s.body);
    setFormLearnLock(s.learnLock);
    setFormSystem(s.system);
    setFormTier(s.tier);
    setModalOpen(true);
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault();
    setSavingForm(true);
    setNotice(null);
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          slug: editingSlug || undefined,
          name: formName,
          description: formDesc,
          group: formGroup,
          scope: formScope,
          projectId: formScope === "project" ? formProjectId : "00-ecosystem",
          triggers: formTriggers,
          body: formBody,
          learnLock: formLearnLock,
          system: formSystem,
          tier: formTier,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        skill?: SkillRecord;
      };
      if (!res.ok || !json.ok) {
        setNotice({ type: "err", text: json.error || "Không thể lưu skill." });
        return;
      }
      setModalOpen(false);
      setNotice({
        type: "ok",
        text: `Đã lưu skill "${json.skill?.name}" (/${json.skill?.slug})!`,
      });
      await loadData(true);
      onSkillsChanged?.();
    } finally {
      setSavingForm(false);
    }
  }

  async function handleToggle(s: SkillRecord) {
    setBusyKey(s.key);
    setNotice(null);
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle",
          slug: s.slug,
          scope: s.scope,
          projectId: s.projectId,
          enabled: !s.enabled,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !j.ok) {
        setNotice({ type: "err", text: j.error || "Không đổi được trạng thái." });
      } else {
        await loadData(true);
        onSkillsChanged?.();
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDelete(s: SkillRecord) {
    if (!window.confirm(`Xóa hẳn skill "${s.name}" (/${s.slug}) khỏi ổ đĩa?`)) {
      return;
    }
    setBusyKey(s.key);
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          slug: s.slug,
          scope: s.scope,
          projectId: s.projectId,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !j.ok) {
        setNotice({ type: "err", text: j.error || "Không thể xóa skill." });
      } else {
        setNotice({ type: "ok", text: `Đã xóa skill "${s.name}".` });
        await loadData(true);
        onSkillsChanged?.();
      }
    } finally {
      setBusyKey(null);
    }
  }

  function handleExportMd(s: SkillRecord) {
    const content = [
      "---",
      `name: "${s.name}"`,
      `description: "${s.description}"`,
      `group: "${s.group}"`,
      `scope: ${s.scope}`,
      `triggers: "${s.triggers.join(", ")}"`,
      "---",
      "",
      s.body,
    ].join("\n");
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s.slug}-SKILL.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportFile(file: File) {
    const rawMarkdown = await file.text();
    const res = await fetch("/api/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "import",
        rawMarkdown,
        fileName: file.name,
      }),
    });
    const j = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      skill?: SkillRecord;
    };
    if (!res.ok || !j.ok) {
      setNotice({ type: "err", text: j.error || "Không nhập được file SKILL.md." });
    } else {
      setNotice({
        type: "ok",
        text: `Đã nhập skill "${j.skill?.name}" (/${j.skill?.slug}) thành công!`,
      });
      await loadData(true);
      onSkillsChanged?.();
    }
  }

  async function handleUpdateLearnConfig(patch: Partial<SkillLearnConfig>) {
    const res = await fetch("/api/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "save_learn_config",
        ...patch,
      }),
    });
    if (res.ok) {
      const j = (await res.json()) as { learnConfig?: SkillLearnConfig };
      if (j.learnConfig) setLearnConfig(j.learnConfig);
      setNotice({
        type: "ok",
        text: "Đã cập nhật cấu hình Tự học Skill!",
      });
    }
  }

  async function handleLearnNow(useCustomPrompt: boolean) {
    setLearningBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "learn_now",
          customInstruction: useCustomPrompt ? voicePrompt.trim() : undefined,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      setNotice({
        type: res.ok && j.ok !== false ? "ok" : "err",
        text: j.message || j.error || "Hoàn tất lượt Tự học Skill.",
      });
      if (useCustomPrompt && res.ok) setVoicePrompt("");
      await loadData(true);
      onSkillsChanged?.();
    } finally {
      setLearningBusy(false);
    }
  }

  async function handleCandidateAction(id: string, act: "approve_candidate" | "reject_candidate") {
    setBusyKey(id);
    setNotice(null);
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: act, id }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        skill?: SkillRecord;
      };
      if (!res.ok || !j.ok) {
        setNotice({ type: "err", text: j.error || "Thao tác thất bại." });
      } else {
        setNotice({
          type: "ok",
          text:
            act === "approve_candidate"
              ? `Đã duyệt & kích hoạt skill "${j.skill?.name}" (/${j.skill?.slug})!`
              : "Đã bỏ qua đề xuất skill.",
        });
        await loadData(true);
        onSkillsChanged?.();
      }
    } finally {
      setBusyKey(null);
    }
  }

  const scopeBadge = (s: SkillRecord) => {
    if (s.scope === "free") {
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200">
          Ngoài lề (Tự Do)
        </span>
      );
    }
    if (s.scope === "project") {
      const pName =
        projects.find((p) => p.id === s.projectId)?.shortName || s.projectId;
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
          Riêng {pName}
        </span>
      );
    }
    return (
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
        Não Tổng · Nomad
      </span>
    );
  };

  return (
    <div className="h-full overflow-y-auto p-5 md:p-7">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white/90 backdrop-blur rounded-2xl border border-[#E7E2DA] p-4 shadow-xs">
          <div>
            <h1 className="text-lg font-bold text-stone-900 flex items-center gap-2">
              <Puzzle className="w-5 h-5 text-amber-600" />
              Kho Kỹ Năng (Skills) &amp; Tự Học
            </h1>
            <p className="text-xs text-stone-500 mt-0.5">
              {activeCount}/{skills.length} skill đang bật · Nạp lười 3 tầng (tối đa 150 ký tự mô tả) · Gọi tay bằng{" "}
              <code className="bg-stone-100 px-1 rounded">/slug</code> trên Web, Bot Zalo &amp; Telegram
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".md,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E2DA] bg-white hover:bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-700 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Nhập SKILL.md (Javis / OpenClaw)
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tạo Skill mới
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-medium border flex items-center justify-between gap-2 ${
              notice.type === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-red-50 border-red-200 text-red-800"
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Self-Learning Engine Panel */}
        <div className="rounded-2xl border border-[#E7E2DA] bg-white/90 backdrop-blur p-4 space-y-3.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Brain className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-stone-900">
                  Cơ chế Tự Học Skill (An toàn · Chống lộ bí mật · Không đụng skill hệ thống)
                </div>
                <div className="text-[11px] text-stone-500">
                  Tự rút quy trình tái dùng từ các cuộc trò chuyện dài (sau 10 phút yên) hoặc tạo skill mới ngay bằng 1 câu nói.
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleUpdateLearnConfig({ enabled: !learnConfig.enabled })
                }
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold border cursor-pointer ${
                  learnConfig.enabled
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : "bg-stone-100 text-stone-600 border-stone-200"
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    learnConfig.enabled ? "bg-emerald-500" : "bg-stone-400"
                  }`}
                />
                {learnConfig.enabled ? "Tự học ngầm: ĐANG BẬT" : "Tự học ngầm: ĐANG TẮT"}
              </button>

              <select
                value={learnConfig.mode}
                onChange={(e) =>
                  void handleUpdateLearnConfig({
                    mode: e.target.value as "propose" | "auto_write",
                  })
                }
                className="rounded-xl border border-[#E7E2DA] bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700"
              >
                <option value="propose">Chế độ: Đề xuất chờ anh duyệt (Khuyên dùng)</option>
                <option value="auto_write">Chế độ: Tự ghi file + lưu lịch sử sửa</option>
              </select>
            </div>
          </div>

          {/* Create Skill by Natural Language OR Learn from Latest Chat */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={voicePrompt}
              onChange={(e) => setVoicePrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && voicePrompt.trim() && !learningBusy) {
                  void handleLearnNow(true);
                }
              }}
              placeholder='Tạo Skill bằng lời: VD "Tạo skill viết kịch bản video ngắn 30s giới thiệu xe máy điện Tây Hồ"...'
              className="flex-1 min-w-[260px] rounded-xl border border-[#E7E2DA] bg-[#FAF8F5] px-3.5 py-2 text-xs text-stone-900"
            />
            <button
              type="button"
              disabled={learningBusy || !voicePrompt.trim()}
              onClick={() => void handleLearnNow(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {learningBusy ? "Đang phân tích..." : "Tạo Skill bằng AI"}
            </button>
            <button
              type="button"
              disabled={learningBusy}
              onClick={() => void handleLearnNow(false)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 px-3 py-2 text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${learningBusy ? "animate-spin" : ""}`} />
              Học ngay từ đoạn chat gần nhất
            </button>
          </div>

          {/* Pending Learned Skill Proposals */}
          {pendingCandidates.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
              <div className="text-xs font-bold text-amber-900">
                ✨ Hàng chờ Tự Học Skill đang đợi anh duyệt ({pendingCandidates.length})
              </div>
              {pendingCandidates.map((c) => (
                <div
                  key={c.id}
                  className="rounded-xl bg-white border border-amber-200 p-3 flex flex-wrap items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-stone-900">{c.name}</span>
                      <code className="text-[11px] bg-stone-100 px-1.5 py-0.5 rounded text-stone-700">
                        /{c.slug}
                      </code>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                        {c.action === "patch" ? "Sửa skill hiện có" : "Skill mới"}
                      </span>
                      <span className="text-[10px] text-stone-500">
                        📂 {c.group} · tầng {c.scope}
                      </span>
                    </div>
                    <p className="text-stone-700">{c.description}</p>
                    <p className="text-[11px] text-stone-500 italic">
                      Lý do học: {c.reason}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey === c.id}
                      onClick={() => void handleCandidateAction(c.id, "approve_candidate")}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Duyệt &amp; Kích hoạt
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === c.id}
                      onClick={() => void handleCandidateAction(c.id, "reject_candidate")}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-stone-600 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                    >
                      Bỏ qua
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {recentLogs.length > 0 && (
            <div className="text-[11px] text-stone-500 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-semibold text-stone-600">Nhật ký Tự học gần đây:</span>
              {recentLogs.slice(0, 4).map((l) => (
                <span key={l.id}>
                  {l.status === "blocked" ? "🛡️ Bị chặn" : l.status === "rejected" ? "✕ Bỏ qua" : "✅ Đã lưu"}{" "}
                  <strong>/{l.slug}</strong>
                  {l.blockedReason ? ` (${l.blockedReason.slice(0, 60)})` : ""}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* 2-Column Skills Library */}
        <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4">
          {/* Left Filter Column */}
          <div className="rounded-2xl border border-[#E7E2DA] bg-white/90 p-3 space-y-1 h-fit">
            {[
              { id: "all", label: "Tất cả Skill", count: skills.length },
              {
                id: "tierA",
                label: "⚡ Nhóm A (Chạy ngay)",
                count: skills.filter((s) => s.tier === "A").length,
              },
              {
                id: "tierB",
                label: "📊 Nhóm B (Số liệu/Email)",
                count: skills.filter((s) => s.tier === "B").length,
              },
              {
                id: "custom",
                label: "✨ Tự tạo / Tự học",
                count: skills.filter((s) => s.tier === "custom").length,
              },
              {
                id: "free",
                label: "🌿 Riêng Ngoài lề",
                count: skills.filter((s) => s.scope === "free").length,
              },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilterMode(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition ${
                  filterMode === item.id
                    ? "bg-stone-900 text-white"
                    : "text-stone-700 hover:bg-stone-100"
                }`}
              >
                <span className="truncate">{item.label}</span>
                <span className="text-[11px] opacity-75">{item.count}</span>
              </button>
            ))}

            <div className="pt-2 mt-2 border-t border-[#E7E2DA] text-[10px] font-bold uppercase tracking-wider text-stone-400 px-3">
              Theo nhóm
            </div>
            {groups.map(([g, cnt]) => {
              const id = `group:${g}`;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilterMode(id)}
                  className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs cursor-pointer transition ${
                    filterMode === id
                      ? "bg-amber-600 text-white font-semibold"
                      : "text-stone-600 hover:bg-stone-100"
                  }`}
                >
                  <span className="truncate">📂 {g}</span>
                  <span className="text-[11px] opacity-75">{cnt}</span>
                </button>
              );
            })}
          </div>

          {/* Right Skill Cards */}
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Tìm skill theo tên, /slug, từ khóa kích hoạt..."
                className="w-full rounded-xl border border-[#E7E2DA] bg-white pl-10 pr-4 py-2 text-xs text-stone-900"
              />
            </div>

            {loading ? (
              <div className="rounded-2xl border border-[#E7E2DA] bg-white p-8 text-center text-xs text-stone-500">
                Đang tải danh mục Skill...
              </div>
            ) : filteredSkills.length === 0 ? (
              <div className="rounded-2xl border border-[#E7E2DA] bg-white p-8 text-center text-xs text-stone-500">
                Không có skill nào khớp bộ lọc hiện tại.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {filteredSkills.map((s) => (
                  <div
                    key={s.key}
                    className={`rounded-2xl border p-4 bg-white transition flex flex-col justify-between gap-3 ${
                      s.enabled
                        ? "border-[#E7E2DA] hover:border-amber-300"
                        : "border-stone-200 opacity-60 bg-stone-50"
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2.5 cursor-pointer min-w-0">
                          <input
                            type="checkbox"
                            checked={s.enabled}
                            disabled={busyKey === s.key}
                            onChange={() => void handleToggle(s)}
                            className="mt-1 w-4 h-4 accent-amber-600 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-sm text-stone-900 flex flex-wrap items-center gap-1.5">
                              <span>{s.name}</span>
                              {s.tier === "A" && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Nhóm A
                                </span>
                              )}
                              {s.tier === "B" && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                  Nhóm B
                                </span>
                              )}
                              {s.learnLock && (
                                <span title="Đã khóa Tự học">
                                  <Lock className="w-3.5 h-3.5 text-stone-400" />
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <code className="text-[11px] bg-stone-100 text-stone-700 px-1.5 py-0.5 rounded font-semibold">
                                /{s.slug}
                              </code>
                              {scopeBadge(s)}
                            </div>
                          </div>
                        </label>
                      </div>

                      <p className="text-xs text-stone-700 leading-relaxed">
                        {s.description}
                      </p>

                      {s.triggers.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {s.triggers.slice(0, 6).map((t) => (
                            <span
                              key={t}
                              className="text-[10px] px-2 py-0.5 rounded-full bg-[#FAF8F5] border border-[#E7E2DA] text-stone-600"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-[#F0ECE4] flex items-center justify-between gap-2 text-[11px] text-stone-500">
                      <span className="truncate">
                        📂 {s.group}
                        {s.usageCount > 0 ? ` · đã dùng ${s.usageCount} lần` : ""}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(s)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E7E2DA] hover:bg-stone-100 px-2 py-1 text-[11px] font-medium text-stone-700 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportMd(s)}
                          title="Xuất file SKILL.md"
                          className="inline-flex items-center justify-center rounded-lg border border-[#E7E2DA] hover:bg-stone-100 p-1 text-stone-600 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {!s.system && (
                          <button
                            type="button"
                            onClick={() => void handleDelete(s)}
                            title="Xóa skill"
                            className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 p-1 text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveForm}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-[#E7E2DA] shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-stone-900">
                {editingSlug ? `Chỉnh sửa Skill (/${editingSlug})` : "Tạo Skill mới"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Tên Skill *
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="VD: Báo giá xe điện theo tháng"
                  className="w-full rounded-xl border border-[#E7E2DA] px-3 py-2 text-xs text-stone-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nhóm hiển thị
                </label>
                <input
                  type="text"
                  value={formGroup}
                  onChange={(e) => setFormGroup(e.target.value)}
                  placeholder="VD: Bán hàng Nomad, Vận hành..."
                  className="w-full rounded-xl border border-[#E7E2DA] px-3 py-2 text-xs text-stone-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Phạm vi não áp dụng (không nhiễu chéo)
                </label>
                <select
                  value={formScope}
                  onChange={(e) => setFormScope(e.target.value as SkillScope)}
                  className="w-full rounded-xl border border-[#E7E2DA] px-3 py-2 text-xs text-stone-900 bg-white"
                >
                  <option value="master">🧠 Não Tổng (dùng cho toàn bộ dự án Nomad)</option>
                  <option value="project">📁 Riêng 1 dự án cụ thể</option>
                  <option value="free">🌿 Riêng Ngoài lề / Chat Tự Do</option>
                </select>
              </div>
              {formScope === "project" ? (
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Chọn dự án gắn skill
                  </label>
                  <select
                    value={formProjectId}
                    onChange={(e) => setFormProjectId(e.target.value)}
                    className="w-full rounded-xl border border-[#E7E2DA] px-3 py-2 text-xs text-stone-900 bg-white"
                  >
                    {projects
                      .filter((p) => p.kind !== "master")
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.shortName})
                        </option>
                      ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Từ khóa kích hoạt nhanh (phân tách dấu phẩy)
                  </label>
                  <input
                    type="text"
                    value={formTriggers}
                    onChange={(e) => setFormTriggers(e.target.value)}
                    placeholder="VD: bao gia, xe dien, combo"
                    className="w-full rounded-xl border border-[#E7E2DA] px-3 py-2 text-xs text-stone-900"
                  />
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-stone-700">
                  Mô tả ngắn / Trigger (nêu thẳng năng lực, không mở đầu &ldquo;Kích hoạt khi...&rdquo;) *
                </label>
                <span
                  className={`text-[11px] font-semibold ${
                    formDesc.length > SKILL_DESC_MAX ? "text-red-600" : "text-stone-400"
                  }`}
                >
                  {formDesc.length}/{SKILL_DESC_MAX}
                </span>
              </div>
              <input
                type="text"
                required
                value={formDesc}
                onChange={(e) => setFormDesc(e.target.value)}
                placeholder="VD: Tra bảng giá thật và viết báo giá thuê xe điện song ngữ Việt–Anh."
                className="w-full rounded-xl border border-[#E7E2DA] px-3 py-2 text-xs text-stone-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Nội dung quy trình (SKILL.md)
              </label>
              <textarea
                rows={10}
                value={formBody}
                onChange={(e) => setFormBody(e.target.value)}
                className="w-full rounded-xl border border-[#E7E2DA] px-3 py-2 text-xs font-mono text-stone-900"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={formLearnLock}
                onChange={(e) => setFormLearnLock(e.target.checked)}
                className="accent-amber-600"
              />
              <span>
                🔒 Khóa Tự học (<code>learn_lock: true</code>) — cấm cơ chế Tự học tự ý chỉnh sửa skill này
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E7E2DA]">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-[#E7E2DA] px-4 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingForm || formDesc.length > SKILL_DESC_MAX}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {savingForm ? "Đang lưu..." : "Lưu Skill"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
