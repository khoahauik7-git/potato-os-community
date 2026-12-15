import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getDb, getSetting, setSetting, type UserRecord } from "./db";
import {
  getProjectById,
  listDynamicAssistants,
  MASTER_PROJECT_ID,
} from "./projects";
import {
  listAccessibleVaultFiles,
  readMasterMemoryRules,
  VAULT_ROOT,
  writeVaultFileAuthorized,
} from "./vault";
import {
  ensureMuseAccountShim,
  getMuseAccountsLiveStatus,
  runWithMuseAccountLock,
  selectMuseAccountForCall,
} from "./muse";
import { listProjectWebsites, type ProjectWebsiteRecord } from "./websites";
import {
  extractFacebookGroupQueryToken,
  listProjectRefLinks,
  markRefLinksScouted,
  scrapeLatestHeadlinesFromPage,
  type ProjectRefLinkRecord,
} from "./ref-links";

export interface BriefingArticle {
  id: string;
  title: string;
  teaser: string;
  detailBody: string;
  projectInsight: string;
  tag: string;
  sourceName: string;
  sourceUrl: string;
  publishedAt: string;
}

export interface DailyBriefingRecord {
  id: string;
  projectId: string;
  briefingDate: string;
  keywords: string;
  sources: string[];
  museAccountName: string;
  items: BriefingArticle[];
  createdAt: string;
}

interface RawRssItem {
  index: number;
  title: string;
  link: string;
  pubDate: string;
  sourceName: string;
  snippet: string;
}

const DEFAULT_PROJECT_NEWS_KEYWORDS: Record<string, string> = {
  "00-ecosystem":
    "công nghệ AI mới nhất OR quản trị doanh nghiệp OR tự động hóa vận hành",
  "01-du-an-mau":
    "xu hướng kinh doanh Việt Nam OR marketing số OR tối ưu SEO website",
  free: "công nghệ AI mới nhất OR kinh doanh khởi nghiệp Việt Nam",
};

export function getLocalDateStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(d.getDate()).padStart(2, "0")}`;
}

export function isDefaultBriefingKeyword(
  projectId: string,
  kw: string
): boolean {
  const trimmed = kw.trim();
  if (!trimmed) return true;
  const def = (DEFAULT_PROJECT_NEWS_KEYWORDS[projectId] || "").trim();
  return Boolean(def && trimmed === def);
}

export function resolveEffectiveBriefingKeywords(
  projectId: string,
  chatDerivedQuery: string,
  explicitCustomKw?: string
): string {
  const explicit = (explicitCustomKw || "").trim();
  if (explicit && !isDefaultBriefingKeyword(projectId, explicit)) {
    return explicit;
  }
  const saved = getSetting(`briefing_kw_${projectId}`).trim();
  const hasRealSavedCustom = Boolean(
    saved && !isDefaultBriefingKeyword(projectId, saved)
  );
  if (hasRealSavedCustom) return saved;
  if (chatDerivedQuery.trim()) return chatDerivedQuery.trim();
  return getProjectBriefingKeywords(projectId);
}

export function getProjectBriefingKeywords(projectId: string): string {
  const saved = getSetting(`briefing_kw_${projectId}`).trim();
  if (saved) return saved;
  if (DEFAULT_PROJECT_NEWS_KEYWORDS[projectId]) {
    return DEFAULT_PROJECT_NEWS_KEYWORDS[projectId];
  }
  const proj = getProjectById(projectId);
  if (proj) {
    return `${proj.shortName} ${proj.tagline}`.trim().slice(0, 120);
  }
  return DEFAULT_PROJECT_NEWS_KEYWORDS["00-ecosystem"];
}

export function setProjectBriefingKeywords(
  projectId: string,
  keywords: string
): void {
  setSetting(`briefing_kw_${projectId}`, keywords.trim().slice(0, 220));
}

export function getProjectBriefingSources(projectId: string): string[] {
  const raw = getSetting(`briefing_src_${projectId}`).trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((s) => String(s || "").trim())
        .filter(Boolean)
        .slice(0, 15);
    }
  } catch {
    return raw
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 15);
  }
  return [];
}

export function setProjectBriefingSources(
  projectId: string,
  sources: string[]
): string[] {
  const cleaned = Array.from(
    new Set(
      sources
        .map((s) => s.trim())
        .filter((s) => s.length >= 3)
        .slice(0, 15)
    )
  );
  setSetting(`briefing_src_${projectId}`, JSON.stringify(cleaned));
  return cleaned;
}

export async function checkMuseConnectedForBriefing(): Promise<{
  connected: boolean;
  reason?: string;
  readyCount: number;
}> {
  if (getSetting("muse_enabled") !== "true") {
    return {
      connected: false,
      reason: "Hiện chưa kết nối Muse",
      readyCount: 0,
    };
  }

  const accounts = await getMuseAccountsLiveStatus();
  const enabled = accounts.filter((a) => a.enabled);
  const ready = enabled.filter((a) => a.running || a.profileReady);

  if (ready.length === 0) {
    return {
      connected: false,
      reason: "Hiện chưa kết nối Muse",
      readyCount: 0,
    };
  }

  return {
    connected: true,
    readyCount: ready.length,
  };
}

export function getCachedDailyBriefing(
  projectId: string,
  dateStr = getLocalDateStr()
): DailyBriefingRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, project_id, briefing_date, keywords, muse_account_name, items_json, created_at
       FROM daily_briefings
       WHERE project_id = ? AND briefing_date = ?`
    )
    .get(projectId, dateStr) as
    | {
        id: string;
        project_id: string;
        briefing_date: string;
        keywords: string;
        muse_account_name: string;
        items_json: string;
        created_at: string;
      }
    | undefined;

  if (!row) return null;
  try {
    const items = JSON.parse(row.items_json) as BriefingArticle[];
    if (!Array.isArray(items) || items.length === 0) return null;
    return {
      id: row.id,
      projectId: row.project_id,
      briefingDate: row.briefing_date,
      keywords: row.keywords,
      sources: getProjectBriefingSources(projectId),
      museAccountName: row.muse_account_name,
      items,
      createdAt: row.created_at,
    };
  } catch {
    return null;
  }
}

