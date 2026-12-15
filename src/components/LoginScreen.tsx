"use client";

import { useState } from "react";
import { Lock, ArrowRight, ShieldCheck } from "lucide-react";

const DEMO_ACCOUNTS = [
  {
    label: "Founder / Admin (Toàn quyền)",
    desc: "Tạo dự án, dạy Brain, kết nối Bot Zalo/Telegram, cài đặt model & cập nhật hệ thống",
    email: "admin@potato.os",
  },
  {
    label: "Thành viên (Staff)",
    desc: "Đọc tài liệu công khai, trò chuyện AI & gửi bản nháp tri thức chờ duyệt",
    email: "member@potato.os",
  },
  {
    label: "Quản lý (Manager)",
    desc: "Quản lý tài liệu nội bộ & duyệt tri thức riêng cho các dự án được phân công",
    email: "manager@potato.os",
  },
];

export default function LoginScreen() {
  const [email, setEmail] = useState("admin@potato.os");
  const [password, setPassword] = useState("potato123");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Đăng nhập thất bại.");
        setLoading(false);
        return;
      }
      window.location.reload();
    } catch {
      setError("Không thể kết nối đến máy chủ Potato OS.");
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex flex-col lg:flex-row">
      {/* Left warm editorial panel */}
      <div className="lg:w-[46%] bg-[#1C1917] text-[#FAF8F5] p-8 lg:p-14 flex flex-col justify-between">
        <div>
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-white/10 text-xs font-medium tracking-wide text-amber-200 mb-8">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            POTATO OS · v1.0 Public Edition
          </div>

          <h1 className="text-3xl lg:text-4xl font-semibold tracking-tight leading-tight">
            1 Hệ điều hành AI.
            <br />
            Nhiều Dự án Độc lập.
            <br />
            <span className="text-amber-300">1 Bộ não tự học.</span>
          </h1>

          <p className="mt-5 text-sm lg:text-base text-stone-300 leading-relaxed max-w-md">
            Không gian làm việc AI đa model & Second Brain chuẩn Obsidian cho
            Founder và đội ngũ — chạy thẳng trên máy tính, tự dạy Brain bằng
            tiếng Việt và điều khiển qua Zalo / Telegram.
          </p>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md text-xs">
            {[
              ["🧠 Não 3 tầng tách sạch", "Não Tổng · Từng Dự án · Ngoài lề"],
              ["⚡ Đa Model 0đ API", "Codex · Antigravity · Claude · Muse"],
              ["🤖 AI có Tay Chân", "Gửi Zalo, đặt lịch & tự dạy Brain"],
              ["🧩 Skills & Tự học", "Tự rút kinh nghiệm & đóng gói quy trình"],
              ["🔄 Tự cập nhật 1 chạm", "Kéo bản vá & tính năng mới giữ nguyên dữ liệu"],
            ].map(([title, sub]) => (
              <div
                key={title}
                className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5"
              >
                <div className="font-semibold text-amber-200">{title}</div>
                <div className="text-stone-400 mt-0.5">{sub}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-white/10 flex items-center gap-2 text-xs text-stone-400">
          <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Nội bộ đóng kín · Phân quyền theo từng BU · Lưu trữ Markdown chuẩn
            Obsidian
          </span>
        </div>
      </div>

      {/* Right login card */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md">
          <div className="bg-white rounded-2xl border border-[#E7E2DA] shadow-sm p-7 lg:p-8">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-xl bg-amber-700 text-white flex items-center justify-center font-bold text-lg">
                P
              </div>
              <div>
                <h2 className="text-lg font-semibold text-stone-900">
                  Đăng nhập Potato OS
                </h2>
                <p className="text-xs text-stone-500">
                  Tài khoản do Admin cấp (không mở tự đăng ký)
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Email nội bộ
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-stone-900 focus:outline-none focus:border-amber-700 focus:bg-white transition"
                  placeholder="admin@potato.os"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Mật khẩu
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-xl border border-[#DDD6CC] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-stone-900 focus:outline-none focus:border-amber-700 focus:bg-white transition"
                  placeholder="••••••••"
                />
              </div>

              {error && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white font-medium text-sm py-2.5 transition cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                <span>{loading ? "Đang đăng nhập..." : "Vào Workspace"}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>

          {/* Quick-fill demo switcher for testing RBAC */}
          <div className="mt-5 rounded-2xl border border-[#E7E2DA] bg-[#F5F1EB] p-4">
            <div className="text-xs font-semibold text-stone-700 mb-2">
              Tài khoản khởi đầu (mật khẩu mặc định:{" "}
              <code className="px-1.5 py-0.5 rounded bg-white border border-stone-200">
                potato123
              </code>
              — nên đổi mật khẩu trong mục Nhân sự sau khi cài)
            </div>
            <div className="space-y-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword("potato123");
                  }}
                  className="w-full text-left rounded-xl bg-white hover:bg-amber-50/70 border border-[#E7E2DA] px-3 py-2 transition cursor-pointer"
                >
                  <div className="text-xs font-semibold text-stone-900">
                    {acc.label}
                  </div>
                  <div className="text-[11px] text-stone-500">{acc.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
