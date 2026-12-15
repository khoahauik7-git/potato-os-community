import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { getDb } from "./db";

const ATTACHMENTS_DIR = path.join(process.cwd(), "data", "attachments");

export interface GeneratedPdfReport {
  attachmentId: string;
  fileName: string;
  localPath: string;
  url: string;
  byteSize: number;
}

/**
 * Detects requests asking the assistant or bot to generate/send a PDF report/document.
 */
export function isPdfReportRequest(rawText: string): boolean {
  const text = (rawText || "").trim().toLowerCase();
  if (!text || text.length > 600) return false;
  if (
    /\b(đọc\s+file\s+pdf|phân\s+tích\s+file\s+pdf|tóm\s+tắt\s+file\s+pdf|tách\s+pdf)\b/i.test(
      text
    )
  ) {
    return false;
  }
  return (
    /(?:gửi|xuất|tạo|làm|viết|soạn|trình\s+bày|in|export|send|create|generate|make)[^.!?\n]{0,120}(?:file\s*pdf|bằng\s*pdf|dạng\s*pdf|báo\s*cáo\s*pdf|tài\s*liệu\s*pdf|\.pdf\b)/i.test(
      text
    ) ||
    /(?:file\s*pdf|báo\s*cáo\s*pdf|dạng\s*pdf)[^.!?\n]{0,80}(?:gửi|xuất|cho\s+anh|cho\s+em|về\s+)/i.test(
      text
    )
  );
}

function findHeadlessBrowserBinary(): string | null {
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        ]
      : [
          "/usr/bin/google-chrome",
          "/usr/bin/chromium",
          "/usr/bin/chromium-browser",
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        ];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function escapeHtml(s: string): string {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatInlineMd(line: string): string {
  let out = escapeHtml(line);
  out = out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__(.+?)__/g, "<strong>$1</strong>");
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
    '<a href="$2">$1</a>'
  );
  return out;
}

function markdownToCleanHtml(md: string): string {
  const lines = (md || "").replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let inUl = false;
  let inOl = false;
  let inTable = false;
  let tableHeaderDone = false;

  const closeLists = () => {
    if (inUl) {
      html.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      html.push("</ol>");
      inOl = false;
    }
  };

  const closeTable = () => {
    if (inTable) {
      html.push("</tbody></table>");
      inTable = false;
      tableHeaderDone = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      closeLists();
      closeTable();
      continue;
    }

    // Markdown table row
    if (line.startsWith("|") && line.endsWith("|")) {
      closeLists();
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.every((c) => /^[-:]+$/.test(c))) {
        continue;
      }
      if (!inTable) {
        inTable = true;
        tableHeaderDone = false;
        html.push("<table><thead><tr>");
        for (const c of cells) html.push(`<th>${formatInlineMd(c)}</th>`);
        html.push("</tr></thead><tbody>");
        tableHeaderDone = true;
      } else {
        html.push("<tr>");
        for (const c of cells) html.push(`<td>${formatInlineMd(c)}</td>`);
        html.push("</tr>");
      }
      continue;
    } else {
      closeTable();
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeLists();
      const level = Math.min(4, hMatch[1].length);
      html.push(`<h${level}>${formatInlineMd(hMatch[2])}</h${level}>`);
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line)) {
      closeLists();
      html.push("<hr />");
      continue;
    }

    // Blockquote
    if (line.startsWith(">")) {
      closeLists();
      html.push(
        `<blockquote>${formatInlineMd(line.replace(/^>\s*/, ""))}</blockquote>`
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(line)) {
      if (inOl) {
        html.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        html.push("<ul>");
        inUl = true;
      }
      html.push(`<li>${formatInlineMd(line.replace(/^[-*•]\s+/, ""))}</li>`);
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(line)) {
      if (inUl) {
        html.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        html.push("<ol>");
        inOl = true;
      }
      html.push(`<li>${formatInlineMd(line.replace(/^\d+[.)]\s+/, ""))}</li>`);
      continue;
    }

    // Normal paragraph
    closeLists();
    html.push(`<p>${formatInlineMd(line)}</p>`);
  }

  closeLists();
  closeTable();
  void tableHeaderDone;
  return html.join("\n");
}