function decodeHtmlEntities(str: string): string {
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

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  return m ? decodeHtmlEntities(m[1]) : "";
}

function formatRelativeVi(pubDateStr: string): string {
  const ts = Date.parse(pubDateStr);
  if (Number.isNaN(ts)) return "Hôm nay";
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} giờ trước`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay} ngày trước`;
}

function parseRssXmlToItems(
  xml: string,
  fallbackSource: string,
  maxItems = 8
): Omit<RawRssItem, "index">[] {
  const itemMatches =
    xml.match(/<item>[\s\S]*?<\/item>/gi) ||
    xml.match(/<entry>[\s\S]*?<\/entry>/gi) ||
    [];
  const out: Omit<RawRssItem, "index">[] = [];

  for (const block of itemMatches) {
    const rawTitle = extractXmlTag(block, "title");
    let link = extractXmlTag(block, "link");
    if (!link) {
      const hrefMatch = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (hrefMatch) link = hrefMatch[1];
    }
    const pubDate =
      extractXmlTag(block, "pubDate") ||
      extractXmlTag(block, "updated") ||
      extractXmlTag(block, "published");
    const sourceName = extractXmlTag(block, "source") || fallbackSource;
    const desc =
      extractXmlTag(block, "description") || extractXmlTag(block, "summary");

    if (!rawTitle || !link) continue;
    const cleanTitle = rawTitle.replace(/\s+-\s+[^-]+$/, "").trim() || rawTitle;

    out.push({
      title: cleanTitle,
      link,
      pubDate: formatRelativeVi(pubDate),
      sourceName,
      snippet: desc.slice(0, 260),
    });
    if (out.length >= maxItems) break;
  }
  return out;
}

function extractDomain(rawSource: string): string | null {
  try {
    const normalized = /^https?:\/\//i.test(rawSource)
      ? rawSource
      : `https://${rawSource}`;
    const u = new URL(normalized);
    return u.hostname.replace(/^www\./i, "");
  } catch {
    return null;
  }
}

async function fetchSingleConnectedSource(
  rawSource: string,
  keywords: string
): Promise<Omit<RawRssItem, "index">[]> {
  const trimmed = rawSource.trim();
  if (!trimmed) return [];

  const isDirectRss =
    /\.(rss|xml)(\?|$)/i.test(trimmed) ||
    /\/(rss|feed)(\/|$|\?)/i.test(trimmed);

  // 1. Direct RSS / Atom URL connected by the user
  if (isDirectRss) {
    try {
      const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PotatoOS/1.0",
          Accept: "application/rss+xml, application/xml, text/xml",
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) {
        const xml = await res.text();
        const domain = extractDomain(url) || "RSS";
        const parsed = parseRssXmlToItems(xml, domain, 6);
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // fall through to domain search
    }
  }

  // 2. Website / Domain connected by the user -> query recent articles from that site
  const domain = extractDomain(trimmed);
  if (domain) {
    try {
      const shortKw = keywords.split(/\s+OR\s+/i)[0]?.trim() || "";
      const siteQuery = shortKw
        ? `site:${domain} (${shortKw}) when:14d`
        : `site:${domain} when:14d`;
      const gUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(
        siteQuery
      )}&hl=vi&gl=VN&ceid=VN:vi`;
      const res = await fetch(gUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PotatoOS/1.0",
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) {
        const xml = await res.text();
        const parsed = parseRssXmlToItems(xml, domain, 5);
        if (parsed.length > 0) return parsed;
      }

      // If strict keyword returned 0 on that domain, scan latest articles on that domain without keyword filter
      const gUrlBroad = `https://news.google.com/rss/search?q=${encodeURIComponent(
        `site:${domain} when:14d`
      )}&hl=vi&gl=VN&ceid=VN:vi`;
      const resBroad = await fetch(gUrlBroad, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PotatoOS/1.0",
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (resBroad.ok) {
        const xml = await resBroad.text();
        const parsed = parseRssXmlToItems(xml, domain, 4);
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
  }

  return [];
}

export async function fetchRawNewsForProject(
  keywords: string,
  connectedSources: string[],
  maxItems = 12
): Promise<RawRssItem[]> {
  const combined: Omit<RawRssItem, "index">[] = [];
  const seenTitles = new Set<string>();

  const pushUnique = (list: Omit<RawRssItem, "index">[]) => {
    for (const item of list) {
      const key = item.title.toLowerCase().slice(0, 60);
      if (seenTitles.has(key)) continue;
      seenTitles.add(key);
      combined.push(item);
      if (combined.length >= maxItems) break;
    }
  };

  // A. First scan connected websites / RSS feeds configured in Potato OS
  if (connectedSources.length > 0) {
    const sourceBatches = await Promise.all(
      connectedSources
        .slice(0, 6)
        .map((src) => fetchSingleConnectedSource(src, keywords))
    );
    for (const batch of sourceBatches) {
      pushUnique(batch);
      if (combined.length >= maxItems) break;
    }
  }

  // B. Supplement with broad topic search (so even with 0 connected sites, Muse gets real fresh articles!)
  if (combined.length < 8) {
    try {
      const q = keywords.trim() || "Doanh nghiệp Việt Nam";
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
        `${q} when:7d`
      )}&hl=vi&gl=VN&ceid=VN:vi`;
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PotatoOS/1.0",
          Accept: "application/rss+xml, application/xml, text/xml",
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const xml = await res.text();
        pushUnique(parseRssXmlToItems(xml, "Tin tổng hợp", maxItems));
      }
    } catch {
      // ignore — Muse can still autonomously search web below!
    }
  }

  return combined.slice(0, maxItems).map((item, idx) => ({
    ...item,
    index: idx + 1,
  }));
}

