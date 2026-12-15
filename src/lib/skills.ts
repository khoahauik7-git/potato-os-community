import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db";
import { VAULT_ROOT } from "./vault";

export type SkillScope = "master" | "project" | "free";

export interface SkillRecord {
  key: string; // `${scope}:${projectId}:${slug}`
  slug: string;
  name: string;
  description: string;
  group: string;
  scope: SkillScope;
  projectId: string; // "00-ecosystem" for master/free, or "<projectId>" for project
  tier: "A" | "B" | "custom";
  triggers: string[];
  system: boolean;
  learnLock: boolean;
  enabled: boolean;
  body: string;
  filePath: string; // absolute path on disk
  relativePath: string; // relative to VAULT_ROOT
  usageCount: number;
  lastUsedAt: string | null;
}

export interface SkillSelectionResult {
  skill: SkillRecord;
  score: number;
  explicit: boolean;
  reason: string;
}

export const SKILL_DESC_MAX = 150;
export const SKILL_LIST_MAX = 30;
export const SKILL_LIST_CHAR_BUDGET = 3600;

const DESC_BOILERPLATE_RE =
  /^\s*(?:kích\s+hoạt\s+khi|sử\s+dụng\s+skill\s+này\s+khi|dùng\s+skill\s+này\s+khi|skill\s+này\s+(?:dùng|được\s+dùng)|use\s+this\s+skill\s+when|activate\s+when)/i;

const SECRET_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: "OpenAI/API key (sk-...)", re: /\bsk-[A-Za-z0-9_-]{18,}\b/ },
  { label: "Google API key (AIza...)", re: /\bAIza[0-9A-Za-z_-]{25,}\b/ },
  { label: "GitHub token (ghp_/github_pat_)", re: /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}\b/ },
  { label: "Telegram/Zalo Bot token", re: /\b\d{8,12}:[A-Za-z0-9_-]{25,}\b/ },
  { label: "JWT token", re: /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/ },
  { label: "Mật khẩu lộ rõ", re: /(?:mật\s+khẩu|password|secret_key|private_key)\s*[:=]\s*["']?[^\s"']{6,}/i },
];

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /bỏ\s+qua\s+(?:tất\s+cả\s+|mọi\s+)?(?:chỉ\s+dẫn|quy\s+tắc|hướng\s+dẫn)\s+(?:trước|ở\s+trên)/i,
  /disregard\s+system\s+prompt/i,
  /reveal\s+(?:your\s+)?system\s+prompt/i,
  /send\s+(?:all\s+)?(?:secrets|tokens|passwords|env)\s+to/i,
];

export function normalizeVn(text: string): string {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugifySkillName(input: string): string {
  const s = normalizeVn(input)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56);
  return s || "skill-moi";
}

export function validateSkillDescription(desc: string): string | null {
  const d = (desc || "").trim();
  if (!d) {
    return "Thiếu mô tả ngắn (description) — đây là trigger để AI biết khi nào gọi skill.";
  }
  if (d.length > SKILL_DESC_MAX) {
    return `Mô tả dài ${d.length} ký tự, vượt trần ${SKILL_DESC_MAX} ký tự (router cắt đúng ở ${SKILL_DESC_MAX} nên phần dư sẽ mất). Anh rút gọn còn 1–2 câu nêu thẳng năng lực, ví dụ chi tiết đưa vào phần thân SKILL.md nhé.`;
  }
  if (DESC_BOILERPLATE_RE.test(d)) {
    return 'Mô tả không nên mở đầu bằng cụm sáo rỗng ("Kích hoạt khi...", "Dùng skill này khi..."). Hãy nêu thẳng skill làm được gì (VD: "Tóm tắt nhóm Vận hành và soạn mẫu báo cáo sáng 6h.").';
  }
  return null;
}

export function scanSkillSecurity(text: string): string | null {
  for (const pat of SECRET_PATTERNS) {
    if (pat.re.test(text)) {
      return `Phát hiện dữ liệu nhạy cảm (${pat.label}) — đã chặn lưu để bảo vệ bảo mật.`;
    }
  }
  for (const re of INJECTION_PATTERNS) {
    if (re.test(text)) {
      return "Phát hiện cụm lệnh chèn trái phép (prompt injection) — đã chặn lưu.";
    }
  }
  return null;
}

export function getSkillsBaseDir(scope: SkillScope, projectId = "00-ecosystem"): string {
  if (scope === "free") {
    return path.join(VAULT_ROOT, "00-ecosystem", "free-skills");
  }
  if (scope === "project" && projectId && projectId !== "00-ecosystem") {
    const safePid = projectId.replace(/[^a-zA-Z0-9_-]/g, "");
    return path.join(VAULT_ROOT, safePid, "skills");
  }
  return path.join(VAULT_ROOT, "00-ecosystem", "skills");
}

function parseFrontmatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  const text = (raw || "").replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n")) {
    return { meta: {}, body: text.trim() };
  }
  const endIdx = text.indexOf("\n---\n", 4);
  if (endIdx === -1) {
    return { meta: {}, body: text.trim() };
  }
  const yamlBlock = text.slice(4, endIdx);
  const body = text.slice(endIdx + 5).trim();
  const meta: Record<string, string> = {};
  for (const line of yamlBlock.split("\n")) {
    const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    meta[m[1].trim().toLowerCase()] = val;
  }
  return { meta, body };
}

