import fs from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  getAttachmentDiskPath,
  getAttachmentRawById,
} from "@/lib/attachments";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { id } = await context.params;
  const raw = getAttachmentRawById(id);
  if (!raw || (raw.user_id !== user.id && user.role !== "admin")) {
    return NextResponse.json(
      { error: "Không tìm thấy tệp đính kèm." },
      { status: 404 }
    );
  }

  const diskPath = getAttachmentDiskPath(raw.stored_name);
  if (!fs.existsSync(diskPath)) {
    return NextResponse.json(
      { error: "Tệp gốc không còn trên ổ đĩa." },
      { status: 404 }
    );
  }

  const stat = fs.statSync(diskPath);
  const fileSize = stat.size;
  const { searchParams } = new URL(req.url);
  const forceDownload = searchParams.get("download") === "1";
  const encodedFileName = encodeURIComponent(raw.file_name);
  const disposition = forceDownload
    ? `attachment; filename*=UTF-8''${encodedFileName}`
    : `inline; filename*=UTF-8''${encodedFileName}`;

  const rangeHeader = req.headers.get("range");

  // Full HTTP 206 Partial Content support so HTML5 <video> and <audio> seek smoothly even on 300MB+ files!
  if (rangeHeader && !forceDownload) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2]
        ? Math.min(Number(match[2]), fileSize - 1)
        : Math.min(start + 4 * 1024 * 1024 - 1, fileSize - 1);

      if (start >= fileSize || start > end) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${fileSize}` },
        });
      }

      const chunkSize = end - start + 1;
      const nodeStream = fs.createReadStream(diskPath, { start, end });
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;

      return new NextResponse(webStream, {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${fileSize}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(chunkSize),
          "Content-Type": raw.mime_type || "application/octet-stream",
          "Content-Disposition": disposition,
          "Cache-Control": "private, max-age=86400",
        },
      });
    }
  }

  const nodeStream = fs.createReadStream(diskPath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream;

  return new NextResponse(webStream, {
    status: 200,
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Length": String(fileSize),
      "Content-Type": raw.mime_type || "application/octet-stream",
      "Content-Disposition": disposition,
      "Cache-Control": "private, max-age=86400",
    },
  });
}
