"use client";

import { useEffect, useState } from "react";
import { Check, X, Clock, CheckCircle2, XCircle } from "lucide-react";
import { BU_MAP } from "@/lib/constants";
import type { UserRecord } from "@/lib/db";
import type { ProjectRecord } from "@/lib/projects";

interface DraftItem {
  id: string;
  author_name: string;
  bu_id: string;
  visibility: "public" | "internal";
  target_path: string;
  title: string;
  content: string;
  note: string;
  status: "pending" | "approved" | "rejected";
  reviewer_name: string | null;
  review_note: string | null;
  created_at: string;
  canReview: boolean;
}

export default function DraftsView({
  user,
  projects = [],
  onReviewed,
}: {
  user: UserRecord;
  projects?: ProjectRecord[];
  onReviewed: () => void;
}) {
  const projCode = (id: string) =>
    projects.find((p) => p.id === id)?.code || BU_MAP[id]?.code || id;
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [selected, setSelected] = useState<DraftItem | null>(null);
  const [editContent, setEditContent] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadDrafts() {
    const res = await fetch("/api/drafts");
    if (res.ok) {
      const data = (await res.json()) as { drafts: DraftItem[] };
      setDrafts(data.drafts);
      if (data.drafts.length > 0 && !selected) {
        selectDraft(data.drafts[0]);
      }
    }
  }

  useEffect(() => {
    loadDrafts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectDraft(d: DraftItem) {
    setSelected(d);
    setEditContent(d.content);
    setReviewNote(d.review_note || "");
  }

  async function handleDecision(action: "approve" | "reject") {
    if (!selected) return;
    setBusy(true);
    const res = await fetch(`/api/drafts/${selected.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, content: editContent, reviewNote }),
    });
    setBusy(false);
    if (res.ok) {
      onReviewed();
      const refresh = await fetch("/api/drafts");
      if (refresh.ok) {
        const data = (await refresh.json()) as { drafts: DraftItem[] };
        setDrafts(data.drafts);
        const updated = data.drafts.find((x) => x.id === selected.id) || null;
        if (updated) selectDraft(updated);
      }
    }
  }

  return (
    <div className="h-full flex">
      {/* Left list */}
      <div className="w-80 shrink-0 border-r border-[#E7E2DA] bg-[#F5F1EB] flex flex-col">
        <div className="p-4 border-b border-[#E7E2DA]">
          <h2 className="text-sm font-semibold text-stone-900">
            Hàng Chờ Duyệt Tri Thức
          </h2>
          <p className="text-[11px] text-stone-500 mt-0.5">
            {user.role === "staff"
              ? "Theo dõi các đề xuất bạn đã gửi lên Quản lý"
              : "Duyệt để ghi thẳng vào Second Brain (vault/)"}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {drafts.length === 0 ? (
            <div className="text-xs text-stone-500 text-center py-8">
              Chưa có đề xuất nào.
            </div>
          ) : (
            drafts.map((d) => {
              const active = selected?.id === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => selectDraft(d)}
                  className={`w-full text-left rounded-xl p-3 border transition cursor-pointer ${
                    active
                      ? "bg-white border-amber-600 shadow-xs"
                      : "bg-white/70 border-[#E7E2DA] hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#F3EFE9] text-stone-700">
                      {projCode(d.bu_id)} · {d.visibility}
                    </span>
                    {d.status === "pending" && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700">
                        <Clock className="w-3 h-3" /> Chờ duyệt
                      </span>
                    )}
                    {d.status === "approved" && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3 h-3" /> Đã duyệt
                      </span>
                    )}
                    {d.status === "rejected" && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-600">
                        <XCircle className="w-3 h-3" /> Từ chối
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-stone-900 mt-1.5 line-clamp-2">
                    {d.title}
                  </div>
                  <div className="text-[11px] text-stone-500 mt-1">
                    Gửi bởi: {d.author_name}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right detail */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#FAF8F5]">
        {selected ? (
          <>
            <header className="px-6 py-4 bg-white border-b border-[#E7E2DA] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-stone-900">
                  {selected.title}
                </h3>
                <div className="text-xs text-stone-500 mt-0.5">
                  Đích ghi:{" "}
                  <code className="font-mono text-stone-700">
                    vault/{selected.target_path}
                  </code>{" "}
                  · Người gửi: {selected.author_name}
                </div>
              </div>

              {selected.canReview && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDecision("reject")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" /> Từ chối
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDecision("approve")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-medium cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" /> Duyệt & Ghi vào Vault
                  </button>
                </div>
              )}
            </header>

            <div className="flex-1 p-6 overflow-y-auto space-y-4">
              {selected.note && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900">
                  <strong>Lý do đề xuất:</strong> {selected.note}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1.5">
                  Nội dung Markdown sẽ ghi vào Second Brain:
                </label>
                <textarea
                  rows={14}
                  readOnly={!selected.canReview}
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  className="w-full rounded-2xl border border-[#E7E2DA] bg-white p-4 text-sm font-mono leading-relaxed text-stone-800 focus:outline-none focus:border-amber-700"
                />
              </div>

              {selected.canReview && (
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1.5">
                    Ghi chú của người duyệt (tuỳ chọn):
                  </label>
                  <input
                    type="text"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="VD: Đã kiểm tra giá mới, duyệt đưa vào kho chung."
                    className="w-full rounded-xl border border-[#DDD6CC] bg-white px-3.5 py-2 text-sm"
                  />
                </div>
              )}

              {selected.status !== "pending" && (
                <div className="text-xs text-stone-500">
                  Trạng thái:{" "}
                  <strong>
                    {selected.status === "approved"
                      ? "Đã duyệt và ghi vào vault/"
                      : "Đã từ chối"}
                  </strong>{" "}
                  {selected.reviewer_name ? `bởi ${selected.reviewer_name}` : ""}
                  {selected.review_note ? ` — "${selected.review_note}"` : ""}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-stone-500">
            Chọn một đề xuất bên trái để xem chi tiết.
          </div>
        )}
      </div>
    </div>
  );
}
