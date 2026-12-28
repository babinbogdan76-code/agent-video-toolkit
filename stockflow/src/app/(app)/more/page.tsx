import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { MoreMenu } from "@/features/more/more-menu";
import { requirePage } from "@/server/auth/context";

export const metadata: Metadata = { title: "Ще" };

export default async function MorePage() {
  await requirePage();
  return (
    <>
      <PageHeader title="Ще" />
      <MoreMenu />
    </>
  );
}
