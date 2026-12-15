import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { getProjectMap, MASTER_PROJECT_ID } from "./projects";
import type { UserRecord } from "./db";

export const VAULT_ROOT = path.join(process.cwd(), "vault");
const STARTER_VAULT_ROOT = path.join(process.cwd(), "starter-vault");

let starterVaultSeeded = false;

function copyMissingRecursive(srcDir: string, dstDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, ent.name);
    const dstPath = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      copyMissingRecursive(srcPath, dstPath);
    } else if (ent.isFile() && !fs.existsSync(dstPath)) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

/**
 * Seeds clean starter Markdown files from tracked `starter-vault/` into local gitignored `vault/`
 * ONLY on first run (never overwrites any user-edited files, ensuring zero git merge conflicts on Auto-Update!).
 */
export function ensureStarterVaultSeeded(): void {
  if (starterVaultSeeded) return;
  starterVaultSeeded = true;
  try {
    if (!fs.existsSync(VAULT_ROOT) && fs.existsSync(STARTER_VAULT_ROOT)) {
      copyMissingRecursive(STARTER_VAULT_ROOT, VAULT_ROOT);
    } else if (fs.existsSync(STARTER_VAULT_ROOT)) {
      const masterMem = path.join(VAULT_ROOT, "00-ecosystem", "internal", "MEMORY.md");
      if (!fs.existsSync(masterMem)) {
        copyMissingRecursive(STARTER_VAULT_ROOT, VAULT_ROOT);
      }
    }
  } catch {
    // ignore
  }
}

ensureStarterVaultSeeded();

export interface VaultFileMeta {
  relPath: string; // forward slashes, e.g. "01-du-an-mau/public/bang-gia-va-loai-phong.md"
  title: string;
  section: string; // project id or "99-personal"
  sectionLabel: string;
  visibility: "public" | "internal" | "personal";
  canEditDirect: boolean;
  updatedAt: string;
  sizeBytes: number;
}

export interface VaultLinkRef {
  relPath: string;
  title: string;
  section: string;
  sectionLabel: string;
  visibility: "public" | "internal" | "personal";
  rawTarget?: string;
}

export interface VaultSearchHit {
  relPath: string;
  title: string;
  section: string;
  sectionLabel: string;
  visibility: "public" | "internal" | "personal";
  score: number;
  snippet: string;
  content: string;
  viaLink?: "wikilink" | "project";
}

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Bilingual synonym booster for Doanh nghiệp Vietnamese <-> English queries
const SYNONYM_GROUPS: string[][] = [
  ["stay", "room", "coliving", "studio", "villa", "phong", "o", "luu tru", "checkin", "check in", "nghi"],
  ["mobility", "bike", "motorbike", "scooter", "xe", "xe may", "san bay", "airport", "transfer", "di lai"],
  ["fnb", "food", "eat", "cafe", "coffee", "bistro", "vegan", "meal", "an", "uong", "menu", "chay", "bep"],
  ["work", "coworking", "desk", "wifi", "meeting", "zoom", "booth", "lam viec", "phong hop", "mang"],
  ["play", "event", "party", "pickleball", "community", "workshop", "su kien", "giai tri", "cong dong", "choi"],
  ["combo", "package", "bundle", "discount", "month", "week", "goi", "uu dai", "thang", "tuan", "giam gia"],
  ["sop", "policy", "issue", "problem", "emergency", "quy trinh", "su co", "xu ly", "chinh sach"],
];

function expandQueryTerms(query: string): string[] {
  const norm = normalizeText(query);
  const baseTerms = norm.split(" ").filter((t) => t.length >= 2);
  const expanded = new Set<string>(baseTerms);

  for (const group of SYNONYM_GROUPS) {
    const matched = group.some(
      (kw) => norm.includes(kw) || baseTerms.includes(kw)
    );
    if (matched) {
      for (const kw of group) {
        expanded.add(kw);
      }
    }
  }
  return Array.from(expanded);
}

export function sanitizeRelPath(relPath: string): string | null {
  const cleaned = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..") || !cleaned.endsWith(".md")) {
    return null;
  }
  const abs = path.resolve(VAULT_ROOT, cleaned);
  const rootResolved = path.resolve(VAULT_ROOT);
  if (!abs.startsWith(rootResolved + path.sep)) return null;
  return cleaned;
}

