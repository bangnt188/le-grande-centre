"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AdminShell, Button, type AdminNavigationItem } from "@mall/ui";
import { AdminToastViewport } from "./admin-notifications";
import { AdminBrandImage } from "./admin-brand-image";
import { useAdminWorkspaceNavigation, type AdminBusinessAction } from "./admin-workspace-navigation";

const QUICK_CREATE: { label: string; action: AdminBusinessAction }[] = [
  { label: "Yêu cầu thuê", action: { kind: "request" } },
  { label: "Lịch hẹn", action: { kind: "appointment" } },
  { label: "Doanh nghiệp", action: { kind: "company" } },
];
const MOBILE_TAB_COUNT = 4;

/** One "+ Tạo mới" menu; `up` opens it above the mobile tab bar. */
function QuickCreate({ up }: { up?: boolean }) {
  const workspace = useAdminWorkspaceNavigation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return <div className={up ? "admin-create admin-create-up" : "admin-create"} ref={ref}>
    <Button size="sm" aria-haspopup="menu" aria-expanded={open} disabled={workspace.busy} onClick={() => setOpen(value => !value)}>+ Tạo mới</Button>
    {open && <div className="admin-create-menu" role="menu">
      {QUICK_CREATE.map(({ label, action }) => <button key={label} type="button" role="menuitem" onClick={() => { setOpen(false); workspace.openAction(action); }}>{label}</button>)}
    </div>}
  </div>;
}

export function LeGrandeAdminShell({
  navigation,
  activeItemId,
  location,
  children,
  onLogout,
  propertyName = "Le Grande Centre",
  logoUrl,
}: {
  navigation: AdminNavigationItem[];
  activeItemId: string;
  location: ReactNode;
  children: ReactNode;
  onLogout: () => void;
  propertyName?: string;
  logoUrl?: string;
}) {
  const tabs = navigation.slice(0, MOBILE_TAB_COUNT);
  const utilityActions = () => <>
    <Link className="admin-website-link" href="/" target="_blank" rel="noopener noreferrer" prefetch={false}>
      Mở website
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7"/>
      </svg>
    </Link>
    <Button variant="quiet" size="sm" onClick={onLogout}>Đăng xuất</Button>
  </>;

  return (
    <div className="legrande-admin" data-ui-root data-ui-theme="shopping-mall" data-ui-scheme="light" data-ui-density="compact">
      <AdminShell
        className="mall-admin-shell"
        mainId="admin-workspace"
        mode="sidebar"
        navigation={navigation}
        activeItemId={activeItemId}
        navigationLabel="Điều hướng quản trị"
        brand={{
          name: propertyName,
          description: "Quản lý khai thác",
          mark: logoUrl ? <AdminBrandImage src={logoUrl} alt="" width={42} height={42}/> : undefined,
        }}
        location={location}
        headerActions={<><QuickCreate/>{utilityActions()}</>}
        mobileHeaderActions={utilityActions()}
        mobileTabBar={<nav className="admin-mobile-tabs" aria-label="Điều hướng nhanh">
          {tabs.map(item => <button key={item.id} type="button" aria-current={item.id === activeItemId ? "page" : undefined} onClick={() => item.destination.kind === "action" && item.destination.onSelect()}>
            {item.icon}<span>{item.label}</span>{item.badge != null && <b>{item.badge}</b>}
          </button>)}
          <QuickCreate up/>
        </nav>}
      >
        {children}
      </AdminShell>
      <AdminToastViewport/>
    </div>
  );
}
