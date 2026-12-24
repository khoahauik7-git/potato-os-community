import fs from "node:fs";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface VersionManifest {
  name: string;
  version: string;
  channel: string;
  branch: string;
  repoUrl: string;
  releasedAt: string;
  releaseNotes: string;
}

export interface UpdateChangelogEntry {
  hash: string;
  date: string;
  message: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  currentCommit: string;
  latestCommit: string;
  branch: string;
  repoUrl: string;
  commitsBehind: number;
  hasUpdate: boolean;
  changelog: UpdateChangelogEntry[];
  releaseNotes: string;
  canAutoUpdate: boolean;
  checkedAt: string;
  error?: string;
}

export type UpdateJobPhase =
  | "idle"
  | "backing_up"
  | "pulling"
  | "installing"
  | "building"
  | "restarting"
  | "done"
  | "error";

export interface UpdateJobStatus {
  phase: UpdateJobPhase;
  percent: number;
  message: string;
  logs: string[];
  backupDir: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string;
}

const APP_ROOT = process.cwd();
const VERSION_FILE = path.join(APP_ROOT, "version.json");
const UPDATER_KEY = "__potatoAutoUpdaterState__";

interface UpdaterGlobal {
  job: UpdateJobStatus;
  lastCheck: UpdateCheckResult | null;
}

function getUpdaterGlobal(): UpdaterGlobal {
  const g = globalThis as unknown as Record<string, UpdaterGlobal | undefined>;
  if (!g[UPDATER_KEY]) {
    g[UPDATER_KEY] = {
      job: {
        phase: "idle",
        percent: 0,
        message: "Sẵn sàng kiểm tra & cập nhật.",
        logs: [],
        backupDir: "",
        startedAt: null,
        finishedAt: null,
        error: "",
      },
      lastCheck: null,
    };
  }
  return g[UPDATER_KEY]!;
}

export function readLocalVersionManifest(): VersionManifest {
  const fallback: VersionManifest = {
    name: "Potato OS",
    version: "1.0.0",
    channel: "public",
    branch: "main",
    repoUrl: "",
    releasedAt: "",
    releaseNotes: "",
  };
  try {
    if (fs.existsSync(VERSION_FILE)) {
      const raw = fs.readFileSync(VERSION_FILE, "utf8").replace(/^\uFEFF/, "");
      const parsed = JSON.parse(raw) as Partial<VersionManifest>;
      return { ...fallback, ...parsed };
    }
  } catch {
    // fallback to package.json below
  }
  try {
    const pkgPath = path.join(APP_ROOT, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(
        fs.readFileSync(pkgPath, "utf8").replace(/^\uFEFF/, "")
      ) as { version?: string };
      if (pkg.version) return { ...fallback, version: pkg.version };
    }
  } catch {
    // ignore
  }
  return fallback;
}

async function runGit(args: string[], timeoutMs = 15000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync("git", args, {
      cwd: APP_ROOT,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return {
      ok: true,
      stdout: String(res.stdout || "").trim(),
      stderr: String(res.stderr || "").trim(),
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: String(e?.stdout || "").trim(),
      stderr: String(e?.stderr || e?.message || "git error").trim(),
    };
  }
}

function runCommandStreamed(
  cmd: string,
  args: string[],
  onLog: (line: string) => void,
  timeoutMs = 10 * 60 * 1000
): Promise<{ ok: boolean; code: number; error: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: APP_ROOT,
      shell: process.platform === "win32",
      windowsHide: true,
    });
    let stderrTail = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve({ ok: false, code: -1, error: "Quá thời gian xử lý (timeout)." });
    }, timeoutMs);

    const pushLines = (buf: Buffer) => {
      const text = buf.toString("utf8");
      for (const line of text.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean) onLog(clean.slice(0, 220));
      }
    };

    child.stdout?.on("data", pushLines);
    child.stderr?.on("data", (buf: Buffer) => {
      const t = buf.toString("utf8");
      stderrTail = (stderrTail + "\n" + t).slice(-1200);
      pushLines(buf);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: -1, error: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code: code ?? -1,
        error: code === 0 ? "" : stderrTail.trim() || `Exit code ${code}`,
      });
    });
  });
}

