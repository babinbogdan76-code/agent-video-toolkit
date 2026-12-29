import { CountingProvider } from "@/features/inventory/counting";

/** Список товарів і підсумок мають спільну чергу запису: перехід між ними не губить останніх чисел. */
export default async function InventoryLayout({ children, params }: LayoutProps<"/inventory/[id]">) {
  const { id } = await params;
  return (
    <CountingProvider key={id} countId={id}>
      {children}
    </CountingProvider>
  );
}