export function classifyPath(relPath: string): {
  section: string;
  visibility: "public" | "internal" | "personal";
  ownerSlug?: string;
} | null {
  const parts = relPath.split("/");
  if (parts.length < 3) return null;
  const top = parts[0];
  if (top === "99-personal") {
    return { section: "99-personal", visibility: "personal", ownerSlug: parts[1] };
  }
  const projMap = getProjectMap();
  if (!projMap[top]) return null;
  const vis = parts[1];
  if (vis !== "public" && vis !== "internal") return null;
  return { section: top, visibility: vis };
}

/**
 * STRICT CODE-LEVEL RBAC for Second Brain reading.
 * - Admin: reads everything except other people's 99-personal/
 * - Public of any project / Master Brain: readable for cross-project references
 * - Internal of a project: ONLY Admin or users assigned to that project
 * - Personal: ONLY the owner user
 */
export function canUserReadPath(user: UserRecord, relPath: string): boolean {
  const safe = sanitizeRelPath(relPath);
  if (!safe) return false;
  const info = classifyPath(safe);
  if (!info) return false;

  if (info.visibility === "personal") {
    return info.ownerSlug === user.slug;
  }
  if (info.visibility === "public") {
    return true;
  }
  // internal
  if (user.role === "admin") return true;
  return user.bus.includes(info.section);
}

/**
 * STRICT CODE-LEVEL RBAC for direct writing to Vault.
 */
export function canUserWriteDirect(user: UserRecord, relPath: string): boolean {
  const safe = sanitizeRelPath(relPath);
  if (!safe) return false;
  const info = classifyPath(safe);
  if (!info) return false;

  if (info.visibility === "personal") {
    return info.ownerSlug === user.slug;
  }
  if (user.role === "admin") return true;
  if (user.role === "manager") {
    return user.bus.includes(info.section);
  }
  return false;
}

export function canUserApproveDraft(
  user: UserRecord,
  projectId: string
): boolean {
  if (user.role === "admin") return true;
  if (user.role === "manager") return user.bus.includes(projectId);
  return false;
}

function extractTitle(content: string, fallbackName: string): string {
  const match = content.match(/^#\s+(.+)$/m);
  if (match) return match[1].trim();
  return fallbackName.replace(/\.md$/, "").replace(/-/g, " ");
}

function walkVault(dir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkVault(full, acc);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      const rel = path.relative(VAULT_ROOT, full).replace(/\\/g, "/");
      acc.push(rel);
    }
  }
  return acc;
}

/**
 * Parse Obsidian-style wikilinks: [[01-du-an-mau/public/bang-gia.md]] or [[01-du-an-mau/public/bang-gia|Bảng giá]]
 */
export function extractWikilinks(content: string): string[] {
  const matches = new Set<string>();
  const regex = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(content)) !== null) {
    const raw = (m[1] || "").split("|")[0].split("#")[0].trim();
    if (raw) matches.add(raw.replace(/\\/g, "/").replace(/^\/+/, ""));
  }
  return Array.from(matches);
}

/**
 * Resolve a wikilink target string to a concrete vault relative path.
 */