function copyDirRecursiveSafe(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) {
      copyDirRecursiveSafe(s, d);
    } else if (ent.isFile()) {
      try {
        fs.copyFileSync(s, d);
      } catch {
        // skip locked files (e.g. sqlite wal if busy)
      }
    }
  }
}

export function getUpdateJobStatus(): UpdateJobStatus {
  return { ...getUpdaterGlobal().job };
}

export async function checkForUpdates(forceFetch = false): Promise<UpdateCheckResult> {
  const g = getUpdaterGlobal();
  const manifest = readLocalVersionManifest();
  if (
    !forceFetch &&
    g.lastCheck &&
    g.lastCheck.currentVersion === manifest.version &&
    Date.now() - Date.parse(g.lastCheck.checkedAt) < 2 * 60 * 1000
  ) {
    return g.lastCheck;
  }

  const checkedAt = new Date().toISOString();
  const hasGitDir = fs.existsSync(path.join(APP_ROOT, ".git"));

  if (!hasGitDir) {
    const res: UpdateCheckResult = {
      currentVersion: manifest.version,
      latestVersion: manifest.version,
      currentCommit: "local",
      latestCommit: "local",
      branch: manifest.branch || "main",
      repoUrl: manifest.repoUrl || "",
      commitsBehind: 0,
      hasUpdate: false,
      changelog: [],
      releaseNotes: manifest.releaseNotes || "",
      canAutoUpdate: false,
      checkedAt,
      error:
        "Thư mục này chưa được tải bằng Git (clone từ GitHub). Để dùng Auto-Update 1 chạm, hãy tải bằng git clone từ kho GitHub công khai.",
    };
    g.lastCheck = res;
    return res;
  }

  const branchRes = await runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch =
    branchRes.ok && branchRes.stdout && branchRes.stdout !== "HEAD"
      ? branchRes.stdout
      : manifest.branch || "main";
  const curCommitRes = await runGit(["rev-parse", "--short", "HEAD"]);
  const currentCommit = curCommitRes.ok ? curCommitRes.stdout : "unknown";
  const remoteRes = await runGit(["remote", "get-url", "origin"]);
  const repoUrl = remoteRes.ok ? remoteRes.stdout : manifest.repoUrl || "";

  if (!remoteRes.ok || !repoUrl) {
    const res: UpdateCheckResult = {
      currentVersion: manifest.version,
      latestVersion: manifest.version,
      currentCommit,
      latestCommit: currentCommit,
      branch,
      repoUrl: "",
      commitsBehind: 0,
      hasUpdate: false,
      changelog: [],
      releaseNotes: manifest.releaseNotes || "",
      canAutoUpdate: false,
      checkedAt,
      error: "Chưa gắn địa chỉ GitHub (origin remote) để kiểm tra bản mới.",
    };
    g.lastCheck = res;
    return res;
  }

  const fetchRes = await runGit(["fetch", "origin", branch, "--quiet"], 20000);
  if (!fetchRes.ok) {
    const res: UpdateCheckResult = {
      currentVersion: manifest.version,
      latestVersion: manifest.version,
      currentCommit,
      latestCommit: currentCommit,
      branch,
      repoUrl,
      commitsBehind: 0,
      hasUpdate: false,
      changelog: [],
      releaseNotes: manifest.releaseNotes || "",
      canAutoUpdate: true,
      checkedAt,
      error: `Không thể kết nối GitHub để kiểm tra bản mới: ${fetchRes.stderr.slice(0, 180)}`,
    };
    g.lastCheck = res;
    return res;
  }

  const remoteCommitRes = await runGit(["rev-parse", "--short", `origin/${branch}`]);
  const latestCommit = remoteCommitRes.ok ? remoteCommitRes.stdout : currentCommit;

  const behindRes = await runGit(["rev-list", "--count", `HEAD..origin/${branch}`]);
  const commitsBehind = behindRes.ok ? Number(behindRes.stdout || 0) : 0;

  const logRes = await runGit([
    "log",
    "--pretty=format:%h|%cs|%s",
    `HEAD..origin/${branch}`,
    "-n",
    "15",
  ]);
  const changelog: UpdateChangelogEntry[] =
    logRes.ok && logRes.stdout
      ? logRes.stdout
          .split(/\r?\n/)
          .map((line) => {
            const [hash, date, ...msgParts] = line.split("|");
            return {
              hash: (hash || "").trim(),
              date: (date || "").trim(),
              message: msgParts.join("|").trim(),
            };
          })
          .filter((x) => x.hash && x.message)
      : [];

  let latestVersion = manifest.version;
  let releaseNotes = manifest.releaseNotes || "";
  const remoteVerRes = await runGit(["show", `origin/${branch}:version.json`]);
  if (remoteVerRes.ok && remoteVerRes.stdout) {
    try {
      const parsed = JSON.parse(remoteVerRes.stdout) as Partial<VersionManifest>;
      if (parsed.version) latestVersion = parsed.version;
      if (parsed.releaseNotes) releaseNotes = parsed.releaseNotes;
    } catch {
      // ignore
    }
  }

  const res: UpdateCheckResult = {
    currentVersion: manifest.version,
    latestVersion,
    currentCommit,
    latestCommit,
    branch,
    repoUrl,
    commitsBehind,
    hasUpdate: commitsBehind > 0,
    changelog,
    releaseNotes,
    canAutoUpdate: true,
    checkedAt,
  };
  g.lastCheck = res;
  return res;
}