function slugifyPdfName(title: string): string {
  const base = (title || "bao-cao")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 44);
  const d = new Date();
  const dateTag = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(
    2,
    "0"
  )}${String(d.getDate()).padStart(2, "0")}`;
  return `${base || "bao-cao"}-${dateTag}.pdf`;
}

export async function renderMarkdownToPdfFile(params: {
  title: string;
  projectName: string;
  markdownBody: string;
  userId: string;
}): Promise<GeneratedPdfReport> {
  const browser = findHeadlessBrowserBinary();
  if (!browser) {
    throw new Error(
      "Không tìm thấy Microsoft Edge hoặc Google Chrome trên máy để xuất file PDF."
    );
  }

  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
  const attachmentId = `att-pdf-${crypto.randomBytes(6).toString("hex")}`;
  const friendlyName = slugifyPdfName(params.title);
  const storedName = `${attachmentId}-${friendlyName}`;
  const pdfPath = path.join(ATTACHMENTS_DIR, storedName);

  const nowStr = new Date().toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  const bodyHtml = markdownToCleanHtml(params.markdownBody);
  const fullHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    @page { size: A4; margin: 18mm 16mm 18mm 16mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Segoe UI", "Inter", Arial, sans-serif;
      color: #1c1917;
      font-size: 11pt;
      line-height: 1.58;
      margin: 0;
      padding: 0;
    }
    .header {
      border-bottom: 2px solid #b45309;
      padding-bottom: 12px;
      margin-bottom: 18px;
    }
    .brand-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9pt;
      color: #78716c;
      margin-bottom: 6px;
    }
    .badge {
      display: inline-block;
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
      padding: 2px 9px;
      border-radius: 999px;
      font-weight: 700;
      font-size: 8.5pt;
      text-transform: uppercase;
      letter-spacing: 0.4px;
    }
    .doc-title {
      font-size: 19pt;
      font-weight: 800;
      color: #1c1917;
      margin: 4px 0 0 0;
      line-height: 1.25;
    }
    h1 { font-size: 15pt; color: #1c1917; margin: 18px 0 8px; border-bottom: 1px solid #e7e5e4; padding-bottom: 4px; }
    h2 { font-size: 13pt; color: #92400e; margin: 16px 0 6px; }
    h3 { font-size: 11.5pt; color: #292524; margin: 12px 0 4px; }
    h4 { font-size: 10.5pt; color: #44403c; margin: 10px 0 4px; }
    p { margin: 6px 0 10px; }
    ul, ol { margin: 6px 0 12px; padding-left: 20px; }
    li { margin: 4px 0; }
    blockquote {
      margin: 10px 0;
      padding: 10px 14px;
      background: #faf8f5;
      border-left: 3.5px solid #d97706;
      color: #44403c;
      border-radius: 0 8px 8px 0;
    }
    code {
      font-family: Consolas, monospace;
      font-size: 9.5pt;
      background: #f5f5f4;
      padding: 1px 5px;
      border-radius: 4px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 12px 0 16px;
      font-size: 9.8pt;
    }
    th, td {
      border: 1px solid #e7e2da;
      padding: 7px 9px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #faf8f5;
      font-weight: 700;
      color: #44403c;
    }
    hr {
      border: none;
      border-top: 1px solid #e7e5e4;
      margin: 14px 0;
    }
    .footer {
      margin-top: 24px;
      padding-top: 10px;
      border-top: 1px solid #e7e5e4;
      font-size: 8.5pt;
      color: #78716c;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand-row">
      <span class="badge">Potato OS · ${escapeHtml(params.projectName)}</span>
      <span>Xuất tự động lúc ${escapeHtml(nowStr)}</span>
    </div>
    <div class="doc-title">${escapeHtml(params.title)}</div>
  </div>
  <main>
    ${bodyHtml}
  </main>
  <div class="footer">
    <span>Potato OS Second Brain — Báo cáo tổng hợp nội bộ</span>
    <span>${escapeHtml(friendlyName)}</span>
  </div>
</body>
</html>`;

  const tmpHtml = path.join(os.tmpdir(), `${attachmentId}.html`);
  const tmpProfile = path.join(os.tmpdir(), `potato-pdf-prof-${attachmentId}`);
  fs.writeFileSync(tmpHtml, fullHtml, "utf8");

  try {
    const res = spawnSync(
      browser,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-extensions",
        `--user-data-dir=${tmpProfile}`,
        `--print-to-pdf=${pdfPath}`,
        "--print-to-pdf-no-header",
        pathToFileURL(tmpHtml).href,
      ],
      {
        timeout: 35_000,
        windowsHide: true,
        stdio: "ignore",
      }
    );

    if (!fs.existsSync(pdfPath) || fs.statSync(pdfPath).size < 500) {
      throw new Error(
        `Không tạo được file PDF (mã thoát ${res.status ?? "timeout"}).`
      );
    }
  } finally {
    try {
      fs.unlinkSync(tmpHtml);
    } catch {
      // ignore
    }
    try {
      fs.rmSync(tmpProfile, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  const byteSize = fs.statSync(pdfPath).size;
  const nowIso = new Date().toISOString();
  const db = getDb();
  db.prepare(
    `INSERT INTO chat_attachments
      (id, user_id, conversation_id, file_name, stored_name, mime_type, kind, size_bytes, is_large, status, summary_json, total_chunks, total_chars, total_rows, created_at)
     VALUES (?, ?, NULL, ?, ?, 'application/pdf', 'document', ?, 0, 'ready', ?, 0, ?, 0, ?)`
  ).run(
    attachmentId,
    params.userId,
    friendlyName,
    storedName,
    byteSize,
    JSON.stringify({ headline: `Báo cáo PDF: ${params.title}` }),
    params.markdownBody.length,
    nowIso
  );

  return {
    attachmentId,
    fileName: friendlyName,
    localPath: pdfPath,
    url: `/api/chat/attachments/${attachmentId}?download=1`,
    byteSize,
  };
}
