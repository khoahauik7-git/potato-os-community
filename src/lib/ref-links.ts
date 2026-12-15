import crypto from "node:crypto";
import { getDb } from "./db";
import { normalizeWebsiteUrl } from "./websites";

export type RefLinkKind = "facebook" | "news" | "rss" | "forum";

export interface ProjectRefLinkRecord {
  id: string;
  projectId: string;
  kind: RefLinkKind;
  label: string;
  url: string;
  note: string;
  enabled: boolean;
  lastScoutedAt: string | null;
  createdAt: string;
}

interface RawRefLinkRow {
  id: string;
  project_id: string;
  kind: RefLinkKind;
  label: string;
  url: string;
  note: string;
  enabled: number;
  last_scouted_at: string | null;
  created_at: string;
}

function rowToRecord(r: RawRefLinkRow): ProjectRefLinkRecord {
  return {
    id: r.id,
    projectId: r.project_id,
    kind: r.kind,
    label: r.label,
    url: r.url,
    note: r.note || "",
    enabled: r.enabled !== 0,
    lastScoutedAt: r.last_scouted_at || null,
    createdAt: r.created_at,
  };
}

export function detectRefLinkKind(url: string): RefLinkKind {
  const lower = url.toLowerCase();
  if (
    /(?:^https?:\/\/)?(?:www\.|m\.|mbasic\.|web\.)?(?:facebook\.com|fb\.com|fb\.me)\b/i.test(
      lower
    )
  ) {
    return "facebook";
  }
  if (/\.(rss|xml)(\?|$)/i.test(lower) || /\/(rss|feed)(\/|$|\?)/i.test(lower)) {
    return "rss";
  }
  if (/(reddit\.com|threads\.net|voz\.vn|tinhte\.vn|otofun\.net)/i.test(lower)) {
    return "forum";
  }
  return "news";
}

export function inferRefLinkLabel(url: string, kind: RefLinkKind): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, "");
    if (kind === "facebook") {
      const grp = u.pathname.match(/\/groups\/([^/?#]+)/i);
      if (grp && grp[1]) {
        const slug = decodeURIComponent(grp[1])
          .replace(/[-_.]+/g, " ")
          .trim();
        return `Nhóm FB: ${slug}`;
      }
      const pageSeg = u.pathname.split("/").filter(Boolean)[0];
      if (pageSeg && pageSeg !== "profile.php") {
        return `FB: ${decodeURIComponent(pageSeg).replace(/[-_.]+/g, " ")}`;
      }
      return "Nhóm / Trang Facebook";
    }
    const seg = u.pathname.split("/").filter(Boolean)[0];
    return seg ? `${host}/${seg.slice(0, 24)}` : host;
  } catch {
    return url.slice(0, 40);
  }
}

export function listProjectRefLinks(projectId: string): ProjectRefLinkRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM project_ref_links
       WHERE project_id = ?
       ORDER BY CASE kind WHEN 'facebook' THEN 0 WHEN 'forum' THEN 1 WHEN 'news' THEN 2 ELSE 3 END, created_at DESC`
    )
    .all(projectId) as unknown as RawRefLinkRow[];
  return rows.map(rowToRecord);
}

export function addProjectRefLink(params: {
  projectId: string;
  url: string;
  label?: string;
  note?: string;
  kind?: RefLinkKind;
}): ProjectRefLinkRecord {
  const projectId = params.projectId.trim();
  if (!projectId) {
    throw new Error("Thiếu mã dự án.");
  }

  const { url } = normalizeWebsiteUrl(params.url);
  const kind: RefLinkKind =
    params.kind && ["facebook", "news", "rss", "forum"].includes(params.kind)
      ? params.kind
      : detectRefLinkKind(url);
  const label =
    (params.label || "").trim().slice(0, 80) || inferRefLinkLabel(url, kind);
  const note = (params.note || "").trim().slice(0, 240);

  const db = getDb();
  const dup = db
    .prepare(
      "SELECT * FROM project_ref_links WHERE project_id = ? AND lower(url) = lower(?)"
    )
    .get(projectId, url) as unknown as RawRefLinkRow | undefined;

  if (dup) {
    db.prepare(
      "UPDATE project_ref_links SET kind = ?, label = ?, note = ?, enabled = 1 WHERE id = ?"
    ).run(kind, label, note, dup.id);
    const updated = db
      .prepare("SELECT * FROM project_ref_links WHERE id = ?")
      .get(dup.id) as unknown as RawRefLinkRow;
    return rowToRecord(updated);
  }

  const id = `ref-${crypto.randomBytes(5).toString("hex")}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO project_ref_links
      (id, project_id, kind, label, url, note, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, projectId, kind, label, url, note, now);

  const row = db
    .prepare("SELECT * FROM project_ref_links WHERE id = ?")
    .get(id) as unknown as RawRefLinkRow;
  return rowToRecord(row);
}

export function deleteProjectRefLink(id: string): void {
  const db = getDb();
  db.prepare("DELETE FROM project_ref_links WHERE id = ?").run(id);
}

export function markRefLinksScouted(projectId: string): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE project_ref_links SET last_scouted_at = ? WHERE project_id = ? AND enabled = 1"
  ).run(now, projectId);
}

export function extractFacebookGroupQueryToken(url: string): string {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/groups\/([^/?#]+)/i);
    if (m && m[1]) return decodeURIComponent(m[1]);
    const seg = u.pathname.split("/").filter(Boolean)[0];
    return seg ? decodeURIComponent(seg) : "";
  } catch {
    return "";
  }
}

function decodeHtmlTiny(str: string): string {
  return str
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

/**
 * Directly scrapes latest article headlines & URLs from a news/blog/category webpage
 * so even Vietnamese news portals without RSS work immediately!
 */
export async function scrapeLatestHeadlinesFromPage(
  pageUrl: string,
  fallbackSource: string,
  maxItems = 6
): Promise<
  Array<{
    title: string;
    link: string;
    pubDate: string;
    sourceName: string;
    snippet: string;
  }>
> {
  try {
    const res = await fetch(pageUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 PotatoOS/1.0",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return [];
    const ct = res.headers.get("content-type") || "";
    if (!ct.toLowerCase().includes("html")) return [];

    const html = (await res.text()).slice(0, 220_000);
    const base = new URL(pageUrl);
    const seen = new Set<string>();
    const results: Array<{
      title: string;
      link: string;
      pubDate: string;
      sourceName: string;
      snippet: string;
    }> = [];

    // Prioritize headlines inside <h1>/<h2>/<h3>/<h4> links first
    const headingAnchorRe =
      /<h[1-4][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h[1-4]>/gi;
    let m: RegExpExecArray | null;
    while ((m = headingAnchorRe.exec(html)) !== null) {
      const href = m[1].trim();
      const title = decodeHtmlTiny(m[2]);
      if (title.length < 22 || title.length > 180) continue;
      try {
        const abs = new URL(href, base).toString();
        const key = title.toLowerCase().slice(0, 50);
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          title,
          link: abs,
          pubDate: "Mới quét",
          sourceName: fallbackSource,
          snippet: `Thu thập trực tiếp từ trang tham khảo ${fallbackSource}.`,
        });
        if (results.length >= maxItems) break;
      } catch {
        // ignore
      }
    }

    return results;
  } catch {
    return [];
  }
}