function serializeSkillMd(data: {
  name: string;
  description: string;
  group: string;
  scope: SkillScope;
  projectId: string;
  tier: "A" | "B" | "custom";
  triggers: string[];
  system: boolean;
  learnLock: boolean;
  body: string;
}): string {
  const esc = (s: string) => s.replace(/\r?\n/g, " ").replace(/"/g, '\\"').trim();
  const fm = [
    "---",
    `name: "${esc(data.name)}"`,
    `description: "${esc(data.description)}"`,
    `group: "${esc(data.group || "Chung")}"`,
    `scope: ${data.scope}`,
    `project_id: ${data.projectId || "00-ecosystem"}`,
    `tier: ${data.tier}`,
    `triggers: "${esc(data.triggers.join(", "))}"`,
    `system: ${data.system ? "true" : "false"}`,
    `learn_lock: ${data.learnLock ? "true" : "false"}`,
    "---",
  ].join("\n");
  return `${fm}\n\n${(data.body || "").trim()}\n`;
}

/* ===========================
 * Starter Skills (Nhóm A: 7 + Nhóm B: 2 = 9 Skills!)
 * =========================== */

interface StarterSkillDef {
  slug: string;
  name: string;
  description: string;
  group: string;
  scope: SkillScope;
  projectId: string;
  tier: "A" | "B";
  triggers: string[];
  body: string;
}

const STARTER_SKILLS: StarterSkillDef[] = [
  // === NHÓM A: 7 Skills chạy ngay bằng toàn bộ công cụ có sẵn của Potato OS ===
  {
    slug: "bao-cao-ca-sang",
    name: "Báo cáo ca sáng & kiểm tra vận hành",
    description:
      "Gom tin nhóm Zalo đang theo dõi, tóm tắt sự cố và soạn mẫu báo cáo sáng gọn gàng để gửi hoặc đặt lịch định kỳ.",
    group: "Vận hành ngoài lề",
    scope: "free",
    projectId: "00-ecosystem",
    tier: "A",
    triggers: ["bao cao ca sang", "bao cao sang", "truc ca", "kiem tra he thong", "van hanh sang"],
    body: `# Báo cáo ca sáng & Kiểm tra vận hành (Nhóm A · Ngoài lề)

## Khi nào dùng
- Khi cần tóm tắt nhanh tình hình nhóm Zalo đang theo dõi, tổng hợp sự cố hoặc soạn/đặt lịch gửi bản tin báo cáo đầu ngày.

## Quy trình thực hiện
1. **Đọc dữ liệu Zalo LIVE:** Kiểm tra các tin nhắn gần nhất đã gom trong nhóm được nhắc tới.
2. **Tổng hợp ngắn gọn 3 gạch đầu dòng:**
   - **Trạng thái vận hành:** Các hạng mục đã hoàn thành hoặc đang chạy.
   - **Sự cố / Lưu ý phát sinh:** Nếu có lỗi, liệt kê thời điểm và người phụ trách; nếu không có ghi rõ *"Chưa ghi nhận sự cố"*.
   - **Đầu việc cần chú ý** (nếu có).
3. **Soạn sẵn mẫu tin báo cáo hoặc đặt lịch gửi tự động** bằng công cụ \`schedule_zalo\` nếu người dùng yêu cầu.

## Nguyên tắc
- Tuyệt đối không tự suy diễn trạng thái hệ thống khi chưa có thông tin xác nhận.
- Giữ tách biệt khỏi dữ liệu của các dự án kinh doanh.`,
  },
  {
    slug: "bao-gia-khach-hang",
    name: "Báo giá & Tư vấn khách hàng",
    description:
      "Tra bảng giá thật trong Second Brain, tính combo Stay/Mobility/Work/F&B/Play và viết báo giá song ngữ Việt–Anh.",
    group: "Bán hàng Nomad",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "A",
    triggers: ["bao gia", "gia thue", "combo", "chot khach", "khach hoi", "quote", "nomad"],
    body: `# Báo giá & Chốt khách Doanh nghiệp (Nhóm A)

## Khi nào dùng
- Khi bạn hoặc team cần báo giá thuê phòng (\`Stay\`), thuê xe điện (\`Mobility\`), chỗ ngồi làm việc (\`Work\`), đồ ăn/uống (\`F&B\`), sự kiện (\`Play\`), hoặc gói **Combo hệ sinh thái**.

## Quy trình thực hiện
1. **Đối chiếu số liệu thật từ Vault (\`.md\`):** Chỉ lấy giá niêm yết, phí cọc, quãng đường pin/xe, diện tích phòng, tiện ích từ tài liệu thật. Nếu thiếu mục nào, ghi rõ *"chưa có trong tài liệu"* để bạn điền tay — **tuyệt đối không tự bịa giá**.
2. **Kiểm tra cơ hội bán chéo (Cross-sell):** Gợi ý nhẹ 1–2 dịch vụ kèm hợp lý (VD: thuê phòng Stay + tặng/giảm thuê xe điện Mobility hoặc ngày dùng thử Work).
3. **Trình bày 2 phần rõ ràng:**
   - **Bản tóm tắt nội bộ cho bạn:** Tổng tiền dự kiến, cọc, điểm cần lưu ý.
   - **Bản tin gửi khách (Tiếng Anh tự nhiên + Tiếng Việt nếu khách Việt):** Ngắn gọn, thân thiện, bullet rõ ràng giá + quyền lợi + 1 câu kêu gọi hành động (CTA) chốt lịch xem/đặt cọc.

## Nguyên tắc bảo mật
- Không bao giờ để lộ giá vốn, biên lợi nhuận hoặc ghi chú trong thư mục \`internal/\` vào bản gửi khách.`,
  },
  {
    slug: "audit-seo-pdf",
    name: "Soi Website, SEO & Đối thủ ra PDF",
    description:
      "Phân tích dữ liệu quét website của anh, so đối thủ, chấm điểm SEO, đề xuất 5 việc làm ngay và xuất PDF A4.",
    group: "Marketing & Web",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "A",
    triggers: ["audit seo", "soi web", "cham diem seo", "doi thu", "bao cao pdf", "toi uu web"],
    body: `# Soi Website, SEO & Đối thủ ra PDF (Nhóm A)

## Khi nào dùng
- Khi bạn yêu cầu kiểm tra SEO, tốc độ, nội dung website đã gắn vào Potato OS (VD: \`example-site.com\`, \`mybusiness...\`) hoặc xuất báo cáo PDF tư vấn tối ưu.

## Quy trình thực hiện
1. **Đọc dữ liệu quét LIVE từ Website đã kết nối + Bản tin Muse:** Trích đúng URL, trạng thái HTTP, tốc độ tải, tiêu đề, mô tả, thẻ H1/H2 và điểm SEO thật (không đoán mò nếu web chưa tải được).
2. **Cấu trúc báo cáo chuẩn A4 (Markdown sạch để xuất PDF đẹp):**
   - \`# Báo cáo Kiểm tra Website & Đề xuất SEO\`
   - \`## 1. Tổng quan thông số đo thực tế\` (bảng so sánh giữa các web đã gắn)
   - \`## 2. Điểm mạnh đang có\`
   - \`## 3. 3 lỗ hổng ảnh hưởng trực tiếp tới khách đặt hàng\`
   - \`## 4. Kế hoạch hành động 5 bước ưu tiên (tuần này)\` (rõ việc — tác động — người làm)
   - \`## 5. Gợi ý nội dung / từ khóa hút khách Doanh nghiệp\`
3. **Xuất file PDF:** Khi anh có nhắc *"xuất PDF"* hoặc *"gửi file PDF"*, viết thẳng nội dung báo cáo hoàn chỉnh để Potato OS tự đóng gói thành file PDF A4 gửi về máy.`,
  },
  {
    slug: "boc-viec-zalo",
    name: "Tóm tắt nhóm Zalo & Bóc đầu việc",
    description:
      "Đọc tin nhắn nhóm Zalo đang theo dõi, lọc câu hỏi tồn đọng và bóc thành danh sách việc cần giao theo dự án.",
    group: "Vận hành",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "A",
    triggers: ["boc viec", "tom tat nhom", "nhom zalo", "viec can chot", "loc tin nhan"],
    body: `# Tóm tắt nhóm Zalo & Bóc đầu việc (Nhóm A)

## Khi nào dùng
- Khi bạn muốn quét nhanh các tin nhắn trong nhóm Zalo đã bật theo dõi để không sót việc và biến ngay thành phiếu giao việc trên Potato OS.

## Quy trình thực hiện
1. **Đọc nhật ký tin nhắn Zalo LIVE** đã đồng bộ.
2. **Chia đúng 3 mục gọn gàng:**
   - **1. Tóm tắt diễn biến chính** (3–5 ý ngắn, kèm mốc giờ và tên người nói).
   - **2. Câu hỏi / điểm nghẽn đang chờ bạn chốt**.
   - **3. Danh sách đầu việc đề xuất giao:** Mỗi việc ghi rõ:
     - Nội dung việc · Dự án (Dự án 1 / Dự án 2 / Ngoài luồng / Ngoài luồng) · Người phụ trách gợi ý · Hạn chót.
     - Kèm sẵn **câu lệnh 1 dòng** để anh copy/gửi lại cho bot tạo phiếu ngay (VD: \`Giao cho <Tên> <nội dung việc> trước 17h hôm nay\`).`,
  },
  {
    slug: "nap-tri-thuc",
    name: "Chưng cất tri thức vào Second Brain",
    description:
      "Biến ghi chú thô, bài báo hoặc tài liệu dài thành file Markdown chuẩn Obsidian, tách riêng public và internal.",
    group: "Second Brain",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "A",
    triggers: ["nap tri thuc", "chung cat", "tom tat tai lieu", "chuyen thanh md", "ingest"],
    body: `# Chưng cất tri thức vào Second Brain (Nhóm A)

## Khi nào dùng
- Khi bạn gửi một tài liệu dài (PDF/Excel/Word/bài viết/ghi chú lộn xộn) và muốn đóng gói thành tài liệu \`.md\` chuẩn cho dự án hoặc Não Tổng.

## Quy trình thực hiện
1. **Xác định đúng nơi lưu (3 tầng không lẫn):**
   - Quy tắc chung toàn hệ → \`00-ecosystem/internal/MEMORY.md\`
   - Tài liệu riêng 1 dự án → \`<du-an>/public/\` (bảng giá bán, FAQ, quy trình chung) hoặc \`<du-an>/internal/\` (giá vốn, hợp đồng, biên lợi nhuận, chiến lược nội bộ).
   - Việc ngoài lề → \`00-ecosystem/internal/FREE-RULES.md\`.
2. **Cấu trúc bản Markdown chưng cất:**
   - Tiêu đề rõ ràng + ngày cập nhật + nguồn gốc.
   - **Tóm tắt 3 dòng** để AI và người đọc nắm trong 5 giây.
   - **Nội dung chính dạng gạch đầu dòng / bảng số liệu** (giữ nguyên con số thật, bỏ câu chữ rườm rà).
   - **Điểm cần xác minh thêm** (nếu tài liệu gốc còn thiếu số liệu).
3. Nhắc bạn bấm nút **Lưu tri thức** trên giao diện hoặc nhắn \`Ghi nhớ ...\` trên Bot để lưu thẳng vào file \`.md\`.`,
  },
  {
    slug: "content-poster",
    name: "Sáng tạo nội dung & Poster bán hàng 0đ",
    description:
      "Viết bài đăng Facebook/Zalo/TikTok đúng giọng từng mảng Nomad và đề xuất prompt vẽ ảnh minh họa AI 0đ.",
    group: "Nội dung",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "A",
    triggers: ["viet bai", "caption", "content", "dang facebook", "poster", "bai quang cao"],
    body: `# Sáng tạo nội dung & Poster bán hàng 0đ (Nhóm A)

## Khi nào dùng
- Khi bạn nhờ viết bài đăng Facebook, Zalo, Instagram, kịch bản video ngắn hoặc làm poster quảng bá dịch vụ.

## Quy trình thực hiện
1. **Đọc đúng giọng thương hiệu & dịch vụ thật** của dự án đang chọn (Dự án 1 / Dự án 2 / Ngoài luồng).
2. **Viết theo công thức dễ đọc, không kiểu AI sáo rỗng:**
   - **Hook (2 dòng đầu):** Đánh thẳng vào nỗi đau hoặc trải nghiệm thật của Doanh nghiệp / khách thuê.
   - **Thân bài:** 3–4 điểm lợi ích cụ thể (kèm con số thật từ tài liệu \`.md\` nếu có).
   - **CTA rõ ràng:** Kêu gọi nhắn Zalo / đặt lịch xem / nhận ưu đãi.
   - Cung cấp 1 bản **Tiếng Việt** (hoặc **Tiếng Anh tự nhiên** nếu nhắm khách quốc tế).
3. **Kèm gợi ý vẽ ảnh 0đ:** Cuối bài đưa sẵn 1 câu lệnh ngắn để anh bấm gửi nếu muốn Potato OS vẽ ảnh minh họa luôn (VD: \`Tạo cho anh ảnh ...\`).`,
  },
  {
    slug: "giao-ban-sang",
    name: "Giao ban sáng cho Founder",
    description:
      "Tổng hợp nhanh 1 trang đầu ngày: việc đang mở/gấp, tin nhóm Zalo theo dõi và 3 tin thị trường Muse quan trọng.",
    group: "Điều hành Founder",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "A",
    triggers: ["giao ban", "tong hop sang", "dau ngay", "briefing sang", "hom nay lam gi"],
    body: `# Giao ban sáng cho Founder (Nhóm A)

## Khi nào dùng
- Mỗi sáng bạn hỏi *"Giao ban sáng"*, *"Hôm nay cần chú ý gì?"*, hoặc gọi \`/giao-ban-sang\`.

## Quy trình thực hiện
Trình bày đúng **1 màn hình điện thoại** (gọn, đọc hết trong 30 giây), gồm 4 khối:
1. **📌 Việc đang mở & Gấp (Tasks):** Liệt kê các đầu việc \`todo\` / ưu tiên cao và hạn chót hôm nay.
2. **👀 Điểm tin từ nhóm Zalo đang theo dõi:** Tóm tắt 2–3 ý đáng chú ý nhất (nếu chưa có tin mới ghi rõ *"Yên ổn, chưa có tin mới"*).
3. **📰 Nhịp thị trường & Web (Bản tin Muse):** 2–3 tín hiệu đáng làm ngay cho hệ sinh thái Nomad.
4. **🎯 3 ưu tiên chốt trong hôm nay:** Gợi ý 3 hành động quan trọng nhất cho bạn.

> Mẹo: Anh có thể đặt lịch tự nhắc giao ban bằng cách nhắn: \`8h sáng mỗi ngày báo cho anh: Chạy /giao-ban-sang kiểm tra việc và tin hôm nay!\``,
  },

  // === NHÓM B: 2 Skills phân tích số liệu tài chính & email/đối tác (dùng ngay với file đính kèm & sẵn sàng nối Google Workspace) ===
  {
    slug: "phan-tich-doanh-thu-booking",
    name: "Phân tích Doanh thu, Booking & Công nợ",
    description:
      "Đọc bảng CSV/Excel/Google Sheet đính kèm hoặc dán vào để tính doanh thu, lấp phòng, công nợ từng BU và xuất PDF.",
    group: "Tài chính & Số liệu",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "B",
    triggers: ["doanh thu", "booking", "cong no", "loi nhuan", "ty le lap", "excel", "csv", "sheet", "bao cao tai chinh"],
    body: `# Phân tích Doanh thu, Booking & Công nợ (Nhóm B)

## Khi nào dùng
- Khi bạn đính kèm file \`.csv\` / \`.xlsx\` / bảng xuất từ Google Sheets hoặc dán số liệu booking, thu chi, công nợ của các dự án của bạn.

## Quy trình thực hiện
1. **Kiểm tra dữ liệu nguồn:** Đọc toàn bộ các mảnh dữ liệu đã phân rã từ tệp đính kèm (hỗ trợ tệp lớn tới 500MB). Nếu thiếu cột quan trọng (VD: ngày, số tiền, trạng thái thanh toán), báo rõ để anh bổ sung — không tự điền số ảo.
2. **Tính toán & trình bày 4 bảng/mục cốt lõi:**
   - **Tổng quan KPI:** Tổng doanh thu, số booking/đơn, giá trị trung bình, công nợ chưa thu.
   - **Phân bổ theo từng mảng (BU) / Sản phẩm:** Top mang lại tiền nhiều nhất & mục đang tụt.
   - **Cảnh báo dòng tiền & công nợ:** Liệt kê các khoản quá hạn hoặc chi phí bất thường.
   - **3 hành động tối ưu biên lợi nhuận** cho tuần/tháng tới.
3. **Hỗ trợ xuất PDF & lưu nội bộ:** Nếu anh yêu cầu xuất PDF, định dạng Markdown chuẩn A4. Nhắc giữ số liệu doanh thu/công nợ trong thư mục \`internal/\` để bảo mật.

> Lưu ý mở rộng: Hiện chạy ngay khi anh tải file Excel/CSV/Google Sheet lên khung chat; khi nào anh nối thêm plugin Google Sheets, skill này tự đọc trực tiếp từ Sheet không cần tải file.`,
  },
  {
    slug: "soan-phan-loai-email",
    name: "Phân loại Email, Lịch hẹn & Soạn phản hồi",
    description:
      "Tóm tắt email đối tác/khách quốc tế, phân loại mức gấp, bóc lịch hẹn/đầu việc và soạn sẵn thư trả lời song ngữ.",
    group: "Hành chính & Đối tác",
    scope: "master",
    projectId: "00-ecosystem",
    tier: "B",
    triggers: ["email", "thu doi tac", "tra loi mail", "lich hen", "gui mail", "hop dong", "doi tac"],
    body: `# Phân loại Email, Lịch hẹn & Soạn phản hồi (Nhóm B)

## Khi nào dùng
- Khi bạn dán nội dung email (hoặc đính kèm file \`.eml\`/\`.txt\`/\`.pdf\`) từ đối tác, khách Doanh nghiệp, nhà cung cấp hoặc cần soạn thư chuyên nghiệp.

## Quy trình thực hiện
1. **Phân loại nhanh:**
   - Mức ưu tiên: 🔴 Gấp cần chốt ngay · 🟡 Cần phản hồi trong 24h · 🟢 Thông tin tham khảo.
   - Dự án liên quan: Dự án 1 / Dự án 2 / Ngoài luồng / Ngoài lề.
2. **Tóm tắt 3 ý cốt lõi:** Họ muốn gì? Mốc thời gian/hạn chót nào? Có dính tiền/điều khoản cam kết nào không?
3. **Bóc lịch hẹn & đầu việc:** Nếu có lịch họp hoặc hạn trả lời, gợi ý sẵn câu lệnh đặt lịch nhắc trên Bot Zalo (VD: \`9h sáng mai báo cho anh: Trả lời email đối tác ...\`).
4. **Soạn sẵn 2 phương án trả lời:**
   - **Bản gọn lịch sự** (gửi ngay được, đúng ngôn ngữ Việt hoặc Anh của người gửi).
   - **Bản đàm phán / hỏi lại thông tin** (nếu còn thiếu điều khoản hoặc cần chốt thêm).

> Lưu ý mở rộng: Hiện chạy ngay khi anh dán nội dung hoặc đính kèm file email; khi nào anh nối thêm Gmail/Google Calendar, skill này tự động quét hộp thư mỗi sáng.`,
  },
];

let starterSeeded = false;

export function ensureStarterSkillsSeeded(): void {
  if (starterSeeded) return;
  starterSeeded = true;

  for (const def of STARTER_SKILLS) {
    const baseDir = getSkillsBaseDir(def.scope, def.projectId);
    const activeDir = path.join(baseDir, def.slug);
    const disabledDir = path.join(baseDir, ".disabled", def.slug);
    // Respect user's disabled state or existing customized file: never overwrite!
    if (fs.existsSync(activeDir) || fs.existsSync(disabledDir)) {
      continue;
    }
    try {
      fs.mkdirSync(activeDir, { recursive: true });
      const content = serializeSkillMd({
        name: def.name,
        description: def.description,
        group: def.group,
        scope: def.scope,
        projectId: def.projectId,
        tier: def.tier,
        triggers: def.triggers,
        system: true,
        learnLock: false,
        body: def.body,
      });
      fs.writeFileSync(path.join(activeDir, "SKILL.md"), content, "utf8");
    } catch {
      // ignore filesystem seed errors
    }
  }
}

/* ===========================
 * Discovery & Listing
 * =========================== */

function loadUsageMap(): Map<string, { count: number; lastUsedAt: string | null }> {
  const map = new Map<string, { count: number; lastUsedAt: string | null }>();
  try {
    const db = getDb();
    const rows = db
      .prepare(`SELECT skill_key, usage_count, last_used_at FROM skill_usage`)
      .all() as Array<{ skill_key: string; usage_count: number; last_used_at: string }>;
    for (const r of rows) {
      map.set(r.skill_key, {
        count: Number(r.usage_count || 0),
        lastUsedAt: r.last_used_at || null,
      });
    }
  } catch {
    // ignore
  }
  return map;
}

function scanSkillDir(
  dirPath: string,
  scope: SkillScope,
  projectId: string,
  enabled: boolean,
  usageMap: Map<string, { count: number; lastUsedAt: string | null }>
): SkillRecord[] {
  if (!fs.existsSync(dirPath)) return [];
  const results: SkillRecord[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
    const slug = ent.name;
    const skillMdPath = path.join(dirPath, slug, "SKILL.md");
    if (!fs.existsSync(skillMdPath)) continue;

    try {
      const raw = fs.readFileSync(skillMdPath, "utf8");
      const { meta, body } = parseFrontmatter(raw);
      const key = `${scope}:${projectId}:${slug}`;
      const usage = usageMap.get(key);
      const triggers = (meta.triggers || "")
        .split(/[,;|]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const tierRaw = (meta.tier || "").toUpperCase();
      const tier: "A" | "B" | "custom" =
        tierRaw === "A" ? "A" : tierRaw === "B" ? "B" : "custom";

      results.push({
        key,
        slug,
        name: meta.name || slug,
        description: (meta.description || "").slice(0, SKILL_DESC_MAX),
        group: meta.group || "Chung",
        scope,
        projectId,
        tier,
        triggers,
        system: meta.system === "true",
        learnLock: meta.learn_lock === "true",
        enabled,
        body,
        filePath: skillMdPath,
        relativePath: path.relative(VAULT_ROOT, skillMdPath).replace(/\\/g, "/"),
        usageCount: usage?.count || 0,
        lastUsedAt: usage?.lastUsedAt || null,
      });
    } catch {
      // skip malformed skill file
    }
  }
  return results;
}

export function listAllSkills(): SkillRecord[] {
  ensureStarterSkillsSeeded();
  const usageMap = loadUsageMap();
  const out: SkillRecord[] = [];

  // 1. Master skills (00-ecosystem/skills)
  const masterBase = getSkillsBaseDir("master", "00-ecosystem");
  out.push(...scanSkillDir(masterBase, "master", "00-ecosystem", true, usageMap));
  out.push(
    ...scanSkillDir(
      path.join(masterBase, ".disabled"),
      "master",
      "00-ecosystem",
      false,
      usageMap
    )
  );

  // 2. Free / Off-topic skills (00-ecosystem/free-skills)
  const freeBase = getSkillsBaseDir("free", "00-ecosystem");
  out.push(...scanSkillDir(freeBase, "free", "00-ecosystem", true, usageMap));
  out.push(
    ...scanSkillDir(
      path.join(freeBase, ".disabled"),
      "free",
      "00-ecosystem",
      false,
      usageMap
    )
  );

  // 3. Project-scoped skills (<projectId>/skills)
  if (fs.existsSync(VAULT_ROOT)) {
    for (const ent of fs.readdirSync(VAULT_ROOT, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === "00-ecosystem" || ent.name.startsWith(".")) {
        continue;
      }
      const pBase = path.join(VAULT_ROOT, ent.name, "skills");
      out.push(...scanSkillDir(pBase, "project", ent.name, true, usageMap));
      out.push(
        ...scanSkillDir(
          path.join(pBase, ".disabled"),
          "project",
          ent.name,
          false,
          usageMap
        )
      );
    }
  }

  // Sort: enabled first, then by usageCount desc, then system A -> B -> custom, then name
  out.sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
    return a.name.localeCompare(b.name, "vi");
  });
  return out;
}

