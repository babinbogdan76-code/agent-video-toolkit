"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { findByCode } from "@/components/catalog/product-picker";
import { ScanButton } from "@/components/scanner/scan-button";
import { useSession } from "@/components/session";
import { QuickAddDialog } from "@/features/products/quick-add";
import { showProblem } from "@/hooks/use-action";

/** Сканує код і відкриває картку товару. Невідомий код одразу пропонує додати товар. */
export function FindByCode({ photosEnabled, className }: { photosEnabled: boolean; className?: string }) {
  const router = useRouter();
  const { can } = useSession();
  const [missing, setMissing] = useState<string | null>(null);

  const lookup = async (code: string): Promise<void> => {
    try {
      const item = await findByCode(code);
      if (item) router.push(`/products/${item.product_id}`);
      else if (can("products.manage")) setMissing(code);
      else toast.error(`Товару з кодом ${code} немає в каталозі.`);
    } catch (error) {
      showProblem(error);
    }
  };

  return (
    <>
      <ScanButton className={className ?? "size-10 lg:size-9"} onCode={(code) => void lookup(code)} />
      {missing && <QuickAddDialog barcode={missing} photosEnabled={photosEnabled} onClose={() => setMissing(null)} />}
    </>
  );
}
