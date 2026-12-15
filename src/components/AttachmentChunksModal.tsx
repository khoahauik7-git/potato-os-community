"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Search,
  Layers,
  Download,
  MessageSquare,
  Loader2,
  Database,
} from "lucide-react";
import type {
  AttachmentChunkRecord,
  ChatAttachmentMeta,
} from "@/lib/attachments";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function AttachmentChunksModal({
  attachment,
  onClose,
  onAskChunkInChat,
}: {
  attachment: ChatAttachmentMeta;
  onClose: () => void;
  onAskChunkInChat?: (prompt: string) => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState("");
  const [chunks, setChunks] = useState<AttachmentChunkRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function loadChunks(q = query) {
    setLoading(true);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}&limit=40` : "?limit=40";
      const res = await fetch(`/api/chat/attachments/${attachment.id}/chunks${qs}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as {
          chunks?: AttachmentChunkRecord[];
        };
        setChunks(data.chunks || []);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadChunks("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachment.id]);

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[110] bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl bg-white text-stone-900 border border-[#E7E2DA] shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#FAF8F5] border-b border-[#E7E2DA] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-700 text-white flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-stone-900 truncate">
                Phân rã dữ liệu: {attachment.fileName}
              </h3>
              <div className="text-[11px] text-stone-600 mt-0.5 flex flex-wrap items-center gap-2">
                <span>Dung lượng: <strong>{formatSize(attachment.sizeBytes)}</strong></span>
                <span>·</span>
                <span>
                  Đã chia thành <strong>{attachment.totalChunks} mảnh</strong>
                </span>
                {attachment.totalRows > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      <strong>{attachment.totalRows.toLocaleString("vi-VN")}</strong> dòng
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={`${attachment.url}?download=1`}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DDD6CC] bg-white hover:bg-stone-50 px-2.5 py-1.5 text-[11px] font-medium text-stone-700"
            >
              <Download className="w-3.5 h-3.5 text-amber-700" />
              Tải gốc
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 cursor-pointer"
              title="Đóng (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary / Schema / Stats + Search */}
        <div className="px-5 py-3 bg-[#F5F1EB] border-b border-[#E7E2DA] space-y-2.5 shrink-0">
          {attachment.summary?.columns && attachment.summary.columns.length > 0 && (
            <div className="flex items-start gap-1.5 text-[11px] text-stone-700">
              <Database className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <strong>Cột dữ liệu:</strong>{" "}
                <span className="text-stone-600">
                  {attachment.summary.columns.slice(0, 14).join(" · ")}
                  {attachment.summary.columns.length > 14 ? " ..." : ""}
                </span>
              </div>
            </div>
          )}

          {attachment.summary?.numericStats &&
            attachment.summary.numericStats.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {attachment.summary.numericStats.slice(0, 4).map((st) => (
                  <div
                    key={st.column}
                    className="rounded-lg bg-white border border-[#E7E2DA] px-2.5 py-1.5 text-[10px]"
                  >
                    <div className="font-semibold text-stone-800 truncate">
                      {st.column}
                    </div>
                    <div className="text-stone-500 mt-0.5 font-mono">
                      Tổng: {st.sum.toLocaleString("vi-VN")} · TB:{" "}
                      {st.avg.toLocaleString("vi-VN")}
                    </div>
                  </div>
                ))}
              </div>
            )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadChunks(query);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm từ khóa / mã đơn / tên khách trong các mảnh đã phân rã..."
                className="w-full rounded-xl border border-[#DDD6CC] bg-white pl-9 pr-3 py-2 text-xs text-stone-900 focus:outline-none focus:border-amber-700"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-amber-700 hover:bg-amber-800 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer shrink-0"
            >
              Lọc mảnh
            </button>
          </form>
        </div>

        {/* Chunks List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
          {loading ? (
            <div className="py-10 text-center text-xs text-stone-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-amber-700" />
              Đang tải các mảnh dữ liệu...
            </div>
          ) : chunks.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-500">
              {query.trim()
                ? `Không tìm thấy mảnh nào khớp với "${query}".`
                : "Tệp này không có mảnh văn bản để phân rã."}
            </div>
          ) : (
            chunks.map((ch) => (
              <div
                key={ch.id}
                className="rounded-xl border border-[#E7E2DA] bg-[#FAF8F5] overflow-hidden"
              >
                <div className="px-3.5 py-2 bg-white border-b border-[#EFECE6] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="rounded-md bg-amber-100 text-amber-950 px-2 py-0.5 text-[10px] font-bold shrink-0">
                      Mảnh {ch.chunkIndex}/{attachment.totalChunks}
                    </span>
                    <span className="text-xs font-semibold text-stone-800 truncate">
                      {ch.label}
                    </span>
                    <span className="text-[10px] font-mono text-stone-400 shrink-0">
                      ({ch.charCount.toLocaleString("vi-VN")} ký tự)
                    </span>
                  </div>

                  {onAskChunkInChat && (
                    <button
                      type="button"
                      onClick={() => {
                        onAskChunkInChat(
                          `Phân tích kỹ Mảnh ${ch.chunkIndex}/${attachment.totalChunks} (${ch.label}) của tệp "${attachment.fileName}" và rút ra số liệu/nhận định quan trọng nhất:\n\n${ch.content.slice(
                            0,
                            2800
                          )}`
                        );
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white px-2.5 py-1 text-[10px] font-semibold cursor-pointer shrink-0"
                    >
                      <MessageSquare className="w-3 h-3" />
                      Hỏi AI mảnh này
                    </button>
                  )}
                </div>
                <pre className="p-3.5 text-[11px] font-mono text-stone-700 whitespace-pre-wrap break-words max-h-48 overflow-y-auto leading-relaxed">
                  {ch.content.slice(0, 2200)}
                  {ch.content.length > 2200 ? "\n… (còn tiếp)" : ""}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
