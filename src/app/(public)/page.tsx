import { publicPageMetadata } from "@/features/public/seo-metadata";
import { WebsiteStructuredData } from "@/features/public/seo-structured-data";
import { preconnect, preload } from "react-dom";
import { r2AssetBase } from "@/config/site";
import HomePageV2 from "@/features/public/homepage-v2";
import { homepageHeroSources } from "@/features/public/responsive-images";

export const metadata = publicPageMetadata(
  "Le Grande Centre | Trung tâm thương mại tại Sóc Trăng",
  "Khám phá Le Grande Centre tại Sóc Trăng: shophouse, mặt bằng thương mại, dịch vụ và văn phòng trên sáu tầng.",
  "",
);

export default function HomePage() {
  // Hero is the mobile/desktop LCP; media-split preloads fetch exactly the <picture> candidate.
  const hero = homepageHeroSources(r2AssetBase);
  preconnect(r2AssetBase);
  preload(hero.desktop.src, { as: "image", fetchPriority: "high", imageSrcSet: hero.mobile.srcSet, imageSizes: hero.mobile.sizes, media: hero.mobile.media });
  preload(hero.desktop.src, { as: "image", fetchPriority: "high", imageSrcSet: hero.desktop.srcSet, imageSizes: hero.desktop.sizes, media: "(min-width: 721px)" });
  return <><WebsiteStructuredData/><HomePageV2/></>;
}
