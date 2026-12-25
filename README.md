This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Đồng bộ 2 chiều Google Lịch (OAuth 2.0)

CrewSync hỗ trợ mỗi tài khoản kết nối Google Lịch riêng để đồng bộ 2 chiều job và Job đi phụ. Để bật tính năng, thêm các biến môi trường **tùy chọn** sau vào `.env.local` (không ghi đè các biến hiện có):

| Biến | Bắt buộc | Mô tả |
| --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Có (server) | Service role key của Supabase — chỉ dùng trong API route phía server, không lộ ra client. |
| `GOOGLE_CLIENT_ID` | Có | OAuth 2.0 Client ID từ Google Cloud Console. |
| `GOOGLE_CLIENT_SECRET` | Có | OAuth 2.0 Client Secret. |
| `GOOGLE_REDIRECT_URI` | Có | Redirect URI đã đăng ký trong Google Cloud Console, ví dụ `https://your-domain.com/api/google-calendar/callback` (khi dev có thể là `http://localhost:3000/api/google-calendar/callback`). |
| `GOOGLE_CALENDAR_WEBHOOK_SECRET` | Có | Chuỗi bí mật bất kỳ dùng ký OAuth state (HMAC) và xác thực webhook Google. |
| `CRON_SECRET` | Nên có | Bảo vệ endpoint gia hạn webhook `/api/google-calendar/renew-watch` (Vercel Cron gửi `Authorization: Bearer <CRON_SECRET>`). Nếu bỏ trống sẽ dùng `GOOGLE_CALENDAR_WEBHOOK_SECRET`. |
| `NEXT_PUBLIC_APP_URL` hoặc `APP_URL` | Nên có | Domain public `https://...` của app để đăng ký webhook Google; trên localhost webhook được bỏ qua tự động. |

Thiết lập Google Cloud: bật Google Calendar API, tạo OAuth consent screen và OAuth 2.0 Client (Web), thêm Redirect URI trùng `GOOGLE_REDIRECT_URI`, sau đó khởi động lại app. Bảng Supabase cần có: `google_calendar_connections`, `google_calendar_event_links` và các cột `jobs.source`, `jobs.needs_details` (xem SQL migration đã chạy).

## Danh bạ AE và Google Sheets

Chạy migration `supabase/migrations/20261225_phone_roles_google_sheets.sql` trên Supabase trước khi triển khai phiên bản có kết nối bằng số điện thoại, vai trò AE tùy chỉnh và đồng bộ Sheet. Migration bổ sung số điện thoại chuẩn hóa cho hồ sơ, danh bạ và phân công; không sửa các migration cũ.

Đồng bộ Sheet dùng lại OAuth Google hiện có và yêu cầu thêm scope `https://www.googleapis.com/auth/spreadsheets`. Khi đã kết nối Google Calendar bằng phiên bản cũ, mở **Tra cứu & Đối soát → Danh bạ AE → Kết nối Google Sheet** và bấm **Kết nối lại Google để cấp quyền Sheets**. Sau đó dán link/ID Sheet có sẵn hoặc tạo Sheet mẫu; tab cần có các cột `crew_id`, `Họ và tên`, `Số điện thoại`, `Vai trò chính`, `Email`, `Ghi chú`. Đồng bộ thủ công cập nhật CrewSync theo `crew_id`, rồi theo số điện thoại chuẩn hóa với những dòng mới nhập tay; các thay đổi danh bạ từ CrewSync cũng được đẩy lên Sheet.

Hồ sơ tài khoản và danh bạ AE có thể dùng số điện thoại đầu `0` hoặc `+84`. Email trong danh bạ AE là tùy chọn; số điện thoại là bắt buộc khi thêm AE hoặc xếp lịch.

Chạy migration `supabase/migrations/20261228_account_phone_uniqueness_schedule_privacy.sql` để bật ràng buộc SĐT tài khoản duy nhất, các trường hồ sơ/khu vực/thông tin nhận tiền công và quyền chia sẻ lịch. Trong **Cài đặt tài khoản**, chủ tài khoản có thể chọn chia sẻ lịch với AE hai chiều trong danh bạ, mọi tài khoản CrewSync khớp SĐT, hoặc tắt chia sẻ. Nếu migration báo SĐT trùng, cần xử lý các hồ sơ trùng trước khi tạo unique index.

Gia hạn webhook tự động: `vercel.json` cấu hình Cron gọi `/api/google-calendar/renew-watch` mỗi ngày lúc 03:00 UTC. Trên môi trường tự host, gọi endpoint này định kỳ bằng header `Authorization: Bearer <CRON_SECRET>`.

Các API route (đều xác thực Supabase `Authorization: Bearer <access_token>`, trừ `/callback` và `/webhook`):
- `POST /api/google-calendar/connect` — tạo URL OAuth Google.
- `GET /api/google-calendar/callback` — nhận mã OAuth, lưu kết nối, chuyển hướng về `/?gcal=connected` hoặc `/?gcal=error&reason=...`.
- `GET /api/google-calendar/status` — trạng thái kết nối an toàn (không trả token).
- `GET /api/google-calendar/calendars` — danh sách lịch Google.
- `POST /api/google-calendar/settings` — tạo lịch riêng `CrewSync Jobs` hoặc chọn lịch + chế độ lọc.
- `POST /api/google-calendar/sync` — đồng bộ 2 chiều ngay.
- `POST /api/google-calendar/push` — đẩy thay đổi job/phân công lên Google ở nền.
- `POST /api/google-calendar/disconnect` — ngắt kết nối (giữ nguyên sự kiện trên Google).
- `POST /api/google-calendar/webhook` — nhận push notification từ Google.
- `GET/POST /api/google-calendar/renew-watch` — gia hạn kênh webhook sắp hết hạn.
- `POST /api/google-sheets` — lưu cấu hình, tạo Sheet mẫu và đồng bộ danh bạ AE.

## VietQR và đồng bộ hồ sơ AE

Chạy migration `supabase/migrations/20261231_linked_profile_sync_vietqr_lookup.sql` trên Supabase để bổ sung khu vực hoạt động cho Danh bạ AE và bật RPC đồng bộ hồ sơ theo SĐT. RPC chỉ trả các trường hồ sơ công khai an toàn cho chủ job khi AE đã có trong Danh bạ AE hoặc một phân công của chủ job; email và dữ liệu riêng tư không được trả về.

Tra cứu xác thực STK VietQR là tùy chọn. Để bật, cấu hình `VIETQR_CLIENT_ID` và `VIETQR_API_KEY` phía server trong `.env.local` hoặc môi trường triển khai. Không thêm tiền tố `NEXT_PUBLIC_` và không gửi các khóa này về trình duyệt. Khi chưa cấu hình, ứng dụng vẫn kiểm tra định dạng STK và tạo QR miễn phí để người dùng quét đối chiếu bằng ứng dụng ngân hàng.

