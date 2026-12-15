import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getDb } from "./db";
import { getProjectById } from "./projects";
import { VAULT_ROOT, writeVaultFileAuthorized } from "./vault";

export type WebsiteRole = "own" | "competitor" | "news";

export interface CrawledSubpageSummary {
  url: string;
  title: string;
  httpStatus: number;
  responseMs: number;
  excerpt: string;
}

export interface WebsiteDeepAudit {
  url: string;
  domain: string;
  https: boolean;
  httpStatus: number;
  responseMs: number;
  score: number;
  title: string;
  titleLen: number;
  metaDesc: string;
  metaDescLen: number;
  h1List: string[];
  h2Sample: string[];
  hasCanonical: boolean;
  hasViewport: boolean;
  hasOgImage: boolean;
  hasSchemaJsonLd: boolean;
  hasRobotsTxt: boolean;
  hasSitemapXml: boolean;
  totalImages: number;
  missingAltImages: number;
  hasPhoneOrZalo: boolean;
  hasWhatsAppOrTelegram: boolean;
  hasPricingOrBooking: boolean;
  hasEnglishOption: boolean;
  contactHighlights: string[];
  bodyExcerpt: string;
  subpages: CrawledSubpageSummary[];
  strengths: string[];
  issues: string[];
  error?: string;
}

export interface ProjectWebsiteRecord {
  id: string;
  projectId: string;
  name: string;
  url: string;
  role: WebsiteRole;
  notes: string;
  syncToBrain: boolean;
  brainRelPath: string;
  lastStatus: number;
  lastScore: number;
  lastResponseMs: number;
  lastAudit: WebsiteDeepAudit | null;
  lastScannedAt: string | null;
  createdAt: string;
}

interface RawWebsiteRow {
  id: string;
  project_id: string;
  name: string;
  url: string;
  role: WebsiteRole;
  notes: string;
  sync_to_brain: number;
  brain_rel_path: string;
  last_status: number;
  last_score: number;
  last_response_ms: number;
  last_audit_json: string;
  last_scanned_at: string | null;
  created_at: string;
}

function rowToRecord(r: RawWebsiteRow): ProjectWebsiteRecord {
  let audit: WebsiteDeepAudit | null = null;
  if (r.last_audit_json && r.last_audit_json !== "{}") {
    try {
      const parsed = JSON.parse(r.last_audit_json) as WebsiteDeepAudit;
      if (parsed && parsed.url) audit = parsed;
    } catch {
      audit = null;
    }
  }
  return {
    id: r.id,
    projectId: r.project_id,
    name: r.name,
    url: r.url,
    role: r.role,
    notes: r.notes || "",
    syncToBrain: r.sync_to_brain !== 0,
    brainRelPath: r.brain_rel_path || "",
    lastStatus: r.last_status || 0,
    lastScore: r.last_score || 0,
    lastResponseMs: r.last_response_ms || 0,
    lastAudit: audit,
    lastScannedAt: r.last_scanned_at || null,
    createdAt: r.created_at,
  };
}

export function normalizeWebsiteUrl(raw: string): {
  url: string;
  domain: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Vui lòng nhập đường dẫn trang web (VD: https://tenmien.com).");
  }
  const withProto = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new Error("Đường dẫn trang web không hợp lệ.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Chỉ hỗ trợ đường dẫn http:// hoặc https://.");
  }
  const host = parsed.hostname.toLowerCase();
  // Block localhost / private internal hosts for safety
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("Vui lòng nhập địa chỉ trang web công khai (không dùng localhost/IP nội bộ).");
  }

  return {
    url: parsed.toString().replace(/\/+$/, parsed.pathname === "/" ? "" : ""),
    domain: host.replace(/^www\./i, ""),
  };
}

