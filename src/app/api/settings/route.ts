import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSetting, setSetting } from "@/lib/db";
import {
  checkMuseShimHealth,
  detectLocalClis,
  groupAgyModelsToFamilies,
  listAgyModels,
  listCodexModels,
  type PickerModelFamily,
  type PickerProviderTab,
} from "@/lib/ai";
import { DEFAULT_BRAND_VOICE, DEFAULT_MODELS, BU_MAP } from "@/lib/constants";
import { listMuseAccounts } from "@/lib/muse";

function maskSecret(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (s.length <= 10) return "••••••••";
  return `${s.slice(0, 6)}••••••${s.slice(-4)}`;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const cliStatus = detectLocalClis();
  const isAdmin = user.role === "admin";

  const keys = {
    gemini: getSetting("gemini_api_key").trim(),
    openrouter: getSetting("openrouter_api_key").trim(),
    openai: getSetting("openai_api_key").trim(),
    anthropic: getSetting("anthropic_api_key").trim(),
    deepseek: getSetting("deepseek_api_key").trim(),
    custom: getSetting("custom_api_key").trim(),
  };

  const codexReady =
    cliStatus.codexInstalled && getSetting("codex_cli_enabled") === "true";
  const agyReady =
    cliStatus.agyInstalled && getSetting("antigravity_cli_enabled") === "true";
  const claudeReady =
    cliStatus.claudeInstalled && getSetting("claude_cli_enabled") === "true";
  const museShimUrl =
    getSetting("muse_shim_url").trim() || "http://127.0.0.1:8787";
  const museHealth = await checkMuseShimHealth(museShimUrl);
  const museAvailable = cliStatus.museInstalled || museHealth.running;
  const museReady = museAvailable && getSetting("muse_enabled") === "true";

  const agyModels = cliStatus.agyInstalled ? listAgyModels() : [];
  const codexModels = cliStatus.codexInstalled ? listCodexModels() : [];
  const ollamaEnabled = getSetting("ollama_enabled") === "true";

  const hasAnyLiveProvider =
    codexReady ||
    agyReady ||
    claudeReady ||
    museReady ||
    ollamaEnabled ||
    Boolean(keys.gemini) ||
    Boolean(keys.openrouter) ||
    Boolean(keys.openai) ||
    Boolean(keys.anthropic) ||
    Boolean(keys.deepseek) ||
    Boolean(getSetting("custom_base_url").trim());

  let enabledModels: string[] = DEFAULT_MODELS.map((m) => m.id);
  try {
    const parsed = JSON.parse(getSetting("enabled_models"));
    if (Array.isArray(parsed) && parsed.length > 0) enabledModels = parsed;
  } catch {
    // fallback default
  }

  const isProviderReady = (provider: string): boolean => {
    switch (provider) {
      case "codex-cli":
        return codexReady;
      case "antigravity-cli":
        return agyReady;
      case "claude-cli":
        return claudeReady;
      case "muse":
        return museReady;
      case "gemini":
        return Boolean(keys.gemini);
      case "openrouter":
        return Boolean(keys.openrouter);
      case "openai":
        return Boolean(keys.openai);
      case "anthropic":
        return Boolean(keys.anthropic);
      case "deepseek":
        return Boolean(keys.deepseek);
      case "ollama":
        return ollamaEnabled;
      case "custom":
        return Boolean(
          getSetting("custom_base_url").trim() &&
            getSetting("custom_model").trim()
        );
      default:
        return false;
    }
  };

  const readyModels = DEFAULT_MODELS.filter(
    (m) => enabledModels.includes(m.id) && isProviderReady(m.provider)
  ).map((m) => ({
    id: m.id,
    label: m.label,
    group: m.group,
    provider: m.provider,
  }));

  if (agyReady) {
    for (const item of agyModels) {
      readyModels.push({
        id: `antigravity-cli:${item.slug}`,
        label: `Antigravity · ${item.label}`,
        group: "subscription",
        provider: "antigravity-cli",
      });
    }
  }

  // Build structured grouped picker tabs (like Antigravity & Javis OS)
  const pickerTabs: PickerProviderTab[] = [];

  if (codexReady) {
    const codexFamilies: PickerModelFamily[] =
      codexModels.length > 0
        ? codexModels.map((cm, idx) => ({
            id: `codex-${cm.slug}`,
            provider: "codex-cli",
            name: cm.displayName,
            badge: idx === 0 ? "New" : undefined,
            defaultVariantKey: cm.defaultEffort,
            variants: cm.efforts.map((eff) => ({
              key: eff,
              label:
                eff === "xhigh"
                  ? "XHigh"
                  : eff.charAt(0).toUpperCase() + eff.slice(1),
              modelId: `codex-cli:${cm.slug}`,
              reasoningEffort: eff,
            })),
          }))
        : [
            {
              id: "codex-default",
              provider: "codex-cli",
              name: "ChatGPT / Codex",
              defaultVariantKey: "medium",
              variants: ["low", "medium", "high", "xhigh"].map((eff) => ({
                key: eff,
                label:
                  eff === "xhigh"
                    ? "XHigh"
                    : eff.charAt(0).toUpperCase() + eff.slice(1),
                modelId: "codex-cli:default",
                reasoningEffort: eff,
              })),
            },
          ];

    pickerTabs.push({
      id: "codex",
      label: "Codex",
      families: codexFamilies,
    });
  }

  if (agyReady) {
    const agyFamilies =
      agyModels.length > 0
        ? groupAgyModelsToFamilies(agyModels)
        : [
            {
              id: "agy-default",
              provider: "antigravity-cli" as const,
              name: "Antigravity Default",
              defaultVariantKey: "default",
              variants: [
                {
                  key: "default",
                  label: "Default",
                  modelId: "antigravity-cli:default",
                },
              ],
            },
          ];

    pickerTabs.push({
      id: "antigravity",
      label: "Antigravity",
      families: agyFamilies,
    });
  }

  if (claudeReady) {
    pickerTabs.push({
      id: "claude",
      label: "Claude",
      families: [
        {
          id: "claude-default",
          provider: "claude-cli",
          name: "Claude Code (Gói sẵn)",
          defaultVariantKey: "default",
          variants: [
            {
              key: "default",
              label: "Default",
              modelId: "claude-cli:default",
            },
          ],
        },
      ],
    });
  }

  if (museReady) {
    const museAccounts = listMuseAccounts().filter((a) => a.enabled);
    const museFamilies: PickerModelFamily[] = [];

    if (museAccounts.length >= 2) {
      museFamilies.push({
        id: "muse-auto-pool",
        provider: "muse",
        name: `Muse Auto-Pool (${museAccounts.length} con)`,
        badge: "Auto",
        defaultVariantKey: "standard",
        variants: [
          {
            key: "standard",
            label: "Spark 1.3",
            modelId: "muse:auto:muse-spark-1.3",
          },
          {
            key: "contributor",
            label: "Contributor",
            modelId: "muse:auto:muse-spark-1.3-contributor",
          },
        ],
      });
    }

    for (const acc of museAccounts) {
      const buBadge =
        acc.assignedBu && BU_MAP[acc.assignedBu]
          ? BU_MAP[acc.assignedBu].code
          : `:${acc.port}`;
      museFamilies.push({
        id: `muse-acc-${acc.id}`,
        provider: "muse",
        name: acc.name,
        badge: buBadge,
        defaultVariantKey: "standard",
        variants: [
          {
            key: "standard",
            label: "Spark 1.3",
            modelId: `muse:${acc.id}:muse-spark-1.3`,
          },
          {
            key: "contributor",
            label: "Contributor",
            modelId: `muse:${acc.id}:muse-spark-1.3-contributor`,
          },
        ],
      });
    }

    if (museFamilies.length > 0) {
      pickerTabs.push({
        id: "muse",
        label:
          museAccounts.length > 1
            ? `Muse (${museAccounts.length})`
            : "Muse AI",
        families: museFamilies,
      });
    }
  }

  const apiFamilies: PickerModelFamily[] = DEFAULT_MODELS.filter(
    (m) =>
      m.group !== "subscription" &&
      enabledModels.includes(m.id) &&
      isProviderReady(m.provider)
  ).map((m) => ({
    id: `api-${m.id}`,
    provider: m.provider,
    name: m.label,
    badge: m.badge,
    defaultVariantKey: "default",
    variants: [{ key: "default", label: m.badge, modelId: m.id }],
  }));

  if (apiFamilies.length > 0) {
    pickerTabs.push({
      id: "api",
      label: "API / Local",
      families: apiFamilies,
    });
  }

  const firstPickerModelId =
    pickerTabs[0]?.families[0]?.variants.find(
      (v) => v.key === pickerTabs[0].families[0].defaultVariantKey
    )?.modelId ||
    readyModels[0]?.id ||
    DEFAULT_MODELS[0].id;

  const rawDefault = getSetting("default_model") || firstPickerModelId;
  const allValidPickerIds = new Set(
    pickerTabs.flatMap((t) =>
      t.families.flatMap((f) => f.variants.map((v) => v.modelId))
    )
  );
  const effectiveDefaultModel = allValidPickerIds.has(rawDefault)
    ? rawDefault
    : firstPickerModelId;

  return NextResponse.json({
    hasAnyLiveProvider,
    activeLabel: codexReady
      ? "Codex CLI (Gói sẵn · 0đ)"
      : agyReady
      ? "Antigravity CLI (Gói sẵn · 0đ)"
      : claudeReady
      ? "Claude CLI (Gói sẵn · 0đ)"
      : keys.gemini
      ? "Gemini API Ready"
      : keys.openrouter
      ? "OpenRouter Ready"
      : "Vault Offline",
    cliStatus,
    agyModels,
    readyModels,
    pickerTabs,
    providers: {
      codexCliEnabled: getSetting("codex_cli_enabled") === "true",
      codexCliModel: getSetting("codex_cli_model"),
      antigravityCliEnabled: getSetting("antigravity_cli_enabled") === "true",
      antigravityCliModel: getSetting("antigravity_cli_model"),
      claudeCliEnabled: getSetting("claude_cli_enabled") === "true",
      claudeCliModel: getSetting("claude_cli_model"),
      museEnabled: getSetting("muse_enabled") === "true",
      museShimUrl,
      museDir: getSetting("muse_dir") || cliStatus.museDir || "",
      museRunning: museHealth.running,
      ollamaEnabled,
      hasGeminiKey: Boolean(keys.gemini),
      maskedGeminiKey: isAdmin ? maskSecret(keys.gemini) : "",
      nanoBananaModel: getSetting("nano_banana_model") || "gemini-nano-banana-3",
      hasOpenrouterKey: Boolean(keys.openrouter),
      maskedOpenrouterKey: isAdmin ? maskSecret(keys.openrouter) : "",
      hasOpenaiKey: Boolean(keys.openai),
      maskedOpenaiKey: isAdmin ? maskSecret(keys.openai) : "",
      hasAnthropicKey: Boolean(keys.anthropic),
      maskedAnthropicKey: isAdmin ? maskSecret(keys.anthropic) : "",
      hasDeepseekKey: Boolean(keys.deepseek),
      maskedDeepseekKey: isAdmin ? maskSecret(keys.deepseek) : "",
      ollamaBaseUrl: getSetting("ollama_base_url") || "http://127.0.0.1:11434",
      ollamaModel: getSetting("ollama_model") || "qwen2.5:7b",
      customBaseUrl: getSetting("custom_base_url"),
      customModel: getSetting("custom_model"),
      hasCustomKey: Boolean(keys.custom),
      maskedCustomKey: isAdmin ? maskSecret(keys.custom) : "",
    },
    defaultModel: effectiveDefaultModel,
    enabledModels,
    brandVoice: getSetting("brand_voice") || DEFAULT_BRAND_VOICE,
  });
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Admin mới được chỉnh cài đặt hệ thống." },
      { status: 403 }
    );
  }

  const body = (await req.json()) as {
    codexCliEnabled?: boolean;
    codexCliModel?: string;
    antigravityCliEnabled?: boolean;
    antigravityCliModel?: string;
    claudeCliEnabled?: boolean;
    claudeCliModel?: string;
    museEnabled?: boolean;
    museShimUrl?: string;
    museDir?: string;
    ollamaEnabled?: boolean;
    geminiApiKey?: string;
    nanoBananaModel?: string;
    openrouterApiKey?: string;
    openaiApiKey?: string;
    anthropicApiKey?: string;
    deepseekApiKey?: string;
    ollamaBaseUrl?: string;
    ollamaModel?: string;
    customBaseUrl?: string;
    customApiKey?: string;
    customModel?: string;
    defaultModel?: string;
    enabledModels?: string[];
    brandVoice?: string;
  };

  if (typeof body.codexCliEnabled === "boolean") {
    setSetting("codex_cli_enabled", body.codexCliEnabled ? "true" : "false");
  }
  if (typeof body.codexCliModel === "string") {
    setSetting("codex_cli_model", body.codexCliModel.trim());
  }
  if (typeof body.antigravityCliEnabled === "boolean") {
    setSetting(
      "antigravity_cli_enabled",
      body.antigravityCliEnabled ? "true" : "false"
    );
  }
  if (typeof body.antigravityCliModel === "string") {
    setSetting("antigravity_cli_model", body.antigravityCliModel.trim());
  }
  if (typeof body.claudeCliEnabled === "boolean") {
    setSetting("claude_cli_enabled", body.claudeCliEnabled ? "true" : "false");
  }
  if (typeof body.claudeCliModel === "string") {
    setSetting("claude_cli_model", body.claudeCliModel.trim());
  }
  if (typeof body.museEnabled === "boolean") {
    setSetting("muse_enabled", body.museEnabled ? "true" : "false");
  }
  if (typeof body.museShimUrl === "string") {
    setSetting("muse_shim_url", body.museShimUrl.trim());
  }
  if (typeof body.museDir === "string") {
    setSetting("muse_dir", body.museDir.trim());
  }

  const secretFields: [keyof typeof body, string][] = [
    ["geminiApiKey", "gemini_api_key"],
    ["openrouterApiKey", "openrouter_api_key"],
    ["openaiApiKey", "openai_api_key"],
    ["anthropicApiKey", "anthropic_api_key"],
    ["deepseekApiKey", "deepseek_api_key"],
    ["customApiKey", "custom_api_key"],
  ];

  for (const [field, settingKey] of secretFields) {
    const val = body[field];
    if (typeof val === "string" && val.trim()) {
      setSetting(settingKey, val.trim());
    }
  }

  if (typeof body.nanoBananaModel === "string" && body.nanoBananaModel.trim()) {
    setSetting("nano_banana_model", body.nanoBananaModel.trim());
  }
  if (typeof body.ollamaEnabled === "boolean") {
    setSetting("ollama_enabled", body.ollamaEnabled ? "true" : "false");
  }
  if (typeof body.ollamaBaseUrl === "string") {
    setSetting("ollama_base_url", body.ollamaBaseUrl.trim());
  }
  if (typeof body.ollamaModel === "string") {
    setSetting("ollama_model", body.ollamaModel.trim());
  }
  if (typeof body.customBaseUrl === "string") {
    setSetting("custom_base_url", body.customBaseUrl.trim());
  }
  if (typeof body.customModel === "string") {
    setSetting("custom_model", body.customModel.trim());
  }
  if (typeof body.defaultModel === "string" && body.defaultModel.trim()) {
    setSetting("default_model", body.defaultModel.trim());
  }
  if (Array.isArray(body.enabledModels) && body.enabledModels.length > 0) {
    setSetting("enabled_models", JSON.stringify(body.enabledModels));
  }
  if (typeof body.brandVoice === "string") {
    setSetting("brand_voice", body.brandVoice);
  }

  return NextResponse.json({ ok: true });
}
