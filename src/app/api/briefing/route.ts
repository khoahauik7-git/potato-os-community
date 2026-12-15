import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  checkMuseConnectedForBriefing,
  generateDailyMuseBriefing,
  getCachedDailyBriefing,
  getLocalDateStr,
  getProjectBriefingKeywords,
  getProjectBriefingSources,
  readProjectChatContextForBriefing,
  resolveEffectiveBriefingKeywords,
  setProjectBriefingKeywords,
  setProjectBriefingSources,
} from "@/lib/briefing";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const projectId = (searchParams.get("projectId") || "00-ecosystem").trim();

  const museStatus = await checkMuseConnectedForBriefing();
  const chatCtx = readProjectChatContextForBriefing(user.id, projectId);
  const keywords = resolveEffectiveBriefingKeywords(
    projectId,
    chatCtx.derivedSearchQuery
  );
  const sources = getProjectBriefingSources(projectId);
  const { listProjectWebsites } = await import("@/lib/websites");
  const { listProjectRefLinks } = await import("@/lib/ref-links");
  const connectedWebsites =
    projectId !== "free" ? listProjectWebsites(projectId) : [];
  const refLinks = projectId !== "free" ? listProjectRefLinks(projectId) : [];
  const briefing = museStatus.connected
    ? getCachedDailyBriefing(projectId)
    : null;
  const staleByChat = Boolean(
    briefing &&
      chatCtx.latestUserMessageAt &&
      chatCtx.latestUserMessageAt > briefing.createdAt
  );
  const brainRelPath =
    projectId && projectId !== "free"
      ? `${projectId}/public/ban-tin-muse-moi-nhat.md`
      : null;

  return NextResponse.json({
    projectId,
    today: getLocalDateStr(),
    museConnected: museStatus.connected,
    museMessage: museStatus.connected
      ? `Muse sẵn sàng (${museStatus.readyCount} tài khoản)`
      : "Hiện chưa kết nối Muse",
    keywords,
    sources,
    connectedWebsitesCount: connectedWebsites.length,
    refLinks,
    brainRelPath,
    briefing,
    latestChatAt: chatCtx.latestUserMessageAt,
    staleByChat,
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      projectId?: string;
      keywords?: string;
      sources?: string[];
      saveConfigOnly?: boolean;
      forceRefresh?: boolean;
    };

    const projectId = (body.projectId || "00-ecosystem").trim();

    if (body.saveConfigOnly) {
      if (typeof body.keywords === "string") {
        setProjectBriefingKeywords(projectId, body.keywords);
      }
      if (Array.isArray(body.sources)) {
        setProjectBriefingSources(projectId, body.sources);
      }
      return NextResponse.json({
        ok: true,
        keywords: getProjectBriefingKeywords(projectId),
        sources: getProjectBriefingSources(projectId),
      });
    }

    const museStatus = await checkMuseConnectedForBriefing();
    if (!museStatus.connected) {
      return NextResponse.json(
        {
          error: "Hiện chưa kết nối Muse",
          museConnected: false,
        },
        { status: 400 }
      );
    }

    const briefing = await generateDailyMuseBriefing({
      user,
      projectId,
      customKeywords: body.keywords,
      customSources: body.sources,
      forceRefresh: Boolean(body.forceRefresh),
    });

    return NextResponse.json({
      ok: true,
      museConnected: true,
      briefing,
      keywords: briefing.keywords,
      sources: briefing.sources,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Không thể tải bản tin Muse lúc này.",
      },
      { status: 400 }
    );
  }
}
