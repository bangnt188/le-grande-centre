import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicPageMetadata } from "@/features/public/seo-metadata";
import { LeasingBreadcrumbStructuredData } from "@/features/public/seo-structured-data";
import { BROCHURE_UNITS } from "@/features/public/brochure-leasing";
import { PublicPageLayout } from "@/features/public/public-page-layout";
import { LeasingUnitDetail } from "@/features/public/leasing-unit-detail";
import styles from "@/features/public/leasing-unit-detail.module.css";

type Props = { params: Promise<{ unitId: string }> };

// Route identities are fixed brochure slots; mutable facts come only from the live API.
export function generateStaticParams() { return BROCHURE_UNITS.map(unit => ({ unitId: unit.id })); }
export const dynamicParams = false;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { unitId } = await params;
  const unit = BROCHURE_UNITS.find(item => item.id === unitId);
  if (!unit) notFound();
  const title = `Mặt bằng ${unit.id} · Tầng ${unit.floorId} | Le Grande Centre`;
  const description = `Mặt bằng ${unit.id}, tầng ${unit.floorId} tại Le Grande Centre. Xem thông tin mặt bằng cập nhật, sơ đồ vị trí và liên hệ tư vấn.`;
  return publicPageMetadata(title, description, `mat-bang/${encodeURIComponent(unit.id)}/`);
}

export default async function UnitPage({ params }: Props) {
  const { unitId } = await params;
  const unit = BROCHURE_UNITS.find(item => item.id === unitId);
  if (!unit) notFound();
  return <><LeasingBreadcrumbStructuredData unitId={unit.id} floorId={unit.floorId}/><PublicPageLayout active="/mat-bang/" variant="project" className={styles.frame} colorScheme="light">
    <LeasingUnitDetail unitId={unit.id}/>
  </PublicPageLayout></>;
}