function tryParseMuseJson(rawReply: string): Array<{
  index?: number;
  title?: string;
  teaser?: string;
  detailBody?: string;
  projectInsight?: string;
  tag?: string;
  sourceName?: string;
  sourceUrl?: string;
}> | null {
  const trimmed = rawReply.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : trimmed).trim();

  const start = candidate.indexOf("[");
  const end = candidate.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

interface WebsiteAuditSignal {
  url: string;
  domain: string;
  httpStatus: number;
  responseMs: number;
  title: string;
  titleLen: number;
  metaDesc: string;
  metaDescLen: number;
  h1List: string[];
  h2Sample: string[];
  hasCanonical: boolean;
  hasOgImage: boolean;
  totalImages: number;
  missingAltImages: number;
  hasPhoneOrZalo: boolean;
  hasPricingOrBooking: boolean;
  bodyExcerpt: string;
}

async function scanConnectedWebsiteSignals(
  rawUrl: string
): Promise<WebsiteAuditSignal | null> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/\.(rss|xml)(\?|$)/i.test(trimmed)) return null;

  const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const domain = extractDomain(url);
  if (!domain) return null;

  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 PotatoOS-Auditor/1.0",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(12_000),
    });
    const responseMs = Date.now() - t0;
    const ct = res.headers.get("content-type") || "";
    if (!ct.toLowerCase().includes("html")) return null;

    const html = (await res.text()).slice(0, 180_000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : "";

    const metaDescMatch =
      html.match(
        /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i
      ) ||
      html.match(
        /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i
      );
    const metaDesc = metaDescMatch ? decodeHtmlEntities(metaDescMatch[1]) : "";

    const h1List = Array.from(html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi))
      .map((m) => decodeHtmlEntities(m[1]))
      .filter(Boolean)
      .slice(0, 3);

    const h2Sample = Array.from(html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi))
      .map((m) => decodeHtmlEntities(m[1]))
      .filter(Boolean)
      .slice(0, 6);

    const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(html);
    const hasOgImage = /<meta[^>]+property=["']og:image["']/i.test(html);

    const imgTags = html.match(/<img\b[^>]*>/gi) || [];
    const totalImages = imgTags.length;
    const missingAltImages = imgTags.filter(
      (tag) => !/\balt=["'][^"']+["']/i.test(tag)
    ).length;

    const cleanBody = decodeHtmlEntities(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
    );

    const hasPhoneOrZalo =
      /zalo|whatsapp|tel:|hotline|\b0[35789]\d{8}\b/i.test(html);
    const hasPricingOrBooking =
      /bảng giá|đặt phòng|đặt xe|book now|pricing|giá thuê|liên hệ|contact/i.test(
        cleanBody
      );

    return {
      url,
      domain,
      httpStatus: res.status,
      responseMs,
      title,
      titleLen: title.length,
      metaDesc,
      metaDescLen: metaDesc.length,
      h1List,
      h2Sample,
      hasCanonical,
      hasOgImage,
      totalImages,
      missingAltImages,
      hasPhoneOrZalo,
      hasPricingOrBooking,
      bodyExcerpt: cleanBody.slice(0, 520),
    };
  } catch {
    return null;
  }
}

function getAssistantAliasesForProject(projectId: string): string[] {
  const aliases = new Set<string>([projectId]);
  if (projectId === MASTER_PROJECT_ID) aliases.add("ecosystem");
  const allAssts = listDynamicAssistants();
  for (const a of allAssts) {
    if (a.projectId === projectId || a.id === projectId || a.focusBu === projectId) {
      aliases.add(a.id);
      if (a.projectId) aliases.add(a.projectId);
    }
  }
  return Array.from(aliases);
}

