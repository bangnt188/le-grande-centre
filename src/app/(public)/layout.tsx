import { Charis_SIL, Cormorant_Garamond, Playfair_Display } from "next/font/google";
import { WebsiteSettingsProvider } from "@/features/public/website-settings";
import { PublicRouteScrollReset } from "@/features/public/public-route-scroll-reset";
import { PublicStartupLoading } from "@/features/public/public-startup-loading";

const displayFont = Playfair_Display({ subsets: ["latin", "vietnamese"], style: ["normal", "italic"], variable: "--font-playfair-display", display: "swap", preload: false });
const publicDisplayFont = Charis_SIL({ subsets: ["latin", "vietnamese"], weight: "400", style: ["normal", "italic"], variable: "--font-charis-sil", display: "swap" });
const editorialFont = Cormorant_Garamond({ subsets: ["latin", "vietnamese"], style: ["normal", "italic"], variable: "--font-cormorant-garamond", display: "swap", preload: false });

// Only the shell is prerendered. Live data belongs to the separate browser API request.
export const revalidate = false;

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return <div className={[displayFont.variable, publicDisplayFont.variable, editorialFont.variable].join(" ")}>
    <PublicRouteScrollReset />
    <PublicStartupLoading>
      <WebsiteSettingsProvider>{children}</WebsiteSettingsProvider>
    </PublicStartupLoading>
  </div>;
}
