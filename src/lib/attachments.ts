import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import readline from "node:readline";
import { getDb } from "./db";

export const ATTACHMENTS_DIR = path.join(process.cwd(), "data", "attachments");
export const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024; // 500 MB streaming cap
const CHUNK_TARGET_CHARS = 6_000;
const MAX_CHUNKS_PER_FILE = 400; // Covers ~2.4M extracted chars cleanly in SQLite

export type AttachmentKind =
  | "image"
  | "video"
  | "audio"
  | "data"
  | "document"
  | "file";

export interface AttachmentSummaryMeta {
  columns?: string[];
  sheetNames?: string[];
  numericStats?: Array<{
    column: string;
    count: number;
    min: number;
    max: number;
    sum: number;
    avg: number;
  }>;
  previewText?: string;
  note?: string;
}

export interface ChatAttachmentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  kind: AttachmentKind;
  sizeBytes: number;
  isLarge: boolean;
  status: string;
  url: string;
  totalChunks: number;
  totalChars: number;
  totalRows: number;
  summary: AttachmentSummaryMeta;
  createdAt: string;
}

export interface AttachmentChunkRecord {
  id: string;
  attachmentId: string;
  chunkIndex: number;
  label: string;
  content: string;
  charCount: number;
}

interface RawAttachmentRow {
  id: string;
  user_id: string;
  conversation_id: string | null;
  file_name: string;
  stored_name: string;
  mime_type: string;
  kind: AttachmentKind;
  size_bytes: number;
  is_large: number;
  status: string;
  summary_json: string;
  total_chunks: number;
  total_chars: number;
  total_rows: number;
  created_at: string;
}