export function resolveWikilinkToRelPath(
  rawTarget: string,
  accessibleRelPaths: string[]
): string | null {
  const clean = rawTarget.replace(/^vault\//i, "").replace(/\\/g, "/").trim();
  if (!clean) return null;

  const withMd = clean.endsWith(".md") ? clean : `${clean}.md`;
  // 1. Exact relPath match
  const exact = accessibleRelPaths.find(
    (p) => p.toLowerCase() === withMd.toLowerCase()
  );
  if (exact) return exact;

  // 2. Project-prefixed shorthand: [[01-du-an-mau/bang-gia]] -> 01-du-an-mau/public/bang-gia.md or internal/
  const slashParts = clean.split("/");
  if (slashParts.length === 2) {
    const [proj, filePart] = slashParts;
    const targetName = (filePart.endsWith(".md") ? filePart : `${filePart}.md`).toLowerCase();
    const shortMatch = accessibleRelPaths.find((p) => {
      const pLower = p.toLowerCase();
      return (
        pLower.startsWith(`${proj.toLowerCase()}/`) &&
        pLower.endsWith(`/${targetName}`)
      );
    });
    if (shortMatch) return shortMatch;
  }

  // 3. Basename match
  const baseTarget = path.basename(withMd).toLowerCase();
  const baseMatch = accessibleRelPaths.find(
    (p) => path.basename(p).toLowerCase() === baseTarget
  );
  return baseMatch || null;
}

export function listAccessibleVaultFiles(
  user: UserRecord,
  searchQuery?: string
): VaultFileMeta[] {
  const personalDir = path.join(VAULT_ROOT, "99-personal", user.slug);
  if (!fs.existsSync(personalDir)) {
    fs.mkdirSync(personalDir, { recursive: true });
    fs.writeFileSync(
      path.join(personalDir, "ghi-chu-ca-nhan.md"),
      `# Ghi chú riêng của ${user.name}\n\nThư mục này chỉ riêng bạn thấy và AI chỉ đọc khi bạn đăng nhập.\n`,
      "utf8"
    );
  }

  const projMap = getProjectMap();
  const allPaths = walkVault(VAULT_ROOT).sort();
  const normQuery = searchQuery ? normalizeText(searchQuery) : "";
  const results: VaultFileMeta[] = [];

  for (const relPath of allPaths) {
    if (!canUserReadPath(user, relPath)) continue;
    const info = classifyPath(relPath);
    if (!info) continue;

    const abs = path.join(VAULT_ROOT, relPath);
    const stat = fs.statSync(abs);
    const content = fs.readFileSync(abs, "utf8");
    const title = extractTitle(content, path.basename(relPath));

    if (normQuery) {
      const haystack = normalizeText(`${relPath} ${title} ${content}`);
      if (!haystack.includes(normQuery)) continue;
    }

    results.push({
      relPath,
      title,
      section: info.section,
      sectionLabel:
        info.section === "99-personal"
          ? "Cá nhân"
          : projMap[info.section]?.shortName ?? info.section,
      visibility: info.visibility,
      canEditDirect: canUserWriteDirect(user, relPath),
      updatedAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    });
  }

  return results;
}

export function getFileLinks(
  user: UserRecord,
  relPath: string
): { outgoingLinks: VaultLinkRef[]; backlinks: VaultLinkRef[] } {
  const safe = sanitizeRelPath(relPath);
  if (!safe || !canUserReadPath(user, safe)) {
    return { outgoingLinks: [], backlinks: [] };
  }

  const allFiles = listAccessibleVaultFiles(user);
  const byPath = new Map(allFiles.map((f) => [f.relPath, f]));
  const allPaths = allFiles.map((f) => f.relPath);

  const abs = path.join(VAULT_ROOT, safe);
  if (!fs.existsSync(abs)) {
    return { outgoingLinks: [], backlinks: [] };
  }

  // Outgoing 1-way links FROM this file
  const content = fs.readFileSync(abs, "utf8");
  const rawTargets = extractWikilinks(content);
  const outgoingSeen = new Set<string>();
  const outgoingLinks: VaultLinkRef[] = [];

  for (const raw of rawTargets) {
    const resolved = resolveWikilinkToRelPath(raw, allPaths);
    if (!resolved || resolved === safe || outgoingSeen.has(resolved)) continue;
    const meta = byPath.get(resolved);
    if (!meta) continue;
    outgoingSeen.add(resolved);
    outgoingLinks.push({
      relPath: meta.relPath,
      title: meta.title,
      section: meta.section,
      sectionLabel: meta.sectionLabel,
      visibility: meta.visibility,
      rawTarget: raw,
    });
  }

  // Backlinks: files that reference THIS file (read-only informational indicator)
  const backlinks: VaultLinkRef[] = [];
  for (const f of allFiles) {
    if (f.relPath === safe) continue;
    try {
      const text = fs.readFileSync(path.join(VAULT_ROOT, f.relPath), "utf8");
      if (!text.includes("[[")) continue;
      const targets = extractWikilinks(text);
      const hitsThis = targets.some(
        (t) => resolveWikilinkToRelPath(t, allPaths) === safe
      );
      if (hitsThis) {
        backlinks.push({
          relPath: f.relPath,
          title: f.title,
          section: f.section,
          sectionLabel: f.sectionLabel,
          visibility: f.visibility,
        });
      }
    } catch {
      // ignore
    }
  }

  return { outgoingLinks, backlinks };
}

export function readVaultFile(
  user: UserRecord,
  relPath: string
): {
  meta: VaultFileMeta;
  content: string;
  outgoingLinks: VaultLinkRef[];
  backlinks: VaultLinkRef[];
} | null {
  const safe = sanitizeRelPath(relPath);
  if (!safe || !canUserReadPath(user, safe)) return null;
  const info = classifyPath(safe);
  if (!info) return null;

  const abs = path.join(VAULT_ROOT, safe);
  if (!fs.existsSync(abs)) return null;

  const projMap = getProjectMap();
  const stat = fs.statSync(abs);
  const content = fs.readFileSync(abs, "utf8");
  const title = extractTitle(content, path.basename(safe));
  const { outgoingLinks, backlinks } = getFileLinks(user, safe);

  return {
    meta: {
      relPath: safe,
      title,
      section: info.section,
      sectionLabel:
        info.section === "99-personal"
          ? "Cá nhân"
          : projMap[info.section]?.shortName ?? info.section,
      visibility: info.visibility,
      canEditDirect: canUserWriteDirect(user, safe),
      updatedAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    },
    content,
    outgoingLinks,
    backlinks,
  };
}

export const MASTER_MEMORY_REL_PATH = `${MASTER_PROJECT_ID}/internal/MEMORY.md`;
export const FREE_RULES_REL_PATH = `${MASTER_PROJECT_ID}/internal/FREE-RULES.md`;
export const MASTER_PLAYBOOK_REL_PATH = `${MASTER_PROJECT_ID}/internal/ACTION-PLAYBOOK.md`;
export const FREE_PLAYBOOK_REL_PATH = `${MASTER_PROJECT_ID}/internal/FREE-ACTION-PLAYBOOK.md`;

export function readMasterMemoryRules(user: UserRecord): string {
  if (canUserReadPath(user, MASTER_MEMORY_REL_PATH)) {
    const abs = path.join(VAULT_ROOT, MASTER_MEMORY_REL_PATH);
    if (fs.existsSync(abs)) {
      return fs.readFileSync(abs, "utf8").slice(0, 2600);
    }
  }
  return "";
}

export function readFreeChatRules(user: UserRecord): string {
  if (canUserReadPath(user, FREE_RULES_REL_PATH)) {
    const abs = path.join(VAULT_ROOT, FREE_RULES_REL_PATH);
    if (fs.existsSync(abs)) {
      return fs.readFileSync(abs, "utf8").slice(0, 2400);
    }
  }
  return "";
}

export function readProjectFounderRules(
  user: UserRecord,
  projectId: string | null | undefined
): string {
  if (!projectId || projectId === MASTER_PROJECT_ID) return "";
  const rel = `${projectId}/internal/quy-tac-founder.md`;
  if (canUserReadPath(user, rel)) {
    const abs = path.join(VAULT_ROOT, rel);
    if (fs.existsSync(abs)) {
      return fs.readFileSync(abs, "utf8").slice(0, 2200);
    }
  }
  return "";
}

export function writeVaultFileAuthorized(
  relPath: string,
  content: string,
  commitMessage?: string
): void {
  const safe = sanitizeRelPath(relPath);
  if (!safe) {
    throw new Error("Đường dẫn file không hợp lệ (chỉ chấp nhận .md trong vault/)");
  }
  const abs = path.join(VAULT_ROOT, safe);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");

  try {
    if (fs.existsSync(path.join(process.cwd(), ".git"))) {
      execFileSync("git", ["add", path.join("vault", safe)], {
        cwd: process.cwd(),
        stdio: "ignore",
      });
      execFileSync(
        "git",
        ["commit", "-m", commitMessage || `vault: update ${safe}`],
        { cwd: process.cwd(), stdio: "ignore" }
      );
    }
  } catch {
    // ignore
  }
}

export interface VaultContextSearchOptions {
  mode: "master" | "project" | "free";
  focusProjectId?: string | null;
  /**
   * 1-WAY READ-ONLY source project IDs that this project pulls FROM.
   * Source projects are NEVER affected or polluted back.
   */
  linkedProjects?: string[];
  maxFiles?: number;
}

export function searchVaultForContext(
  user: UserRecord,
  query: string,
  options: VaultContextSearchOptions
): VaultSearchHit[] {
  if (options.mode === "free") return [];

  const maxFiles = options.maxFiles ?? 6;
  // Strictly isolate FREE-RULES.md & FREE-ACTION-PLAYBOOK.md so off-topic rules NEVER leak into business project searches!
  const allAccessible = listAccessibleVaultFiles(user).filter(
    (f) =>
      f.relPath !== FREE_RULES_REL_PATH &&
      f.relPath !== FREE_PLAYBOOK_REL_PATH
  );
  const allAccessiblePaths = allAccessible.map((f) => f.relPath);
  const byPath = new Map(allAccessible.map((f) => [f.relPath, f]));

  const focusId = options.focusProjectId || null;
  const linkedSet = new Set<string>(options.linkedProjects || []);

  // STRICT 1-WAY SCOPING:
  // - In "master" (Não Tổng): reads ALL accessible projects + Não Tổng
  // - In "project" (Dự án A): ONLY reads Project A + Não Tổng (rules) + A's 1-way linkedProjects + user's personal notes.
  //   Unrelated projects are strictly excluded (unless explicitly referenced via [[...]] wikilink inside A's own .md files!).
  const candidateFiles =
    options.mode === "master"
      ? allAccessible
      : allAccessible.filter(
          (f) =>
            f.section === focusId ||
            f.section === MASTER_PROJECT_ID ||
            linkedSet.has(f.section) ||
            f.section === "99-personal"
        );

  const terms = expandQueryTerms(query);
  const scored: VaultSearchHit[] = [];

  for (const file of candidateFiles) {
    // MEMORY.md is already injected as Master Brain rules header, skip duplicating unless specifically asked
    if (
      file.relPath === `${MASTER_PROJECT_ID}/internal/MEMORY.md` &&
      !normalizeText(query).includes("memory") &&
      !normalizeText(query).includes("quy tac")
    ) {
      continue;
    }

    const abs = path.join(VAULT_ROOT, file.relPath);
    const content = fs.readFileSync(abs, "utf8");
    const normTitle = normalizeText(file.title);
    const normPath = normalizeText(file.relPath);
    const normBody = normalizeText(content);

    let score = 0;
    for (const term of terms) {
      if (normTitle.includes(term)) score += 6;
      if (normPath.includes(term)) score += 4;
      if (normBody.includes(term)) score += 2;
    }

    // Boost hierarchy
    if (options.mode === "project" && focusId && file.section === focusId) {
      score += 6;
    } else if (options.mode === "project" && linkedSet.has(file.section)) {
      if (score > 0) score += 2; // Pull from 1-way linked project when relevant
    } else if (
      options.mode === "master" &&
      file.section === MASTER_PROJECT_ID &&
      file.visibility === "public"
    ) {
      score += 3;
    }

    if (score > 0) {
      const snippet = content
        .split("\n")
        .filter((l) => l.trim() && !l.startsWith(">"))
        .slice(0, 4)
        .join(" ")
        .slice(0, 220);

      scored.push({
        relPath: file.relPath,
        title: file.title,
        section: file.section,
        sectionLabel: file.sectionLabel,
        visibility: file.visibility,
        score,
        snippet,
        content,
        viaLink:
          options.mode === "project" && linkedSet.has(file.section)
            ? "project"
            : undefined,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // Fallback overview when query is broad (e.g. "xin chào" / "tóm tắt")
  if (scored.length === 0 && candidateFiles.length > 0) {
    const primaryFallback = candidateFiles
      .filter((f) =>
        options.mode === "project" && focusId
          ? f.section === focusId
          : f.section === MASTER_PROJECT_ID
      )
      .slice(0, 2);

    const linkedFallback =
      options.mode === "project" && linkedSet.size > 0
        ? candidateFiles
            .filter((f) => linkedSet.has(f.section))
            .slice(0, 2)
        : [];

    for (const f of [...primaryFallback, ...linkedFallback]) {
      const content = fs.readFileSync(path.join(VAULT_ROOT, f.relPath), "utf8");
      scored.push({
        relPath: f.relPath,
        title: f.title,
        section: f.section,
        sectionLabel: f.sectionLabel,
        visibility: f.visibility,
        score: 1,
        snippet: content.slice(0, 200),
        content,
        viaLink: linkedSet.has(f.section) ? "project" : undefined,
      });
    }
  }

  const primaryHits = scored.slice(0, maxFiles);
  const pickedPaths = new Set(primaryHits.map((h) => h.relPath));

  // 1-WAY WIKILINK FOLLOW:
  // If any matched .md file contains [[other-project/file.md]], automatically pull up to 3 linked files read-only!
  const wikilinkExtras: VaultSearchHit[] = [];
  for (const hit of primaryHits) {
    const rawLinks = extractWikilinks(hit.content);
    for (const raw of rawLinks) {
      const resolved = resolveWikilinkToRelPath(raw, allAccessiblePaths);
      if (!resolved || pickedPaths.has(resolved)) continue;
      const meta = byPath.get(resolved);
      if (!meta) continue;
      const linkedContent = fs.readFileSync(
        path.join(VAULT_ROOT, resolved),
        "utf8"
      );
      pickedPaths.add(resolved);
      wikilinkExtras.push({
        relPath: meta.relPath,
        title: meta.title,
        section: meta.section,
        sectionLabel: meta.sectionLabel,
        visibility: meta.visibility,
        score: hit.score - 1,
        snippet: linkedContent.slice(0, 200),
        content: linkedContent,
        viaLink: "wikilink",
      });
      if (wikilinkExtras.length >= 3) break;
    }
    if (wikilinkExtras.length >= 3) break;
  }

  return [...primaryHits, ...wikilinkExtras];
}
