export type Role = "admin" | "manager" | "staff";

export interface BusinessUnit {
  id: string;
  code: string;
  name: string;
  shortName: string;
  tagline: string;
  accent: string;
}

export const BUSINESS_UNITS: BusinessUnit[] = [
  {
    id: "00-ecosystem",
    code: "TỔNG",
    name: "Não Tổng (Hệ sinh thái chung)",
    shortName: "Não Tổng",
    tagline: "Quy tắc Founder, MEMORY.md & tổng hợp chéo toàn bộ dự án",
    accent: "#B45309",
  },
  {
    id: "01-du-an-mau",
    code: "MẪU",
    name: "Dự án Mẫu (Demo)",
    shortName: "Dự án Mẫu",
    tagline: "Dự án khởi đầu minh họa cách lưu tài liệu .md, bảng giá & SOP (có thể sửa hoặc xóa)",
    accent: "#0F766E",
  },
];

export const BU_MAP = Object.fromEntries(BUSINESS_UNITS.map((b) => [b.id, b]));

export interface AssistantDef {
  id: string;
  name: string;
  roleLabel: string;
  focusBu: string | null; // null = cross-ecosystem
  description: string;
  systemFocus: string;
  starterPrompts: string[];
}

export const ASSISTANTS: AssistantDef[] = [
  {
    id: "ecosystem",
    name: "Não Tổng",
    roleLabel: "Quy tắc Founder & Tổng hợp toàn bộ dự án",
    focusBu: null,
    description:
      "Nắm quy tắc chung (MEMORY.md) và tổng hợp, đối chiếu thông tin chéo giữa tất cả các dự án bạn tạo trên Potato OS.",
    systemFocus:
      "Bạn là Não Tổng của Potato OS. Luôn tuân thủ quy tắc Founder (MEMORY.md) và tổng hợp thông tin chính xác từ các tài liệu Second Brain được cung cấp; nếu thiếu số liệu thì nói rõ thay vì tự bịa.",
    starterPrompts: [
      "Tóm tắt toàn bộ quy tắc cốt lõi hiện có trong MEMORY.md của Não Tổng",
      "Liệt kê các dự án và tài liệu đang có trong Second Brain hiện tại",
      "Gợi ý cấu trúc thư mục .md chuẩn cho một dự án kinh doanh mới",
    ],
  },
  {
    id: "demo",
    name: "Dự án Mẫu",
    roleLabel: "Không gian dự án độc lập",
    focusBu: "01-du-an-mau",
    description:
      "Tư vấn sản phẩm, bảng giá, quy trình vận hành (SOP) dựa riêng trên tài liệu .md của dự án này.",
    systemFocus:
      "Bạn là Trợ lý chuyên trách cho dự án hiện tại trên Potato OS. Chỉ tập trung trả lời chính xác dựa trên tài liệu Second Brain của dự án này và các dự án được liên kết 1 chiều (nếu có).",
    starterPrompts: [
      "Tóm tắt tổng quan sản phẩm và quy trình vận hành trong Dự án Mẫu",
      "Giúp tôi soạn cấu trúc file bảng giá & FAQ chuẩn để nạp vào dự án này",
    ],
  },
];

export type ProviderId =
  | "codex-cli"
  | "antigravity-cli"
  | "claude-cli"
  | "muse"
  | "gemini"
  | "openrouter"
  | "openai"
  | "anthropic"
  | "deepseek"
  | "ollama"
  | "custom";

export interface ModelOption {
  id: string; // format: "<provider>:<model>"
  provider: ProviderId;
  modelName: string;
  label: string;
  group: "subscription" | "api" | "local";
  badge: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
}

