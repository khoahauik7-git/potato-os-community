import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  deleteWorkingMemoryItem,
  listWorkingMemory,
} from "@/lib/working-memory";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  const items = listWorkingMemory(user.id, 30);
  return NextResponse.json({ items });
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id") || undefined;
  deleteWorkingMemoryItem(user.id, id);
  return NextResponse.json({ ok: true });
}
