"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Button, LoadingIndicator } from "@mall/ui";
import { telephoneHref } from "@/shared/admin/website-defaults";
import type { PublicWebsite } from "@/shared/public/contracts";
import { parsePublicWebsite } from "@/shared/public/parse-website";
import type { LeasingFloor, LeasingUnit } from "./leasing-model";
import { PublicStartupContentReady } from "./public-startup-loading";
import styles from "./website-settings.module.css";

type WebsiteValue = {
  settings: PublicWebsite["website"];
  logoUrl: string | null;
  floorContent: PublicWebsite["floors"];
  leasing: { units: LeasingUnit[]; floors: LeasingFloor[]; tenants: PublicWebsite["tenants"] };
};
type WebsiteState = { value: WebsiteValue | null; failed: boolean; retry: () => void };
const WebsiteContext = createContext<WebsiteState | null>(null);

export function WebsiteSettingsProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // A route visit gets one public projection, shared by every consumer.
  return <WebsiteData key={pathname}>{children}</WebsiteData>;
}

function WebsiteData({ children }: { children: ReactNode }) {
  const [data, setData] = useState<PublicWebsite | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    setFailed(false);
    void (async () => {
      try {
        const response = await fetch("/api/public/website/", { cache: "no-store", credentials: "omit", signal: controller.signal });
        if (!response.ok) throw new Error("Public website request failed.");
        const projection = parsePublicWebsite(await response.json());
        if (active) setData(projection);
      } catch {
        if (active) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
      }
    })();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  const value = useMemo<WebsiteValue | null>(() => data && ({
    settings: data.website,
    logoUrl: data.logoUrl,
    floorContent: data.floors,
    leasing: {
      units: data.units.map(({ code, floor, area, status, orientation, types, dimensions, note, geometry }) => ({
        id: code, floorId: floor, area, orientation, types, plan: geometry,
        availability: status === "Đã thuê" ? "leased" : status === "Liên hệ" ? "contact" : "available",
        ...(dimensions ? { dimensions } : {}),
        ...(note ? { note } : {}),
      })),
      floors: data.floors.map(floor => ({ id: floor.number, label: floor.publicTitle, description: floor.publicDescription, plan: floor.plan })),
      tenants: data.tenants,
    },
  }), [data]);

  const retry = useCallback(() => { setFailed(false); setAttempt(value => value + 1); }, []);
  const state = useMemo(() => ({ value, failed, retry }), [value, failed, retry]);

  // Static content may render before the projection; live facts wait inside PublicDataBoundary.
  return <WebsiteContext.Provider value={state}>
    {value ? <><span hidden data-public-startup-content/><PublicStartupContentReady logoUrl={value.logoUrl}/></> : failed && <PublicStartupContentReady logoUrl={null}/>}
    {children}
  </WebsiteContext.Provider>;
}

function useWebsiteState() {
  const state = useContext(WebsiteContext);
  if (!state) throw new Error("Public website data requires WebsiteSettingsProvider.");
  return state;
}

/** Renders children only from a loaded projection. `page` replaces the whole page, `section` sits below static content, `none` stays empty. */
export function PublicDataBoundary({ children, placeholder = "page" }: { children: ReactNode; placeholder?: "page" | "section" | "none" }) {
  const { value, failed, retry } = useWebsiteState();
  if (value) return children;
  if (placeholder === "none") return null;
  const content = <div className={styles.content}>
    {placeholder === "page" && <h1>Le Grande Centre</h1>}
    <div data-public-js>
      {failed ? <p role="alert">Không thể tải thông tin website. Vui lòng thử lại.</p> : <LoadingIndicator label="Đang tải thông tin website…"/>}
    </div>
    {failed && <Button onClick={retry}>Thử lại</Button>}
    <a href="">Tải lại trang</a>
    <noscript><style>{"[data-public-js]{display:none!important}"}</style><p data-public-noscript>Vui lòng bật JavaScript để xem thông tin mặt bằng và liên hệ mới nhất.</p></noscript>
  </div>;
  const state = failed ? "error" : "loading";
  return placeholder === "page"
    ? <main id="main-content" tabIndex={-1} className={styles.state} data-public-data-state={state} data-ui-theme="shopping-mall" data-ui-scheme="light">{content}</main>
    : <div className={styles.state} data-public-data-state={state} data-ui-theme="shopping-mall" data-ui-scheme="light">{content}</div>;
}

export function useWebsiteSettings() {
  const { value } = useWebsiteState();
  if (!value) throw new Error("Website settings require a loaded public projection.");
  return value;
}
/** Safe outside PublicDataBoundary: null until the projection loads. */
export function useWebsiteLogo() { return useContext(WebsiteContext)?.value?.logoUrl ?? null; }
export function usePublicLeasing() { return useWebsiteSettings().leasing; }
export function WebsiteAddress() { return <>{useWebsiteSettings().settings.address}</>; }
export function WebsiteMapLink({ children, className }: { children: ReactNode; className?: string }) {
  const { settings } = useWebsiteSettings();
  return <a className={className} href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(settings.address)}`} target="_blank" rel="noopener noreferrer">{children}</a>;
}
export function WebsiteHotlineLink({ prefix = "", children, className }: { prefix?: string; children?: ReactNode; className?: string }) {
  const { settings } = useWebsiteSettings();
  return <a className={className} href={telephoneHref(settings.hotline)}>{prefix}{settings.hotline}{children}</a>;
}
export function WebsiteZaloLink({ children, className }: { children: ReactNode; className?: string }) {
  const { settings } = useWebsiteSettings();
  return <a className={className} href={settings.zaloUrl} target="_blank" rel="noopener noreferrer">{children}</a>;
}
export function WebsiteEmailLink({ children, className, subject, body }: { children: ReactNode; className?: string; subject?: string; body?: string }) {
  const { settings } = useWebsiteSettings();
  const query = new URLSearchParams();
  if (subject) query.set("subject", subject);
  if (body) query.set("body", body);
  return <a className={className} href={`mailto:${settings.email}${query.size ? `?${query}` : ""}`}>{children}</a>;
}
export function WebsiteLeasingPhones({ className, prefix = "" }: { className?: string; prefix?: string }) {
  const { settings } = useWebsiteSettings();
  return <>{[settings.hotline, settings.secondaryPhone].filter(Boolean).map((phone, index) => <a key={index} className={className} href={telephoneHref(phone)}>{prefix}{phone}</a>)}</>;
}
export function WebsiteFloorTitle({ floor }: { floor: number }) { return <>{useWebsiteSettings().floorContent.find(item => item.number === floor)?.publicTitle ?? `Tầng ${floor}`}</>; }
export function WebsiteFloorDescription({ floor }: { floor: number }) { return <>{useWebsiteSettings().floorContent.find(item => item.number === floor)?.publicDescription ?? ""}</>; }