export const DEFAULT_MODELS: ModelOption[] = [
  // Group 1: Subscription CLIs ($0 extra API cost — just like Javis OS!)
  {
    id: "codex-cli:default",
    provider: "codex-cli",
    modelName: "default",
    label: "ChatGPT / Codex (Gói tháng có sẵn · 0đ API)",
    group: "subscription",
    badge: "Gói sẵn · $0",
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  {
    id: "antigravity-cli:default",
    provider: "antigravity-cli",
    modelName: "default",
    label: "Antigravity CLI (Gói Google có sẵn · 0đ API)",
    group: "subscription",
    badge: "Gói sẵn · $0",
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  {
    id: "claude-cli:default",
    provider: "claude-cli",
    modelName: "default",
    label: "Claude Code (Gói tháng có sẵn · 0đ API)",
    group: "subscription",
    badge: "Gói sẵn · $0",
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  {
    id: "muse:muse-spark-1.3",
    provider: "muse",
    modelName: "muse-spark-1.3",
    label: "Meta Muse Spark 1.3 (Tài khoản Muse · 0đ API)",
    group: "subscription",
    badge: "Muse · $0",
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  // Group 2: Direct & Aggregator APIs (Great for 20-person team)
  {
    id: "gemini:gemini-2.5-flash",
    provider: "gemini",
    modelName: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash (Google API Key · Rất rẻ)",
    group: "api",
    badge: "Gemini API",
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  },
  {
    id: "gemini:gemini-2.5-pro",
    provider: "gemini",
    modelName: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro (Google API Key · Chuyên sâu)",
    group: "api",
    badge: "Gemini API",
    inputCostPer1M: 1.25,
    outputCostPer1M: 10.0,
  },
  {
    id: "openrouter:google/gemini-2.5-flash",
    provider: "openrouter",
    modelName: "google/gemini-2.5-flash",
    label: "Gemini 2.5 Flash (qua OpenRouter)",
    group: "api",
    badge: "OpenRouter",
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  },
  {
    id: "openrouter:anthropic/claude-sonnet-4",
    provider: "openrouter",
    modelName: "anthropic/claude-sonnet-4",
    label: "Claude Sonnet 4 (qua OpenRouter)",
    group: "api",
    badge: "OpenRouter",
    inputCostPer1M: 3.0,
    outputCostPer1M: 15.0,
  },
  {
    id: "openrouter:openai/gpt-4o-mini",
    provider: "openrouter",
    modelName: "openai/gpt-4o-mini",
    label: "GPT-4o Mini (qua OpenRouter)",
    group: "api",
    badge: "OpenRouter",
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  },
  {
    id: "deepseek:deepseek-chat",
    provider: "deepseek",
    modelName: "deepseek-chat",
    label: "DeepSeek V3 (DeepSeek API · Siêu rẻ)",
    group: "api",
    badge: "DeepSeek",
    inputCostPer1M: 0.27,
    outputCostPer1M: 1.1,
  },
  {
    id: "openai:gpt-4o-mini",
    provider: "openai",
    modelName: "gpt-4o-mini",
    label: "GPT-4o Mini (OpenAI API trực tiếp)",
    group: "api",
    badge: "OpenAI API",
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  },
  {
    id: "anthropic:claude-sonnet-4-20250514",
    provider: "anthropic",
    modelName: "claude-sonnet-4-20250514",
    label: "Claude Sonnet 4 (Anthropic API trực tiếp)",
    group: "api",
    badge: "Anthropic",
    inputCostPer1M: 3.0,
    outputCostPer1M: 15.0,
  },
  // Group 3: Local & Custom Proxy
  {
    id: "ollama:default",
    provider: "ollama",
    modelName: "default",
    label: "Ollama Local (Miễn phí trên máy có GPU)",
    group: "local",
    badge: "Local · $0",
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  {
    id: "custom:default",
    provider: "custom",
    modelName: "default",
    label: "Endpoint tùy chỉnh (OpenAI-compatible / Proxy)",
    group: "api",
    badge: "Custom API",
    inputCostPer1M: 0.5,
    outputCostPer1M: 1.5,
  },
];

export const DEFAULT_BRAND_VOICE = `Giọng điệu của Potato OS: Thân thiện, rõ ràng, thực tế và chuyên nghiệp.
- Khi trả lời nội bộ: ngắn gọn, có gạch đầu dòng rõ ràng, luôn dẫn nguồn file tài liệu Second Brain nếu có.
- Khi soạn tin nhắn cho khách hàng hoặc đối tác: lịch sự, minh bạch thông tin, đúng trọng tâm và tự nhiên.`;