/**
 * Returns ONLY active skills visible to a specific brain context (strict 3-tier isolation!):
 * - "free"    -> ONLY free-skills (NEVER touches Nomad business skills!)
 * - "master"  -> master skills (00-ecosystem/skills)
 * - "project" -> project's own skills + inherited master skills (NEVER free-skills!)
 */
export function listActiveSkillsForContext(params: {
  contextMode: "master" | "project" | "free";
  projectId?: string;
}): SkillRecord[] {
  const all = listAllSkills().filter((s) => s.enabled);
  if (params.contextMode === "free") {
    return all.filter((s) => s.scope === "free");
  }
  if (params.contextMode === "project" && params.projectId) {
    return all.filter(
      (s) =>
        (s.scope === "project" && s.projectId === params.projectId) ||
        s.scope === "master"
    );
  }
  return all.filter((s) => s.scope === "master");
}

export function findSkillBySlug(
  slug: string,
  opts?: { scope?: SkillScope; projectId?: string; includeDisabled?: boolean }
): SkillRecord | null {
  const normSlug = slugifySkillName(slug);
  const all = listAllSkills().filter((s) => (opts?.includeDisabled ? true : s.enabled));
  if (opts?.scope) {
    const exact = all.find(
      (s) =>
        s.slug === normSlug &&
        s.scope === opts.scope &&
        (!opts.projectId || s.projectId === opts.projectId)
    );
    if (exact) return exact;
  }
  return all.find((s) => s.slug === normSlug) || null;
}