export function formatBytesVi(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function detectAttachmentKind(
  fileName: string,
  mimeType: string
): AttachmentKind {
  const ext = path.extname(fileName).toLowerCase();
  const mime = (mimeType || "").toLowerCase();

  if (
    mime.startsWith("image/") ||
    [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".avif"].includes(
      ext
    )
  ) {
    return "image";
  }
  if (
    mime.startsWith("video/") ||
    [".mp4", ".webm", ".mov", ".m4v", ".ogv", ".mkv"].includes(ext)
  ) {
    return "video";
  }
  if (
    mime.startsWith("audio/") ||
    [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"].includes(ext)
  ) {
    return "audio";
  }
  if (
    [".csv", ".tsv", ".xlsx", ".xls", ".json", ".jsonl", ".ndjson", ".sql"].includes(
      ext
    ) ||
    mime.includes("csv") ||
    mime.includes("spreadsheet") ||
    mime.includes("json")
  ) {
    return "data";
  }
  if (
    [
      ".pdf",
      ".docx",
      ".txt",
      ".md",
      ".markdown",
      ".log",
      ".xml",
      ".html",
      ".htm",
      ".yaml",
      ".yml",
      ".js",
      ".ts",
      ".tsx",
      ".py",
      ".css",
    ].includes(ext) ||
    mime.startsWith("text/") ||
    mime.includes("pdf") ||
    mime.includes("wordprocessingml")
  ) {
    return "document";
  }
  return "file";
}

export function guessMimeType(fileName: string, fallback = ""): string {
  if (fallback && fallback !== "application/octet-stream") return fallback;
  const ext = path.extname(fileName).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".m4v": "video/mp4",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".pdf": "application/pdf",
    ".csv": "text/csv; charset=utf-8",
    ".tsv": "text/tab-separated-values; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".docx":
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx":
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
  return map[ext] || "application/octet-stream";
}

function rowToMeta(r: RawAttachmentRow): ChatAttachmentMeta {
  let summary: AttachmentSummaryMeta = {};
  try {
    summary = JSON.parse(r.summary_json || "{}") as AttachmentSummaryMeta;
  } catch {
    summary = {};
  }
  return {
    id: r.id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    kind: r.kind,
    sizeBytes: r.size_bytes,
    isLarge: r.is_large !== 0,
    status: r.status,
    url: `/api/chat/attachments/${r.id}`,
    totalChunks: r.total_chunks || 0,
    totalChars: r.total_chars || 0,
    totalRows: r.total_rows || 0,
    summary,
    createdAt: r.created_at,
  };
}

export function getAttachmentRawById(id: string): RawAttachmentRow | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM chat_attachments WHERE id = ?")
    .get(id) as unknown as RawAttachmentRow | undefined;
  return row || null;
}

export function getAttachmentMetaById(id: string): ChatAttachmentMeta | null {
  const raw = getAttachmentRawById(id);
  return raw ? rowToMeta(raw) : null;
}

export function getAttachmentDiskPath(storedName: string): string {
  return path.join(ATTACHMENTS_DIR, path.basename(storedName));
}

export interface ResolvedAttachmentFile {
  id: string;
  fileName: string;
  mimeType: string;
  kind: AttachmentKind;
  sizeBytes: number;
  localPath: string;
}

export function resolveAttachmentLocalFiles(
  ids: string[],
  userId?: string
): ResolvedAttachmentFile[] {
  const cleanIds = Array.from(new Set(ids.filter(Boolean)));
  if (cleanIds.length === 0) return [];
  const db = getDb();
  const placeholders = cleanIds.map(() => "?").join(", ");
  const rows = userId
    ? (db
        .prepare(
          `SELECT * FROM chat_attachments WHERE id IN (${placeholders}) AND user_id = ?`
        )
        .all(...cleanIds, userId) as unknown as RawAttachmentRow[])
    : (db
        .prepare(`SELECT * FROM chat_attachments WHERE id IN (${placeholders})`)
        .all(...cleanIds) as unknown as RawAttachmentRow[]);

  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: ResolvedAttachmentFile[] = [];
  for (const id of cleanIds) {
    const raw = byId.get(id);
    if (!raw) continue;
    const localPath = getAttachmentDiskPath(raw.stored_name);
    if (!fs.existsSync(localPath)) continue;
    out.push({
      id: raw.id,
      fileName: raw.file_name,
      mimeType: raw.mime_type,
      kind: (raw.kind as AttachmentKind) || "other",
      sizeBytes: Number(raw.size_bytes || 0),
      localPath,
    });
  }
  return out;
}

export function listAttachmentsByIds(
  ids: string[],
  userId?: string
): ChatAttachmentMeta[] {
  const cleanIds = Array.from(new Set(ids.filter(Boolean)));
  if (cleanIds.length === 0) return [];
  const db = getDb();
  const placeholders = cleanIds.map(() => "?").join(", ");
  const rows = userId
    ? (db
        .prepare(
          `SELECT * FROM chat_attachments WHERE id IN (${placeholders}) AND user_id = ?`
        )
        .all(...cleanIds, userId) as unknown as RawAttachmentRow[])
    : (db
        .prepare(`SELECT * FROM chat_attachments WHERE id IN (${placeholders})`)
        .all(...cleanIds) as unknown as RawAttachmentRow[]);
  const map = new Map(rows.map((r) => [r.id, rowToMeta(r)]));
  return cleanIds
    .map((id) => map.get(id))
    .filter((x): x is ChatAttachmentMeta => Boolean(x));
}

export function bindAttachmentsToConversation(
  ids: string[],
  conversationId: string,
  userId: string
): void {
  const cleanIds = Array.from(new Set(ids.filter(Boolean)));
  if (cleanIds.length === 0) return;
  const db = getDb();
  const stmt = db.prepare(
    "UPDATE chat_attachments SET conversation_id = ? WHERE id = ? AND user_id = ?"
  );
  for (const id of cleanIds) {
    stmt.run(conversationId, id, userId);
  }
}

export function listConversationAttachments(
  conversationId: string,
  userId: string
): ChatAttachmentMeta[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM chat_attachments
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at DESC
       LIMIT 12`
    )
    .all(conversationId, userId) as unknown as RawAttachmentRow[];
  return rows.map(rowToMeta);
}

export function listAttachmentChunks(
  attachmentId: string,
  query?: string,
  limit = 40
): AttachmentChunkRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, attachment_id, chunk_index, label, content, char_count
       FROM attachment_chunks
       WHERE attachment_id = ?
       ORDER BY chunk_index ASC`
    )
    .all(attachmentId) as Array<{
    id: string;
    attachment_id: string;
    chunk_index: number;
    label: string;
    content: string;
    char_count: number;
  }>;

  const mapped: AttachmentChunkRecord[] = rows.map((r) => ({
    id: r.id,
    attachmentId: r.attachment_id,
    chunkIndex: r.chunk_index,
    label: r.label,
    content: r.content,
    charCount: r.char_count,
  }));

  const q = (query || "").trim();
  if (!q) return mapped.slice(0, limit);

  const normQ = normText(q);
  const terms = normQ.split(/\s+/).filter((t) => t.length >= 2);
  const scored = mapped
    .map((ch) => {
      const hay = normText(`${ch.label} ${ch.content}`);
      let score = hay.includes(normQ) ? 5 : 0;
      for (const t of terms) {
        if (hay.includes(t)) score += 1;
      }
      return { ch, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.ch.chunkIndex - b.ch.chunkIndex);

  return scored.slice(0, limit).map((x) => x.ch);
}

function normText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Minimal pure-Node ZIP entry reader (supports Stored=0 & Deflate=8)
 * used to extract text cleanly from .docx and .xlsx without native dependencies.
 */
function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory signature 0x06054b50
  let eocdOffset = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let pos = cdOffset;
  const cdEnd = Math.min(buf.length, cdOffset + cdSize);

  while (pos + 46 <= cdEnd) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > buf.length) continue;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) continue;

    const rawSlice = buf.subarray(dataStart, dataEnd);
    try {
      if (method === 0) {
        entries.set(name, rawSlice);
      } else if (method === 8) {
        entries.set(name, zlib.inflateRawSync(rawSlice));
      }
    } catch {
      // skip corrupt entry
    }
  }
  return entries;
}

