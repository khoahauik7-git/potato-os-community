import { NextResponse } from "next/server";
import { handleZaloOaWebhookEvent } from "@/lib/bots";

/**
 * Zalo OA Webhook Verification (GET) & Incoming Events Receiver (POST).
 * Configure in Zalo Developer Portal:
 *   https://<your-public-domain-or-tunnel>/api/bots/zalo/webhook
 * Optional: append ?channelId=bot-zoa-xxxx to target a specific OA channel.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const challenge = searchParams.get("challenge") || searchParams.get("hub.challenge");
  if (challenge) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  return NextResponse.json({
    ok: true,
    service: "Potato OS Zalo OA Webhook",
    status: "ready",
  });
}

export async function POST(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const channelId = searchParams.get("channelId");
    const payload = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    const result = await handleZaloOaWebhookEvent(payload, channelId);
    return NextResponse.json({
      ok: result.accepted,
      channelId: result.channelId || null,
      reason: result.reason || null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lỗi xử lý webhook Zalo OA";
    return NextResponse.json({ ok: false, error: msg }, { status: 200 });
  }
}