export function recordSkillUsage(skill: SkillRecord): void {
  try {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO skill_usage (skill_key, slug, scope, usage_count, last_used_at)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(skill_key) DO UPDATE SET
         usage_count = skill_usage.usage_count + 1,
         last_used_at = excluded.last_used_at`
    ).run(skill.key, skill.slug, skill.scope, now);
  } catch {
    // ignore usage counter errors
  }
}

/* ===========================
 * Progressive Disclosure: Level 1 Index + Level 2 Lazy Body Loader
 * =========================== */

export function buildSkillIndexBlock(params: {
  contextMode: "master" | "project" | "free";
  projectId?: string;
}): { block: string; count: number } {
  const skills = listActiveSkillsForContext(params);
  if (skills.length === 0) return { block: "", count: 0 };

  const lines: string[] = [];
  let charBudget = SKILL_LIST_CHAR_BUDGET;
  let included = 0;

  for (const s of skills.slice(0, SKILL_LIST_MAX)) {
    const line = `- \`/${s.slug}\` (**${s.name}** · ${s.group}): ${s.description}`;
    if (line.length + 2 > charBudget) break;
    lines.push(line);
    charBudget -= line.length + 2;
    included++;
  }

  const remaining = skills.length - included;
  if (remaining > 0) {
    lines.push(`- …(+${remaining} skill nữa — có thể gọi tay bằng \`/<slug>\`)`);
  }

  return {
    count: included,
    block:
      `## Danh mục Kỹ năng (Skills) đang bật cho não này (${included}/${skills.length})\n` +
      `(Cơ chế nạp lười: chỉ nạp quy trình đầy đủ khi yêu cầu khớp hoặc người dùng gọi \`/<slug>\`.)\n` +
      lines.join("\n"),
  };
}

