"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Gauge } from "lucide-react";
import type { PickerModelFamily, PickerProviderTab } from "@/lib/ai";
import type { QuotaPayload } from "@/lib/quota";
import { formatTokens } from "./QuotaPill";

export interface SelectedModelState {
  modelId: string;
  reasoningEffort?: string;
}

function findSelectionMeta(
  tabs: PickerProviderTab[],
  modelId: string,
  reasoningEffort?: string
): {
  tab: PickerProviderTab | null;
  family: PickerModelFamily | null;
  variantIndex: number;
} {
  for (const tab of tabs) {
    for (const fam of tab.families) {
      const idx = fam.variants.findIndex(
        (v) =>
          v.modelId === modelId &&
          (!v.reasoningEffort ||
            !reasoningEffort ||
            v.reasoningEffort === reasoningEffort)
      );
      if (idx !== -1) {
        return { tab, family: fam, variantIndex: idx };
      }
      // Fallback match by modelId alone (e.g. default effort)
      const byModel = fam.variants.findIndex((v) => v.modelId === modelId);
      if (byModel !== -1) {
        return { tab, family: fam, variantIndex: byModel };
      }
    }
  }
  const firstTab = tabs[0] || null;
  const firstFam = firstTab?.families[0] || null;
  const defIdx = firstFam
    ? Math.max(
        0,
        firstFam.variants.findIndex((v) => v.key === firstFam.defaultVariantKey)
      )
    : 0;
  return { tab: firstTab, family: firstFam, variantIndex: defIdx };
}

