import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { getDb, getSetting, type UserRecord } from "./db";
import { getProjectById, MASTER_PROJECT_ID } from "./projects";
import { listCodexModels } from "./ai";
import { listAccessibleVaultFiles, VAULT_ROOT } from "./vault";

export const MAX_SAVED_AI_WALLPAPERS = 5; // Unlimited generations, auto-keep 5 latest per project/scope
const WALLPAPER_DIR = path.join(process.cwd(), "data", "wallpapers");
const CODEX_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";

export type AiWallpaperEngine = "chatgpt" | "gemini";
export type WallpaperDetailLevel = "minimal" | "balanced" | "rich" | "ultra";
export type WallpaperArtStyle = "photo" | "illustration" | "3d" | "painterly";

export interface AiWallpaperItem {
  id: string;
  user_id: string;
  project_id: string;
  file_name: string;
  url: string;
  model: string;
  prompt: string;
  created_at: string;
}

export function listAiWallpapers(
  userId: string,
  projectId: string
): AiWallpaperItem[] {
  const db = getDb();
  const scope = projectId || "global";
  return db
    .prepare(
      `SELECT id, user_id, project_id, file_name, url, model, prompt, created_at
       FROM ai_wallpapers
       WHERE user_id = ? AND project_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId, scope) as unknown as AiWallpaperItem[];
}

export function deleteAiWallpaper(userId: string, id: string): boolean {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, file_name FROM ai_wallpapers WHERE id = ? AND user_id = ?"
    )
    .get(id, userId) as { id: string; file_name: string } | undefined;
  if (!row) return false;

  db.prepare("DELETE FROM ai_wallpapers WHERE id = ? AND user_id = ?").run(
    id,
    userId
  );

  try {
    const full = path.join(WALLPAPER_DIR, row.file_name);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore
  }
  return true;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return {};
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    return JSON.parse(Buffer.from(b64 + pad, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    return {};
  }
}

export function readCodexOAuthForImages(): {
  ready: boolean;
  accessToken: string | null;
  accountId: string | null;
  email: string | null;
} {
  const codexHome = process.env.CODEX_HOME
    ? path.resolve(process.env.CODEX_HOME)
    : path.join(os.homedir(), ".codex");
  const authPath = path.join(codexHome, "auth.json");
  if (!fs.existsSync(authPath)) {
    return { ready: false, accessToken: null, accountId: null, email: null };
  }

  try {
    const raw = JSON.parse(fs.readFileSync(authPath, "utf8")) as {
      tokens?: {
        access_token?: string;
        id_token?: string;
        account_id?: string;
      };
    };
    const accessToken = raw.tokens?.access_token?.trim() || null;
    if (!accessToken) {
      return { ready: false, accessToken: null, accountId: null, email: null };
    }
    const claims = decodeJwtPayload(raw.tokens?.id_token || accessToken);
    const authClaim = (claims["https://api.openai.com/auth"] || {}) as Record<
      string,
      unknown
    >;
    const accountId =
      raw.tokens?.account_id ||
      (typeof authClaim.chatgpt_account_id === "string"
        ? authClaim.chatgpt_account_id
        : null);
    const email = typeof claims.email === "string" ? claims.email : null;
    return { ready: true, accessToken, accountId, email };
  } catch {
    return { ready: false, accessToken: null, accountId: null, email: null };
  }
}

const CORE_PROJECT_VISUAL_SCENES: Record<string, string> = {
  "00-ecosystem":
    "A serene, sunlit modern creative studio and executive command desk — warm natural oak wood, soft architectural daylight, indoor green plants, minimalist notebook, warm ceramic coffee cup, calm balanced panorama framed directly in the center.",
  "01-du-an-mau":
    "An inspiring sunlit architectural workspace and strategy studio — clean oak table, warm pendant lights, lush indoor greenery, soft morning golden-hour light streaming through wide windows, refined editorial atmosphere centered in frame.",
};

function cleanProjectTopicText(rawMd: string): string {
  return rawMd
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (t.startsWith("|")) return false; // drop markdown pricing tables
      if (t.startsWith(">")) return false; // drop scope/admin notices
      if (/phạm vi:|internal|public|sop|mã pin|hộ chiếu|hạch toán|doanh thu|xưng hô/i.test(t)) {
        return false;
      }
      return true;
    })
    .join(" ")
    .replace(/[#*_`\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

function buildWallpaperPromptFromBrain(params: {
  user: UserRecord;
  projectId: string;
  customHint?: string;
  styleMood?: "auto" | "light" | "dark" | "minimal" | "cinematic";
  detailLevel?: WallpaperDetailLevel;
  artStyle?: WallpaperArtStyle;
  attemptNumber: number;
}): { prompt: string; topicSummary: string } {
  const {
    user,
    projectId,
    customHint,
    styleMood = "auto",
    detailLevel = "balanced",
    artStyle = "photo",
    attemptNumber,
  } = params;
  const isGlobal = !projectId || projectId === "global";
  const proj = isGlobal
    ? getProjectById(MASTER_PROJECT_ID)
    : getProjectById(projectId);

  const projectTitle = isGlobal
    ? "Doanh nghiệp Ecosystem Hub (Stay, Mobility, Café, Coworking, Community)"
    : proj?.name || projectId;
  const projectTagline = proj?.tagline || "";

  const targetSection = isGlobal ? MASTER_PROJECT_ID : projectId;
  // Prefer public/ overview .md files over dry internal SOPs!
  const allSecFiles = listAccessibleVaultFiles(user).filter(
    (f) => f.section === targetSection
  );
  const prioritized = [
    ...allSecFiles.filter((f) => f.visibility === "public"),
    ...allSecFiles.filter((f) => f.visibility !== "public"),
  ].slice(0, 2);

  const cleanNotes = prioritized
    .map((f) => {
      try {
        const text = fs.readFileSync(path.join(VAULT_ROOT, f.relPath), "utf8");
        return cleanProjectTopicText(text);
      } catch {
        return "";
      }
    })
    .filter(Boolean)
    .join(" — ")
    .slice(0, 420);

  const curatedScene = CORE_PROJECT_VISUAL_SCENES[targetSection];

  const moodInstructions: Record<string, string> = {
    auto: "rich editorial architectural photography, warm natural sunlight, inviting modern tropical hospitality palette, crisp details with gentle atmospheric depth",
    light:
      "bright sunlit daytime editorial photography, airy warm daylight, soft cream and natural wood tones, uplifting clean atmosphere",
    dark:
      "cozy evening architectural photography, warm amber interior lamps glowing against deep twilight indigo/charcoal shadows, rich inviting night ambiance (NOT an empty black wall!)",
    minimal:
      "refined minimalist Scandinavian-tropical editorial photography, serene balanced composition, soft natural textures, calm warm lighting",
    cinematic:
      "cinematic golden-hour wide-angle photography, dramatic warm sunset rays, lush depth of field, magazine-cover travel aesthetic",
  };

  const variationAngles = [
    "Wide eye-level hero shot centered directly on the signature focal scene.",
    "Slightly elevated three-quarter editorial perspective with warm natural light illuminating the centered subject.",
    "Intimate lifestyle architectural framing with rich textures, greenery, and balanced symmetry right in the middle.",
  ];

  const topicSummary = `${projectTitle}${projectTagline ? ` (${projectTagline})` : ""}`;
  const hintLine = customHint?.trim()
    ? `USER'S SPECIFIC REQUEST (PRIORITIZE THIS): ${customHint.trim()}`
    : "";

  const sceneBlock = curatedScene
    ? `CORE VISUAL SCENE TO DEPICT: ${curatedScene}`
    : `CORE VISUAL SUBJECT TO DEPICT: Visually illustrate the real-world essence, objects, environment, and atmosphere of "${topicSummary}".${
        cleanNotes ? ` Key themes from project overview: ${cleanNotes}` : ""
      }`;

  const detailInstructions: Record<WallpaperDetailLevel, string> = {
    minimal:
      "VERY LOW DETAIL & CLEAN: Only 1-2 simple iconic elements centered, smooth soft gradients, generous clean surfaces, gentle bokeh blur, ultra calm & distraction-free so overlaid text is super easy to read.",
    balanced:
      "BALANCED DETAIL: Clean, curated focal scene with a few signature objects representing the topic, harmonious breathing room, tasteful textures without visual clutter.",
    rich:
      "HIGH / RICH DETAIL: Lush, lively, magazine-grade scene with rich architectural & lifestyle details, layered foreground/midground/background depth, nuanced textures and atmospheric lighting.",
    ultra:
      "ULTRA-INTRICATE MASTERPIECE DETAIL: Hyper-detailed, ultra-crisp micro-textures, complex atmospheric lighting, intricate craftsmanship, dramatic layered depth and photorealistic precision across every element.",
  };

  const artStyleInstructions: Record<WallpaperArtStyle, string> = {
    photo: "Authentic high-end architectural / lifestyle photography shot on full-frame camera.",
    illustration: "Refined modern editorial vector & flat-gouache illustration with clean shapes and tasteful palette.",
    "3d": "Polished soft isometric/editorial 3D render with tactile clay/wood/glass materials and warm studio global illumination.",
    painterly: "Atmospheric fine-art watercolor & soft oil-pastel painting with expressive brushstrokes and serene color harmony.",
  };

  const prompt = [
    `Generate a stunning, unmistakably on-topic 16:9 workspace wallpaper for: ${topicSummary}.`,
    sceneBlock,
    hintLine,
    `MEDIUM / ART STYLE: ${artStyleInstructions[artStyle] || artStyleInstructions.photo}`,
    `LIGHTING & MOOD: ${moodInstructions[styleMood] || moodInstructions.auto}.`,
    `DETAIL LEVEL: ${detailInstructions[detailLevel] || detailInstructions.balanced}`,
    `CAMERA & FRAMING: ${variationAngles[(attemptNumber - 1) % variationAngles.length]}`,
    `CRITICAL COMPOSITION RULES:`,
    `1. PLACE THE MAIN HERO SUBJECT DEAD CENTER (middle 40%-60% of the frame) with balanced scenery extending naturally to both left and right edges. NEVER push the subject to one corner and NEVER leave a giant empty wall or blank void in the middle — this image must look centered and immediately recognizable both full-width AND when cropped to a narrow 1/2 or 1/3 vertical split-screen pane!`,
    `2. ABSOLUTELY NO text, NO words, NO numbers, NO signage, NO watermarks, NO UI elements, NO logos.`,
  ]
    .filter(Boolean)
    .join("\n");

  return { prompt, topicSummary };
}

function extractImageB64FromObject(
  value: unknown,
  includePartial = true
): string | null {
  let found: string | null = null;
  if (value && typeof value === "object") {
    if (Array.isArray(value)) {
      for (const item of value) {
        const sub = extractImageB64FromObject(item, includePartial);
        if (sub) found = sub;
      }
      return found;
    }
    const obj = value as Record<string, unknown>;
    if (obj.type === "image_generation_call" && typeof obj.result === "string" && obj.result) {
      found = obj.result;
    }
    if (
      includePartial &&
      typeof obj.partial_image_b64 === "string" &&
      obj.partial_image_b64
    ) {
      found = obj.partial_image_b64;
    }
    for (const v of Object.values(obj)) {
      const sub = extractImageB64FromObject(v, includePartial);
      if (sub) found = sub;
    }
  }
  return found;
}

function isModelRejectedForImages(status: number, errText: string): boolean {
  const low = errText.toLowerCase();
  if (![0, 400, 403, 404].includes(status)) return false;
  if (low.includes("image_generation") && low.includes("tool") && low.includes("not found")) {
    return true;
  }
  return (
    low.includes("model") &&
    [
      "not supported",
      "unsupported",
      "does not exist",
      "not found",
      "not available",
      "no access",
      "invalid model",
    ].some((k) => low.includes(k))
  );
}

// Remember the last ChatGPT host model that successfully generated an image
let lastWorkingChatGptHostModel = "";

async function callChatGptCodexImage(
  prompt: string,
  quality: "low" | "medium" | "high" = "medium",
  customInstructions?: string,
  preferredHostModel?: string
): Promise<{
  bytes: Buffer;
  mimeType: string;
  modelUsed: string;
}> {
  const auth = readCodexOAuthForImages();
  if (!auth.ready || !auth.accessToken) {
    throw new Error(
      "Chưa thấy tài khoản ChatGPT / Codex đang đăng nhập trên máy (~/.codex/auth.json). Hãy đăng nhập Codex trước rồi thử lại nhé!"
    );
  }

  // Pick host models: ALWAYS prioritize the exact model the user selected in chat first!
  const catalogSlugs = listCodexModels().map((m) => m.slug);
  const candidates: string[] = [];
  const pushUnique = (m: string) => {
    if (m && !candidates.includes(m)) candidates.push(m);
  };

  if (preferredHostModel && preferredHostModel !== "default") {
    pushUnique(preferredHostModel.trim());
  }
  if (lastWorkingChatGptHostModel) pushUnique(lastWorkingChatGptHostModel);
  for (const s of catalogSlugs) {
    if (!s.includes("-codex")) pushUnique(s);
  }
  for (const s of catalogSlugs) pushUnique(s);
  for (const fb of ["gpt-5.5", "gpt-5.4", "gpt-5.2", "gpt-5"]) pushUnique(fb);

  const tryList = candidates.slice(0, 5);
  let lastErr = "";

  for (const hostModel of tryList) {
    const payload = {
      model: hostModel,
      store: false,
      instructions:
        customInstructions ||
        "You are an expert visual art director. Always fulfill image generation requests using the image_generation tool. Translate the project's theme into an unmistakable, vivid, DEAD-CENTERED composition with rich scenery filling the frame (never an empty wall or off-center void), and zero text or logos.",
      input: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: prompt }],
        },
      ],
      tools: [
        {
          type: "image_generation",
          model: "gpt-image-2",
          size: "1536x1024",
          quality,
          output_format: "png",
          background: "opaque",
          partial_images: 1,
        },
      ],
      tool_choice: {
        type: "allowed_tools",
        mode: "required",
        tools: [{ type: "image_generation" }],
      },
      stream: true,
    };

    const res = await fetch(CODEX_RESPONSES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        "chatgpt-account-id": auth.accountId || "",
        "OpenAI-Beta": "responses=experimental",
        originator: "codex_cli_rs",
        session_id: crypto.randomUUID(),
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "User-Agent": "potato-os/0.2 (codex)",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(180_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      lastErr = `HTTP ${res.status}: ${errText.slice(0, 260)}`;
      if (isModelRejectedForImages(res.status, errText)) {
        continue;
      }
      if (res.status === 429) {
        throw new Error(
          "Tài khoản ChatGPT / Codex hiện đang chạm hạn mức tạm thời (429). Anh chờ hạn mức 5 giờ reset hoặc chuyển sang tài khoản Codex khác nhé!"
        );
      }
      throw new Error(`ChatGPT trả về lỗi (${lastErr})`);
    }

    // Parse SSE stream and capture final image_generation_call.result (preferring final over partial)
    const sseText = await res.text();
    let finalB64: string | null = null;
    let partialB64: string | null = null;
    let streamError = "";

    for (const rawLine of sseText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr || jsonStr === "[DONE]") continue;
      try {
        const evt = JSON.parse(jsonStr) as Record<string, unknown>;
        if (evt.type === "error" || evt.type === "response.failed") {
          const eObj = (evt.error ||
            (evt.response as Record<string, unknown> | undefined)?.error) as
            | { message?: string }
            | undefined;
          if (eObj?.message) streamError = eObj.message;
        }
        const strictFinal = extractImageB64FromObject(evt, false);
        if (strictFinal) finalB64 = strictFinal;
        const anyImg = extractImageB64FromObject(evt, true);
        if (anyImg) partialB64 = anyImg;
      } catch {
        // ignore non-json SSE lines
      }
    }

    const bestB64 = finalB64 || partialB64;
    if (bestB64) {
      lastWorkingChatGptHostModel = hostModel;
      return {
        bytes: Buffer.from(bestB64, "base64"),
        mimeType: "image/png",
        modelUsed: `chatgpt:gpt-image-2 (${hostModel})`,
      };
    }

    if (streamError) {
      lastErr = streamError;
      if (isModelRejectedForImages(0, streamError)) continue;
      throw new Error(`ChatGPT lỗi tạo ảnh: ${streamError.slice(0, 240)}`);
    }
    lastErr = "ChatGPT không trả dữ liệu ảnh trong luồng SSE.";
  }

  throw new Error(
    `ChatGPT chưa tạo được ảnh (${lastErr.slice(0, 220)}).`
  );
}

