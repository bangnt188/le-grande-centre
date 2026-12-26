---
name: admin-ui
description: Use when editing the Le Grande admin layout, navigation, quick actions or mobile behavior (src/app/admin, src/features/admin). Covers nav grouping, quick-create, mobile bottom tabs and invariants.
---

# Admin layout

- Shell: `src/features/admin/le-grande-admin-shell.tsx` wraps `AdminShell` from `@mall/ui`; it must render inside `AdminWorkspaceNavigationProvider` (it calls `useAdminWorkspaceNavigation`).
- Nav is built in `src/app/admin/admin-workspace.tsx` (`primaryViews`, `navigationGroups`), ordered by workflow: **Cần xử lý** (today, leads, requests, appointments) → **Khách hàng** → **Mặt bằng** (floors, spaces) → **Hệ thống** (media, settings, administrator only). New views: add to `AdminView`, `labels`, both lists.
- Default view is `today` (`src/features/admin/today-workspace.tsx`): the work queue of new leads, pending requests, holds expiring within 72h and unconfirmed appointments. It reuses the `requests` screen data plus the leads/appointments collections; add new queue sections there.
- Quick create (desktop header): one `+ Tạo mới` menu, `QUICK_CREATE` in the shell, opens existing business actions via `openAction`. Add new creators there, not as per-page buttons.
- Mobile (≤850px, same breakpoint as `admin-shell.module.css`): header quick-create is hidden; `admin-mobile-tabs` bottom bar shows the first `MOBILE_TAB_COUNT` nav items, the drawer keeps the full menu. Styles live at the end of `src/app/admin/mall-system.css`.
- Touch targets ≥44px, inputs 16px on mobile.

## Invariants (see AGENT.md)
Keep the 15-minute session with deliberate-only renewal (no polling/focus refresh), server authorization, unsaved-draft guard (`notes.navigate`), and the unsaved-draft guard. Mockup reference: `docs/mockups/admin-layout.html`.
