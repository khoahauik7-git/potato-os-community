"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  CheckCircle2,
  Circle,
  ClipboardList,
  Clock,
  Plus,
  RefreshCw,
  Trash2,
  User,
  AlertTriangle,
  X,
} from "lucide-react";
import type { ProjectRecord } from "@/lib/projects";
import type {
  StaffContact,
  TaskPriority,
  TaskRecord,
  TaskStatus,
} from "@/lib/tasks";

interface TasksApiPayload {
  tasks: TaskRecord[];
  openCount: number;
  staff: StaffContact[];
}

export default function TasksView({
  projects,
  onOpenCountChange,
}: {
  projects: ProjectRecord[];
  onOpenCountChange?: (count: number) => void;
}) {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [staff, setStaff] = useState<StaffContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterProject, setFilterProject] = useState("all");
  const [filterStatus, setFilterStatus] = useState<"open" | "done" | "all">("open");
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  // Quick create form
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState("00-ecosystem");
  const [assigneeUserId, setAssigneeUserId] = useState("");
  const [dueText, setDueText] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [notifyViaBot, setNotifyViaBot] = useState(true);
  const [creating, setCreating] = useState(false);
  const [remindingId, setRemindingId] = useState<string | null>(null);

  const loadTasks = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch("/api/tasks", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as TasksApiPayload;
          setTasks(data.tasks || []);
          setStaff(data.staff || []);
          onOpenCountChange?.(data.openCount || 0);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onOpenCountChange]
  );

  useEffect(() => {
    loadTasks();
    const t = setInterval(() => loadTasks(true), 10_000);
    return () => clearInterval(t);
  }, [loadTasks]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setNotice(null);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          projectId,
          assigneeUserId: assigneeUserId || null,
          dueText: dueText.trim(),
          priority,
          notifyViaBot,
        }),
      });
      const data = (await res.json()) as {
        task?: TaskRecord;
        botNotified?: boolean;
        botNotice?: string;
        error?: string;
      };
      if (!res.ok) {
        setNotice({ type: "err", text: data.error || "Không tạo được việc." });
        return;
      }
      setTitle("");
      setDueText("");
      setNotice({
        type: "ok",
        text: `Đã tạo việc [${data.task?.shortCode}]${
          data.botNotified
            ? ` · ${data.botNotice}`
            : data.botNotice
            ? ` (${data.botNotice})`
            : ""
        }`,
      });
      await loadTasks(true);
    } finally {
      setCreating(false);
    }
  }

  async function handleChangeStatus(task: TaskRecord, next: TaskStatus) {
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    if (res.ok) {
      await loadTasks(true);
    }
  }

  async function handleChangeProject(task: TaskRecord, nextProjectId: string) {
    if (nextProjectId === task.projectId) return;
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: nextProjectId }),
    });
    if (res.ok) {
      setNotice({
        type: "ok",
        text: `Đã chuyển [${task.shortCode}] sang "${projectName(nextProjectId)}".`,
      });
      await loadTasks(true);
    }
  }

  async function handleRemind(task: TaskRecord) {
    setRemindingId(task.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remind" }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setNotice({ type: "err", text: json.error || "Không gửi nhắc việc được." });
      } else {
        setNotice({ type: "ok", text: json.message || "Đã gửi tin nhắc việc!" });
      }
    } finally {
      setRemindingId(null);
    }
  }

  async function handleDelete(task: TaskRecord) {
    if (!window.confirm(`Xóa công việc [${task.shortCode}] "${task.title}"?`)) {
      return;
    }
    const res = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
    if (res.ok) await loadTasks(true);
  }

  const projectName = (pid: string) =>
    pid === "adhoc"
      ? "Ngoài luồng"
      : projects.find((p) => p.id === pid)?.shortName || pid;

  const visibleTasks = tasks.filter((t) => {
    if (filterProject !== "all" && t.projectId !== filterProject) return false;
    if (filterStatus === "open") {
      return t.status === "todo" || t.status === "in_progress";
    }
    if (filterStatus === "done") return t.status === "done";
    return true;
  });

  const openCount = tasks.filter(
    (t) => t.status === "todo" || t.status === "in_progress"
  ).length;
  const doneCount = tasks.filter((t) => t.status === "done").length;

  return (
    <div className="h-full overflow-y-auto px-6 py-6 md:px-8">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-xs font-semibold text-amber-700 mb-2">
              <ClipboardList className="w-3.5 h-3.5" />
              Đồng bộ 2 chiều với Bot Telegram & Zalo
            </div>
            <h1 className="text-2xl font-bold text-stone-900 tracking-tight">
              Bảng Giao việc (Tasks)
            </h1>
            <p className="text-sm text-stone-600 mt-1">
              Mọi việc anh nhắn giao qua Bot Telegram/Zalo (VD:{" "}
              <em>&ldquo;Giao cho Linh kiểm tra 3 xe điện trước 17h&rdquo;</em>) đều tự
              động xuất hiện ở đây và báo thẳng cho nhân sự; khi nhân sự nhắn{" "}
              <code className="bg-stone-100 px-1.5 py-0.5 rounded text-xs">
                /xong T-01
              </code>{" "}
              hệ thống tự cập nhật & báo ngược về máy anh.
            </p>
          </div>

          <button
            type="button"
            onClick={() => loadTasks(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E2DA] bg-white hover:bg-stone-50 px-3 py-2 text-xs font-medium text-stone-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Làm mới
          </button>
        </div>

        {notice && (
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-medium flex items-start justify-between gap-2 border ${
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

        {/* Quick Create Form */}
        <form
          onSubmit={handleCreate}
          className="rounded-2xl bg-white border border-[#E7E2DA] p-4 space-y-3"
        >
          <div className="text-xs font-bold text-stone-800 uppercase tracking-wider">
            + Giao việc mới ngay tại đây
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Nội dung đầu việc (VD: Cập nhật bảng giá thuê tháng xe VinFast Evo)..."
              className="md:col-span-5 rounded-xl border border-[#E7E2DA] bg-white px-3 py-2 text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="md:col-span-2 rounded-xl border border-[#E7E2DA] bg-white px-2.5 py-2 text-xs text-stone-900"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.shortName}
                </option>
              ))}
              <option value="adhoc">Ngoài luồng</option>
            </select>
            <select
              value={assigneeUserId}
              onChange={(e) => setAssigneeUserId(e.target.value)}
              className="md:col-span-2 rounded-xl border border-[#E7E2DA] bg-white px-2.5 py-2 text-xs text-stone-900"
            >
              <option value="">— Chưa gán —</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.telegramChatId || s.zaloChatId ? " (Có Bot)" : ""}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={dueText}
              onChange={(e) => setDueText(e.target.value)}
              placeholder="Hạn (VD: 17h hôm nay)"
              className="md:col-span-2 rounded-xl border border-[#E7E2DA] bg-white px-2.5 py-2 text-xs text-stone-900"
            />
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className="md:col-span-1 rounded-xl border border-[#E7E2DA] bg-white px-2 py-2 text-xs text-stone-900"
            >
              <option value="normal">Thường</option>
              <option value="high">Gấp</option>
              <option value="low">Thấp</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-stone-600 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyViaBot}
                onChange={(e) => setNotifyViaBot(e.target.checked)}
                className="rounded border-stone-300"
              />
              Tự động nhắn báo việc qua Bot Telegram / Zalo cho nhân sự được giao
            </label>
            <button
              type="submit"
              disabled={creating || !title.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {creating ? "Đang tạo..." : "Giao việc"}
            </button>
          </div>
        </form>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "open", label: `Đang mở (${openCount})` },
                { id: "done", label: `Đã xong (${doneCount})` },
                { id: "all", label: `Tất cả (${tasks.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterStatus(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  filterStatus === tab.id
                    ? "bg-stone-900 text-white"
                    : "bg-white border border-[#E7E2DA] text-stone-700 hover:bg-stone-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setFilterProject("all")}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                filterProject === "all"
                  ? "bg-amber-700 text-white"
                  : "bg-white border border-[#E7E2DA] text-stone-600"
              }`}
            >
              Mọi dự án
            </button>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setFilterProject(p.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                  filterProject === p.id
                    ? "bg-amber-700 text-white"
                    : "bg-white border border-[#E7E2DA] text-stone-600"
                }`}
              >
                {p.shortName}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setFilterProject("adhoc")}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                filterProject === "adhoc"
                  ? "bg-stone-800 text-white"
                  : "bg-white border border-dashed border-stone-300 text-stone-600"
              }`}
            >
              Ngoài luồng
            </button>
          </div>
        </div>

        {/* Tasks List */}
        {visibleTasks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#D8D1C7] bg-white/80 p-8 text-center text-xs text-stone-500">
            Chưa có đầu việc nào trong mục này. Anh có thể tạo ngay ở khung trên hoặc
            nhắn trực tiếp trên Telegram/Zalo: &ldquo;Giao cho Linh ...&rdquo; nhé!
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleTasks.map((t) => {
              const isDone = t.status === "done";
              return (
                <div
                  key={t.id}
                  className={`rounded-2xl bg-white border p-4 flex flex-wrap items-start justify-between gap-3 transition ${
                    isDone
                      ? "border-emerald-200/80 bg-emerald-50/30 opacity-85"
                      : t.priority === "high"
                      ? "border-red-300/80"
                      : "border-[#E7E2DA]"
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() =>
                        handleChangeStatus(t, isDone ? "todo" : "done")
                      }
                      className="mt-0.5 text-stone-400 hover:text-emerald-600 cursor-pointer shrink-0"
                      title={isDone ? "Mở lại việc" : "Đánh dấu hoàn thành"}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                      ) : (
                        <Circle className="w-5 h-5" />
                      )}
                    </button>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">
                          {t.shortCode}
                        </span>
                        <select
                          value={t.projectId}
                          onChange={(e) =>
                            handleChangeProject(t, e.target.value)
                          }
                          title="Bấm để chọn lại dự án cho công việc này"
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border cursor-pointer focus:outline-none ${
                            t.projectId === "adhoc"
                              ? "bg-stone-100 text-stone-700 border-stone-300"
                              : "bg-amber-100 text-amber-900 border-amber-200"
                          }`}
                        >
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.shortName}
                            </option>
                          ))}
                          <option value="adhoc">Ngoài luồng</option>
                        </select>
                        {t.priority === "high" && !isDone && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700">
                            🔴 Gấp
                          </span>
                        )}
                        {t.sourceChannelId && (
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                            Từ Bot
                          </span>
                        )}
                      </div>

                      <div
                        className={`text-sm font-semibold ${
                          isDone ? "line-through text-stone-500" : "text-stone-900"
                        }`}
                      >
                        {t.title}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
                        <span className="inline-flex items-center gap-1">
                          <User className="w-3.5 h-3.5" />
                          {t.assigneeName || "Chưa gán người nhận"}
                        </span>
                        {t.dueText && (
                          <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                            <Clock className="w-3.5 h-3.5" />
                            {t.dueText}
                          </span>
                        )}
                      </div>

                      {t.completionNote && (
                        <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 mt-1">
                          {t.completionNote}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isDone && t.assigneeUserId && (
                      <button
                        type="button"
                        disabled={remindingId === t.id}
                        onClick={() => handleRemind(t)}
                        className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-2.5 py-1.5 text-xs font-semibold text-amber-900 cursor-pointer"
                        title="Gửi tin nhắc việc qua Bot Telegram/Zalo"
                      >
                        <Bell className="w-3.5 h-3.5" />
                        {remindingId === t.id ? "Đang gửi..." : "Nhắc qua Bot"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(t)}
                      className="rounded-xl border border-red-200 hover:bg-red-50 p-1.5 text-red-600 cursor-pointer"
                      title="Xóa việc"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
