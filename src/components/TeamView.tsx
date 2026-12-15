"use client";

import { useEffect, useState } from "react";
import { UserPlus, Shield, DollarSign, MessageSquare } from "lucide-react";
import { BUSINESS_UNITS, type Role } from "@/lib/constants";
import type { ProjectRecord } from "@/lib/projects";

interface TeamUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  monthly_budget_usd: number;
  is_active: number;
  bus: string[];
  monthSpendUsd: number;
  monthTurns: number;
  telegram_chat_id?: string;
  zalo_chat_id?: string;
}

export default function TeamView({
  projects = [],
}: {
  projects?: ProjectRecord[];
}) {
  const projectList =
    projects.length > 0
      ? projects
      : BUSINESS_UNITS.map((b) => ({
          id: b.id,
          code: b.code,
          shortName: b.shortName,
        }));
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("potato123");
  const [role, setRole] = useState<Role>("staff");
  const [budget, setBudget] = useState(10);
  const [selectedBus, setSelectedBus] = useState<string[]>(["01-du-an-mau"]);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function loadUsers() {
    const res = await fetch("/api/users");
    if (res.ok) {
      const data = (await res.json()) as { users: TeamUser[] };
      setUsers(data.users);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  function toggleNewBu(buId: string) {
    setSelectedBus((prev) =>
      prev.includes(buId) ? prev.filter((x) => x !== buId) : [...prev, buId]
    );
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        email,
        password,
        role,
        monthlyBudgetUsd: budget,
        bus: selectedBus,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setErr(data.error || "Không tạo được tài khoản.");
      return;
    }
    setName("");
    setEmail("");
    setMsg("Đã tạo tài khoản nhân sự thành công!");
    loadUsers();
  }

  async function toggleUserBu(u: TeamUser, buId: string) {
    const nextBus = u.bus.includes(buId)
      ? u.bus.filter((x) => x !== buId)
      : [...u.bus, buId];
    await fetch(`/api/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bus: nextBus }),
    });
    loadUsers();
  }

  async function updateUserField(
    id: string,
    patch: Record<string, unknown>
  ) {
    await fetch(`/api/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    loadUsers();
  }

  const totalSpend = users.reduce((s, u) => s + u.monthSpendUsd, 0);
  const totalTurns = users.reduce((s, u) => s + u.monthTurns, 0);

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 bg-[#FAF8F5]">
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h2 className="text-xl font-semibold text-stone-900">
            Nhân sự, Phân quyền đa BU & Ngân sách AI
          </h2>
          <p className="text-xs text-stone-500 mt-1">
            Thiết kế tối ưu cho đội ngũ dưới 20 người: 1 nhân sự có thể kiêm
            nhiệm nhiều mô hình kinh doanh, kiểm soát hạn mức tiền AI từng tháng.
          </p>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-white border border-[#E7E2DA] p-4 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-stone-500">Nhân sự hoạt động</div>
              <div className="text-xl font-semibold text-stone-900">
                {users.filter((u) => u.is_active === 1).length} / 20
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-[#E7E2DA] p-4 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
              <DollarSign className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-stone-500">Tổng chi phí AI tháng</div>
              <div className="text-xl font-semibold text-stone-900">
                ${totalSpend.toFixed(3)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-[#E7E2DA] p-4 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-stone-100 text-stone-700 flex items-center justify-center">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-stone-500">Lượt hỏi AI tháng này</div>
              <div className="text-xl font-semibold text-stone-900">
                {totalTurns}
              </div>
            </div>
          </div>
        </div>

        {/* Add user form */}
        <form
          onSubmit={handleCreateUser}
          className="rounded-2xl bg-white border border-[#E7E2DA] p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <UserPlus className="w-4 h-4 text-amber-700" />
            Thêm tài khoản nhân sự mới
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              type="text"
              required
              placeholder="Họ tên (VD: Lan - CSKH)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs"
            />
            <input
              type="email"
              required
              placeholder="Email (VD: lan@potato.os)"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Mật khẩu ban đầu"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs"
            >
              <option value="staff">Nhân sự (Staff)</option>
              <option value="manager">Quản lý BU (Manager)</option>
              <option value="admin">Admin (Founder)</option>
            </select>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-stone-500">$</span>
              <input
                type="number"
                min={0}
                step={1}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="w-full rounded-xl border border-[#DDD6CC] px-3 py-2 text-xs"
                title="Hạn mức USD/tháng"
              />
              <span className="text-[11px] text-stone-500 shrink-0">/tháng</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-stone-500 font-medium">
                Gán quyền nội bộ (Internal) cho Dự án:
              </span>
              {projectList.map((b) => {
                const checked = selectedBus.includes(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => toggleNewBu(b.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      checked
                        ? "bg-amber-700 text-white border-amber-700"
                        : "bg-[#FAF8F5] text-stone-700 border-[#DDD6CC]"
                    }`}
                  >
                    {b.shortName}
                  </button>
                );
              })}
            </div>

            <button
              type="submit"
              className="rounded-xl bg-[#1C1917] hover:bg-stone-800 text-white px-4 py-2 text-xs font-medium cursor-pointer"
            >
              Tạo tài khoản
            </button>
          </div>

          {msg && <div className="text-xs text-emerald-700 font-medium">{msg}</div>}
          {err && <div className="text-xs text-red-600 font-medium">{err}</div>}
        </form>

        {/* Users table */}
        <div className="rounded-2xl bg-white border border-[#E7E2DA] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F5F1EB] border-b border-[#E7E2DA] text-[11px] font-semibold text-stone-600 uppercase">
                  <th className="px-4 py-3">Nhân sự</th>
                  <th className="px-4 py-3">Vai trò</th>
                  <th className="px-4 py-3">Quyền Dự án (bấm bật/tắt)</th>
                  <th className="px-4 py-3">ID Bot (Tele / Zalo)</th>
                  <th className="px-4 py-3">Ngân sách / Đã dùng</th>
                  <th className="px-4 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE6] text-xs">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#FAF8F5]/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-stone-900">{u.name}</div>
                      <div className="text-[11px] text-stone-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={u.role}
                        onChange={(e) =>
                          updateUserField(u.id, { role: e.target.value })
                        }
                        className="rounded-lg border border-[#DDD6CC] bg-white px-2 py-1 text-xs"
                      >
                        <option value="staff">Staff</option>
                        <option value="manager">Manager</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {projectList.map((b) => {
                          const has = u.bus.includes(b.id);
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => toggleUserBu(u, b.id)}
                              className={`px-2 py-0.5 rounded text-[10px] font-medium border transition cursor-pointer ${
                                has
                                  ? "bg-amber-700 text-white border-amber-700"
                                  : "bg-white text-stone-400 border-stone-200 hover:text-stone-700"
                              }`}
                            >
                              {b.code}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="space-y-1 min-w-[145px]">
                        <input
                          type="text"
                          defaultValue={u.telegram_chat_id || ""}
                          placeholder="Telegram Chat ID"
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val !== (u.telegram_chat_id || "")) {
                              updateUserField(u.id, { telegramChatId: val });
                            }
                          }}
                          className="w-full rounded border border-[#DDD6CC] bg-white px-2 py-0.5 text-[11px] font-mono text-stone-800"
                          title="Telegram Chat ID để nhận thông báo giao việc tự động"
                        />
                        <input
                          type="text"
                          defaultValue={u.zalo_chat_id || ""}
                          placeholder="Zalo User ID"
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val !== (u.zalo_chat_id || "")) {
                              updateUserField(u.id, { zaloChatId: val });
                            }
                          }}
                          className="w-full rounded border border-[#DDD6CC] bg-white px-2 py-0.5 text-[11px] font-mono text-stone-800"
                          title="Zalo User ID để nhận thông báo giao việc tự động"
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-stone-700">
                          ${u.monthSpendUsd.toFixed(2)} /
                        </span>
                        <input
                          type="number"
                          min={0}
                          defaultValue={u.monthly_budget_usd}
                          onBlur={(e) =>
                            updateUserField(u.id, {
                              monthlyBudgetUsd: Number(e.target.value),
                            })
                          }
                          className="w-16 rounded border border-[#DDD6CC] px-1.5 py-0.5 text-xs font-mono"
                        />
                        <span className="text-[10px] text-stone-400">
                          ({u.monthTurns} lượt)
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() =>
                          updateUserField(u.id, { isActive: u.is_active !== 1 })
                        }
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${
                          u.is_active === 1
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-red-50 text-red-700 border border-red-200"
                        }`}
                      >
                        {u.is_active === 1 ? "Đang hoạt động" : "Đã khóa"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
