# 🥔 Potato OS — Hệ điều hành AI & Second Brain cho Founder và Team

**Potato OS** là hệ điều hành làm việc cùng AI chạy trực tiếp trên máy tính cá nhân (Windows / macOS / Linux), giúp bạn đóng gói tri thức theo từng dự án bằng file Markdown chuẩn Obsidian, dùng đa model AI 0đ API, tự dạy Brain bằng tiếng Việt và điều khiển công việc từ xa qua **Zalo & Telegram**.

---

## ✨ Tính năng nổi bật

- **🧠 Kiến trúc Não 3 tầng tách sạch chống nhiễu:**
  - **Não Tổng (`00-ecosystem/`):** Lưu quy tắc chung (`MEMORY.md`), Sổ tay Dạy Brain (`ACTION-PLAYBOOK.md`) và tổng hợp chéo toàn bộ dự án.
  - **Từng Dự án độc lập:** Bấm `+ Dự án` để tạo không gian riêng (`public/` + `internal/`), nạp file `.md` từ ngoài, hỗ trợ **liên kết 1 chiều** giữa các dự án.
  - **Chat Tự Do (Ngoài lề):** Tách sạch khỏi công việc — có `FREE-RULES.md` và `FREE-ACTION-PLAYBOOK.md` riêng.
- **⚡ Đa Model AI 0đ tiền API lẻ:** Kết nối thẳng gói tháng sẵn có trên máy (**ChatGPT / Codex CLI**, **Antigravity CLI / Gemini**, **Claude Code**, **Meta Muse**), hoặc gắn API Key (**Gemini, OpenRouter, DeepSeek, OpenAI, Anthropic, Ollama**).
- **🖥️ Chia 1 / 2 / 3 màn hình song song + Nhớ chéo màn:** So sánh nhiều model cùng lúc, khung chat rộng rãi cho PC, tùy chỉnh giao diện sáng/tối & hình nền AI theo từng chủ đề.
- **🤖 AI có "Tay Chân" (Tool-Calling) & Tự dạy Brain bằng tiếng Việt:**
  - Nút **`🧠 Dạy Brain`** / `/day` hoặc nhắn tự nhiên (*"Từ sau tôi nói 'nhóm dự án' là nhóm Zalo..."*) để dạy biệt danh, mẫu tin, quy tắc sửa sai vĩnh viễn.
  - Tự động gửi tin nhắn Zalo (1 hoặc nhiều người/nhóm), đặt lịch gửi 1 lần hoặc lặp hàng ngày/hàng tuần, quản lý lịch (`/lich`, `/huylich`, `/chaylich`), giao việc & xuất báo cáo PDF / ảnh AI.
- **📱 Kết nối Bot Zalo, Telegram & Zalo Cá Nhân (QR):** Theo dõi tin nhắn hội nhóm an toàn, tóm tắt AI, bóc đầu việc và điều khiển từ điện thoại.
- **🧩 Kho Skills & Cơ chế Tự học:** Đóng gói quy trình lặp thành `SKILL.md`, tương thích import/export Markdown, tự đề xuất skill mới chờ bạn duyệt.
- **🔄 Tự động cập nhật 1 chạm (Auto-Update):** Khi có bản vá lỗi hoặc tính năng mới, chỉ cần bấm nút **"Tải & Tự cài đặt ngay"** ngay trong mục **Cài đặt** (hoặc chạy `update.bat`) — tự sao lưu và giữ nguyên 100% dữ liệu của bạn!

---

## 🚀 Cài đặt nhanh trong 3 phút (Windows)

### Yêu cầu chuẩn bị
1. **Node.js 22 trở lên** (bản LTS): tải tại [nodejs.org](https://nodejs.org)
2. **Git** (để tải mã nguồn & dùng tính năng Tự động cập nhật 1 chạm): tải tại [git-scm.com](https://git-scm.com/download/win)

### Bước 1: Tải mã nguồn về máy
Mở **PowerShell** hoặc **Command Prompt** ở thư mục bạn muốn đặt Potato OS và chạy:

```bash
git clone https://github.com/khoahauik7-git/potato-os-community.git potato-os
cd potato-os
```

### Bước 2: Cài đặt & Chạy 1 chạm
- Nháy đúp vào file **`install.bat`** — hệ thống sẽ tự cài thư viện, đóng gói và tự mở trình duyệt tại **`http://localhost:3000`**.
- Những lần mở lại hằng ngày, bạn chỉ cần nháy đúp **`start.bat`**.

### Bước 3: Đăng nhập lần đầu
- **Email Admin mặc định:** `admin@potato.os`
- **Mật khẩu mặc định:** `potato123`
- *(Khuyên dùng: Sau khi vào Workspace, mở mục **Nhân sự** để đổi mật khẩu và tên hiển thị của riêng bạn!)*

---

## 🔄 Cách cập nhật phiên bản mới (Giữ nguyên 100% dữ liệu)

Toàn bộ dữ liệu cá nhân của bạn (`data/potato.db`, thư mục `vault/`, file `.env`) được tách biệt hoàn toàn khỏi mã nguồn và **không bao giờ bị ghi đè khi cập nhật**.

Bạn có **2 cách cập nhật**:
1. **Ngay trên giao diện Web (Khuyên dùng):** Khi có bản mới, thanh bên trái sẽ hiện nút **Cập nhật** → vào **Cài đặt** → bấm **`Tải & Tự cài đặt ngay`**. Potato OS sẽ tự sao lưu vào `backups/`, tải code mới, build lại và tự khởi động lại.
2. **Chạy ngoài Windows:** Nháy đúp vào file **`update.bat`**.

---

## 🛠️ Dành cho tác giả / người phát triển (Đẩy bản cập nhật cho bạn bè)

Mỗi khi bạn thêm tính năng hoặc sửa lỗi:
1. Cập nhật số phiên bản & ghi chú thay đổi trong file **`version.json`** (ví dụ `1.0.1` → `1.1.0`).
2. Chạy `git add . && git commit -m "feat: ..." && git push origin main`.
3. Máy của tất cả bạn bè đang dùng Potato OS sẽ tự nhận thông báo có bản mới và bấm 1 nút là tự cài đặt xong!

---

## 🔒 Bảo mật & Riêng tư
- Không bao giờ đưa `data/`, `vault/`, `.env` hoặc cookie đăng nhập lên Git (đã được chặn sẵn trong `.gitignore`).
- Potato OS chạy hoàn toàn cục bộ trên máy của bạn (`localhost:3000`); dữ liệu tri thức và lịch sử chat do chính bạn nắm giữ 100%.