function cleanChatToSearchPhrase(rawMsg: string): string {
  return rawMsg
    .replace(/\s+/g, " ")
    .replace(
      /\b(ghi\s*nhớ|nhớ|lưu\s*ý|cho\s*anh|giúp\s*anh|cho\s*em|dự\s*án\s*này|ở\s*dự\s*án\s*này|chỉ\s*nói\s*về|nói\s*về|nội\s*dung|tập\s*trung\s*vào|tìm\s*hiểu\s*về|thôi\s*nhé|nhé|nha|nhỉ|đi|ạ|em\s*ơi|anh\s*muốn)\b/gi,
      " "
    )
    .replace(/[.,!?;:"'()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 110);
}

export interface ProjectChatContextForBriefing {
  latestUserMessageAt: string | null;
  userFocusLines: string[];
  chatTranscript: string;
  derivedSearchQuery: string;
}

export function readProjectChatContextForBriefing(
  userId: string,
  projectId: string
): ProjectChatContextForBriefing {
  const db = getDb();
  const aliases = getAssistantAliasesForProject(projectId);
  const placeholders = aliases.map(() => "?").join(", ");

  const rows = db
    .prepare(
      `SELECT m.role, m.content, m.created_at
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.user_id = ? AND c.assistant_id IN (${placeholders})
       ORDER BY m.created_at DESC
       LIMIT 12`
    )
    .all(userId, ...aliases) as Array<{
    role: string;
    content: string;
    created_at: string;
  }>;

  const wmRows = db
    .prepare(
      `SELECT topic, summary, created_at
       FROM working_memory
       WHERE user_id = ? AND (bu_id = ? OR assistant_id IN (${placeholders}))
       ORDER BY created_at DESC
       LIMIT 5`
    )
    .all(userId, projectId, ...aliases) as Array<{
    topic: string;
    summary: string;
    created_at: string;
  }>;

  const userRows = rows.filter((r) => r.role === "user");
  const latestUserMessageAt = userRows[0]?.created_at || null;

  const userFocusLines = userRows
    .slice(0, 5)
    .reverse()
    .map((r) => r.content.replace(/\s+/g, " ").trim().slice(0, 260))
    .filter(Boolean);

  const derivedParts = userRows
    .slice(0, 3)
    .map((r) => cleanChatToSearchPhrase(r.content))
    .filter((s) => s.length >= 6);
  const derivedSearchQuery = derivedParts[0] || "";

  const transcriptBlocks: string[] = [];
  if (rows.length > 0) {
    const chrono = [...rows].reverse();
    transcriptBlocks.push(
      chrono
        .map(
          (r) =>
            `${r.role === "user" ? "Founder (Founder)" : "Trợ lý AI"}: ${r.content
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 380)}`
        )
        .join("\n")
    );
  }
  if (wmRows.length > 0) {
    transcriptBlocks.push(
      `[Ghi nhận Working Memory gần đây]\n` +
        wmRows
          .map(
            (w) =>
              `- ${w.topic}: ${w.summary.replace(/\s+/g, " ").trim().slice(0, 220)}`
          )
          .join("\n")
    );
  }

  return {
    latestUserMessageAt,
    userFocusLines,
    chatTranscript: transcriptBlocks.join("\n\n").slice(0, 2600),
    derivedSearchQuery,
  };
}

function readProjectBrainContextForBriefing(
  user: UserRecord,
  projectId: string
): { brainExcerpt: string; brainFileCount: number } {
  if (projectId === "free") {
    return { brainExcerpt: "", brainFileCount: 0 };
  }

  const proj = getProjectById(projectId);
  const linked = proj?.linkedProjects || [];
  const allAccessible = listAccessibleVaultFiles(user);

  const ownFiles = allAccessible.filter(
    (f) =>
      f.section === projectId &&
      !f.relPath.endsWith("/ban-tin-muse-moi-nhat.md")
  );
  const linkedFiles =
    linked.length > 0
      ? allAccessible
          .filter(
            (f) =>
              linked.includes(f.section) &&
              f.visibility === "public" &&
              !f.relPath.endsWith("/ban-tin-muse-moi-nhat.md")
          )
          .slice(0, 2)
      : [];

  const picked = [...ownFiles.slice(0, 4), ...linkedFiles];
  const blocks: string[] = [];

  const masterMem = readMasterMemoryRules(user);
  if (masterMem) {
    blocks.push(`[Não Tổng · MEMORY.md]\n${masterMem.slice(0, 600)}`);
  }

  for (const f of picked) {
    try {
      const content = fs.readFileSync(path.join(VAULT_ROOT, f.relPath), "utf8");
      blocks.push(
        `[${f.sectionLabel} · ${f.title}]\n${content.slice(0, 850)}`
      );
    } catch {
      // ignore
    }
  }

  return {
    brainExcerpt: blocks.join("\n\n---\n\n").slice(0, 3600),
    brainFileCount: picked.length,
  };
}

function syncBriefingToProjectVault(params: {
  projectId: string;
  projectName: string;
  briefingDate: string;
  keywords: string;
  sources: string[];
  refLinks?: ProjectRefLinkRecord[];
  museAccountName: string;
  articles: BriefingArticle[];
}): string | null {
  const {
    projectId,
    projectName,
    briefingDate,
    keywords,
    sources,
    refLinks = [],
    museAccountName,
    articles,
  } = params;

  // Never pollute vault/ with Free / Off-topic chats
  if (!projectId || projectId === "free" || !getProjectById(projectId)) {
    return null;
  }

  const fbRefLabels = refLinks
    .filter((r) => r.kind === "facebook")
    .map((r) => `${r.label} (${r.url})`);
  const newsRefLabels = refLinks
    .filter((r) => r.kind !== "facebook")
    .map((r) => `${r.label} (${r.url})`);

  const latestRelPath = `${projectId}/public/ban-tin-muse-moi-nhat.md`;
  const archiveRelPath = `${projectId}/public/nhat-ky-tin-muse/${briefingDate}.md`;

  const lines: string[] = [
    `# Bản tin Muse — ${projectName} (${briefingDate})`,
    "",
    `> Tự động thu thập & đồng bộ từ **${museAccountName}** vào bộ não dự án **${projectName}** để mọi model AI (Codex, Antigravity, Muse) đều nắm rõ tin thị trường, nhu cầu khách từ nhóm Facebook, SEO & đối thủ.`,
    `- **Chủ đề / Từ khóa trọng tâm:** ${keywords}`,
    ...(fbRefLabels.length > 0
      ? [`- **Nhóm / Trang Facebook nằm vùng:** ${fbRefLabels.join(" · ")}`]
      : []),
    ...(newsRefLabels.length > 0
      ? [`- **Báo / Nguồn tham khảo:** ${newsRefLabels.join(" · ")}`]
      : []),
    ...(sources.length > 0
      ? [`- **Trang web kết nối:** ${sources.join(", ")}`]
      : []),
    `- **Lưu trữ nhật ký:** \`${archiveRelPath}\``,
    "",
  ];

  articles.forEach((art, idx) => {
    lines.push(`## ${idx + 1}. [${art.tag}] ${art.title}`);
    lines.push(
      `- **Nguồn:** ${art.sourceName} (${art.publishedAt})${
        art.sourceUrl ? ` · ${art.sourceUrl}` : ""
      }`
    );
    lines.push("");
    lines.push(art.detailBody);
    if (art.projectInsight) {
      lines.push("");
      lines.push(`> **Tư vấn áp dụng cho ${projectName}:** ${art.projectInsight}`);
    }
    lines.push("");
  });

  const mdContent = lines.join("\n");

  // 1. Always refresh the latest briefing note for instant AI context retrieval
  writeVaultFileAuthorized(
    latestRelPath,
    mdContent,
    `vault: update latest Muse briefing (${briefingDate}) for ${projectId}`
  );

  // 2. Also archive by date inside this project's own Brain so historical intel is never lost!
  writeVaultFileAuthorized(
    archiveRelPath,
    mdContent,
    `vault: archive daily Muse briefing (${briefingDate}) for ${projectId}`
  );

  return latestRelPath;
}

declare global {
  // eslint-disable-next-line no-var
  var __potatoBriefingInFlight:
    | Map<string, Promise<DailyBriefingRecord>>
    | undefined;
}

function getInFlightBriefingMap(): Map<string, Promise<DailyBriefingRecord>> {
  if (!globalThis.__potatoBriefingInFlight) {
    globalThis.__potatoBriefingInFlight = new Map();
  }
  return globalThis.__potatoBriefingInFlight;
}

export async function generateDailyMuseBriefing(params: {
  user: UserRecord;
  projectId: string;
  customKeywords?: string;
  customSources?: string[];
  forceRefresh?: boolean;
}): Promise<DailyBriefingRecord> {
  const projectId = (params.projectId || MASTER_PROJECT_ID).trim();
  const todayKey = `${projectId}:${getLocalDateStr()}`;
  const inFlight = getInFlightBriefingMap();

  const existingPromise = inFlight.get(todayKey);
  if (existingPromise && !params.forceRefresh) {
    return existingPromise;
  }

  const runPromise = runGenerateDailyMuseBriefing(params).finally(() => {
    if (inFlight.get(todayKey) === runPromise) {
      inFlight.delete(todayKey);
    }
  });
  inFlight.set(todayKey, runPromise);
  return runPromise;
}

async function runGenerateDailyMuseBriefing(params: {
  user: UserRecord;
  projectId: string;
  customKeywords?: string;
  customSources?: string[];
}): Promise<DailyBriefingRecord> {
  const projectId = (params.projectId || MASTER_PROJECT_ID).trim();

  // 1. Strict Muse connection check
  const museCheck = await checkMuseConnectedForBriefing();
  if (!museCheck.connected) {
    throw new Error("Hiện chưa kết nối Muse");
  }

  // 2. Read Project Chat History FIRST so search keywords & Muse curation align 100% with what Founder actually discussed!
  const chatCtx = readProjectChatContextForBriefing(params.user.id, projectId);

  // Determine keywords + connected websites (project-specific + optional Master Brain shared sources)
  if (
    params.customKeywords?.trim() &&
    !isDefaultBriefingKeyword(projectId, params.customKeywords)
  ) {
    setProjectBriefingKeywords(projectId, params.customKeywords);
  }
  const keywords = resolveEffectiveBriefingKeywords(
    projectId,
    chatCtx.derivedSearchQuery,
    params.customKeywords
  );

  let projectSources = getProjectBriefingSources(projectId);
  if (Array.isArray(params.customSources)) {
    projectSources = setProjectBriefingSources(projectId, params.customSources);
  }
  const connectedWebsites: ProjectWebsiteRecord[] =
    projectId !== "free" ? listProjectWebsites(projectId) : [];
  const refLinks: ProjectRefLinkRecord[] =
    projectId !== "free"
      ? listProjectRefLinks(projectId).filter((r) => r.enabled)
      : [];
  const fbRefLinks = refLinks.filter((r) => r.kind === "facebook");
  const newsRefLinks = refLinks.filter((r) => r.kind !== "facebook");

  const masterSources =
    projectId !== MASTER_PROJECT_ID
      ? getProjectBriefingSources(MASTER_PROJECT_ID)
      : [];
  const effectiveSources = Array.from(
    new Set([
      ...connectedWebsites.map((w) => w.url),
      ...newsRefLinks.map((r) => r.url),
      ...projectSources,
      ...masterSources,
    ])
  );

  const proj = getProjectById(projectId);
  const projectName =
    projectId === "free"
      ? "Chủ đề Tự Do / Công nghệ & Kinh doanh"
      : proj?.name || projectId;
  const projectTagline = proj?.tagline || "";

  // 3. Scan connected websites (live SEO/Ops/Competitor audit) + direct headlines from news reference links + RSS news!
  const [rawNewsPrimary, directRefHeadlinesBatches, auditResults] =
    await Promise.all([
      fetchRawNewsForProject(keywords, effectiveSources, 12),
      newsRefLinks.length > 0
        ? Promise.all(
            newsRefLinks
              .slice(0, 5)
              .map((ref) =>
                scrapeLatestHeadlinesFromPage(ref.url, ref.label, 5)
              )
          )
        : Promise.resolve([]),
      connectedWebsites.length > 0 || projectSources.length > 0
        ? Promise.all(
            Array.from(
              new Set([
                ...connectedWebsites.map((w) => w.url),
                ...projectSources,
              ])
            )
              .slice(0, 5)
              .map((src) => scanConnectedWebsiteSignals(src))
          )
        : Promise.resolve([]),
    ]);

  const directRefHeadlines = directRefHeadlinesBatches.flat();
  const mergedRawNoIdx: Omit<RawRssItem, "index">[] = [];
  const seenNewsKeys = new Set<string>();
  for (const item of [...directRefHeadlines, ...rawNewsPrimary]) {
    const k = item.title.toLowerCase().slice(0, 55);
    if (seenNewsKeys.has(k)) continue;
    seenNewsKeys.add(k);
    mergedRawNoIdx.push(item);
    if (mergedRawNoIdx.length >= 14) break;
  }

  let rawNews: RawRssItem[] = mergedRawNoIdx.map((it, idx) => ({
    ...it,
    index: idx + 1,
  }));
  if (rawNews.length < 3 && chatCtx.derivedSearchQuery) {
    rawNews = await fetchRawNewsForProject(
      `${chatCtx.derivedSearchQuery} OR ${getProjectBriefingKeywords(projectId)}`,
      effectiveSources,
      10
    );
  }
  const websiteAudits = auditResults.filter(
    (x): x is WebsiteAuditSignal => x !== null
  );

  // 3b. Read Project Brain (.md files + 1-way linked sources + Master MEMORY.md) so Muse's advice matches actual prices, services, and goals!
  const { brainExcerpt } = readProjectBrainContextForBriefing(
    params.user,
    projectId
  );

  // 4. Ask Meta Muse AI (via Multi-Muse Pool!) to curate from scanned web metrics + news AND align tightly with Project Brain!
  const account = selectMuseAccountForCall("auto");
  const origin = await ensureMuseAccountShim(account);

  const connectedRoleByUrl = new Map<string, ProjectWebsiteRecord>();
  for (const w of connectedWebsites) {
    connectedRoleByUrl.set(w.url.toLowerCase().replace(/\/+$/, ""), w);
  }

  const auditBlock =
    websiteAudits.length > 0
      ? `=== THÔNG SỐ QUÉT TRỰC TIẾP TỪ CÁC TRANG WEB ĐÃ KẾT NỐI VÀO DỰ ÁN (VẬN HÀNH / SEO / ĐỐI THỦ) ===\n` +
        websiteAudits
          .map((a, i) => {
            const matched = connectedRoleByUrl.get(
              a.url.toLowerCase().replace(/\/+$/, "")
            );
            const roleTag =
              matched?.role === "own"
                ? `TRANG WEB CỦA ANH (${matched.name})`
                : matched?.role === "competitor"
                ? `WEB ĐỐI THỦ (${matched.name})`
                : matched?.role === "news"
                ? `NGUỒN TIN (${matched.name})`
                : `WEB ${i + 1}`;
            return `[${roleTag}] ${a.url} (HTTP ${a.httpStatus} · Tốc độ phản hồi: ${
              a.responseMs
            }ms${matched?.lastScore ? ` · Điểm SEO/Vận hành: ${matched.lastScore}/100` : ""})\n- Title (${a.titleLen} ký tự): ${
              a.title || "(Thiếu Title!)"
            }\n- Meta Description (${a.metaDescLen} ký tự): ${
              a.metaDesc || "(Thiếu Meta Description!)"
            }\n- H1 (${a.h1List.length}): ${
              a.h1List.join(" | ") || "(Thiếu H1!)"
            }\n- H2 chính: ${
              a.h2Sample.join(" | ") || "(Không có)"
            }\n- SEO kỹ thuật: Canonical=${
              a.hasCanonical ? "Có" : "Thiếu"
            }, OG:Image=${a.hasOgImage ? "Có" : "Thiếu"}, Ảnh=${
              a.totalImages
            } (thiếu alt: ${a.missingAltImages})\n- Tín hiệu chuyển đổi: Hotline/Zalo/WhatsApp=${
              a.hasPhoneOrZalo ? "Có" : "Chưa thấy"
            }, Đặt dịch vụ/Bảng giá=${
              a.hasPricingOrBooking ? "Có" : "Chưa rõ"
            }\n- Nội dung trang: ${a.bodyExcerpt}`;
          })
          .join("\n\n")
      : "";

  const newsListText =
    rawNews.length > 0
      ? rawNews
          .map(
            (n) =>
              `[${n.index}] Tiêu đề: ${n.title}\nNguồn: ${n.sourceName} (${n.pubDate})\nURL: ${n.link}\nMô tả: ${n.snippet}`
          )
          .join("\n\n")
      : "";

  const connectedSitesNote =
    effectiveSources.length > 0
      ? `Các trang web nguồn đã kết nối với hệ thống: ${effectiveSources.join(", ")}.`
      : "Chưa gắn trang web riêng — hãy tổng hợp từ tin thị trường/đối thủ liên quan và tự tìm thêm bài đăng chất lượng.";

  const chatDirective =
    chatCtx.userFocusLines.length > 0
      ? `QUY TẮC ƯU TIÊN SỐ 1 (CỰC KỲ QUAN TRỌNG):
Trong đoạn chat gần nhất của dự án "${projectName}", Founder đã dặn/tập trung rõ vào các nội dung sau:
${chatCtx.userFocusLines.map((l, i) => `${i + 1}. "${l}"`).join("\n")}
→ BẮT BUỘC 100% 5-6 thẻ bản tin PHẢI XOÁY SÂU ĐÚNG NGÁCH / PHẠM VI / ĐỐI TƯỢNG KHÁCH HÀNG MÀ FOUNDER ĐANG BÀN TRONG ĐOẠN CHAT NÀY!
→ Nếu trong danh sách tin RSS có bài lan man ngoài phạm vi Founder đã chốt (ví dụ Founder bảo chỉ nói về xe máy điện cho Doanh nghiệp thì TUYỆT ĐỐI bỏ tin xe xăng hay giao thông chung chung; Founder bảo tìm hiểu nhu cầu ở của Doanh nghiệp thì TUYỆT ĐỐI tập trung vào hành vi, nhu cầu, ngân sách, phòng ốc, wifi, vị trí của Doanh nghiệp), hãy LOẠI BỎ tin lệch chủ đề và CHỦ ĐỘNG tìm kiếm/biên soạn bài sát 100% với đoạn chat!`
      : "";

  const refLinksLurkBlock =
    refLinks.length > 0
      ? `=== NHIỆM VỤ NẰM VÙNG HẰNG NGÀY (CÁC ĐƯỜNG DẪN THAM KHẢO FOUNDER ĐÃ GỬI CHO DỰ ÁN "${projectName}") ===\n` +
        refLinks
          .map((r, i) => {
            const kindLabel =
              r.kind === "facebook"
                ? "NHÓM / TRANG FACEBOOK CẦN NẰM VÙNG"
                : r.kind === "forum"
                ? "DIỄN ĐÀN / CỘNG ĐỒNG"
                : "TRANG BÁO / BLOG THAM KHẢO";
            const slugHint =
              r.kind === "facebook"
                ? ` (slug/tên cộng đồng: "${extractFacebookGroupQueryToken(r.url)}")`
                : "";
            return `[THAM KHẢO ${i + 1} · ${kindLabel}] ${r.label}${slugHint}\n- URL: ${r.url}${
              r.note ? `\n- Ghi chú Founder: ${r.note}` : ""
            }`;
          })
          .join("\n\n")
      : "";

  const refLurkDirective =
    refLinks.length > 0
      ? `NHIỆM VỤ NẰM VÙNG ĐƯỜNG DẪN THAM KHẢO (BẮT BUỘC):
${
  fbRefLinks.length > 0
    ? `- Với ${fbRefLinks.length} đường dẫn NHÓM / TRANG FACEBOOK bạn đã giao ở trên: Hãy chủ động dùng công cụ tìm kiếm/duyệt web của Muse để nằm vùng & tổng hợp các thảo luận, câu hỏi thực tế mới nhất từ đúng các cộng đồng/nhóm Facebook đó (khách hỏi tìm dịch vụ gì, than phiền điểm nào, mức giá phổ biến, đối thủ nào đang được nhắc tên) xoay quanh đúng chủ đề đoạn chat. Gắn tag "Nằm vùng FB", ghi tên nhóm vào "sourceName" và giữ NGUYÊN link nhóm Facebook vào "sourceUrl" để Founder bấm nhảy vào nhóm xử lý ngay!`
    : ""
}
${
  newsRefLinks.length > 0
    ? `- Với ${newsRefLinks.length} đường dẫn BÁO / BLOG / DIỄN ĐÀN tham khảo: Ưu tiên hàng đầu chọn lọc bài viết mới nhất từ chính các trang anh đã gửi (giữ đúng link bài gốc trong "sourceUrl").`
    : ""
}`
      : "";

  const systemPrompt = `Bạn là Biên tập viên & Trinh sát "Nằm vùng" Vận hành/SEO/Đối thủ của Bản tin Muse Hàng Ngày trên Potato OS.
Nhiệm vụ: Tạo bản tin gồm 5 đến 6 thẻ ĐÁNG ĐỌC NHẤT hôm nay cho dự án "${projectName}" (${projectTagline}).
${connectedSitesNote}
${chatDirective}
${refLurkDirective}
${
  websiteAudits.length > 0
    ? `BẮT BUỘC tạo ít nhất 2 thẻ phân tích sâu từ THÔNG SỐ QUÉT WEB THỰC TẾ (gắn tag "SEO & Web" hoặc "Soi đối thủ"): nêu đúng số liệu vừa đo được (tốc độ ms, lỗi Title/Meta/H1/Alt/CTA, điểm mạnh/yếu của đối thủ) và ĐƯA RA TƯ VẤN CẢI THIỆN CỤ THỂ. Các thẻ còn lại ưu tiên từ các link nằm vùng / tin thị trường sát nhất với đoạn chat.`
    : rawNews.length > 0
    ? `Hãy ưu tiên chọn các tin khớp 100% với ĐOẠN CHAT và các ĐƯỜNG DẪN THAM KHẢO của dự án (giữ đúng "index" khớp tin gốc nếu lấy từ danh sách RSS). Nếu danh sách bên dưới thiếu tin đúng ngách Founder đang bàn trong chat hoặc tin từ các nhóm Facebook anh gửi, HÃY TỰ TÌM thêm bài viết/thảo luận thực tế sát ngách đó kèm "sourceUrl" thật!`
    : `Hãy chủ động tìm 5-6 bài đăng / thảo luận cộng đồng / thông tin đối thủ mới nhất sát 100% với đoạn chat, đường dẫn tham khảo & từ khóa "${keywords}" kèm đường dẫn thật ("sourceUrl").`
}
Trả về DUY NHẤT một mảng JSON hợp lệ (không thêm chữ thừa ngoài JSON):
[
  {
    "index": 1,
    "tag": "Nhãn ngắn 2-3 chữ (VD: Nằm vùng FB, Sát chủ đề, SEO & Web, Soi đối thủ, Nhu cầu khách)",
    "title": "Tiêu đề tiếng Việt gọn (1 dòng), sắc nét, đúng ngách đang chat",
    "teaser": "Tóm tắt 1-2 câu ngắn (tối đa 160 ký tự) để lướt nhanh",
    "detailBody": "Phân tích chi tiết 2-3 đoạn ngắn rõ số liệu thực tế, trả lời/bổ sung trực tiếp cho vấn đề Founder đang bàn trong đoạn chat",
    "projectInsight": "Tư vấn hành động cụ thể nối thẳng vào đoạn chat gần nhất của dự án ${projectName} (1-2 việc làm ngay)",
    "sourceName": "Tên nhóm Facebook / trang báo",
    "sourceUrl": "https://..."
  }
]`;

  const userPrompt = [
    chatCtx.chatTranscript
      ? `=== ĐOẠN CHAT & YÊU CẦU GẦN NHẤT CỦA FOUNDER TRONG DỰ ÁN "${projectName}" (ƯU TIÊN SỐ 1!) ===\n(Mọi bài tin và tư vấn PHẢI bám sát trực tiếp các nội dung, mục tiêu và giới hạn phạm vi trong đoạn chat này!)\n\n${chatCtx.chatTranscript}`
      : "",
    refLinksLurkBlock,
    brainExcerpt
      ? `=== BỘ NÃO TÀI LIỆU .MD CỦA DỰ ÁN "${projectName}" (+ QUY TẮC NÃO TỔNG) ===\n(Tham chiếu thêm để đồng nhất bối cảnh — nếu đoạn chat phía trên đã chốt hướng mới hoặc thu hẹp phạm vi, LUÔN ưu tiên theo đoạn chat mới nhất của Founder!)\n\n${brainExcerpt}`
      : "",
    auditBlock,
    newsListText
      ? `=== ${rawNews.length} BÀI VIẾT / TIN TỨC THAM KHẢO MỚI NHẤT LIÊN QUAN "${keywords}" ===\n${newsListText}`
      : "",
    `Hãy biên tập thành JSON mảng 5-6 thẻ bản tin & tư vấn SÁT 100% với đoạn chat và các đường dẫn tham khảo nằm vùng của dự án ${projectName}.`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const museReply = await runWithMuseAccountLock(account.id, async () => {
    const res = await fetch(`${origin}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer muse-local",
        "x-muse-timeout-ms": "180000",
        "x-muse-thread": "new",
      },
      body: JSON.stringify({
        model: "muse-spark-1.3",
        stream: false,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(190_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `${account.name} chưa phản hồi (${res.status}): ${errText.slice(0, 220)}`
      );
    }

    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() || "";
  });

  // 5. Merge Muse editorial output with verified source URLs
  const parsed = tryParseMuseJson(museReply);
  const articles: BriefingArticle[] = [];

  if (parsed && parsed.length > 0) {
    const usedIdx = new Set<number>();
    for (const item of parsed) {
      const idx = Number(item.index);
      const raw =
        (Number.isFinite(idx) && rawNews.find((r) => r.index === idx)) ||
        (rawNews.length > 0
          ? rawNews.find((r) => !usedIdx.has(r.index))
          : undefined);
      if (raw) usedIdx.add(raw.index);

      const safeUrl =
        item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl.trim())
          ? item.sourceUrl.trim()
          : raw?.link || "";

      const title = (item.title || raw?.title || "").trim();
      if (!title) continue;

      articles.push({
        id: `news-${crypto.randomBytes(4).toString("hex")}`,
        title,
        teaser: (item.teaser || raw?.snippet || title).trim(),
        detailBody: (
          item.detailBody ||
          item.teaser ||
          raw?.snippet ||
          title
        ).trim(),
        projectInsight: (
          item.projectInsight ||
          `Theo dõi diễn biến này để cập nhật nội dung truyền thông hoặc ưu đãi cho dự án ${projectName}.`
        ).trim(),
        tag: (item.tag || proj?.shortName || "Bản tin").trim(),
        sourceName: (item.sourceName || raw?.sourceName || "Muse Web").trim(),
        sourceUrl: safeUrl,
        publishedAt: raw?.pubDate || "Hôm nay",
      });
      if (articles.length >= 6) break;
    }
  }

  // Graceful fallback if Muse replied in prose instead of strict JSON
  if (articles.length === 0 && rawNews.length > 0) {
    for (const raw of rawNews.slice(0, 6)) {
      articles.push({
        id: `news-${crypto.randomBytes(4).toString("hex")}`,
        title: raw.title,
        teaser: raw.snippet || raw.title,
        detailBody: `${raw.snippet || raw.title}${
          museReply ? `\n\nGhi chú từ Muse AI:\n${museReply.slice(0, 800)}` : ""
        }`,
        projectInsight: `Bấm "Bàn sâu với AI ở màn này" để phân tích cách áp dụng tin này cho ${projectName}.`,
        tag: proj?.shortName || "Tin mới",
        sourceName: raw.sourceName,
        sourceUrl: raw.link,
        publishedAt: raw.pubDate,
      });
    }
  }

  if (articles.length === 0) {
    throw new Error(
      "Muse chưa tổng hợp được danh sách tin hợp lệ. Anh hãy bấm làm mới hoặc thêm 1–2 trang web nguồn nhé!"
    );
  }

  // 6. Save in SQLite cache for today
  const db = getDb();
  const today = getLocalDateStr();
  const id = `brief-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO daily_briefings (id, project_id, briefing_date, keywords, muse_account_name, items_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, briefing_date) DO UPDATE SET
       keywords = excluded.keywords,
       muse_account_name = excluded.muse_account_name,
       items_json = excluded.items_json,
       created_at = excluded.created_at`
  ).run(
    id,
    projectId,
    today,
    keywords,
    account.name,
    JSON.stringify(articles),
    now
  );

  // 6b. Sync today's briefing + dated archive automatically into THIS project's Brain (.md) so Codex/Antigravity/Muse all share it!
  try {
    syncBriefingToProjectVault({
      projectId,
      projectName,
      briefingDate: today,
      keywords,
      sources: effectiveSources,
      refLinks,
      museAccountName: account.name,
      articles,
    });
    if (refLinks.length > 0) {
      markRefLinksScouted(projectId);
    }
  } catch {
    // Non-fatal if git/fs write fails
  }

  return {
    id,
    projectId,
    briefingDate: today,
    keywords,
    sources: projectSources,
    museAccountName: account.name,
    items: articles,
    createdAt: now,
  };
}
