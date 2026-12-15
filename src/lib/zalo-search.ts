import { getDb } from "./db";

export interface ZaloDirectoryRow {
  account_id: string;
  thread_id: string;
  thread_type: number; // 0 = friend/user, 1 = group
  title: string;
  alias_name: string;
  phone_number: string;
  username: string;
  member_count: number;
  monitored: number;
  message_count: number;
}

export interface ZaloDirectoryHit {
  row: ZaloDirectoryRow;
  score: number;
  matchKind: "exact_alias" | "exact_name" | "fuzzy";
  matchedTokens: number;
  totalTokens: number;
  matchedHints: string[];
}

export interface ZaloDirectorySearchResult {
  queryTokens: string[];
  totalGroups: number;
  totalFriends: number;
  totalAliases: number;
  hits: ZaloDirectoryHit[];
}

export function normalizeVnText(text: string): string {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .trim();
}

/**
 * Optimal String Alignment (Damerau-Levenshtein) distance:
 * counts single-character substitution, insertion, deletion, AND adjacent transposition (e.g. "hkan" <-> "khan" = 1!).
 */
export function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 3) return Math.abs(m - n);

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

const STOP_WORDS = new Set([
  "em",
  "co",
  "thay",
  "khong",
  "ko",
  "k",
  "trong",
  "danh",
  "sach",
  "ban",
  "be",
  "zalo",
  "cua",
  "nhom",
  "group",
  "tim",
  "kiem",
  "giup",
  "cho",
  "ten",
  "goi",
  "nho",
  "biet",
  "la",
  "ai",
  "chua",
  "nay",
  "khac",
  "lien",
  "he",
  "nguoi",
  "duoc",
  "dc",
  "xem",
  "tra",
  "ho",
  "nhe",
  "nha",
  "oi",
  "da",
  "roi",
  "van",
  "sao",
  "vay",
  "the",
  "nao",
  "gi",
  "moi",
  "tin",
  "nhan",
  "go",
  "tuong",
  "doi",
  "sat",
  "ay",
  "ra",
  "ma",
  "voi",
  "gan",
  "dung",
  "chinh",
  "xac",
  "sdt",
  "so",
  "dien",
  "thoai",
  "nick",
  "tai",
  "khoan",
  "ca",
  "nhan",
  "theo",
  "bot",
  "hien",
  "tai",
  "thu",
  "lai",
  "di",
]);

/**
 * Extracts meaningful target name/alias tokens from a Vietnamese query.
 * Preserves "anh"/"chi"/"em" when it appears as a person's given name (e.g. "Hoàng Anh"),
 * while stripping conversational pronouns/titles ("A Hoàng An", "tìm anh Nam", "của anh").
 */
