import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  countOpenTasks,
  deleteTask,
  getTask,
  updateTask,
  type TaskPriority,
  type TaskStatus,
} from "@/lib/tasks";
import { notifyUserViaBot } from "@/lib/bots";
import { getProjectMap } from "@/lib/projects";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }

  const { id } = await context.params;
  const body = (await req.json()) as {
    action?: "remind";
    title?: string;
    description?: string;
    projectId?: string;
    assigneeUserId?: string | null;
    assigneeName?: string;
    priority?: TaskPriority;
    dueText?: string;
    status?: TaskStatus;
    completionNote?: string;
  };

  if (body.action === "remind") {
    const task = getTask(id);
    if (!task) {
      return NextResponse.json({ error: "Không tìm thấy đầu việc." }, { status: 404 });
    }
    if (!task.assigneeUserId) {
      return NextResponse.json(
        { error: "Việc này chưa gán nhân sự cụ thể để nhắc qua Bot." },
        { status: 400 }
      );
    }
    const projName =
      task.projectId === "adhoc"
        ? "Ngoài luồng"
        : getProjectMap()[task.projectId]?.name || task.projectId;
    const notif = await notifyUserViaBot({
      userId: task.assigneeUserId,
      text:
        `⏰ NHẮC VIỆC [${task.shortCode}] TỪ ${user.name.toUpperCase()}\n` +
        `• Đầu việc: ${task.title}\n` +
        `• Dự án: ${projName}\n` +
        (task.dueText ? `• Hạn: ${task.dueText}\n` : "") +
        `\nKhi xong bạn nhắn "/xong ${task.shortCode}" để cập nhật nhé!`,
    });
    if (!notif.delivered) {
      return NextResponse.json(
        { error: notif.reason || "Chưa gửi được tin nhắc qua Bot." },
        { status: 400 }
      );
    }
    return NextResponse.json({
      ok: true,
      message: `Đã gửi tin nhắc việc sang ${notif.channelName}!`,
    });
  }

  const updated = updateTask(id, body);
  if (!updated) {
    return NextResponse.json({ error: "Không tìm thấy đầu việc." }, { status: 404 });
  }

  return NextResponse.json({
    task: updated,
    openCount: countOpenTasks(),
  });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  }
  const { id } = await context.params;
  const ok = deleteTask(id);
  if (!ok) {
    return NextResponse.json({ error: "Không tìm thấy đầu việc." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, openCount: countOpenTasks() });
}