function slugifyDomain(domain: string): string {
  return domain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function decodeHtml(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripNoiseHtml(html: string): string {
  return decodeHtml(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
  );
}

export function listProjectWebsites(projectId?: string): ProjectWebsiteRecord[] {
  const db = getDb();
  const rows = projectId
    ? (db
        .prepare(
          `SELECT * FROM project_websites
           WHERE project_id = ?
           ORDER BY CASE role WHEN 'own' THEN 0 WHEN 'competitor' THEN 1 ELSE 2 END, created_at DESC`
        )
        .all(projectId) as unknown as RawWebsiteRow[])
    : (db
        .prepare(
          `SELECT * FROM project_websites
           ORDER BY project_id ASC, CASE role WHEN 'own' THEN 0 WHEN 'competitor' THEN 1 ELSE 2 END, created_at DESC`
        )
        .all() as unknown as RawWebsiteRow[]);

  return rows.map(rowToRecord);
}

export function getProjectWebsiteById(id: string): ProjectWebsiteRecord | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM project_websites WHERE id = ?")
    .get(id) as unknown as RawWebsiteRow | undefined;
  return row ? rowToRecord(row) : null;
}

export function createProjectWebsite(params: {
  projectId: string;
  name?: string;
  url: string;
  role?: WebsiteRole;
  notes?: string;
  syncToBrain?: boolean;
}): ProjectWebsiteRecord {
  const projectId = params.projectId.trim();
  if (!projectId || !getProjectById(projectId)) {
    throw new Error("Không tìm thấy dự án để gắn trang web.");
  }

  const { url, domain } = normalizeWebsiteUrl(params.url);
  const role: WebsiteRole =
    params.role === "competitor" || params.role === "news" ? params.role : "own";
  const name =
    (params.name || "").trim().slice(0, 80) ||
    (role === "own"
      ? `Web ${domain}`
      : role === "competitor"
      ? `Đối thủ ${domain}`
      : `Nguồn tin ${domain}`);
  const notes = (params.notes || "").trim().slice(0, 500);
  const syncToBrain = params.syncToBrain !== false;

  const db = getDb();
  // Prevent duplicate identical URL inside the same project
  const dup = db
    .prepare(
      "SELECT * FROM project_websites WHERE project_id = ? AND lower(url) = lower(?)"
    )
    .get(projectId, url) as unknown as RawWebsiteRow | undefined;
  if (dup) {
    db.prepare(
      `UPDATE project_websites SET name = ?, role = ?, notes = ?, sync_to_brain = ? WHERE id = ?`
    ).run(name, role, notes, syncToBrain ? 1 : 0, dup.id);
    return getProjectWebsiteById(dup.id)!;
  }

  const id = `web-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO project_websites
      (id, project_id, name, url, role, notes, sync_to_brain, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, projectId, name, url, role, notes, syncToBrain ? 1 : 0, now);

  return getProjectWebsiteById(id)!;
}

export function updateProjectWebsite(
  id: string,
  patch: {
    projectId?: string;
    name?: string;
    url?: string;
    role?: WebsiteRole;
    notes?: string;
    syncToBrain?: boolean;
  }
): ProjectWebsiteRecord {
  const existing = getProjectWebsiteById(id);
  if (!existing) throw new Error("Không tìm thấy trang web đã kết nối.");

  const nextProjectId =
    patch.projectId && getProjectById(patch.projectId.trim())
      ? patch.projectId.trim()
      : existing.projectId;
  const nextUrl = patch.url
    ? normalizeWebsiteUrl(patch.url).url
    : existing.url;
  const nextName =
    typeof patch.name === "string" && patch.name.trim()
      ? patch.name.trim().slice(0, 80)
      : existing.name;
  const nextRole: WebsiteRole =
    patch.role === "own" || patch.role === "competitor" || patch.role === "news"
      ? patch.role
      : existing.role;
  const nextNotes =
    typeof patch.notes === "string"
      ? patch.notes.trim().slice(0, 500)
      : existing.notes;
  const nextSync =
    typeof patch.syncToBrain === "boolean"
      ? patch.syncToBrain
      : existing.syncToBrain;

  const db = getDb();
  db.prepare(
    `UPDATE project_websites
     SET project_id = ?, name = ?, url = ?, role = ?, notes = ?, sync_to_brain = ?
     WHERE id = ?`
  ).run(
    nextProjectId,
    nextName,
    nextUrl,
    nextRole,
    nextNotes,
    nextSync ? 1 : 0,
    id
  );
  return getProjectWebsiteById(id)!;
}

export function deleteProjectWebsite(id: string): void {
  const existing = getProjectWebsiteById(id);
  if (!existing) return;

  // Clean up its synced markdown file in vault if present
  if (existing.brainRelPath) {
    try {
      const abs = path.join(VAULT_ROOT, existing.brainRelPath);
      if (fs.existsSync(abs)) {
        fs.unlinkSync(abs);
      }
    } catch {
      // ignore
    }
  }

  const db = getDb();
  db.prepare("DELETE FROM project_websites WHERE id = ?").run(id);
}

async function fetchHtmlQuick(url: string, timeoutMs = 12_000): Promise<{
  ok: boolean;
  status: number;
  ms: number;
  contentType: string;
  html: string;
}> {
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 PotatoOS/1.0",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const ms = Date.now() - t0;
  const ct = res.headers.get("content-type") || "";
  const html = ct.toLowerCase().includes("html") || ct.toLowerCase().includes("xml")
    ? (await res.text()).slice(0, 240_000)
    : "";
  return { ok: res.ok, status: res.status, ms, contentType: ct, html };
}

async function checkUrlExists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": "PotatoOS-Auditor/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(6_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function discoverKeySubpages(
  baseUrl: string,
  html: string,
  extraNotes: string
): string[] {
  const origin = new URL(baseUrl).origin;
  const host = new URL(baseUrl).hostname.replace(/^www\./i, "");
  const candidates: string[] = [];
  const seen = new Set<string>([baseUrl.replace(/\/+$/, "")]);

  // 1. Explicit subpages mentioned by user in notes (e.g. "/bang-gia", "https://.../xe-dien")
  const noteTokens = extraNotes
    .split(/[\s,\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith("/") || /^https?:\/\//i.test(s));
  for (const tok of noteTokens) {
    try {
      const abs = tok.startsWith("/") ? `${origin}${tok}` : tok;
      const u = new URL(abs);
      if (u.hostname.replace(/^www\./i, "") === host) {
        const clean = `${u.origin}${u.pathname}`.replace(/\/+$/, "");
        if (!seen.has(clean)) {
          seen.add(clean);
          candidates.push(clean);
        }
      }
    } catch {
      // ignore
    }
  }

  // 2. Auto-discover high-value internal links (pricing, bikes, rooms, services, booking, contact, about)
  const priorityPattern =
    /(bang-gia|gia-thue|pricing|price|xe-dien|electric|scooter|bike|motorbike|thue-xe|rental|dich-vu|service|san-pham|product|phong|room|menu|lien-he|contact|gioi-thieu|about|faq|chinh-sach|policy|book)/i;
  const hrefRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = hrefRegex.exec(html)) !== null) {
    const href = m[1].trim();
    if (
      !href ||
      href.startsWith("mailto:") ||
      href.startsWith("tel:") ||
      href.startsWith("javascript:") ||
      /\.(png|jpe?g|webp|gif|svg|pdf|zip|css|js)$/i.test(href)
    ) {
      continue;
    }
    try {
      const u = new URL(href, baseUrl);
      if (u.hostname.replace(/^www\./i, "") !== host) continue;
      if (u.pathname === "/" || u.pathname.length < 2) continue;
      if (!priorityPattern.test(u.pathname)) continue;
      const clean = `${u.origin}${u.pathname}`.replace(/\/+$/, "");
      if (!seen.has(clean)) {
        seen.add(clean);
        candidates.push(clean);
      }
      if (candidates.length >= 4) break;
    } catch {
      // ignore
    }
  }

  return candidates.slice(0, 4);
}

export async function crawlProjectWebsite(
  rawUrl: string,
  extraNotes = ""
): Promise<WebsiteDeepAudit> {
  const { url, domain } = normalizeWebsiteUrl(rawUrl);
  const origin = new URL(url).origin;
  const https = url.startsWith("https://");

  try {
    const [home, hasRobotsTxt, hasSitemapXml] = await Promise.all([
      fetchHtmlQuick(url, 15_000),
      checkUrlExists(`${origin}/robots.txt`),
      checkUrlExists(`${origin}/sitemap.xml`),
    ]);

    const html = home.html;
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? decodeHtml(titleMatch[1]) : "";

    const metaDescMatch =
      html.match(
        /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i
      ) ||
      html.match(
        /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i
      );
    const metaDesc = metaDescMatch ? decodeHtml(metaDescMatch[1]) : "";

    const h1List = Array.from(html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi))
      .map((m) => decodeHtml(m[1]))
      .filter(Boolean)
      .slice(0, 4);

    const h2Sample = Array.from(html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi))
      .map((m) => decodeHtml(m[1]))
      .filter(Boolean)
      .slice(0, 8);

    const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(html);
    const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
    const hasOgImage = /<meta[^>]+property=["']og:image["']/i.test(html);
    const hasSchemaJsonLd = /application\/ld\+json/i.test(html);

    const imgTags = html.match(/<img\b[^>]*>/gi) || [];
    const totalImages = imgTags.length;
    const missingAltImages = imgTags.filter(
      (tag) => !/\balt=["'][^"']+["']/i.test(tag)
    ).length;

    const cleanBody = stripNoiseHtml(html);

    const hasPhoneOrZalo =
      /zalo\.me|zalo|tel:|hotline|\b0[35789]\d[\d.\s-]{7,10}\b/i.test(html);
    const hasWhatsAppOrTelegram =
      /wa\.me|whatsapp|t\.me|telegram/i.test(html);
    const hasPricingOrBooking =
      /bảng giá|giá thuê|đặt xe|đặt phòng|book now|pricing|rent now|vnd|\/ngày|\/tháng|\/day|\/month/i.test(
        cleanBody
      );
    const hasEnglishOption =
      /\b(english|\/en\/|lang=["']en|rent|electric motorbike|scooter rental|Doanh nghiệp)\b/i.test(
        html
      );

    // Extract contact highlights (phones / emails / Zalo / WhatsApp)
    const contacts = new Set<string>();
    const phoneMatches = cleanBody.match(/(?:\+84|0)[35789]\d[\d.\s-]{7,10}/g) || [];
    phoneMatches.slice(0, 3).forEach((p) => contacts.add(p.trim()));
    const emailMatches =
      cleanBody.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    emailMatches.slice(0, 2).forEach((e) => contacts.add(e.trim()));

    // Crawl up to 3 high-value subpages (pricing, bike catalog, contact, about)
    const subpageUrls = discoverKeySubpages(url, html, extraNotes).slice(0, 3);
    const subpages: CrawledSubpageSummary[] = [];
    if (subpageUrls.length > 0) {
      const subRes = await Promise.all(
        subpageUrls.map(async (subUrl) => {
          try {
            const r = await fetchHtmlQuick(subUrl, 10_000);
            if (!r.html) return null;
            const tM = r.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            const subTitle = tM ? decodeHtml(tM[1]) : subUrl;
            return {
              url: subUrl,
              title: subTitle,
              httpStatus: r.status,
              responseMs: r.ms,
              excerpt: stripNoiseHtml(r.html).slice(0, 1200),
            };
          } catch {
            return null;
          }
        })
      );
      for (const s of subRes) {
        if (s) subpages.push(s);
      }
    }

    // Score calculation (0 - 100) + Vietnamese Strengths & Issues
    let score = 0;
    const strengths: string[] = [];
    const issues: string[] = [];

    if (home.status >= 200 && home.status < 400) {
      score += 15;
    } else {
      issues.push(`Trang trả mã HTTP ${home.status} — cần kiểm tra lại máy chủ.`);
    }

    if (https) {
      score += 10;
      strengths.push("Có chứng chỉ bảo mật HTTPS.");
    } else {
      issues.push("Chưa chạy HTTPS — nên bật SSL để tăng độ tin cậy & SEO Google.");
    }

    if (home.ms <= 1200) {
      score += 12;
      strengths.push(`Tốc độ phản hồi nhanh (${home.ms}ms).`);
    } else if (home.ms <= 2500) {
      score += 7;
      issues.push(`Tốc độ tải trung bình (${home.ms}ms) — nên tối ưu ảnh & cache dưới 1.200ms.`);
    } else {
      score += 2;
      issues.push(`Tốc độ tải chậm (${home.ms}ms) — khách quốc tế dễ thoát trang.`);
    }

    if (title.length >= 25 && title.length <= 68) {
      score += 10;
      strengths.push(`Thẻ Title chuẩn SEO (${title.length} ký tự).`);
    } else if (title.length > 0) {
      score += 5;
      issues.push(
        `Title hiện dài ${title.length} ký tự (chuẩn SEO tốt nhất từ 30–65 ký tự).`
      );
    } else {
      issues.push("Thiếu thẻ <title> trên trang chủ.");
    }

    if (metaDesc.length >= 70 && metaDesc.length <= 165) {
      score += 10;
      strengths.push(`Meta Description đạt chuẩn (${metaDesc.length} ký tự).`);
    } else if (metaDesc.length > 0) {
      score += 5;
      issues.push(
        `Meta Description dài ${metaDesc.length} ký tự (nên viết khoảng 120–160 ký tự có kêu gọi hành động).`
      );
    } else {
      issues.push("Thiếu Meta Description — Google sẽ tự cắt chữ lộn xộn ngoài kết quả tìm kiếm.");
    }

    if (h1List.length === 1) {
      score += 8;
      strengths.push("Cấu trúc H1 chuẩn (đúng 1 thẻ H1 chính).");
    } else if (h1List.length === 0) {
      issues.push("Thiếu thẻ tiêu đề chính H1 trên trang.");
    } else {
      score += 4;
      issues.push(`Có tới ${h1List.length} thẻ H1 — nên giữ đúng 1 H1 chính cho mỗi trang.`);
    }

    if (hasViewport) {
      score += 7;
    } else {
      issues.push("Thiếu thẻ mobile viewport — hiển thị trên điện thoại có thể bị vỡ.");
    }

    if (hasCanonical && hasOgImage) {
      score += 6;
      strengths.push("Đã gắn Canonical & ảnh chia sẻ OG:Image.");
    } else {
      if (!hasCanonical) issues.push("Thiếu thẻ Canonical chống trùng lặp nội dung SEO.");
      if (!hasOgImage) issues.push("Thiếu thẻ og:image (chia sẻ link lên Zalo/Facebook chưa đẹp).");
      score += hasCanonical || hasOgImage ? 3 : 0;
    }

    if (hasSitemapXml || hasRobotsTxt || hasSchemaJsonLd) {
      score += 6;
      if (hasSchemaJsonLd) strengths.push("Có dữ liệu cấu trúc Schema (JSON-LD) tốt cho SEO.");
    } else {
      issues.push("Chưa thấy sitemap.xml / Schema JSON-LD để Google index nhanh.");
    }

    if (totalImages > 0 && missingAltImages === 0) {
      score += 4;
    } else if (missingAltImages > 0) {
      issues.push(
        `Có ${missingAltImages}/${totalImages} hình ảnh đang thiếu thuộc tính alt (mất điểm SEO hình ảnh).`
      );
    }

    if (hasPhoneOrZalo || hasWhatsAppOrTelegram) {
      score += 6;
      strengths.push(
        hasWhatsAppOrTelegram
          ? "Có sẵn kênh nhắn nhanh WhatsApp/Telegram rất hợp khách Doanh nghiệp."
          : "Có Hotline/Zalo đặt nhanh (nên gắn thêm nút WhatsApp cho khách Tây)."
      );
    } else {
      issues.push("Chưa thấy rõ nút Hotline / Zalo / WhatsApp để khách nhắn đặt ngay.");
    }

    if (hasPricingOrBooking) {
      score += 6;
      strengths.push("Có hiển thị thông tin bảng giá hoặc đặt dịch vụ trực tiếp.");
    } else {
      issues.push("Chưa thấy rõ bảng giá hoặc nút Đặt ngay trên trang chủ.");
    }

    if (!hasEnglishOption) {
      issues.push("Chưa thấy rõ phiên bản Tiếng Anh — khách Doanh nghiệp rất cần bảng giá & điều khoản tiếng Anh.");
    }

    return {
      url,
      domain,
      https,
      httpStatus: home.status,
      responseMs: home.ms,
      score: Math.min(100, Math.max(0, score)),
      title,
      titleLen: title.length,
      metaDesc,
      metaDescLen: metaDesc.length,
      h1List,
      h2Sample,
      hasCanonical,
      hasViewport,
      hasOgImage,
      hasSchemaJsonLd,
      hasRobotsTxt,
      hasSitemapXml,
      totalImages,
      missingAltImages,
      hasPhoneOrZalo,
      hasWhatsAppOrTelegram,
      hasPricingOrBooking,
      hasEnglishOption,
      contactHighlights: Array.from(contacts),
      bodyExcerpt: cleanBody.slice(0, 2600),
      subpages,
      strengths,
      issues,
    };
  } catch (err) {
    return {
      url,
      domain,
      https,
      httpStatus: 0,
      responseMs: 0,
      score: 0,
      title: "",
      titleLen: 0,
      metaDesc: "",
      metaDescLen: 0,
      h1List: [],
      h2Sample: [],
      hasCanonical: false,
      hasViewport: false,
      hasOgImage: false,
      hasSchemaJsonLd: false,
      hasRobotsTxt: false,
      hasSitemapXml: false,
      totalImages: 0,
      missingAltImages: 0,
      hasPhoneOrZalo: false,
      hasWhatsAppOrTelegram: false,
      hasPricingOrBooking: false,
      hasEnglishOption: false,
      contactHighlights: [],
      bodyExcerpt: "",
      subpages: [],
      strengths: [],
      issues: [
        `Không thể kết nối tới trang web (${
          err instanceof Error ? err.message : "Timeout hoặc chặn bot"
        }).`,
      ],
      error: err instanceof Error ? err.message : "Không thể tải trang web.",
    };
  }
}

export async function scanAndSyncProjectWebsite(
  id: string
): Promise<ProjectWebsiteRecord> {
  const site = getProjectWebsiteById(id);
  if (!site) throw new Error("Không tìm thấy trang web đã kết nối.");

  const audit = await crawlProjectWebsite(site.url, site.notes);
  const now = new Date().toISOString();
  const proj = getProjectById(site.projectId);
  const roleLabel =
    site.role === "own"
      ? "Website chính của dự án"
      : site.role === "competitor"
      ? "Website đối thủ cạnh tranh"
      : "Trang tin / Nguồn tham khảo";

  let brainRelPath = site.brainRelPath;
  if (site.syncToBrain && proj && !audit.error) {
    const slug = slugifyDomain(audit.domain) || site.id;
    const prefix =
      site.role === "own"
        ? "website-cua-anh"
        : site.role === "competitor"
        ? "website-doi-thu"
        : "website-nguon";
    brainRelPath = `${site.projectId}/public/${prefix}-${slug}.md`;

    const mdLines: string[] = [
      `# ${site.name} (${audit.domain})`,
      "",
      `> **Vai trò:** ${roleLabel} · **Dự án:** ${proj.name}`,
      `> **Đường dẫn:** ${audit.url} · **Quét lần cuối:** ${now.slice(0, 16).replace("T", " ")} UTC`,
      `> **Điểm SEO & Vận hành:** **${audit.score}/100** · HTTP ${audit.httpStatus} · Tốc độ phản hồi **${audit.responseMs}ms**`,
      "",
      "## 1. Thông số SEO & Vận hành trực tiếp",
      `- **Title (${audit.titleLen} ký tự):** ${audit.title || "(Thiếu)"}`,
      `- **Meta Description (${audit.metaDescLen} ký tự):** ${audit.metaDesc || "(Thiếu)"}`,
      `- **H1:** ${audit.h1List.join(" | ") || "(Thiếu)"}`,
      `- **Các mục H2 chính:** ${audit.h2Sample.join(" · ") || "(Chưa có)"}`,
      `- **Kỹ thuật:** HTTPS=${audit.https ? "Có" : "Thiếu"}, Mobile Viewport=${audit.hasViewport ? "Có" : "Thiếu"}, Canonical=${audit.hasCanonical ? "Có" : "Thiếu"}, OG:Image=${audit.hasOgImage ? "Có" : "Thiếu"}, Schema=${audit.hasSchemaJsonLd ? "Có" : "Thiếu"}, Sitemap=${audit.hasSitemapXml ? "Có" : "Thiếu"}`,
      `- **Ảnh:** ${audit.totalImages} ảnh (thiếu alt: ${audit.missingAltImages})`,
      `- **Chuyển đổi khách Doanh nghiệp:** Hotline/Zalo=${audit.hasPhoneOrZalo ? "Có" : "Chưa rõ"}, WhatsApp/Telegram=${audit.hasWhatsAppOrTelegram ? "Có" : "Chưa có"}, Bảng giá/Đặt ngay=${audit.hasPricingOrBooking ? "Có" : "Chưa rõ"}, Tiếng Anh=${audit.hasEnglishOption ? "Có" : "Chưa thấy"}`,
      ...(audit.contactHighlights.length > 0
        ? [`- **Thông tin liên hệ tìm thấy:** ${audit.contactHighlights.join(" · ")}`]
        : []),
      "",
    ];

    if (audit.strengths.length > 0) {
      mdLines.push("## 2. Điểm mạnh hiện tại");
      audit.strengths.forEach((s) => mdLines.push(`- ${s}`));
      mdLines.push("");
    }

    if (audit.issues.length > 0) {
      mdLines.push("## 3. Các điểm cần tối ưu ngay (SEO / Vận hành / Chuyển đổi)");
      audit.issues.forEach((iss) => mdLines.push(`- ${iss}`));
      mdLines.push("");
    }

    if (site.notes) {
      mdLines.push("## 4. Ghi chú từ Founder");
      mdLines.push(site.notes);
      mdLines.push("");
    }

    mdLines.push("## 5. Nội dung thực tế đang hiển thị trên trang chủ");
    mdLines.push(audit.bodyExcerpt || "(Không trích xuất được nội dung văn bản)");
    mdLines.push("");

    if (audit.subpages.length > 0) {
      mdLines.push("## 6. Các trang con quan trọng đã quét (Bảng giá / Dịch vụ / Liên hệ)");
      for (const sp of audit.subpages) {
        mdLines.push(`### ${sp.title} (${sp.url})`);
        mdLines.push(sp.excerpt);
        mdLines.push("");
      }
    }

    writeVaultFileAuthorized(
      brainRelPath,
      mdLines.join("\n"),
      `vault: sync connected website ${audit.domain} into ${site.projectId}`
    );
  }

  const db = getDb();
  db.prepare(
    `UPDATE project_websites
     SET brain_rel_path = ?, last_status = ?, last_score = ?, last_response_ms = ?, last_audit_json = ?, last_scanned_at = ?
     WHERE id = ?`
  ).run(
    brainRelPath,
    audit.httpStatus,
    audit.score,
    audit.responseMs,
    JSON.stringify(audit),
    now,
    id
  );

  return getProjectWebsiteById(id)!;
}