export function extractZaloQueryTokens(rawMessage: string): string[] {
  const norm = normalizeVnText(rawMessage);
  if (!norm) return [];

  // Strip common conversational framing phrases first
  const stripped = norm
    .replace(
      /\b(?:em\s+tim\s+(?:duoc|thay)|tim\s+(?:giup|ho|cho|thay|duoc)|co\s+thay|vay\s+sao|go\s+ten\s+tuong\s+doi\s+sat\s+ay|trong\s+danh\s+sach\s+ban\s+be\s+zalo|danh\s+sach\s+ban\s+be|danh\s+ba\s+zalo|ten\s+goi\s+nho|cua\s+anh|cho\s+anh|giup\s+anh|khong\s+ra|tim\s+khong\s+ra)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  const rawTokens = stripped.split(/[^a-z0-9]+/).filter(Boolean);
  const out: string[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const tk = rawTokens[i];
    if (tk.length < 2 && !/^\d+$/.test(tk)) {
      // Single-letter "a" or "c" used as shorthand for "anh"/"chị" before a name -> skip
      continue;
    }
    if (STOP_WORDS.has(tk)) continue;

    // Handle "anh" / "chi": skip if it's a leading honorific before another name token
    // (e.g. "anh thang pham" -> skip "anh"), KEEP if it follows a surname/middle name (e.g. "hoang anh")!
    if (tk === "anh" || tk === "chi") {
      const hasPrevKept = out.length > 0;
      const next = rawTokens[i + 1];
      const nextIsNameLike = Boolean(next && next.length >= 2 && !STOP_WORDS.has(next));
      if (!hasPrevKept && nextIsNameLike) {
        continue;
      }
      if (!hasPrevKept && !nextIsNameLike) {
        continue;
      }
    }

    if (!out.includes(tk)) {
      out.push(tk);
    }
  }

  return out.slice(0, 8);
}

function getAcronym(words: string[]): string {
  return words.map((w) => w[0] || "").join("");
}

function isOrderedSubsequence(needle: string, haystack: string): boolean {
  if (needle.length < 3 || haystack.length < needle.length) return false;
  let idx = 0;
  let firstPos = -1;
  let lastPos = -1;
  for (let i = 0; i < haystack.length && idx < needle.length; i++) {
    if (haystack[i] === needle[idx]) {
      if (firstPos === -1) firstPos = i;
      lastPos = i;
      idx++;
    }
  }
  if (idx !== needle.length) return false;
  // Require tight span so random long strings don't falsely match
  const span = lastPos - firstPos + 1;
  return span <= Math.max(needle.length + 3, Math.ceil(needle.length * 1.8));
}

function scoreTokenAgainstWords(
  tk: string,
  words: string[],
  compactStr: string,
  isAlias: boolean
): { score: number; exact: boolean; matchedWord: string } {
  if (!compactStr || words.length === 0) {
    return { score: 0, exact: false, matchedWord: "" };
  }

  let bestScore = 0;
  let bestExact = false;
  let bestWord = "";

  for (const w of words) {
    if (!w) continue;
    // 1. Exact word match
    if (w === tk) {
      const s = isAlias ? 14 : 10;
      if (s > bestScore) {
        bestScore = s;
        bestExact = true;
        bestWord = w;
      }
      continue;
    }

    // 2. Prefix / containment match (e.g. "hoang" in "hoangbg")
    if (tk.length >= 3 && (w.startsWith(tk) || tk.startsWith(w))) {
      const minLen = Math.min(w.length, tk.length);
      if (minLen >= 3) {
        const s = isAlias ? 10 : 8;
        if (s > bestScore) {
          bestScore = s;
          bestExact = w.startsWith(tk);
          bestWord = w;
        }
        continue;
      }
    }
    if (tk.length >= 3 && w.includes(tk)) {
      const s = isAlias ? 9 : 7;
      if (s > bestScore) {
        bestScore = s;
        bestExact = false;
        bestWord = w;
      }
      continue;
    }

    // 3. Damerau-Levenshtein fuzzy match (typos & adjacent character swaps)
    if (tk.length >= 3 && w.length >= 3) {
      const dist = damerauLevenshtein(tk, w);
      const maxAllowed = tk.length >= 5 || w.length >= 5 ? 2 : tk.length >= 4 ? 2 : 1;
      if (dist <= maxAllowed) {
        // Avoid matching completely unrelated short words unless they share at least 2 characters
        const commonChars = new Set(tk.split("").filter((ch) => w.includes(ch))).size;
        if (commonChars >= Math.min(tk.length, 3) - (dist === 1 ? 0 : 0)) {
          const base = dist === 1 ? (isAlias ? 9 : 7) : isAlias ? 6 : 4.5;
          if (base > bestScore) {
            bestScore = base;
            bestExact = false;
            bestWord = w;
          }
        }
      }
    }
  }

  // 4. Acronym match (e.g. "abc" -> "an binh corp")
  if (bestScore < 6 && tk.length >= 2 && tk.length <= 5) {
    const acro = getAcronym(words);
    if (acro && (acro === tk || (tk.length >= 3 && acro.includes(tk)))) {
      const s = isAlias ? 8 : 6;
      if (s > bestScore) {
        bestScore = s;
        bestExact = false;
        bestWord = acro;
      }
    }
  }

  // 5. Compact substring / tight subsequence (e.g. "namtran" in "namtran88")
  if (bestScore < 5 && tk.length >= 3) {
    if (compactStr.includes(tk)) {
      const s = isAlias ? 9 : 7;
      if (s > bestScore) {
        bestScore = s;
        bestExact = false;
        bestWord = tk;
      }
    } else if (isOrderedSubsequence(tk, compactStr)) {
      const s = isAlias ? 5.5 : 4;
      if (s > bestScore) {
        bestScore = s;
        bestExact = false;
        bestWord = compactStr.slice(0, 14);
      }
    }
  }

  return { score: bestScore, exact: bestExact, matchedWord: bestWord };
}

export function searchZaloDirectory(params: {
  query: string;
  onlyType?: 0 | 1;
  limit?: number;
}): ZaloDirectorySearchResult {
  const db = getDb();
  const allRows = db
    .prepare(
      `SELECT account_id, thread_id, thread_type, title, alias_name,
              COALESCE(phone_number, '') AS phone_number,
              COALESCE(username, '') AS username,
              member_count, monitored, message_count
       FROM zalo_personal_threads
       LIMIT 5000`
    )
    .all() as unknown as ZaloDirectoryRow[];

  const totalGroups = allRows.filter((r) => r.thread_type === 1).length;
  const totalFriends = allRows.filter((r) => r.thread_type === 0).length;
  const totalAliases = allRows.filter(
    (r) => r.alias_name && r.alias_name.trim().length > 0
  ).length;

  const queryTokens = extractZaloQueryTokens(params.query);
  if (allRows.length === 0 || queryTokens.length === 0) {
    return {
      queryTokens,
      totalGroups,
      totalFriends,
      totalAliases,
      hits: [],
    };
  }

  const joined = queryTokens.join(" ");
  const compactJoined = queryTokens.join("");
  const digitsOnly = params.query.replace(/\D+/g, "");

  const hits: ZaloDirectoryHit[] = [];

  for (const row of allRows) {
    if (params.onlyType !== undefined && row.thread_type !== params.onlyType) {
      continue;
    }

    const normAlias = normalizeVnText(row.alias_name || "");
    const normTitle = normalizeVnText(row.title || "");
    const normUser = normalizeVnText(row.username || "");
    const cleanPhone = String(row.phone_number || "").replace(/\D+/g, "");

    const aliasWords = normAlias.split(/[^a-z0-9]+/).filter(Boolean);
    const titleWords = normTitle.split(/[^a-z0-9]+/).filter(Boolean);
    const compactAlias = aliasWords.join("");
    const compactTitle = titleWords.join("");

    let score = 0;
    let exactAliasHit = false;
    let exactNameHit = false;
    const hints: string[] = [];

    // A. Direct phone / username match
    if (digitsOnly.length >= 4 && cleanPhone && cleanPhone.includes(digitsOnly)) {
      score += 32;
      exactNameHit = true;
      hints.push(`SĐT khớp ${digitsOnly}`);
    }
    if (compactJoined.length >= 3 && normUser && normUser.includes(compactJoined)) {
      score += 24;
      exactNameHit = true;
      hints.push(`username khớp`);
    }

    // B. Full phrase match (normal or compact without spaces)
    if (joined.length >= 3) {
      if (
        normAlias &&
        (normAlias.includes(joined) ||
          (compactJoined.length >= 4 && compactAlias.includes(compactJoined)))
      ) {
        score += 30;
        exactAliasHit = true;
        hints.push(`khớp cụm tên gợi nhớ "${row.alias_name}"`);
      } else if (
        normTitle &&
        (normTitle.includes(joined) ||
          (compactJoined.length >= 4 && compactTitle.includes(compactJoined)))
      ) {
        score += 22;
        exactNameHit = true;
        hints.push(`khớp cụm tên gốc "${row.title}"`);
      }
    }

    // C. Per-token fuzzy & exact matching
    let matchedTokens = 0;
    let exactTokens = 0;
    let aliasTokenHits = 0;

    for (const tk of queryTokens) {
      const aRes = scoreTokenAgainstWords(tk, aliasWords, compactAlias, true);
      const tRes = scoreTokenAgainstWords(tk, titleWords, compactTitle, false);
      const best = aRes.score >= tRes.score ? { ...aRes, src: "alias" } : { ...tRes, src: "title" };

      if (best.score > 0) {
        score += best.score;
        matchedTokens++;
        if (best.exact) exactTokens++;
        if (best.src === "alias") aliasTokenHits++;
        if (!best.exact && best.matchedWord) {
          hints.push(`${tk}≈${best.matchedWord}`);
        }
      }
    }

    // D. Multi-token coverage bonus (strongly prefers contacts matching ALL parts of the name!)
    if (queryTokens.length >= 2) {
      const ratio = matchedTokens / queryTokens.length;
      if (matchedTokens === queryTokens.length) {
        score += 18;
      } else if (ratio >= 0.6) {
        score += 7;
      }
    }

    // Slight preference for personal friends over big group titles when searching a person's name
    if (row.thread_type === 0 && score > 0 && params.onlyType === undefined) {
      score += 2;
    }
    // Boost monitored groups/threads so bạn's active monitored groups rank #1 on short queries like "nhóm Vận hành"
    if (row.monitored === 1 && score > 0) {
      score += 8;
    }

    const minThreshold = queryTokens.length >= 2 ? 7 : 6;
    if (score >= minThreshold) {
      const matchKind: ZaloDirectoryHit["matchKind"] =
        exactAliasHit || (aliasTokenHits > 0 && exactTokens === queryTokens.length)
          ? "exact_alias"
          : exactNameHit || exactTokens === queryTokens.length
          ? "exact_name"
          : "fuzzy";

      hits.push({
        row,
        score: Math.round(score * 10) / 10,
        matchKind,
        matchedTokens,
        totalTokens: queryTokens.length,
        matchedHints: hints.slice(0, 4),
      });
    }
  }

  hits.sort((a, b) => {
    // Rank multi-token full matches above partial matches, then by score
    if (b.matchedTokens !== a.matchedTokens && b.score - a.score < 12 && a.score - b.score < 12) {
      return b.matchedTokens - a.matchedTokens;
    }
    return b.score - a.score;
  });

  return {
    queryTokens,
    totalGroups,
    totalFriends,
    totalAliases,
    hits: hits.slice(0, params.limit ?? 15),
  };
}
