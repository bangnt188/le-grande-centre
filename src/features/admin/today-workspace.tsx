"use client";

import type { ReactNode } from "react";
import { Alert, Badge, Button } from "@mall/ui";
import { useAdminData } from "./use-admin-data";
import type { AdminData } from "./use-admin-data";
import { useAdminCollection } from "./admin-collections";
import { useAdminWorkspaceNavigation } from "./admin-workspace-navigation";
import { awaitingDecision, expiringHolds } from "./today-queue";
import { requestLabels, appointmentLabels } from "./record-labels";

const dateTime = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

type Item = { id: string; title: string; detail: string; tone: "warning" | "error" | "neutral"; label: string; actions: ReactNode };

function Section({ title, items, empty, loading }: { title: string; items: Item[]; empty: string; loading?: boolean }) {
  return <section className="today-section" aria-label={title} aria-busy={loading || undefined}>
    <h3>{title} {!loading && <span>{items.length}</span>}</h3>
    {loading ? <p className="today-loading" role="status">Đang tải…</p> : items.length ? <ul>{items.map(item => <li key={item.id}>
      <div><strong>{item.title}</strong><small>{item.detail}</small></div>
      <Badge tone={item.tone}>{item.label}</Badge>
      <div className="today-actions">{item.actions}</div>
    </li>)}</ul> : <p className="today-empty">{empty}</p>}
  </section>;
}

/** Work queue: everything that waits for a staff decision, so the first screen answers "what now?". */
export function TodayWorkspace({ data, onMessage }: { data: AdminData; onMessage: (message: string) => void }) {
  const nav = useAdminWorkspaceNavigation();
  const leads = useAdminCollection(data, "leads", { status: "Mới" });
  const appointments = useAdminCollection(data, "appointments", { status: "requested" });
  // Holds come from their own filtered read: the awaiting-request page only links holds of undecided requests.
  const holds = useAdminData("requests", { page: 1, pageSize: 100, status: "active" });
  const now = Date.now();
  const company = (id: string) => data.companies.find(item => item.id === id)?.name ?? holds.companies.find(item => item.id === id)?.name ?? "Doanh nghiệp";

  // Quick actions reuse the same CAS paths as the detail screens: requests use the screen revision, appointments their collection revision.
  const confirmAppointment = async (id: string) => { if (appointments.revision != null && await data.execute({ type: "confirm-appointment", appointmentId: id }, appointments.revision)) onMessage("Đã xác nhận lịch hẹn."); };
  const reviewRequest = async (id: string) => { if (data.screenData?.revision != null && await data.execute({ type: "review-request", requestId: id }, data.screenData.revision)) onMessage("Đã tiếp nhận xét duyệt. Yêu cầu chưa giữ slot."); };

  const leadItems: Item[] = leads.rows.map(lead => ({
    id: lead.id, title: lead.name, detail: `${lead.interest || "Khách tiềm năng"} · ${lead.referenceCode}`,
    tone: "warning", label: "Mới", actions: <Button variant="secondary" size="sm" onClick={() => nav.openRecord({ kind: "leads", id: lead.id })}>Xử lý</Button>,
  }));
  const requestItems: Item[] = awaitingDecision(data.requests).map(item => ({
    id: item.id, title: `${company(item.companyId)} · Tầng ${item.floor}`, detail: `${item.referenceCode} · ${Math.round(item.area)} m²`,
    tone: "warning", label: requestLabels[item.status], actions: <>
      {item.status === "submitted" && <Button variant="secondary" size="sm" disabled={data.pending} onClick={() => void reviewRequest(item.id)}>Tiếp nhận</Button>}
      <Button size="sm" disabled={data.pending} onClick={() => nav.openAction({ kind: "approve", requestId: item.id })}>Duyệt & giữ chỗ</Button>
      <Button variant="quiet" size="sm" onClick={() => nav.openRecord({ kind: "requests", id: item.id })}>Chi tiết</Button></>,
  }));
  const holdItems: Item[] = expiringHolds(holds.reservations, now).map(({ hold, expired }) => ({
    id: hold.id, title: `${company(hold.companyId)} · Tầng ${hold.floor}`, detail: `${hold.referenceCode} · hạn ${dateTime.format(new Date(hold.expiresAt))}`,
    tone: "error", label: expired ? "Đã hết hạn" : "Sắp hết hạn", actions: <Button variant="secondary" size="sm" onClick={() => nav.openRecord({ kind: "requests", id: hold.requestId })}>Mở hồ sơ</Button>,
  }));
  const appointmentItems: Item[] = appointments.rows.map(item => ({
    id: item.id, title: item.purpose, detail: `${company(item.companyId)} · ${dateTime.format(new Date(item.startsAt))}`,
    tone: "neutral", label: appointmentLabels[item.status], actions: <>
      <Button size="sm" disabled={data.pending || appointments.revision == null} onClick={() => void confirmAppointment(item.id)}>Xác nhận</Button>
      <Button variant="quiet" size="sm" onClick={() => nav.openRecord({ kind: "appointments", id: item.id })}>Xem lịch</Button></>,
  }));
  const total = leadItems.length + requestItems.length + holdItems.length + appointmentItems.length;
  const error = leads.error || appointments.error || holds.error;
  const more = (data.screenPagination?.totalPages ?? 1) > 1 || (holds.screenPagination?.totalPages ?? 1) > 1;

  return <div className="today">
    <div className="today-head"><h1 tabIndex={-1}>Việc hôm nay</h1><p>{leads.loading || appointments.loading || holds.loading ? "Đang tải…" : total ? `${total} mục đang chờ bạn xử lý` : "Không còn mục nào chờ xử lý."}</p></div>
    {error && <Alert tone="error">{error}<Button variant="secondary" onClick={() => { void leads.retry(); void appointments.retry(); }}>Thử lại</Button></Alert>}
    <Section title="Khách tiềm năng mới" items={leadItems} loading={leads.loading} empty="Chưa có khách mới."/>
    <Section title="Yêu cầu thuê chờ duyệt" items={requestItems} empty="Không có yêu cầu chờ duyệt."/>
    {more && <Alert tone="warning">Còn nhiều hơn 100 mục. Mở <a href="?view=requests" onClick={event => { event.preventDefault(); nav.navigateView("requests"); }}>Yêu cầu & giữ chỗ</a> để xem tất cả.</Alert>}
    <Section title="Giữ chỗ sắp hết hạn" items={holdItems} loading={holds.loading} empty="Không có giữ chỗ cần chú ý trong 72 giờ tới."/>
    <Section title="Lịch hẹn chờ xác nhận" items={appointmentItems} loading={appointments.loading} empty="Không có lịch hẹn chờ xác nhận."/>
  </div>;
}