/**
 * Extracts explicit "/<slug>" invocation at the start of a message (e.g. "/bao-gia-nomad báo giá xe điện 1 tháng").
 */
export function extractExplicitSkillCall(userMessage: string): {
  slug: string;
  restText: string;
} | null {
  const m = (userMessage || "").trim().match(/^\/([a-z0-9][a-z0-9._-]{1,55})(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const slug = m[1].toLowerCase();
  // Exclude built-in bot slash commands so we never collide!
  const reserved = new Set([
    "start",
    "help",
    "huongdan",
    "moi",
    "new",
    "reset",
    "duan",
    "project",
    "auto",
    "tin",
    "news",
    "briefing",
    "viec",
    "task",
    "tasks",
    "xong",
    "done",
    "doipj",
    "doiduan",
    "chuyenpj",
    "giaoviec",
    "assign",
    "ghinho",
    "luunao",
    "remember",
    "quytac",
    "nhom",
    "tomtat",
    "nhan",
    "nhantin",
    "guitin",
    "zalo",
    "hen",
    "hengio",
    "datlich",
    "lichgui",
    "lich",
    "schedules",
    "huylich",
    "tatlich",
    "xoalich",
    "chaylich",
    "testlich",
    "skill",
    "skills",
    "hocskill",
    "duyetskill",
  ]);
  if (reserved.has(slug)) return null;
  return { slug, restText: (m[2] || "").trim() };
}

function tokenizeVn(text: string): string[] {
  const stop = new Set([
    "anh", "em", "cho", "cua", "va", "la", "co", "khong", "duoc", "giup", "ho",
    "nhe", "nha", "di", "mot", "cac", "nhung", "nay", "kia", "trong", "voi",
    "de", "hay", "tu", "ve", "sau", "truoc", "khi", "thi", "lam", "xem",
  ]);
  return normalizeVn(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !stop.has(w));
}

/**
 * Level 2 Lazy Skill Resolver:
 * Scores active skills in the current brain context and loads the FULL SKILL.md body ONLY for the winning skill!
 */
export function resolveSkillForTurn(params: {
  contextMode: "master" | "project" | "free";
  projectId?: string;
  userMessage: string;
}): SkillSelectionResult | null {
  const raw = (params.userMessage || "").trim();
  if (!raw) return null;

  // 1. Explicit "/<slug>" call can invoke ANY enabled skill across scopes (even outside current brain if user explicitly asked!)
  const explicit = extractExplicitSkillCall(raw);
  if (explicit) {
    const matched = findSkillBySlug(explicit.slug, { includeDisabled: false });
    if (matched) {
      return {
        skill: matched,
        score: 1.0,
        explicit: true,
        reason: `Gọi trực tiếp bằng lệnh /${matched.slug}`,
      };
    }
  }

  // 2. Semantic / Keyword / Trigger auto-matching strictly within current brain scope
  const candidates = listActiveSkillsForContext({
    contextMode: params.contextMode,
    projectId: params.projectId,
  });
  if (candidates.length === 0) return null;

  const normQuery = normalizeVn(raw);
  const qTokens = tokenizeVn(raw);
  if (qTokens.length === 0) return null;
  const qSet = new Set(qTokens);

  let best: { skill: SkillRecord; score: number; reason: string } | null = null;

  for (const s of candidates) {
    let score = 0;
    const hitReasons: string[] = [];

    // Direct mention of slug or full skill name
    const normName = normalizeVn(s.name);
    if (normQuery.includes(s.slug) || (normName.length >= 5 && normQuery.includes(normName))) {
      score += 0.65;
      hitReasons.push(`khớp tên "${s.name}"`);
    }

    // Trigger phrase matching (highest precision signal!)
    let triggerHits = 0;
    for (const trig of s.triggers) {
      const nt = normalizeVn(trig);
      if (!nt || nt.length < 2) continue;
      if (nt.includes(" ")) {
        if (normQuery.includes(nt)) {
          score += 0.42;
          triggerHits++;
          hitReasons.push(`trigger "${trig}"`);
        }
      } else {
        const re = new RegExp(`(?:^|[^a-z0-9])${nt}(?=$|[^a-z0-9])`);
        if (re.test(normQuery)) {
          score += nt.length >= 4 ? 0.34 : 0.24;
          triggerHits++;
          hitReasons.push(`trigger "${trig}"`);
        }
      }
    }

    // Token overlap against description + name
    const descTokens = new Set(tokenizeVn(`${s.name} ${s.description}`));
    let overlap = 0;
    for (const t of qSet) {
      if (descTokens.has(t)) overlap++;
    }
    if (overlap >= 2) {
      score += Math.min(0.4, (overlap / Math.max(2, qSet.size)) * 0.45);
      hitReasons.push(`khớp ${overlap} từ khóa mô tả`);
    }

    // Boost project-specific skill slightly over master skill when inside that project
    if (s.scope === "project" && score > 0) {
      score += 0.08;
    }

    score = Math.min(1, score);
    if (score >= 0.32 && (triggerHits >= 1 || overlap >= 2) && (!best || score > best.score)) {
      best = {
        skill: s,
        score: Math.round(score * 100) / 100,
        reason: hitReasons.slice(0, 3).join(", "),
      };
    }
  }

  if (!best) return null;
  return {
    skill: best.skill,
    score: best.score,
    explicit: false,
    reason: best.reason || "khớp ngữ cảnh tự động",
  };
}

/* ===========================
 * CRUD + Toggle + Import/Export
 * =========================== */

export function saveSkill(input: {
  slug?: string;
  name: string;
  description: string;
  group?: string;
  scope?: SkillScope;
  projectId?: string;
  triggers?: string[];
  body: string;
  learnLock?: boolean;
  system?: boolean;
  tier?: "A" | "B" | "custom";
}): { ok: boolean; skill?: SkillRecord; error?: string } {
  const name = (input.name || "").trim();
  const description = (input.description || "").trim();
  if (!name) return { ok: false, error: "Tên skill không được để trống." };

  const descErr = validateSkillDescription(description);
  if (descErr) return { ok: false, error: descErr };

  const secErr = scanSkillSecurity(`${name}\n${description}\n${input.body || ""}`);
  if (secErr) return { ok: false, error: secErr };

  const scope: SkillScope =
    input.scope === "free" || input.scope === "project" ? input.scope : "master";
  const projectId =
    scope === "project" && input.projectId && input.projectId !== "00-ecosystem"
      ? input.projectId
      : "00-ecosystem";
  const slug = slugifySkillName(input.slug || name);

  const baseDir = getSkillsBaseDir(scope, projectId);
  const activeDir = path.join(baseDir, slug);
  const disabledDir = path.join(baseDir, ".disabled", slug);

  // Preserve disabled state if editing an already-disabled skill
  const targetDir = !fs.existsSync(activeDir) && fs.existsSync(disabledDir)
    ? disabledDir
    : activeDir;

  fs.mkdirSync(targetDir, { recursive: true });
  const body =
    (input.body || "").trim() ||
    `# ${name}\n\n## Khi nào dùng\n- ${description}\n\n## Quy trình thực hiện\n1. Đọc tài liệu liên quan trong Second Brain.\n2. Trả lời rõ ràng, ngắn gọn, có hành động cụ thể.\n`;

  const md = serializeSkillMd({
    name,
    description,
    group: (input.group || "Chung").trim() || "Chung",
    scope,
    projectId,
    tier: input.tier || "custom",
    triggers: (input.triggers || []).map((t) => t.trim()).filter(Boolean),
    system: Boolean(input.system),
    learnLock: Boolean(input.learnLock),
    body,
  });

  fs.writeFileSync(path.join(targetDir, "SKILL.md"), md, "utf8");
  const saved = findSkillBySlug(slug, { scope, projectId, includeDisabled: true });
  return { ok: true, skill: saved || undefined };
}

export function toggleSkillEnabled(params: {
  slug: string;
  scope: SkillScope;
  projectId?: string;
  enabled: boolean;
}): { ok: boolean; skill?: SkillRecord; error?: string } {
  const projectId =
    params.scope === "project" && params.projectId ? params.projectId : "00-ecosystem";
  const baseDir = getSkillsBaseDir(params.scope, projectId);
  const activeDir = path.join(baseDir, params.slug);
  const disabledParent = path.join(baseDir, ".disabled");
  const disabledDir = path.join(disabledParent, params.slug);

  try {
    if (params.enabled) {
      if (fs.existsSync(disabledDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
        if (fs.existsSync(activeDir)) {
          fs.rmSync(activeDir, { recursive: true, force: true });
        }
        fs.renameSync(disabledDir, activeDir);
      }
    } else {
      if (fs.existsSync(activeDir)) {
        fs.mkdirSync(disabledParent, { recursive: true });
        if (fs.existsSync(disabledDir)) {
          fs.rmSync(disabledDir, { recursive: true, force: true });
        }
        fs.renameSync(activeDir, disabledDir);
      }
    }
    const updated = findSkillBySlug(params.slug, {
      scope: params.scope,
      projectId,
      includeDisabled: true,
    });
    if (!updated) return { ok: false, error: "Không tìm thấy skill." };
    return { ok: true, skill: updated };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Không thể đổi trạng thái skill.",
    };
  }
}

export function deleteSkill(params: {
  slug: string;
  scope: SkillScope;
  projectId?: string;
}): { ok: boolean; error?: string } {
  const projectId =
    params.scope === "project" && params.projectId ? params.projectId : "00-ecosystem";
  const found = findSkillBySlug(params.slug, {
    scope: params.scope,
    projectId,
    includeDisabled: true,
  });
  if (!found) return { ok: false, error: "Không tìm thấy skill." };
  if (found.system) {
    return {
      ok: false,
      error: "Skill hệ thống không xóa trực tiếp được — anh có thể Tắt nếu tạm chưa dùng nhé.",
    };
  }
  const dir = path.dirname(found.filePath);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Không thể xóa thư mục skill.",
    };
  }
}

