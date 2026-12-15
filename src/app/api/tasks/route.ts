import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  countOpenTasks,
  createTask,
  listStaffContacts,
  listTasks,
  type TaskPriority,
  type TaskStatus,
} from "@/lib/tasks";
import { notifyUserViaBot } from "@/lib/bots";
import { getProjectMap } from "@/lib/projects";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get("projectId") || "all";
  const status = searchParams.get("status") as TaskStatus | null;

  const tasks = listTasks({
    projectId,
    status: status || undefined,
    assigneeUserId: user.role === "staff" ? user.id : undefined,
    limit: 120,
  });

  return NextResponse.json({
    tasks,
    openCount: countOpenTasks(),
    staff: listStaffContacts(),
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      title?: string;
      description?: string;
      projectId?: string;
      assigneeUserId?: string | null;
      assigneeName?: string;
      priority?: TaskPriority;
      dueText?: string;
      notifyViaBot?: boolean;
    };

    const title = (body.title || "").trim();
    if (!title) {
      return NextResponse.json(
        { error: "Vui lòng nhập nội dung đầu việc." },
        { status: 400 }
      );
    }

    const task = createTask({
      title,
      description: body.description || "",
      projectId: body.projectId || "00-ecosystem",
      assigneeUserId: body.assigneeUserId || null,
      assigneeName: body.assigneeName || "",
      createdByUserId: user.id,
      priority: body.priority || "normal",
      dueText: body.dueText || "",
    });

    let botNotified = false;
    let botNotice = "";
    if (body.notifyViaBot !== false && task.assigneeUserId) {
      const projName =
        task.projectId === "adhoc"
          ? "Ngoài luồng"
          : getProjectMap()[task.projectId]?.name || task.projectId;
      const res = await notifyUserViaBot({
        userId: task.assigneeUserId,
        text:
          `📌 BẠN CÓ VIỆC MỚI [${task.shortCode}] TỪ ${user.name.toUpperCase()}\n` +
          `• Đầu việc: ${task.title}\n` +
          `• Dự án: ${projName}\n` +
          (task.dueText ? `• Hạn: ${task.dueText}\n` : "") +
          (task.priority === "high" ? `• Mức độ: 🔴 Gấp\n` : "") +
          `\nLàm xong bạn nhắn "/xong ${task.shortCode}" để báo lại nhé!`,
      });
      botNotified = res.delivered;
      botNotice = res.delivered
        ? `Đã gửi thông báo qua ${res.channelName}`
        : res.reason || "";
    }

    return NextResponse.json({
      task,
      openCount: countOpenTasks(),
      botNotified,
      botNotice,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Không thể tạo việc mới.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
