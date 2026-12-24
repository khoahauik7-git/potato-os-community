import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

const ALLOWED_HOST_SUFFIXES = [
  ".zdn.vn",
  ".zadn.vn",
  ".dlfl.vn",
  ".zcdn.vn",
  ".zstatic.net",
  ".zaloapp.com",
  ".zalo.me",
  ".zalo.cloud",
  ".zing.vn",
];

function isAllowedZaloMediaUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.")
    ) {
      return null;
    }
    const ok = ALLOWED_HOST_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
    );
    return ok ? parsed : null;
  } catch {
    return null;
  }
}

function sanitizeFileName(name: string, fallbackUrl: URL, contentType: string): string {
  const cleaned = (name || "")
    .replace(/[\\/:*?"<>|\r\n]+/g, "_")
    .trim()
    .slice(0, 140);
  if (cleaned) return cleaned;

  const pathPart = fallbackUrl.pathname.split("/").filter(Boolean).pop() || "";
  if (pathPart && pathPart.includes(".") && pathPart.length <= 120) {
    return pathPart.replace(/[\\/:*?"<>|\r\n]+/g, "_");
  }

  const ct = (contentType || "").toLowerCase();
  if (ct.includes("png")) return "zalo-image.png";
  if (ct.includes("webp")) return "zalo-image.webp";
  if (ct.includes("gif")) return "zalo-image.gif";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "zalo-image.jpg";
  if (ct.includes("mp4")) return "zalo-video.mp4";
  if (ct.includes("webm")) return "zalo-video.webm";
  if (ct.includes("pdf")) return "zalo-document.pdf";
  if (ct.includes("audio") || ct.includes("aac") || ct.includes("mp4a")) {
    return "zalo-voice.m4a";
  }
  return "zalo-file";
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const targetRaw = (searchParams.get("url") || "").trim();
  const download = searchParams.get("download") === "1";
  const requestedName = (searchParams.get("name") || "").trim();

  const targetUrl = isAllowedZaloMediaUrl(targetRaw);
  if (!targetUrl) {
    return NextResponse.json(
      { error: "Đường dẫn media Zalo không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const upstreamHeaders: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Referer: "https://chat.zalo.me/",
      Origin: "https://chat.zalo.me",
    };

    const range = req.headers.get("range");
    if (range) {
      upstreamHeaders["Range"] = range;
    }

    let upstream = await fetch(targetUrl.toString(), {
      method: "GET",
      headers: upstreamHeaders,
      redirect: "follow",
    });

    // Some Zalo CDN nodes reject Referer/Origin headers with 403 -> retry cleanly without them
    if (upstream.status === 403 || upstream.status === 401) {
      const retryHeaders: Record<string, string> = {
        "User-Agent": upstreamHeaders["User-Agent"],
      };
      if (range) retryHeaders["Range"] = range;
      upstream = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: retryHeaders,
        redirect: "follow",
      });
    }

    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json(
        { error: `Không tải được tệp từ Zalo (HTTP ${upstream.status}).` },
        { status: 502 }
      );
    }

    const contentType =
      upstream.headers.get("content-type") || "application/octet-stream";
    const resHeaders = new Headers();
    resHeaders.set("Content-Type", contentType);
    resHeaders.set("Cache-Control", "private, max-age=3600");

    const contentLength = upstream.headers.get("content-length");
    if (contentLength) resHeaders.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) resHeaders.set("Content-Range", contentRange);
    const acceptRanges = upstream.headers.get("accept-ranges");
    if (acceptRanges) resHeaders.set("Accept-Ranges", acceptRanges);

    if (download) {
      const fileName = sanitizeFileName(requestedName, targetUrl, contentType);
      const asciiFallback = fileName.replace(/[^\x20-\x7E]/g, "_") || "zalo-file";
      resHeaders.set(
        "Content-Disposition",
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
      );
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Lỗi kết nối khi tải media Zalo.";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