async function callNanoBananaOnce(params: {
  apiKey: string;
  model: string;
  prompt: string;
}): Promise<{ bytes: Buffer; mimeType: string; modelUsed: string }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ text: params.prompt }],
        },
      ],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"],
        imageConfig: {
          aspectRatio: "16:9",
          imageSize: "2K",
        },
      },
    }),
    signal: AbortSignal.timeout(95_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
          inline_data?: { mime_type?: string; data?: string };
        }>;
      };
    }>;
  };

  for (const cand of data.candidates || []) {
    for (const part of cand.content?.parts || []) {
      const inline = part.inlineData || part.inline_data;
      if (inline?.data) {
        const mimeType =
          ("mimeType" in inline && inline.mimeType) ||
          ("mime_type" in inline && inline.mime_type) ||
          "image/png";
        return {
          bytes: Buffer.from(inline.data, "base64"),
          mimeType,
          modelUsed: params.model,
        };
      }
    }
  }

  throw new Error("Model trả về thành công nhưng không kèm dữ liệu ảnh.");
}

async function callGoogleNanoBananaImage(prompt: string): Promise<{
  bytes: Buffer;
  mimeType: string;
  modelUsed: string;
}> {
  const apiKey = getSetting("gemini_api_key").trim();
  if (!apiKey) {
    throw new Error(
      "Chưa có Google Gemini API Key. Anh vào Cài đặt dán key hoặc chuyển nguồn tạo ảnh sang ChatGPT (0đ) nhé!"
    );
  }

  const primaryModel =
    getSetting("nano_banana_model").trim() || "gemini-nano-banana-3";
  const fallbackModels = Array.from(
    new Set([
      primaryModel,
      "gemini-nano-banana-3",
      "gemini-nano-banana-2.1",
      "gemini-2.5-flash-image",
    ])
  );

  let lastErr = "";
  for (const model of fallbackModels) {
    try {
      return await callNanoBananaOnce({ apiKey, model, prompt });
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      if (
        lastErr.includes("API_KEY_INVALID") ||
        lastErr.includes("HTTP 401") ||
        lastErr.includes("HTTP 429")
      ) {
        break;
      }
    }
  }

  if (lastErr.includes("HTTP 429")) {
    throw new Error(
      "Google AI Studio đang ở gói Miễn phí (hạn mức tạo ảnh = 0). Anh hãy chọn nguồn ChatGPT (0đ) ngay bên trên hoặc bật Set up billing trên Google AI Studio nhé!"
    );
  }

  throw new Error(
    `Google Nano Banana chưa tạo được ảnh (${lastErr.slice(0, 220)}).`
  );
}

