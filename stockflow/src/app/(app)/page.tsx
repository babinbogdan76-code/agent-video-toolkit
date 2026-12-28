import { PageHeader } from "@/components/layout/page";
import { requirePage } from "@/server/auth/context";

export default async function HomePage() {
  await requirePage();
  return <PageHeader title="Головна" />;
}
