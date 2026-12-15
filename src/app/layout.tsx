import type { Metadata } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import "./globals.css";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Potato OS — Hệ điều hành AI & Second Brain cho Founder & Team",
  description:
    "Workspace AI đa model 0đ API, Second Brain chuẩn Obsidian tách biệt theo từng dự án, AI Tool-Calling tự dạy Brain, Kết nối Bot Zalo & Telegram.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi" className={beVietnamPro.className}>
      <body className="min-h-screen bg-[#FAF8F5] text-[#1C1917]">{children}</body>
    </html>
  );
}