function decodeXmlBasic(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function extractTextFromDocx(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  const entries = readZipEntries(buf);
  const docXml = entries.get("word/document.xml")?.toString("utf8") || "";
  if (!docXml) return "";
  return docXml
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:tc>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .split(/\r?\n/)
    .map((l) => decodeXmlBasic(l).replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function extractTablesFromXlsx(filePath: string): {
  text: string;
  sheetNames: string[];
  totalRows: number;
  columns: string[];
} {
  const buf = fs.readFileSync(filePath);
  const entries = readZipEntries(buf);

  // Shared strings table
  const sharedStrings: string[] = [];
  const ssXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") || "";
  if (ssXml) {
    for (const m of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
      const txt = m[1].replace(/<[^>]+>/g, "");
      sharedStrings.push(decodeXmlBasic(txt).replace(/\s+/g, " ").trim());
    }
  }

  // Sheet names from workbook.xml
  const wbXml = entries.get("xl/workbook.xml")?.toString("utf8") || "";
  const sheetNames: string[] = [];
  for (const m of wbXml.matchAll(/<sheet\b[^>]*name=["']([^"']+)["']/gi)) {
    sheetNames.push(decodeXmlBasic(m[1]));
  }

  const sheetFiles = Array.from(entries.keys())
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const outLines: string[] = [];
  let totalRows = 0;
  let firstColumns: string[] = [];

  sheetFiles.forEach((sf, sIdx) => {
    const xml = entries.get(sf)?.toString("utf8") || "";
    const sName = sheetNames[sIdx] || `Sheet ${sIdx + 1}`;
    outLines.push(`### Bảng tính: ${sName}`);
    let sheetRowIdx = 0;

    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
      const cells: string[] = [];
      for (const cMatch of rowMatch[1].matchAll(
        /<c\b([^>]*)>([\s\S]*?)<\/c>/gi
      )) {
        const attrs = cMatch[1];
        const inner = cMatch[2];
        const tAttr = attrs.match(/\bt=["']([^"']+)["']/i)?.[1] || "";
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/i)?.[1];
        const isMatch = inner.match(/<is>([\s\S]*?)<\/is>/i)?.[1];

        let val = "";
        if (tAttr === "s" && vMatch !== undefined) {
          val = sharedStrings[Number(vMatch)] || "";
        } else if (tAttr === "inlineStr" && isMatch) {
          val = decodeXmlBasic(isMatch.replace(/<[^>]+>/g, "")).trim();
        } else if (vMatch !== undefined) {
          val = decodeXmlBasic(vMatch).trim();
        }
        cells.push(val);
      }
      if (cells.some((c) => c !== "")) {
        if (sheetRowIdx === 0 && firstColumns.length === 0) {
          firstColumns = cells.filter(Boolean).slice(0, 25);
        }
        outLines.push(cells.join(" | "));
        sheetRowIdx++;
        totalRows++;
        if (totalRows >= 25_000) break;
      }
    }
    outLines.push("");
  });

  return {
    text: outLines.join("\n"),
    sheetNames:
      sheetNames.length > 0
        ? sheetNames
        : sheetFiles.map((_, i) => `Sheet ${i + 1}`),
    totalRows,
    columns: firstColumns,
  };
}

function extractTextFromPdfBasic(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  const latin = buf.toString("latin1");
  const pieces: string[] = [];

  const extractPdfOperators = (streamStr: string) => {
    // Match parenthesized text strings inside PDF text blocks
    for (const m of streamStr.matchAll(/\(([^()\\]{2,300})\)\s*(?:Tj|'|")/g)) {
      const cleaned = m[1].replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ").trim();
      if (cleaned.length >= 2) pieces.push(cleaned);
    }
    for (const arrM of streamStr.matchAll(/\[([\s\S]{2,600}?)\]\s*TJ/g)) {
      const innerParts: string[] = [];
      for (const sM of arrM[1].matchAll(/\(([^()\\]{1,200})\)/g)) {
        innerParts.push(sM[1]);
      }
      const joined = innerParts.join("").trim();
      if (joined.length >= 2) pieces.push(joined);
    }
  };

  // Scan FlateDecode compressed streams + plain streams
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  let scannedStreams = 0;
  while ((m = streamRe.exec(latin)) !== null && scannedStreams < 400) {
    scannedStreams++;
    const rawBytes = Buffer.from(m[1], "latin1");
    try {
      const inflated = zlib.inflateSync(rawBytes).toString("utf8");
      extractPdfOperators(inflated);
    } catch {
      extractPdfOperators(m[1]);
    }
    if (pieces.join(" ").length > 400_000) break;
  }

  return pieces
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function sliceTextIntoChunks(
  fullText: string,
  baseLabel = "Đoạn"
): Array<{ label: string; content: string }> {
  const clean = fullText.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];

  const chunks: Array<{ label: string; content: string }> = [];
  const paragraphs = clean.split(/\n{2,}/);
  let cur = "";
  let currentHeading = "";
  let chunkNum = 1;

  const flush = () => {
    const trimmed = cur.trim();
    if (!trimmed) return;
    chunks.push({
      label: currentHeading
        ? `${baseLabel} ${chunkNum} · ${currentHeading.slice(0, 40)}`
        : `${baseLabel} ${chunkNum}`,
      content: trimmed,
    });
    chunkNum++;
    cur = "";
  };

  for (const para of paragraphs) {
    if (chunks.length >= MAX_CHUNKS_PER_FILE) break;
    const firstLine = para.split("\n")[0]?.trim() || "";
    if (/^#{1,4}\s+/.test(firstLine)) {
      if (cur.length > 800) flush();
      currentHeading = firstLine.replace(/^#{1,4}\s+/, "").trim();
    }

    if (para.length > CHUNK_TARGET_CHARS) {
      if (cur) flush();
      for (let off = 0; off < para.length; off += CHUNK_TARGET_CHARS) {
        if (chunks.length >= MAX_CHUNKS_PER_FILE) break;
        chunks.push({
          label: `${baseLabel} ${chunkNum}`,
          content: para.slice(off, off + CHUNK_TARGET_CHARS).trim(),
        });
        chunkNum++;
      }
      continue;
    }

    if (cur.length + para.length + 2 > CHUNK_TARGET_CHARS) {
      flush();
    }
    cur = cur ? `${cur}\n\n${para}` : para;
  }
  if (cur && chunks.length < MAX_CHUNKS_PER_FILE) flush();

  return chunks;
}

/**
 * Streaming CSV / TSV decomposition engine — handles 50MB–500MB spreadsheets line-by-line
 * without holding the entire file in RAM!
 */
async function decomposeCsvStreaming(filePath: string, sep: string): Promise<{
  chunks: Array<{ label: string; content: string }>;
  totalRows: number;
  totalChars: number;
  summary: AttachmentSummaryMeta;
}> {
  const stream = fs.createReadStream(filePath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let columns: string[] = [];
  let totalRows = 0;
  let totalChars = 0;
  const statsMap = new Map<
    number,
    { count: number; min: number; max: number; sum: number }
  >();

  const chunks: Array<{ label: string; content: string }> = [];
  let curLines: string[] = [];
  let curChars = 0;
  let chunkStartRow = 1;
  let previewLines: string[] = [];

  const flushChunk = (endRow: number) => {
    if (curLines.length === 0 || chunks.length >= MAX_CHUNKS_PER_FILE) {
      curLines = [];
      curChars = 0;
      return;
    }
    const headerLine = columns.length > 0 ? `Cột: ${columns.join(" | ")}\n` : "";
    const content = headerLine + curLines.join("\n");
    chunks.push({
      label: `Dòng ${chunkStartRow.toLocaleString("vi-VN")} – ${endRow.toLocaleString("vi-VN")}`,
      content,
    });
    curLines = [];
    curChars = 0;
    chunkStartRow = endRow + 1;
  };

  let isFirst = true;
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;

    if (isFirst) {
      isFirst = false;
      columns = splitCsvLine(line, sep).slice(0, 40);
      previewLines.push(columns.join(" | "));
      continue;
    }

    totalRows++;
    totalChars += line.length;
    const cols = splitCsvLine(line, sep);

    // Track live numeric stats on up to first 15 columns
    for (let c = 0; c < Math.min(cols.length, columns.length, 15); c++) {
      const cleaned = cols[c].replace(/[,\s₫$vnd]/gi, "");
      if (cleaned && /^-?\d+(?:\.\d+)?$/.test(cleaned)) {
        const val = Number(cleaned);
        if (Number.isFinite(val)) {
          const st = statsMap.get(c) || {
            count: 0,
            min: val,
            max: val,
            sum: 0,
          };
          st.count++;
          if (val < st.min) st.min = val;
          if (val > st.max) st.max = val;
          st.sum += val;
          statsMap.set(c, st);
        }
      }
    }

    const formatted = cols.slice(0, 25).join(" | ");
    if (previewLines.length < 6) {
      previewLines.push(formatted);
    }

    if (chunks.length < MAX_CHUNKS_PER_FILE) {
      curLines.push(`${totalRows}. ${formatted}`);
      curChars += formatted.length + 6;
      if (curChars >= CHUNK_TARGET_CHARS || curLines.length >= 120) {
        flushChunk(totalRows);
      }
    }
  }
  flushChunk(totalRows);

  const numericStats = Array.from(statsMap.entries())
    .filter(([, st]) => st.count >= Math.max(2, totalRows * 0.3))
    .slice(0, 8)
    .map(([colIdx, st]) => ({
      column: columns[colIdx] || `Cột ${colIdx + 1}`,
      count: st.count,
      min: st.min,
      max: st.max,
      sum: Number(st.sum.toFixed(2)),
      avg: Number((st.sum / st.count).toFixed(2)),
    }));

  return {
    chunks,
    totalRows,
    totalChars,
    summary: {
      columns,
      numericStats,
      previewText: previewLines.join("\n").slice(0, 700),
      note:
        chunks.length >= MAX_CHUNKS_PER_FILE
          ? `Tệp siêu lớn (${totalRows.toLocaleString("vi-VN")} dòng): đã tính thống kê toàn bộ tệp và lập chỉ mục ${chunks.length} mảnh đầu để AI tra cứu nhanh.`
          : undefined,
    },
  };
}

/**
 * Persists uploaded file metadata and runs automatic data decomposition for large/structured files.
 */
export async function finalizeUploadedAttachment(params: {
  userId: string;
  conversationId?: string | null;
  fileName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<ChatAttachmentMeta> {
  const id = `att-${crypto.randomBytes(6).toString("hex")}`;
  const mimeType = guessMimeType(params.fileName, params.mimeType);
  const kind = detectAttachmentKind(params.fileName, mimeType);
  const ext = path.extname(params.fileName).toLowerCase();
  const fullPath = getAttachmentDiskPath(params.storedName);
  const isLarge = params.sizeBytes >= 2 * 1024 * 1024; // >= 2MB marked high-volume

  let chunks: Array<{ label: string; content: string }> = [];
  let totalRows = 0;
  let totalChars = 0;
  let summary: AttachmentSummaryMeta = {};
  let status = "ready";

  try {
    if (ext === ".csv" || ext === ".tsv") {
      const res = await decomposeCsvStreaming(fullPath, ext === ".tsv" ? "\t" : ",");
      chunks = res.chunks;
      totalRows = res.totalRows;
      totalChars = res.totalChars;
      summary = res.summary;
      status = chunks.length > 1 ? "chunked" : "ready";
    } else if (ext === ".xlsx" && params.sizeBytes <= 40 * 1024 * 1024) {
      const res = extractTablesFromXlsx(fullPath);
      chunks = sliceTextIntoChunks(res.text, "Bảng");
      totalRows = res.totalRows;
      totalChars = res.text.length;
      summary = {
        columns: res.columns,
        sheetNames: res.sheetNames,
        previewText: res.text.slice(0, 700),
      };
      status = chunks.length > 1 ? "chunked" : "ready";
    } else if (ext === ".docx" && params.sizeBytes <= 40 * 1024 * 1024) {
      const text = extractTextFromDocx(fullPath);
      chunks = sliceTextIntoChunks(text, "Mục");
      totalChars = text.length;
      summary = { previewText: text.slice(0, 700) };
      status = chunks.length > 1 ? "chunked" : "ready";
    } else if (ext === ".pdf" && params.sizeBytes <= 40 * 1024 * 1024) {
      const text = extractTextFromPdfBasic(fullPath);
      if (text.length >= 40) {
        chunks = sliceTextIntoChunks(text, "Trang/Mục");
        totalChars = text.length;
        summary = { previewText: text.slice(0, 700) };
        status = chunks.length > 1 ? "chunked" : "ready";
      } else {
        summary = {
          note: "PDF dạng ảnh scan hoặc nén đặc biệt — đã đính kèm nguyên tệp để xem/tải trực tiếp.",
        };
      }
    } else if (ext === ".json" || ext === ".jsonl" || ext === ".ndjson") {
      const maxRead = Math.min(params.sizeBytes, 8 * 1024 * 1024);
      const fd = fs.openSync(fullPath, "r");
      const buf = Buffer.alloc(maxRead);
      const bytesRead = fs.readSync(fd, buf, 0, maxRead, 0);
      fs.closeSync(fd);
      const rawStr = buf.subarray(0, bytesRead).toString("utf8");
      totalChars = params.sizeBytes;

      try {
        if (ext === ".json" && params.sizeBytes <= 8 * 1024 * 1024) {
          const parsed = JSON.parse(rawStr);
          if (Array.isArray(parsed)) {
            totalRows = parsed.length;
            const sampleKeys =
              parsed[0] && typeof parsed[0] === "object"
                ? Object.keys(parsed[0]).slice(0, 25)
                : [];
            summary = {
              columns: sampleKeys,
              previewText: JSON.stringify(parsed.slice(0, 3), null, 2).slice(
                0,
                700
              ),
            };
            // Chunk JSON array records cleanly
            let cur = "";
            let startIdx = 1;
            for (let i = 0; i < parsed.length; i++) {
              const itemStr = `${i + 1}. ${JSON.stringify(parsed[i])}`;
              if (
                cur.length + itemStr.length > CHUNK_TARGET_CHARS &&
                cur.length > 0
              ) {
                chunks.push({
                  label: `Bản ghi ${startIdx} – ${i}`,
                  content: cur,
                });
                if (chunks.length >= MAX_CHUNKS_PER_FILE) break;
                cur = "";
                startIdx = i + 1;
              }
              cur = cur ? `${cur}\n${itemStr}` : itemStr;
            }
            if (cur && chunks.length < MAX_CHUNKS_PER_FILE) {
              chunks.push({
                label: `Bản ghi ${startIdx} – ${parsed.length}`,
                content: cur,
              });
            }
          } else {
            const pretty = JSON.stringify(parsed, null, 2);
            summary = {
              columns:
                parsed && typeof parsed === "object"
                  ? Object.keys(parsed).slice(0, 25)
                  : [],
              previewText: pretty.slice(0, 700),
            };
            chunks = sliceTextIntoChunks(pretty, "Khối JSON");
          }
        } else {
          const lines = rawStr.split(/\r?\n/).filter(Boolean);
          totalRows = lines.length;
          summary = { previewText: lines.slice(0, 5).join("\n").slice(0, 700) };
          chunks = sliceTextIntoChunks(rawStr, "JSONL");
        }
      } catch {
        chunks = sliceTextIntoChunks(rawStr, "JSON");
        summary = { previewText: rawStr.slice(0, 700) };
      }
      status = chunks.length > 1 ? "chunked" : "ready";
    } else if (kind === "document" || kind === "data") {
      // Stream-read up to first 6MB of plain text/markdown/logs/code for indexing
      const maxRead = Math.min(params.sizeBytes, 6 * 1024 * 1024);
      const fd = fs.openSync(fullPath, "r");
      const buf = Buffer.alloc(maxRead);
      const bytesRead = fs.readSync(fd, buf, 0, maxRead, 0);
      fs.closeSync(fd);
      const text = buf.subarray(0, bytesRead).toString("utf8");
      totalChars = params.sizeBytes;
      totalRows = text.split(/\r?\n/).length;
      chunks = sliceTextIntoChunks(text, "Mảnh");
      summary = {
        previewText: text.slice(0, 700),
        note:
          params.sizeBytes > maxRead
            ? `Tệp văn bản siêu lớn (${formatBytesVi(params.sizeBytes)}): đã lập chỉ mục 6MB đầu thành ${chunks.length} mảnh.`
            : undefined,
      };
      status = chunks.length > 1 ? "chunked" : "ready";
    } else if (kind === "video") {
      summary = {
        note: `Video (${formatBytesVi(params.sizeBytes)}) hỗ trợ phát trực tiếp & tua mượt trong khung chat.`,
      };
    } else if (kind === "image") {
      summary = {
        note: `Hình ảnh (${formatBytesVi(params.sizeBytes)}) sẵn sàng hiển thị & cho AI quan sát.`,
      };
    }
  } catch (err) {
    summary = {
      note: `Đã lưu tệp gốc an toàn (chưa trích xuất văn bản tự động: ${
        err instanceof Error ? err.message.slice(0, 120) : "định dạng nhị phân"
      }).`,
    };
  }

  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO chat_attachments
      (id, user_id, conversation_id, file_name, stored_name, mime_type, kind, size_bytes, is_large, status, summary_json, total_chunks, total_chars, total_rows, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.conversationId || null,
    params.fileName,
    params.storedName,
    mimeType,
    kind,
    params.sizeBytes,
    isLarge || chunks.length > 1 ? 1 : 0,
    status,
    JSON.stringify(summary),
    chunks.length,
    totalChars,
    totalRows,
    now
  );

  if (chunks.length > 0) {
    const insertChunk = db.prepare(
      `INSERT INTO attachment_chunks (id, attachment_id, chunk_index, label, content, char_count)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    chunks.forEach((ch, idx) => {
      insertChunk.run(
        `chk-${crypto.randomBytes(5).toString("hex")}`,
        id,
        idx + 1,
        ch.label,
        ch.content,
        ch.content.length
      );
    });
  }

  return getAttachmentMetaById(id)!;
}

/**
 * Builds compact, high-signal prompt context from attached files & decomposed chunks,
 * plus returns local disk paths for attached images so Vision-capable models can SEE them!
 */
export function buildAttachmentPromptContext(params: {
  attachments: ChatAttachmentMeta[];
  userMessage: string;
}): {
  contextBlock: string;
  imageDiskPaths: Array<{ path: string; mimeType: string; fileName: string }>;
} {
  const { attachments, userMessage } = params;
  if (!attachments || attachments.length === 0) {
    return { contextBlock: "", imageDiskPaths: [] };
  }

  const blocks: string[] = [];
  const imageDiskPaths: Array<{
    path: string;
    mimeType: string;
    fileName: string;
  }> = [];

  for (const att of attachments.slice(0, 6)) {
    const raw = getAttachmentRawById(att.id);
    if (!raw) continue;
    const diskPath = getAttachmentDiskPath(raw.stored_name);

    if (att.kind === "image" && fs.existsSync(diskPath)) {
      imageDiskPaths.push({
        path: diskPath,
        mimeType: att.mimeType,
        fileName: att.fileName,
      });
      blocks.push(
        `### [HÌNH ẢNH ĐÍNH KÈM] ${att.fileName} (${formatBytesVi(att.sizeBytes)})\n- Đường dẫn cục bộ: ${diskPath}\n- Hãy quan sát trực tiếp hình ảnh đính kèm để trả lời câu hỏi của người dùng.`
      );
      continue;
    }

    if (att.kind === "video" || att.kind === "audio") {
      blocks.push(
        `### [${att.kind === "video" ? "VIDEO" : "ÂM THANH"} ĐÍNH KÈM] ${att.fileName} (${formatBytesVi(att.sizeBytes)} · ${att.mimeType})\n- Tệp đã được lưu và phát trực tiếp trong khung chat cho người dùng xem.`
      );
      continue;
    }

    // Structured / Document / Large Decomposed File
    const headerLines: string[] = [
      `### [TỆP ĐÍNH KÈM${att.totalChunks > 1 ? ` · ĐÃ PHÂN RÃ ${att.totalChunks} MẢNH` : ""}] ${att.fileName} (${formatBytesVi(att.sizeBytes)})`,
    ];
    if (att.totalRows > 0) {
      headerLines.push(
        `- Quy mô dữ liệu: **${att.totalRows.toLocaleString("vi-VN")} dòng** · **${att.totalChunks} mảnh dữ liệu**`
      );
    }
    if (att.summary.sheetNames && att.summary.sheetNames.length > 0) {
      headerLines.push(`- Các sheet Excel: ${att.summary.sheetNames.join(", ")}`);
    }
    if (att.summary.columns && att.summary.columns.length > 0) {
      headerLines.push(`- Các cột / trường dữ liệu: ${att.summary.columns.join(", ")}`);
    }
    if (att.summary.numericStats && att.summary.numericStats.length > 0) {
      headerLines.push(
        `- Thống kê tự động toàn tệp:\n` +
          att.summary.numericStats
            .map(
              (s) =>
                `  * ${s.column}: đếm=${s.count}, nhỏ nhất=${s.min}, lớn nhất=${s.max}, tổng=${s.sum}, trung bình=${s.avg}`
            )
            .join("\n")
      );
    }
    if (att.summary.note) {
      headerLines.push(`- Ghi chú phân rã: ${att.summary.note}`);
    }

    if (att.totalChunks === 0) {
      blocks.push(headerLines.join("\n"));
      continue;
    }

    // Small file (1-2 chunks): include completely!
    if (att.totalChunks <= 2) {
      const allChunks = listAttachmentChunks(att.id, undefined, 2);
      const joined = allChunks
        .map((c) => `[${c.label}]\n${c.content}`)
        .join("\n\n");
      blocks.push(`${headerLines.join("\n")}\n\n${joined.slice(0, 12_000)}`);
    } else {
      // Large decomposed file: always include Chunk #1 (structure/intro) + top 3 query-matched chunks!
      const firstChunk = listAttachmentChunks(att.id, undefined, 1);
      const matchedChunks = listAttachmentChunks(att.id, userMessage, 4).filter(
        (c) => c.chunkIndex !== 1
      );
      const picked = [...firstChunk, ...matchedChunks.slice(0, 3)];
      const body = picked
        .map((c) => `[Mảnh ${c.chunkIndex}/${att.totalChunks} · ${c.label}]\n${c.content.slice(0, 3_600)}`)
        .join("\n\n---\n\n");
      blocks.push(
        `${headerLines.join("\n")}\n(Đang trích xuất ${picked.length}/${att.totalChunks} mảnh liên quan nhất tới câu hỏi của Founder)\n\n${body}`
      );
    }
  }

  return {
    contextBlock:
      blocks.length > 0
        ? `\n\n## TỆP ĐÍNH KÈM & DỮ LIỆU ĐÃ PHÂN RÃ TRONG CUỘC TRÒ CHUYỆN\n${blocks.join(
            "\n\n"
          )}`
        : "",
    imageDiskPaths,
  };
}
