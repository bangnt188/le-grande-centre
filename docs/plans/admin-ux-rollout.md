# Admin UX rollout: Le Grande Centre + solar-lxdb

Goal: ít thao tác, dễ tìm việc, dùng được trên mobile; cả hai app chạy thật (dev server) và được kiểm bằng trình duyệt.
Baseline đã có ở Le Grande: nav theo nhóm, view `today`, menu Tạo mới, form rút gọn, tab mobile. Mockup: `docs/mockups/admin-layout.html`.

## Đội (7 vai, điều phối bởi lead)
| Vai | Sở hữu | Không được đụng |
|---|---|---|
| Senior Core | `packages/ui` (AdminShell, tokens) + adapter shell của cả hai repo; chỉ tối ưu/cập nhật core để dev dùng | màn hình nghiệp vụ |
| Senior Dev | Le Grande: `src/app/admin/*`, `src/features/admin/*` (today, forms, requests/approve) | `solar-lxdb`, core |
| Middle Dev | solar-lxdb: màn admin (nav nhóm, quick create, mobile tabs, form rút gọn) | `le-grande-center`, core |
| Reviewer | đọc toàn bộ diff, bắt bug/invariant/regression | chỉ báo, không sửa |
| UI/UX Director | duyệt theo PRODUCT.md/DESIGN.md + mockup; ra yêu cầu cụ thể | chỉ báo, không sửa |
| Tester chức năng | chạy test, dev server, luồng nghiệp vụ | không ghi vào DB production |
| Tester UI/UX | chụp 1440/390 bằng Chrome, kiểm focus, chạm 44px, tràn ngang | chỉ báo |

## Luồng
1. Core → 2. Dev song song (2 repo) → 3. Vòng kiểm (tối đa 3): Reviewer + Director + 2 tester song song → dev sửa blocker → kiểm lại → 4. Chạy thật cả hai app, báo bằng chứng.

## Ràng buộc
Không commit/push/deploy/migrate. Không ghi DB production (Le Grande `.env.local` trỏ Neon production). Giữ invariant trong `AGENT.md` (phiên 15 phút, không polling, CAS, audit). `packages/ui` có thể là submodule: sửa tối thiểu, ghi rõ.

## Xong khi
`tsc` + test của từng repo pass; dev server của cả hai chạy; ảnh chụp desktop/mobile không tràn ngang; không còn blocker từ Reviewer/Director/Tester. Le Grande cần đăng nhập Neon Auth nên phần có auth chỉ chứng minh bằng typecheck/test, không giả là đã chạy thật.
