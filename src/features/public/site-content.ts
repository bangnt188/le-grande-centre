import { r2AssetBase } from "@/config/site";

export const PUBLIC_NAVIGATION = [
  { href: "/", label: "Trang chủ" },
  { href: "/mat-bang/", label: "Mặt bằng" },
  { href: "/tong-quan-tang/", label: "Không gian kinh doanh" },
  { href: "/tong-quan/", label: "Le Grande Centre" },
  { href: "/lien-he/", label: "Đặt lịch tham quan" },
];

// Descriptive programme from the existing project presentation, not live inventory.
export const PROGRAMS = [
  { floors: [1, 2], title: "Shophouse thương mại" },
  { floors: [3, 4], title: "Dịch vụ – văn phòng" },
  { floors: [5], title: "Giải trí" },
  { floors: [6], title: "Dịch vụ ngoài trời – sự kiện" },
];
// Content-hashed keys are uploaded with `Cache-Control: public, max-age=31536000, immutable`; new bytes need a new key.
export const PROJECT_FILM_URL = `${r2AssetBase}/media/project-film-ab4f1a043502aa0e.mp4`;
export const PROJECT_FILM_POSTER_URL = `${r2AssetBase}/media/project-film-poster-4e77363f76b299a5.webp`;