export function startSelfUpdate(): UpdateJobStatus {
  const g = getUpdaterGlobal();
  if (
    g.job.phase !== "idle" &&
    g.job.phase !== "done" &&
    g.job.phase !== "error"
  ) {
    return { ...g.job };
  }

  const pushLog = (line: string) => {
    g.job.logs = [...g.job.logs.slice(-60), `[${new Date().toLocaleTimeString("vi-VN")}] ${line}`];
  };

  g.job = {
    phase: "backing_up",
    percent: 10,
    message: "Đang sao lưu an toàn dữ liệu (database & Second Brain)...",
    logs: [],
    backupDir: "",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: "",
  };

  void (async () => {
    try {
      const check = await checkForUpdates(true);
      if (!check.canAutoUpdate) {
        throw new Error(check.error || "Không thể tự động cập nhật trong thư mục này.");
      }
      if (!check.hasUpdate) {
        g.job.phase = "done";
        g.job.percent = 100;
        g.job.message = `Potato OS đang ở phiên bản mới nhất (v${check.currentVersion} · ${check.currentCommit})!`;
        g.job.finishedAt = new Date().toISOString();
        pushLog(g.job.message);
        return;
      }

      // 1. Automatic Safety Backup of data/potato.db and vault/
      const stamp = new Date()
        .toISOString()
        .replace(/[:.]/g, "-")
        .slice(0, 19);
      const backupDir = path.join(APP_ROOT, "backups", `pre-update-${stamp}`);
      fs.mkdirSync(backupDir, { recursive: true });
      g.job.backupDir = backupDir;
      pushLog(`Sao lưu an toàn vào ${backupDir}`);

      const dbSrc = path.join(APP_ROOT, "data", "potato.db");
      if (fs.existsSync(dbSrc)) {
        fs.copyFileSync(dbSrc, path.join(backupDir, "potato.db"));
        pushLog("Đã sao lưu data/potato.db");
      }
      const vaultSrc = path.join(APP_ROOT, "vault");
      if (fs.existsSync(vaultSrc)) {
        copyDirRecursiveSafe(vaultSrc, path.join(backupDir, "vault"));
        pushLog("Đã sao lưu toàn bộ thư mục vault/ (Second Brain)");
      }

      // 2. Pull latest code cleanly from GitHub (vault/ & data/ are gitignored -> ZERO conflicts!)
      g.job.phase = "pulling";
      g.job.percent = 32;
      g.job.message = `Đang tải ${check.commitsBehind} thay đổi mới từ GitHub (origin/${check.branch})...`;
      pushLog(`git fetch origin ${check.branch}`);

      const oldPkg = fs.existsSync(path.join(APP_ROOT, "package.json"))
        ? fs.readFileSync(path.join(APP_ROOT, "package.json"), "utf8")
        : "";

      const pullRes = await runGit(["pull", "--ff-only", "origin", check.branch], 30000);
      if (!pullRes.ok) {
        pushLog(`Fast-forward không khả dụng (${pullRes.stderr.slice(0, 120)}), chuyển sang đồng bộ sạch mã nguồn...`);
        const resetRes = await runGit(["reset", "--hard", `origin/${check.branch}`], 20000);
        if (!resetRes.ok) {
          throw new Error(`Không thể tải mã nguồn mới: ${resetRes.stderr}`);
        }
      }
      pushLog("Đã tải xong mã nguồn phiên bản mới (giữ nguyên 100% data/ & vault/).");

      // 3. Install dependencies if package.json changed
      const newPkg = fs.existsSync(path.join(APP_ROOT, "package.json"))
        ? fs.readFileSync(path.join(APP_ROOT, "package.json"), "utf8")
        : "";
      const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
      if (newPkg !== oldPkg || !fs.existsSync(path.join(APP_ROOT, "node_modules"))) {
        g.job.phase = "installing";
        g.job.percent = 55;
        g.job.message = "Đang cài đặt các gói thư viện mới (npm install)...";
        pushLog("Phát hiện thay đổi thư viện -> chạy npm install...");
        const inst = await runCommandStreamed(
          npmCmd,
          ["install", "--no-audit", "--no-fund"],
          pushLog
        );
        if (!inst.ok) {
          throw new Error(`npm install lỗi: ${inst.error.slice(0, 300)}`);
        }
        pushLog("Đã cài xong thư viện mới.");
      } else {
        pushLog("Thư viện không đổi -> bỏ qua npm install để tiết kiệm thời gian.");
      }

      // 4. Rebuild Next.js production bundle
      g.job.phase = "building";
      g.job.percent = 78;
      g.job.message = "Đang đóng gói bản mới (npm run build)...";
      pushLog("Chạy npm run build...");
      const buildRes = await runCommandStreamed(npmCmd, ["run", "build"], pushLog);
      if (!buildRes.ok) {
        throw new Error(`Build bản mới lỗi: ${buildRes.error.slice(0, 300)}`);
      }
      pushLog("Build thành công 100%!");

      // 5. Schedule smooth self-restart so browser gets the final status and auto-reloads
      g.job.phase = "restarting";
      g.job.percent = 95;
      g.job.message = `Cập nhật hoàn tất lên v${check.latestVersion}! Đang khởi động lại Potato OS...`;
      pushLog("Chuẩn bị khởi động lại server Potato OS...");
      g.lastCheck = null;

      if (process.platform === "win32") {
        const scriptPath = path.join(APP_ROOT, "data", "auto-restart.cmd");
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        const pid = process.pid;
        const port = process.env.PORT || "3000";
        const scriptBody = [
          "@echo off",
          "timeout /t 2 /nobreak >nul",
          `taskkill /PID ${pid} /T /F >nul 2>&1`,
          "timeout /t 1 /nobreak >nul",
          `cd /d "${APP_ROOT}"`,
          `start "" /B npm.cmd run start -- -p ${port}`,
          "exit",
        ].join("\r\n");
        fs.writeFileSync(scriptPath, scriptBody, "utf8");
        const helper = spawn("cmd.exe", ["/c", scriptPath], {
          cwd: APP_ROOT,
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        helper.unref();
      } else {
        setTimeout(() => {
          const nextProc = spawn("npm", ["run", "start"], {
            cwd: APP_ROOT,
            detached: true,
            stdio: "ignore",
          });
          nextProc.unref();
          process.exit(0);
        }, 1800);
      }

      g.job.phase = "done";
      g.job.percent = 100;
      g.job.finishedAt = new Date().toISOString();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      g.job.phase = "error";
      g.job.error = msg;
      g.job.message = `Cập nhật gặp lỗi: ${msg}`;
      g.job.finishedAt = new Date().toISOString();
      pushLog(`LỖI: ${msg}`);
    }
  })();

  return { ...g.job };
}