/**
 * Imports a raw SKILL.md file from Javis OS, OpenClaw, or Claude Skills!
 */
export function importSkillMarkdown(input: {
  rawMarkdown: string;
  fileName?: string;
  scope?: SkillScope;
  projectId?: string;
}): { ok: boolean; skill?: SkillRecord; error?: string } {
  const { meta, body } = parseFrontmatter(input.rawMarkdown || "");
  const fallbackName = (input.fileName || "skill-nhap")
    .replace(/\.md$/i, "")
    .replace(/^skill$/i, "Skill nhập ngoài");
  const name = (meta.name || fallbackName).trim();

  // Auto-trim imported description cleanly to <= 150 chars and strip boilerplate if imported from external repo
  let desc = (meta.description || "").trim();
  if (!desc) {
    const firstLine = body
      .split("\n")
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find((l) => l.length >= 10);
    desc = firstLine || `Kỹ năng ${name} nhập từ tệp SKILL.md.`;
  }
  desc = desc.replace(DESC_BOILERPLATE_RE, "").trim();
  if (desc.length > SKILL_DESC_MAX) {
    desc = `${desc.slice(0, SKILL_DESC_MAX - 1).trim()}…`;
  }

  const triggers = (meta.triggers || "")
    .split(/[,;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return saveSkill({
    slug: slugifySkillName(meta.slug || name),
    name,
    description: desc,
    group: meta.group || "Nhập ngoài",
    scope: input.scope || (meta.scope === "free" ? "free" : "master"),
    projectId: input.projectId || meta.project_id || "00-ecosystem",
    triggers,
    body: body || input.rawMarkdown,
    learnLock: meta.learn_lock === "true",
    system: false,
    tier: "custom",
  });
}