export default function ModelPicker({
  tabs,
  modelId,
  reasoningEffort,
  quota,
  onChange,
}: {
  tabs: PickerProviderTab[];
  modelId: string;
  reasoningEffort?: string;
  quota: QuotaPayload | null;
  onChange: (next: SelectedModelState) => void;
}) {
  const [open, setOpen] = useState(false);
  const { tab: activeTabObj, family: activeFamily, variantIndex } =
    findSelectionMeta(tabs, modelId, reasoningEffort);

  const [viewTabId, setViewTabId] = useState<string>(
    activeTabObj?.id || tabs[0]?.id || "codex"
  );
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeTabObj?.id) {
      setViewTabId(activeTabObj.id);
    }
  }, [activeTabObj?.id, open]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const currentTab =
    tabs.find((t) => t.id === viewTabId) || tabs[0] || null;

  const activeVariant =
    activeFamily?.variants[variantIndex] || activeFamily?.variants[0] || null;

  const providerTag =
    activeTabObj?.id === "codex"
      ? "Codex"
      : activeTabObj?.id === "antigravity"
      ? "AGY"
      : activeTabObj?.id === "claude"
      ? "Claude"
      : activeTabObj?.id === "muse"
      ? "Muse"
      : "API";

  const providerTagClass =
    activeTabObj?.id === "codex"
      ? "bg-amber-100 text-amber-900"
      : activeTabObj?.id === "antigravity"
      ? "bg-sky-100 text-sky-900"
      : activeTabObj?.id === "muse"
      ? "bg-rose-100 text-rose-900"
      : "bg-stone-200 text-stone-800";

  function selectFamily(fam: PickerModelFamily) {
    // Keep same effort key if new family supports it; else use defaultVariantKey
    const currentKey = activeVariant?.key;
    const match =
      (currentKey && fam.variants.find((v) => v.key === currentKey)) ||
      fam.variants.find((v) => v.key === fam.defaultVariantKey) ||
      fam.variants[0];
    if (!match) return;
    onChange({
      modelId: match.modelId,
      reasoningEffort: match.reasoningEffort,
    });
  }

  function selectVariantAtIndex(fam: PickerModelFamily, idx: number) {
    const v = fam.variants[idx];
    if (!v) return;
    onChange({
      modelId: v.modelId,
      reasoningEffort: v.reasoningEffort,
    });
  }

  // Footer quota text matching current viewed tab
  let footerTitle = "";
  let footerSub = "";
  if (currentTab?.id === "codex" && quota?.codex) {
    footerTitle = `Codex ${
      quota.codex.planType ? quota.codex.planType.toUpperCase() : "CLI"
    }`;
    footerSub = quota.codex.primary5h
      ? `5g còn ${quota.codex.primary5h.leftPercent}%${
          quota.codex.secondary7d
            ? ` · Tuần còn ${quota.codex.secondary7d.leftPercent}%`
            : ""
        }`
      : quota.codex.email || "Gói sẵn · 0đ API";
  } else if (currentTab?.id === "antigravity" && quota?.antigravity) {
    footerTitle = "Antigravity · Gemini";
    const gGem = quota.antigravity.groups.find((g) =>
      g.shortName.toLowerCase().includes("gemini")
    );
    const parts: string[] = [];
    if (gGem?.fiveHour) parts.push(`5g còn ${gGem.fiveHour.leftPercent}%`);
    if (gGem?.weekly) parts.push(`Tuần còn ${gGem.weekly.leftPercent}%`);
    footerSub = parts.join(" · ") || `${quota.antigravity.modelsCount} model sẵn sàng`;
  } else if (currentTab?.id === "muse" && quota?.muse) {
    footerTitle = "Meta Muse (muse.ai)";
    footerSub = quota.muse.profileLocked
      ? "Đóng cửa sổ Chrome Muse để chat · 0đ API"
      : `Hôm nay ${formatTokens(quota.muse.todayTotalTokens)} tok · Tháng ${formatTokens(quota.muse.monthTotalTokens)} tok`;
  } else {
    footerTitle = currentTab?.label || "Potato AI";
    footerSub = "Đổi bộ não bất kỳ lúc nào không mất ngữ cảnh";
  }

  // Family to display the reasoning slider for (active family if in current tab)
  const sliderFamily =
    activeFamily && currentTab?.families.some((f) => f.id === activeFamily.id)
      ? activeFamily
      : null;

  return (
    <div ref={rootRef} className="relative">
      {/* Compact Trigger Pill inside Chat Box */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E2DA] bg-[#FAF8F5] hover:bg-[#F3EFE9] px-2.5 py-1.5 text-xs transition cursor-pointer"
        title="Chọn bộ não, model và mức suy luận"
      >
        <span
          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${providerTagClass}`}
        >
          {providerTag}
        </span>
        <span className="font-semibold text-stone-900">
          {activeFamily?.name || "Chọn Model"}
        </span>
        {activeVariant && activeVariant.key !== "default" && (
          <span className="text-stone-500 font-medium">
            {activeVariant.label}
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 text-stone-400" />
      </button>

      {/* Rich Dark Popover (Antigravity + Javis OS Slider style) */}
      {open && (
        <div className="absolute bottom-full mb-2 left-0 w-[340px] z-50 rounded-2xl bg-[#181615] text-[#FAF8F5] border border-white/12 shadow-2xl overflow-hidden">
          {/* Top label & Provider Tabs */}
          <div className="px-3.5 pt-3 pb-2 border-b border-white/10 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-stone-400">
                Model
              </span>
              <span className="text-[10px] text-stone-500">
                Chọn model & kéo mức suy luận
              </span>
            </div>

            {tabs.length > 1 && (
              <div className="flex gap-1 bg-white/[0.06] p-1 rounded-xl">
                {tabs.map((t) => {
                  const isTabActive = t.id === currentTab?.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setViewTabId(t.id)}
                      className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                        isTabActive
                          ? "bg-white text-stone-950 shadow-xs"
                          : "text-stone-300 hover:text-white hover:bg-white/5"
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Model Families List */}
          <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
            {(currentTab?.families || []).map((fam) => {
              const isSelected = activeFamily?.id === fam.id;
              const shownVariant = isSelected
                ? activeVariant
                : fam.variants.find((v) => v.key === fam.defaultVariantKey) ||
                  fam.variants[0];

              return (
                <button
                  key={fam.id}
                  type="button"
                  onClick={() => selectFamily(fam)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left transition cursor-pointer ${
                    isSelected
                      ? "bg-white/12 text-white"
                      : "text-stone-200 hover:bg-white/[0.06]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-xs truncate ${
                        isSelected ? "font-semibold text-white" : "font-medium"
                      }`}
                    >
                      {fam.name}
                    </span>
                    {shownVariant && shownVariant.key !== "default" && (
                      <span className="text-xs text-stone-400 shrink-0">
                        {shownVariant.label}
                      </span>
                    )}
                    {fam.badge && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-white/10 text-stone-300 shrink-0">
                        {fam.badge}
                      </span>
                    )}
                  </div>

                  {isSelected ? (
                    <Check className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Javis-style Reasoning Effort Slider */}
          {sliderFamily && sliderFamily.variants.length > 1 && (
            <div className="px-4 py-3 border-t border-white/10 bg-white/[0.03] space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-stone-400 font-medium">
                  Mức suy luận
                </span>
                <span className="font-semibold text-amber-300">
                  {activeVariant?.label}
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={sliderFamily.variants.length - 1}
                step={1}
                value={Math.max(0, variantIndex)}
                onChange={(e) =>
                  selectVariantAtIndex(sliderFamily, Number(e.target.value))
                }
                className="w-full h-1.5 bg-white/15 rounded-lg appearance-none cursor-pointer accent-amber-500"
              />

              <div className="flex justify-between gap-1">
                {sliderFamily.variants.map((v, i) => {
                  const active = i === variantIndex;
                  return (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => selectVariantAtIndex(sliderFamily, i)}
                      className={`text-[10px] px-1.5 py-0.5 rounded transition cursor-pointer ${
                        active
                          ? "text-amber-300 font-semibold bg-amber-500/15"
                          : "text-stone-400 hover:text-stone-200"
                      }`}
                    >
                      {v.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bottom Plan & Live Quota Strip */}
          <div className="px-4 py-2.5 border-t border-white/10 bg-white/[0.02] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {footerTitle}
              </div>
              <div className="text-[10px] text-stone-400 truncate">
                {footerSub}
              </div>
            </div>
            <Gauge className="w-4 h-4 text-amber-400 shrink-0" />
          </div>
        </div>
      )}
    </div>
  );
}
