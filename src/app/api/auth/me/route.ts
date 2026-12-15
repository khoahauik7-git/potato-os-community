import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getUserMonthSpendUsd } from "@/lib/db";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  return NextResponse.json({
    user,
    monthSpendUsd: getUserMonthSpendUsd(user.id),
  });
}
