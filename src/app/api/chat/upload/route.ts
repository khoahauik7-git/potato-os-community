import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  ATTACHMENTS_DIR,
  finalizeUploadedAttachment,
  MAX_ATTACHMENT_BYTES,
} from "@/lib/attachments";

export const dynamic = "force-dynamic";

function makeSafeStoredName(originalName: string): string {
  const ext = path
    .extname(originalName)
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, "")
    .slice(0, 12);
  const base = path
    .basename(originalName, path.extname(originalName))
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/[^a-zA-Z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
  const rand = crypto.randomBytes(4).toString("hex");
  return `${Date.now()}-${rand}-${base || "file"}${ext}`;
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  const contentType = req.headers.get("content-type") || "";
  const rawNameHeader = req.headers.get("x-file-name") || "";
  const convIdHeader = (req.headers.get("x-conversation-id") || "").trim() || null;

  try {
    // Mode 1: Raw binary streaming upload (supports large files & videos up to 500MB with minimal RAM!)
    if (rawNameHeader && req.body && !contentType.includes("multipart/form-data")) {
      let fileName = "tep-dinh-kem";
      try {
        fileName = decodeURIComponent(rawNameHeader).trim() || "tep-dinh-kem";
      } catch {
        fileName = rawNameHeader.trim() || "tep-dinh-kem";
      }
      fileName = path.basename(fileName).slice(0, 180);

      const contentLen = Number(req.headers.get("content-length") || 0);
      if (contentLen > MAX_ATTACHMENT_BYTES) {
        return NextResponse.json(
          { error: "Tệp vượt quá giới hạn tối đa 500MB." },
          { status: 413 }
        );
      }

      const storedName = makeSafeStoredName(fileName);
      const diskPath = path.join(ATTACHMENTS_DIR, storedName);

      let writtenBytes = 0;
      const webReader = Readable.fromWeb(
        req.body as unknown as import("node:stream/web").ReadableStream
      );
      const outStream = fs.createWriteStream(diskPath);

      webReader.on("data", (chunk: Buffer) => {
        writtenBytes += chunk.length;
        if (writtenBytes > MAX_ATTACHMENT_BYTES) {
          webReader.destroy(new Error("Tệp vượt quá giới hạn tối đa 500MB."));
        }
      });

      try {
        await pipeline(webReader, outStream);
      } catch (streamErr) {
        try {
          if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
        } catch {
          // ignore
        }
        throw streamErr;
      }

      const stat = fs.statSync(diskPath);
      if (stat.size === 0) {
        fs.unlinkSync(diskPath);
        return NextResponse.json(
          { error: "Tệp rỗng, không thể tải lên." },
          { status: 400 }
        );
      }

      const mimeType =
        (req.headers.get("x-file-type") || contentType || "").trim() ||
        "application/octet-stream";

      const attachment = await finalizeUploadedAttachment({
        userId: user.id,
        conversationId: convIdHeader,
        fileName,
        storedName,
        mimeType,
        sizeBytes: stat.size,
      });

      return NextResponse.json({ ok: true, attachment });
    }

    // Mode 2: Standard multipart/form-data fallback
    const fd = await req.formData();
    const file = fd.get("file");
    const convId = String(fd.get("conversationId") || convIdHeader || "").trim() || null;
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Không tìm thấy tệp đính kèm." },
        { status: 400 }
      );
    }
    if (file.size === 0) {
      return NextResponse.json(
        { error: "Tệp rỗng, không thể tải lên." },
        { status: 400 }
      );
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return NextResponse.json(
        { error: "Tệp vượt quá giới hạn tối đa 500MB." },
        { status: 413 }
      );
    }

    const fileName = path.basename(file.name || "tep-dinh-kem").slice(0, 180);
    const storedName = makeSafeStoredName(fileName);
    const diskPath = path.join(ATTACHMENTS_DIR, storedName);

    const webStream = file.stream();
    await pipeline(
      Readable.fromWeb(
        webStream as unknown as import("node:stream/web").ReadableStream
      ),
      fs.createWriteStream(diskPath)
    );

    const attachment = await finalizeUploadedAttachment({
      userId: user.id,
      conversationId: convId,
      fileName,
      storedName,
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
    });

    return NextResponse.json({ ok: true, attachment });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Không thể tải tệp lên máy chủ.",
      },
      { status: 500 }
    );
  }
}
