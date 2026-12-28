import {
  HandCoins,
  type LucideIcon,
  PackagePlus,
  ReceiptText,
  ScanBarcode,
  ShoppingBag,
  Truck,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import type { PermissionKey } from "@/lib/permissions";
import { cn } from "@/lib/utils";

const ACTIONS: { href: string; label: string; icon: LucideIcon; needs: PermissionKey }[] = [
  { href: "/products?add=1", label: "Новий товар", icon: PackagePlus, needs: "products.manage" },
  { href: "/stock/operation?type=RECEIPT", label: "Прихід", icon: Warehouse, needs: "stock.adjust" },
  { href: "/purchases/new", label: "Закупівля", icon: Truck, needs: "purchases.manage" },
  { href: "/expenses?add=1", label: "Витрата", icon: HandCoins, needs: "expenses.manage" },
  { href: "/sales", label: "Чеки", icon: ReceiptText, needs: "sales.create" },
  { href: "/products", label: "Знайти товар", icon: ScanBarcode, needs: "products.view" },
];

/** Часті дії в один дотик. Продаж тут лише для тих, хто не має панелі: решті він доступний у нижньому меню. */
export function QuickActions({
  permissions,
  sell,
  className,
}: {
  permissions: ReadonlySet<PermissionKey>;
  sell?: boolean;
  className?: string;
}) {
  const actions = ACTIONS.filter((action) => permissions.has(action.needs)).slice(0, 4);
  return (
    <nav aria-label="Швидкі дії" className={cn("grid gap-2.5", className)}>
      {sell && permissions.has("sales.create") && (
        <Link
          href="/sale"
          className="flex min-h-16 items-center justify-center gap-2.5 rounded-2xl bg-sale text-lg font-semibold text-sale-foreground transition-colors hover:bg-sale-strong active:bg-sale-strong"
        >
          <ShoppingBag aria-hidden className="size-6" /> Новий продаж
        </Link>
      )}
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        {actions.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="flex min-h-18 flex-col items-center justify-center gap-1.5 rounded-2xl border bg-card px-1 py-2.5 text-center text-xs leading-tight font-medium transition-colors hover:bg-accent/60 active:bg-accent max-[359px]:text-2xs"
          >
            <Icon aria-hidden className="size-5" />
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