export async function generateAiWallpaperForProject(params: {
  user: UserRecord;
  projectId: string;
  engine?: AiWallpaperEngine;
  customHint?: string;
  styleMood?: "auto" | "light" | "dark" | "minimal" | "cinematic";
  detailLevel?: WallpaperDetailLevel;
  artStyle?: WallpaperArtStyle;
}): Promise<{ wallpaper: AiWallpaperItem; allWallpapers: AiWallpaperItem[] }> {
  const scope = (params.projectId || "global").trim();
  const existing = listAiWallpapers(params.user.id, scope);
  const detailLevel: WallpaperDetailLevel =
    params.detailLevel &&
    ["minimal", "balanced", "rich", "ultra"].includes(params.detailLevel)
      ? params.detailLevel
      : "balanced";
  const artStyle: WallpaperArtStyle =
    params.artStyle &&
    ["photo", "illustration", "3d", "painterly"].includes(params.artStyle)
      ? params.artStyle
      : "photo";

  const { prompt } = buildWallpaperPromptFromBrain({
    user: params.user,
    projectId: scope,
    customHint: params.customHint,
    styleMood: params.styleMood,
    detailLevel,
    artStyle,
    attemptNumber: existing.length + 1,
  });

  const engine: AiWallpaperEngine =
    params.engine === "gemini" ? "gemini" : "chatgpt";

  const gptQuality: "low" | "medium" | "high" =
    detailLevel === "ultra" ? "high" : "medium";

  const generated =
    engine === "chatgpt"
      ? await callChatGptCodexImage(prompt, gptQuality)
      : await callGoogleNanoBananaImage(prompt);

  const ext = generated.mimeType.includes("jpeg")
    ? ".jpg"
    : generated.mimeType.includes("webp")
    ? ".webp"
    : ".png";

  fs.mkdirSync(WALLPAPER_DIR, { recursive: true });
  const safeScope = scope.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 30) || "global";
  const fileName = `ai-${safeScope}-${Date.now()}-${crypto
    .randomBytes(3)
    .toString("hex")}${ext}`;
  fs.writeFileSync(path.join(WALLPAPER_DIR, fileName), generated.bytes);

  const id = `aiwp-${crypto.randomBytes(5).toString("hex")}`;
  const url = `/api/theme/wallpaper/${fileName}`;
  const now = new Date().toISOString();

  const db = getDb();
  db.prepare(
    `INSERT INTO ai_wallpapers (id, user_id, project_id, file_name, url, model, prompt, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.user.id,
    scope,
    fileName,
    url,
    generated.modelUsed,
    prompt,
    now
  );

  // Auto-prune older images beyond the 5 most recent for this project/scope
  const allAfterInsert = listAiWallpapers(params.user.id, scope);
  if (allAfterInsert.length > MAX_SAVED_AI_WALLPAPERS) {
    const toRemove = allAfterInsert.slice(MAX_SAVED_AI_WALLPAPERS);
    for (const old of toRemove) {
      deleteAiWallpaper(params.user.id, old.id);
    }
  }

  const allWallpapers = listAiWallpapers(params.user.id, scope);
  const wallpaper = allWallpapers.find((w) => w.id === id) || allWallpapers[0];
  return { wallpaper, allWallpapers };
}

export function hasChatGptCodexAuth(): boolean {
  return Boolean(readCodexOAuthForImages().ready);
}

export async function generateChatImageViaCodex(
  userRequest: string,
  options?: {
    preferredModel?: string;
    reasoningEffort?: string;
  }
): Promise<{
  url: string;
  fileName: string;
  modelUsed: string;
  quality: "low" | "medium" | "high";
}> {
  if (!hasChatGptCodexAuth()) {
    throw new Error(
      "Chưa đăng nhập tài khoản ChatGPT/Codex trên máy (~/.codex/auth.json) để tạo ảnh 0đ."
    );
  }

  const eff = (options?.reasoningEffort || "").toLowerCase();
  const quality: "low" | "medium" | "high" =
    eff === "high" || eff === "xhigh"
      ? "high"
      : eff === "low" || eff === "minimal"
      ? "low"
      : "medium";

  const prompt = `Create a high-quality, photorealistic, well-composed image matching the user's exact request:
"${userRequest.trim()}"

Guidelines:
- Follow every detail requested by the user accurately (subject, setting, Vietnam/local atmosphere if mentioned, natural lighting).
- Crisp focus, rich authentic textures, cinematic natural photography unless the user explicitly asked for illustration/logo/poster style.
- No watermarks, no random garbled text (only include text if explicitly requested).`;

  const generated = await callChatGptCodexImage(
    prompt,
    quality,
    "You are an expert photographer and visual designer. Always call the image_generation tool immediately to generate the exact image the user asked for. Match every detail of the subject, setting, Vietnam/local landmarks if requested, and natural lighting.",
    options?.preferredModel
  );
  fs.mkdirSync(WALLPAPER_DIR, { recursive: true });
  const ext = generated.mimeType.includes("jpeg")
    ? ".jpg"
    : generated.mimeType.includes("webp")
    ? ".webp"
    : ".png";
  const fileName = `chat-img-${Date.now()}-${crypto.randomBytes(3).toString("hex")}${ext}`;
  const fullPath = path.join(WALLPAPER_DIR, fileName);
  fs.writeFileSync(fullPath, generated.bytes);

  return {
    url: `/api/theme/wallpaper/${fileName}`,
    fileName,
    modelUsed: generated.modelUsed,
    quality,
  };
}
