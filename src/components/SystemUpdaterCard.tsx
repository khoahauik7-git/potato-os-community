"use client";

import { useEffect, useState } from "react";
import {
  RefreshCw,
  Download,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  GitCommitHorizontal,
  Sparkles,
} from "lucide-react";

interface UpdateChangelogEntry {
  hash: string;
  date: string;
  message: string;
}

interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  currentCommit: string;
  latestCommit: string;
  branch: string;
  repoUrl: string;
  commitsBehind: number;
  hasUpdate: boolean;
  changelog: UpdateChangelogEntry[];
  releaseNotes: string;
  canAutoUpdate: boolean;
  checkedAt: string;
  error?: string;
}

interface UpdateJobStatus {
  phase:
    | "idle"
    | "backing_up"
    | "pulling"
    | "installing"
    | "building"
    | "restarting"
    | "done"
    | "error";
  percent: number;
  message: string;
  logs: string[];
  backupDir: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string;
}

export default function SystemUpdaterCard({
  isAdmin = true,
}: {
  isAdmin?: boolean;
}) {
  const [check, setCheck] = useState<UpdateCheckResult | null>(null);
  const [job, setJob] = useState<UpdateJobStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [reloading, setReloading] = useState(false);

  async function fetchUpdateInfo(force = false) {
    setChecking(true);
    try {
      const res = await fetch(
        `/api/system/update${force ? "?force=1" : ""}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          check: UpdateCheckResult;
          job: UpdateJobStatus;
        };
        setCheck(data.check);
        setJob(data.job);
      }
    } catch {
      // ignore transient offline errors
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void fetchUpdateInfo(false);
  }, []);

  // Poll job progress while updating & auto-reload once server comes back after restart!
  useEffect(() => {
    const active =
      job &&
      job.phase !== "idle" &&
      job.phase !== "done" &&
      job.phase !== "error";
    if (!active && !reloading) return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/system/update?status=1", {
          cache: "no-store",
        });
        if (res.ok) {
          const data = (await res.json()) as { job: UpdateJobStatus };
          setJob(data.job);
          if (reloading && data.job.phase === "idle") {
            // New server process booted cleanly!
            window.location.reload();
          } else if (
            data.job.phase === "restarting" ||
            data.job.phase === "done"
          ) {
            setReloading(true);
          }
        }
      } catch {
        // Server is restarting -> keep polling until it returns!
        setReloading(true);
      }
    }, 1800);

    return () => clearInterval(timer);
  }, [job, reloading]);

  async function handleStartUpdate() {
    try {
      const res = await fetch("/api/system/update", { method: "POST" });
      if (res.ok) {
        const data = (await res.json()) as { job: UpdateJobStatus };
        setJob(data.job);
      }
    } catch {
      // ignore
    }
  }

  const isRunning = Boolean(
    reloading ||
      (job &&
        job.phase !== "idle" &&
        job.phase !== "done" &&
        job.phase !== "error")
  );

  return (
    <div className="rounded-2xl border border-[#E7E2DA] bg-white p-5 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full mb-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Cập nhật Potato OS (Tự động 1 chạm)</span>
          </div>
          <h3 className="text-base font-semibold text-stone-900">
            Phiên bản hiện tại:{" "}
            {check?.currentVersion ? (
              `v${check.currentVersion}`
            ) : checking ? (
              <span className="text-stone-500 font-normal text-sm">
                đang kiểm tra...
              </span>
            ) : (
              "chưa xác định"
            )}{" "}
            {check?.currentCommit && (
              <span className="text-xs font-mono font-normal text-stone-500">
                ({check.currentCommit} · {check.branch})
              </span>
            )}
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Tự động sao lưu <code className="text-stone-700">data/</code> &{" "}
            <code className="text-stone-700">vault/</code> trước khi tải bản vá
            hoặc tính năng mới từ GitHub — giữ nguyên 100% dữ liệu cá nhân.
          </p>
        </div>

        <button
          type="button"
          disabled={checking || isRunning}
          onClick={() => void fetchUpdateInfo(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] hover:bg-amber-50 disabled:opacity-50 px-3 py-2 text-xs font-medium text-stone-700 transition cursor-pointer shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${checking ? "animate-spin text-amber-700" : ""}`}
          />
          <span>{checking ? "Đang kiểm tra..." : "Kiểm tra bản mới"}</span>
        </button>
      </div>

      {/* Status Banner */}
      {check?.error ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div>{check.error}</div>
        </div>
      ) : check?.hasUpdate ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-emerald-950">
                🎉 Có bản cập nhật mới: v{check.latestVersion} (
                {check.commitsBehind} thay đổi mới)
              </div>
              {check.releaseNotes && (
                <p className="text-xs text-emerald-900/80 mt-0.5">
                  {check.releaseNotes}
                </p>
              )}
            </div>

            {isAdmin && check.canAutoUpdate && (
              <button
                type="button"
                disabled={isRunning}
                onClick={() => void handleStartUpdate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white px-4 py-2 text-xs font-semibold shadow-xs transition cursor-pointer shrink-0"
              >
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {isRunning
                    ? "Đang tự cài bản mới..."
                    : "Tải & Tự cài đặt ngay"}
                </span>
              </button>
            )}
          </div>

          {check.changelog.length > 0 && (
            <div className="rounded-lg bg-white/80 border border-emerald-200/80 p-3 space-y-1.5">
              <div className="text-[11px] font-semibold text-stone-700">
                Chi tiết thay đổi mới nhất:
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto">
                {check.changelog.map((c) => (
                  <div
                    key={c.hash}
                    className="flex items-start gap-2 text-xs text-stone-700"
                  >
                    <GitCommitHorizontal className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span className="font-mono text-[11px] text-stone-400 shrink-0">
                      {c.hash}
                    </span>
                    <span className="flex-1">{c.message}</span>
                    <span className="text-[10px] text-stone-400 shrink-0">
                      {c.date}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : check ? (
        <div className="rounded-xl border border-stone-200 bg-[#FAF8F5] px-3.5 py-2.5 text-xs text-stone-700 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Bạn đang dùng phiên bản mới nhất (<strong>v{check.currentVersion}</strong>).
            </span>
          </div>
          <span className="text-[11px] text-stone-400">
            Hoặc chạy file <code className="text-stone-600">update.bat</code> bất cứ lúc nào
          </span>
        </div>
      ) : null}

      {/* Live Progress Bar during Self-Update */}
      {job && job.phase !== "idle" && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/50 p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-amber-950">
            <span className="inline-flex items-center gap-1.5">
              {isRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-700" />
              ) : job.phase === "error" ? (
                <AlertCircle className="w-3.5 h-3.5 text-red-600" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>
                {reloading
                  ? "Đang khởi động lại Potato OS — trang sẽ tự tải lại trong vài giây..."
                  : job.message}
              </span>
            </span>
            <span className="font-mono font-bold text-amber-800">
              {job.percent}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-amber-200/70 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                job.phase === "error" ? "bg-red-500" : "bg-amber-600"
              }`}
              style={{ width: `${job.percent}%` }}
            />
          </div>
          {job.logs.length > 0 && (
            <div className="rounded-lg bg-stone-900 text-stone-200 font-mono text-[10px] p-2.5 max-h-32 overflow-y-auto space-y-0.5">
              {job.logs.slice(-10).map((line, i) => (
                <div key={i} className="truncate">
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 text-[11px] text-stone-500 pt-1">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>
          An toàn dữ liệu: Thư mục <code>vault/</code>, <code>data/</code> và{" "}
          <code>.env</code> luôn được sao lưu vào <code>backups/</code> và không bao giờ bị ghi đè khi cập nhật.
        </span>
      </div>
    </div>
  );
}
