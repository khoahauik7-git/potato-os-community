import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import bcrypt from "bcryptjs";
import {
  BUSINESS_UNITS,
  DEFAULT_BRAND_VOICE,
  DEFAULT_MODELS,
  type Role,
} from "./constants";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "potato.db");

declare global {
  // eslint-disable-next-line no-var
  var __potatoDb: DatabaseSync | undefined;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  slug: string;
  role: Role;
  monthly_budget_usd: number;
  is_active: number;
  created_at: string;
  bus: string[];
}

export function getDb(): DatabaseSync {
  if (globalThis.__potatoDb) return globalThis.__potatoDb;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'manager', 'staff')),
      monthly_budget_usd REAL NOT NULL DEFAULT 10.0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_bus (
      user_id TEXT NOT NULL,
      bu_id TEXT NOT NULL,
      PRIMARY KEY (user_id, bu_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      assistant_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      model_id TEXT,
      citations_json TEXT,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS knowledge_drafts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      bu_id TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK(visibility IN ('public', 'internal')),
      target_path TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      reviewed_by TEXT,
      review_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS working_memory (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      assistant_id TEXT NOT NULL,
      bu_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_working_memory_user_time
      ON working_memory(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'business' CHECK(kind IN ('master', 'business', 'research')),
      tagline TEXT NOT NULL DEFAULT '',
      accent TEXT NOT NULL DEFAULT '#B45309',
      assistant_id TEXT NOT NULL,
      system_focus TEXT NOT NULL DEFAULT '',
      starter_prompts_json TEXT NOT NULL DEFAULT '[]',
      linked_projects_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_wallpapers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      url TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ai_wallpapers_user_proj
      ON ai_wallpapers(user_id, project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS daily_briefings (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      briefing_date TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '',
      muse_account_name TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(project_id, briefing_date)
    );

    CREATE TABLE IF NOT EXISTS project_websites (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'own' CHECK(role IN ('own', 'competitor', 'news')),
      notes TEXT NOT NULL DEFAULT '',
      sync_to_brain INTEGER NOT NULL DEFAULT 1,
      brain_rel_path TEXT NOT NULL DEFAULT '',
      last_status INTEGER NOT NULL DEFAULT 0,
      last_score INTEGER NOT NULL DEFAULT 0,
      last_response_ms INTEGER NOT NULL DEFAULT 0,
      last_audit_json TEXT NOT NULL DEFAULT '{}',
      last_scanned_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_project_websites_proj
      ON project_websites(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS project_ref_links (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'news' CHECK(kind IN ('facebook', 'news', 'rss', 'forum')),
      label TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_scouted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_project_ref_links_proj
      ON project_ref_links(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS chat_attachments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      conversation_id TEXT,
      file_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      kind TEXT NOT NULL DEFAULT 'file' CHECK(kind IN ('image', 'video', 'audio', 'data', 'document', 'file')),
      size_bytes INTEGER NOT NULL DEFAULT 0,
      is_large INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready',
      summary_json TEXT NOT NULL DEFAULT '{}',
      total_chunks INTEGER NOT NULL DEFAULT 0,
      total_chars INTEGER NOT NULL DEFAULT 0,
      total_rows INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_attachments_conv
      ON chat_attachments(conversation_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS attachment_chunks (
      id TEXT PRIMARY KEY,
      attachment_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      char_count INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (attachment_id) REFERENCES chat_attachments(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_attachment_chunks_att
      ON attachment_chunks(attachment_id, chunk_index ASC);

    CREATE TABLE IF NOT EXISTS bot_channels (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      token TEXT NOT NULL DEFAULT '',
      extra_config_json TEXT NOT NULL DEFAULT '{}',
      bot_username TEXT NOT NULL DEFAULT '',
      bot_display_name TEXT NOT NULL DEFAULT '',
      assistant_id TEXT NOT NULL DEFAULT '00-ecosystem',
      model_id TEXT NOT NULL DEFAULT '',
      allowed_chat_ids TEXT NOT NULL DEFAULT '',
      last_update_id INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      last_connected_at TEXT,
      total_messages INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bot_sessions (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      external_chat_id TEXT NOT NULL,
      external_user_name TEXT NOT NULL DEFAULT '',
      conversation_id TEXT NOT NULL,
      assistant_id TEXT NOT NULL,
      message_count INTEGER NOT NULL DEFAULT 0,
      last_message_at TEXT NOT NULL,
      UNIQUE(channel_id, external_chat_id),
      FOREIGN KEY (channel_id) REFERENCES bot_channels(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bot_logs (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      direction TEXT NOT NULL,
      external_chat_id TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL DEFAULT '',
      preview TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ok',
      created_at TEXT NOT NULL,
      FOREIGN KEY (channel_id) REFERENCES bot_channels(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_bot_logs_channel_time
      ON bot_logs(channel_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      short_code TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      project_id TEXT NOT NULL DEFAULT '00-ecosystem',
      assignee_user_id TEXT,
      assignee_name TEXT NOT NULL DEFAULT '',
      created_by_user_id TEXT NOT NULL DEFAULT '',
      source_channel_id TEXT NOT NULL DEFAULT '',
      source_chat_id TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'normal',
      due_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      completion_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_status_time
      ON tasks(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS bot_pending_actions (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      external_chat_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (channel_id) REFERENCES bot_channels(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_bot_pending_lookup
      ON bot_pending_actions(channel_id, external_chat_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS zalo_personal_accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      own_id TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      credentials_json TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'disconnected',
      last_error TEXT NOT NULL DEFAULT '',
      last_connected_at TEXT,
      total_messages INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS zalo_personal_threads (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      thread_type INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      member_count INTEGER NOT NULL DEFAULT 0,
      monitored INTEGER NOT NULL DEFAULT 1,
      reply_mode TEXT NOT NULL DEFAULT 'observe',
      project_id TEXT NOT NULL DEFAULT 'auto',
      last_owner_msg_at TEXT,
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_message_at TEXT,
      message_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(account_id, thread_id),
      FOREIGN KEY (account_id) REFERENCES zalo_personal_accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_zp_threads_acc_time
      ON zalo_personal_threads(account_id, last_message_at DESC);

    CREATE TABLE IF NOT EXISTS zalo_personal_messages (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      thread_type INTEGER NOT NULL DEFAULT 0,
      msg_id TEXT NOT NULL DEFAULT '',
      sender_id TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL DEFAULT '',
      is_self INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL DEFAULT '',
      msg_type TEXT NOT NULL DEFAULT 'text',
      created_at TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES zalo_personal_accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_zp_msgs_lookup
      ON zalo_personal_messages(account_id, thread_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS scheduled_messages (
      id TEXT PRIMARY KEY,
      short_code TEXT NOT NULL DEFAULT '',
      target_kind TEXT NOT NULL DEFAULT 'zalo_personal',
      account_id TEXT NOT NULL DEFAULT '',
      channel_id TEXT NOT NULL DEFAULT '',
      notify_chat_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      thread_type INTEGER NOT NULL DEFAULT 0,
      target_label TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL,
      schedule_type TEXT NOT NULL DEFAULT 'once',
      schedule_label TEXT NOT NULL DEFAULT '',
      time_of_day TEXT NOT NULL DEFAULT '',
      days_of_week TEXT NOT NULL DEFAULT '',
      interval_minutes INTEGER NOT NULL DEFAULT 0,
      next_run_at TEXT NOT NULL,
      last_run_at TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sched_msgs_due
      ON scheduled_messages(enabled, next_run_at ASC);

    CREATE TABLE IF NOT EXISTS skill_usage (
      skill_key TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'master',
      usage_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skill_candidates (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL DEFAULT 'create',
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      skill_group TEXT NOT NULL DEFAULT 'Chung',
      scope TEXT NOT NULL DEFAULT 'master',
      project_id TEXT NOT NULL DEFAULT '00-ecosystem',
      triggers TEXT NOT NULL DEFAULT '',
      body_md TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      source_conversation_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      blocked_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_skill_candidates_status
      ON skill_candidates(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS web_pending_actions (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_web_pending_lookup
      ON web_pending_actions(conversation_id, created_at DESC);
  `);

  // Safe idempotent migrations
  try {
    db.exec(`ALTER TABLE messages ADD COLUMN attachments_json TEXT`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE users ADD COLUMN telegram_chat_id TEXT NOT NULL DEFAULT ''`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE users ADD COLUMN zalo_chat_id TEXT NOT NULL DEFAULT ''`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE bot_channels ADD COLUMN routing_mode TEXT NOT NULL DEFAULT 'auto'`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE zalo_personal_threads ADD COLUMN alias_name TEXT NOT NULL DEFAULT ''`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE zalo_personal_threads ADD COLUMN phone_number TEXT NOT NULL DEFAULT ''`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE zalo_personal_threads ADD COLUMN username TEXT NOT NULL DEFAULT ''`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE zalo_personal_messages ADD COLUMN cli_msg_id TEXT NOT NULL DEFAULT ''`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE zalo_personal_messages ADD COLUMN media_json TEXT NOT NULL DEFAULT ''`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE zalo_personal_messages ADD COLUMN reactions_json TEXT NOT NULL DEFAULT '[]'`);
  } catch {
    // column already exists
  }
  try {
    db.exec(`ALTER TABLE zalo_personal_messages ADD COLUMN is_recalled INTEGER NOT NULL DEFAULT 0`);
  } catch {
    // column already exists
  }

  seedInitialData(db);
  globalThis.__potatoDb = db;
  return db;
}

function seedInitialData(db: DatabaseSync) {
  const userCount = db.prepare("SELECT COUNT(*) as c FROM users").get() as {
    c: number;
  };

  const now = new Date().toISOString();

  if (userCount.c === 0) {
    const defaultHash = bcrypt.hashSync("potato123", 10);

    const insertUser = db.prepare(`
      INSERT INTO users (id, email, name, slug, password_hash, role, monthly_budget_usd, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    const insertBu = db.prepare(`
      INSERT INTO user_bus (user_id, bu_id) VALUES (?, ?)
    `);

    const adminId = "usr-founder-admin";
    insertUser.run(
      adminId,
      "admin@potato.os",
      "Founder (Admin)",
      "founder-admin",
      defaultHash,
      "admin",
      100.0,
      now
    );
    for (const bu of BUSINESS_UNITS) {
      insertBu.run(adminId, bu.id);
    }

    const staffId = "usr-staff-demo";
    insertUser.run(
      staffId,
      "member@potato.os",
      "Thành viên (Staff)",
      "member-staff",
      defaultHash,
      "staff",
      10.0,
      now
    );
    insertBu.run(staffId, "01-du-an-mau");

    const managerId = "usr-mgr-demo";
    insertUser.run(
      managerId,
      "manager@potato.os",
      "Quản lý (Manager)",
      "manager-demo",
      defaultHash,
      "manager",
      25.0,
      now
    );
    insertBu.run(managerId, "01-du-an-mau");

    db.prepare(`
      INSERT INTO knowledge_drafts (id, author_id, bu_id, visibility, target_path, title, content, note, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      "draft-sample-01",
      staffId,
      "01-du-an-mau",
      "public",
      "01-du-an-mau/public/cau-hoi-thuong-gap.md",
      "Bộ câu hỏi thường gặp (FAQ mẫu)",
      `# Câu hỏi thường gặp — Dự án Mẫu\n\n> Đây là một bản nháp tri thức mẫu do nhân sự đề xuất. Admin có thể bấm **Duyệt & Ghi vào Brain** để xem luồng duyệt 2 bước hoạt động.\n\n## 1. Giờ làm việc & Hỗ trợ\n- Hỗ trợ trực tuyến từ 08:00 – 21:00 hằng ngày.\n\n## 2. Chính sách bảo hành / đổi trả\n- Cập nhật theo quy định thực tế của doanh nghiệp bạn.\n`,
      "Bản nháp mẫu minh họa quy trình duyệt tri thức vào Second Brain.",
      now
    );
  }

  const ensureSetting = (key: string, value: string) => {
    const exists = db.prepare("SELECT key FROM settings WHERE key = ?").get(key);
    if (!exists) {
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(
        key,
        value,
        now
      );
    }
  };

  ensureSetting("session_secret", crypto.randomBytes(32).toString("hex"));
  // Javis-style multi-provider settings
  ensureSetting("codex_cli_enabled", "true");
  ensureSetting("codex_cli_model", "");
  ensureSetting("antigravity_cli_enabled", "true");
  ensureSetting("antigravity_cli_model", "");
  ensureSetting("claude_cli_enabled", "true");
  ensureSetting("claude_cli_model", "");
  ensureSetting("muse_enabled", "true");
  ensureSetting("muse_shim_url", "http://127.0.0.1:8787");
  ensureSetting("muse_dir", "");
  ensureSetting("gemini_api_key", process.env.GEMINI_API_KEY || "");
  ensureSetting("nano_banana_model", "gemini-nano-banana-3");
  ensureSetting("openrouter_api_key", process.env.OPENROUTER_API_KEY || "");
  ensureSetting("openai_api_key", process.env.OPENAI_API_KEY || "");
  ensureSetting("anthropic_api_key", process.env.ANTHROPIC_API_KEY || "");
  ensureSetting("deepseek_api_key", process.env.DEEPSEEK_API_KEY || "");
  ensureSetting("ollama_base_url", "http://127.0.0.1:11434");
  ensureSetting("ollama_model", "qwen2.5:7b");
  ensureSetting("custom_base_url", "");
  ensureSetting("custom_api_key", "");
  ensureSetting("custom_model", "");

  ensureSetting("default_model", "codex-cli:default");
  ensureSetting(
    "enabled_models",
    JSON.stringify(DEFAULT_MODELS.map((m) => m.id))
  );
  ensureSetting("brand_voice", DEFAULT_BRAND_VOICE);

  // Seed dynamic projects table (1 Master Brain + 5 separated independent projects)
  const projCount = db
    .prepare("SELECT COUNT(*) as c FROM projects")
    .get() as { c: number };
  if (projCount.c === 0) {
    const insProj = db.prepare(`
      INSERT INTO projects (
        id, code, name, short_name, kind, tagline, accent,
        assistant_id, system_focus, starter_prompts_json, linked_projects_json, sort_order, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedProjects = [
      {
        id: "00-ecosystem",
        code: "TỔNG",
        name: "Não Tổng (Quy tắc & Liên kết)",
        shortName: "Não Tổng",
        kind: "master",
        tagline: "Quy tắc Founder, MEMORY.md & tổng hợp chéo toàn bộ dự án",
        accent: "#B45309",
        assistantId: "ecosystem",
        systemFocus:
          "Bạn là Não Tổng của Potato OS. Bạn nắm quy tắc chung của Founder (MEMORY.md) và có thể tổng hợp, đối chiếu, kết nối chéo thông tin giữa tất cả các dự án được phép truy cập. Chỉ dùng số liệu có trong tài liệu .md; nếu thiếu thì nói rõ.",
        starterPrompts: [
          "Tóm tắt các quy tắc cốt lõi trong MEMORY.md của Não Tổng",
          "Hướng dẫn tôi cách tạo dự án mới và nạp file .md vào Second Brain",
          "Liệt kê những đầu việc gần đây vừa làm ở các màn khác nhau",
        ],
        linkedProjects: [] as string[],
        sortOrder: 0,
      },
      {
        id: "01-du-an-mau",
        code: "MẪU",
        name: "Dự án Mẫu (Demo)",
        shortName: "Dự án Mẫu",
        kind: "business",
        tagline: "Dự án khởi đầu sạch — bạn có thể đổi tên, sửa nội dung hoặc bấm + Dự án để tạo mới",
        accent: "#0F766E",
        assistantId: "demo",
        systemFocus:
          "Bạn là Trợ lý chuyên trách cho Dự án Mẫu trên Potato OS. Trả lời chính xác dựa trên các file tài liệu .md thuộc dự án này và giữ tách biệt với các dự án khác.",
        starterPrompts: [
          "Tóm tắt các tài liệu hiện có trong Dự án Mẫu",
          "Soạn khung SOP vận hành & bảng giá chuẩn cho dự án mới của tôi",
        ],
        linkedProjects: [] as string[],
        sortOrder: 10,
      },
    ];

    for (const p of seedProjects) {
      insProj.run(
        p.id,
        p.code,
        p.name,
        p.shortName,
        p.kind,
        p.tagline,
        p.accent,
        p.assistantId,
        p.systemFocus,
        JSON.stringify(p.starterPrompts),
        JSON.stringify(p.linkedProjects),
        p.sortOrder,
        now
      );
    }
  }

  // Migrate old v0.1 non-prefixed default_model & ensure antigravity-cli is included
  const curDefault = db
    .prepare("SELECT value FROM settings WHERE key = 'default_model'")
    .get() as { value: string } | undefined;
  if (curDefault && !curDefault.value.includes(":")) {
    db.prepare(
      "UPDATE settings SET value = ?, updated_at = ? WHERE key = 'default_model'"
    ).run("codex-cli:default", now);
    db.prepare(
      "UPDATE settings SET value = ?, updated_at = ? WHERE key = 'enabled_models'"
    ).run(JSON.stringify(DEFAULT_MODELS.map((m) => m.id)), now);
  } else {
    const curEnabled = db
      .prepare("SELECT value FROM settings WHERE key = 'enabled_models'")
      .get() as { value: string } | undefined;
    if (curEnabled) {
      try {
        const list = JSON.parse(curEnabled.value) as string[];
        let changed = false;
        if (Array.isArray(list) && !list.includes("antigravity-cli:default")) {
          list.splice(1, 0, "antigravity-cli:default");
          changed = true;
        }
        if (Array.isArray(list) && !list.includes("muse:muse-spark-1.3")) {
          list.push("muse:muse-spark-1.3");
          changed = true;
        }
        if (changed) {
          db.prepare(
            "UPDATE settings SET value = ?, updated_at = ? WHERE key = 'enabled_models'"
          ).run(JSON.stringify(list), now);
        }
      } catch {
        // ignore
      }
    }
  }
}

export function getSetting(key: string): string {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? "";
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, now);
}

export function getUserById(id: string): UserRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, email, name, slug, role, monthly_budget_usd, is_active, created_at FROM users WHERE id = ?"
    )
    .get(id) as Omit<UserRecord, "bus"> | undefined;
  if (!row) return null;
  const buRows = db
    .prepare("SELECT bu_id FROM user_bus WHERE user_id = ? ORDER BY bu_id")
    .all(id) as { bu_id: string }[];
  return { ...row, bus: buRows.map((r) => r.bu_id) };
}

export function getUserMonthSpendUsd(userId: string): number {
  const db = getDb();
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(m.cost_usd), 0) as total
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.user_id = ? AND m.created_at LIKE ?`
    )
    .get(userId, `${monthPrefix}%`) as { total: number } | undefined;
  return Number(row?.total ?? 0);
}
