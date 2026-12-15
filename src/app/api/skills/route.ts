import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  deleteSkill,
  importSkillMarkdown,
  listAllSkills,
  saveSkill,
  toggleSkillEnabled,
  type SkillScope,
} from "@/lib/skills";
import {
  approveSkillCandidate,
  getSkillLearnConfig,
  learnSkillFromInput,
  listSkillCandidates,
  rejectSkillCandidate,
  saveSkillLearnConfig,
  type SkillLearnMode,
} from "@/lib/skill-learner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  const skills = listAllSkills();
  const candidates = listSkillCandidates(30);
  const learnConfig = getSkillLearnConfig();
  return NextResponse.json({
    skills,
    candidates,
    learnConfig,
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }
  if (user.role !== "admin") {
    return NextResponse.json(
      { error: "Chỉ Founder/Admin mới quản lý Skills & Tự học." },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || "");

  if (action === "save") {
    const res = saveSkill({
      slug: typeof body.slug === "string" ? body.slug : undefined,
      name: String(body.name || ""),
      description: String(body.description || ""),
      group: typeof body.group === "string" ? body.group : "Chung",
      scope:
        body.scope === "free" || body.scope === "project"
          ? (body.scope as SkillScope)
          : "master",
      projectId:
        typeof body.projectId === "string" ? body.projectId : "00-ecosystem",
      triggers: Array.isArray(body.triggers)
        ? body.triggers.map(String)
        : typeof body.triggers === "string"
        ? body.triggers.split(/[,;|]+/).map((s) => s.trim()).filter(Boolean)
        : [],
      body: String(body.body || ""),
      learnLock: Boolean(body.learnLock),
      system: Boolean(body.system),
      tier:
        body.tier === "A" || body.tier === "B" ? body.tier : "custom",
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, skill: res.skill });
  }

  if (action === "toggle") {
    const res = toggleSkillEnabled({
      slug: String(body.slug || ""),
      scope:
        body.scope === "free" || body.scope === "project"
          ? (body.scope as SkillScope)
          : "master",
      projectId:
        typeof body.projectId === "string" ? body.projectId : "00-ecosystem",
      enabled: Boolean(body.enabled),
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, skill: res.skill });
  }

  if (action === "delete") {
    const res = deleteSkill({
      slug: String(body.slug || ""),
      scope:
        body.scope === "free" || body.scope === "project"
          ? (body.scope as SkillScope)
          : "master",
      projectId:
        typeof body.projectId === "string" ? body.projectId : "00-ecosystem",
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "import") {
    const res = importSkillMarkdown({
      rawMarkdown: String(body.rawMarkdown || ""),
      fileName: typeof body.fileName === "string" ? body.fileName : undefined,
      scope:
        body.scope === "free" || body.scope === "project"
          ? (body.scope as SkillScope)
          : undefined,
      projectId:
        typeof body.projectId === "string" ? body.projectId : undefined,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, skill: res.skill });
  }

  if (action === "save_learn_config") {
    const updated = saveSkillLearnConfig({
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      mode:
        body.mode === "auto_write" || body.mode === "propose"
          ? (body.mode as SkillLearnMode)
          : undefined,
    });
    return NextResponse.json({ ok: true, learnConfig: updated });
  }

  if (action === "learn_now") {
    const res = await learnSkillFromInput({
      user,
      conversationId:
        typeof body.conversationId === "string" ? body.conversationId : undefined,
      customInstruction:
        typeof body.customInstruction === "string"
          ? body.customInstruction
          : undefined,
      scopeHint:
        body.scope === "free" || body.scope === "project" || body.scope === "master"
          ? (body.scope as SkillScope)
          : undefined,
      projectIdHint:
        typeof body.projectId === "string" ? body.projectId : undefined,
    });
    return NextResponse.json(res, { status: res.ok ? 200 : 400 });
  }

  if (action === "approve_candidate") {
    const res = approveSkillCandidate(String(body.id || ""));
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, skill: res.skill });
  }

  if (action === "reject_candidate") {
    const ok = rejectSkillCandidate(String(body.id || ""));
    return NextResponse.json({ ok });
  }

  return NextResponse.json({ error: "Hành động không hợp lệ." }, { status: 400 });
}
