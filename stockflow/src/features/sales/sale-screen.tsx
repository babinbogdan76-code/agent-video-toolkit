"use client";

import { PackagePlus, ReceiptText, ShoppingBasket } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { POST } from "@/app/api/sales/route";
import { CatalogItemContent, itemName } from "@/components/catalog/catalog-item";
import { type PickResult, ProductPicker } from "@/components/catalog/product-picker";
import { EmptyState } from "@/components/feedback/empty-state";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { PageHeader, Section } from "@/components/layout/page";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import {
  type CartLine,
  type CartState,
  addToCart,
  cartPayload,
  priceCart,
  quantityInCart,
  saleStorage,
  toCartItem,
  useCart,
} from "@/features/sales/cart";
import { type StockCheck, lineProblem } from "@/features/sales/cart-lines";
import { Checkout } from "@/features/sales/checkout";
import { EMPTY_PAYMENT, settlePayment } from "@/features/sales/payment";
import { SaleReceipt } from "@/features/sales/sale-receipt";
import { useAction } from "@/hooks/use-action";
import { useCatalogItems } from "@/hooks/use-catalog-items";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { useIsDesktop } from "@/hooks/use-media-query";
import { useOnline } from "@/hooks/use-online";
import { dec } from "@/lib/decimal";
import type { RateTable } from "@/lib/domain/currency";
import { POSITIONS_FORMS, formatCount, formatMoney, formatNumber, formatQuantity } from "@/lib/format";
import { UNIT_INFO } from "@/lib/units";
import type { SaleSummary } from "@/server/services/sales";

interface SaleScreenProps {
  warehouses: { id: string; name: string; isDefault: boolean }[];
  /** Найходовіші товари із залишками основного складу. */
  popular: CatalogItem[];
  rates: RateTable;
  allowNegative: boolean;
}

/** Відмови сервера, які виправляються в самому чеку. */
const CART_PROBLEMS = new Set(["PRICE_CHANGED", "INSUFFICIENT_STOCK", "NOT_FOUND"]);

export function SaleScreen({ warehouses, popular, rates, allowNegative }: SaleScreenProps) {
  const router = useRouter();
  const online = useOnline();
  const desktop = useIsDesktop();
  const { tenantId, userId, can } = useSession();
  const storage = useMemo(() => saleStorage(tenantId, userId), [tenantId, userId]);
  const { state, update, clear } = useCart(storage.cart);
  const [payment, setPayment] = useState(EMPTY_PAYMENT);
  const [checkout, setCheckout] = useState(false);
  const [receipt, setReceipt] = useState<SaleSummary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const warehouse =
    warehouses.find(({ id }) => id === state.warehouseId) ??
    warehouses.find(({ isDefault }) => isDefault) ??
    warehouses[0];
  const ids = useMemo(
    () => [...new Set([...popular, ...state.lines.map((line) => line.item)].map(({ id }) => id))],
    [popular, state.lines],
  );
  const { items: fresh, loading } = useCatalogItems(ids, warehouse?.id ?? null, version, popular);
  const stock: StockCheck = { items: fresh, loading, allowNegative };
  // Ціна в чеку завжди поточна, навіть якщо кошик зібрали вчора.
  const lines = state.lines.map((line): CartLine => {
    const item = fresh.get(line.item.id);
    return item ? { ...line, item: toCartItem(item) } : line;
  });
  const totals = priceCart(lines, state.discount, rates);
  const settled = settlePayment(payment, totals.cart?.total ?? dec(0));

  const sale = useAction<typeof POST>("POST", "/api/sales", {
    idempotent: true,
    persist: storage.pending,
    refresh: false,
    onSuccess: (result) => {
      clear();
      setPayment(EMPTY_PAYMENT);
      setProblem(null);
      setCheckout(false);
      setReceipt(result);
      setVersion((value) => value + 1);
    },
    onProblem: (error) => {
      if (!CART_PROBLEMS.has(error.code)) return false;
      setProblem(error.message);
      setVersion((value) => value + 1);
      // Ціна у валюті могла змінитися разом із курсом: сторінка завантажить свіжі курси.
      if (error.code === "PRICE_CHANGED") router.refresh();
      return true;
    },
  });
  const locked = sale.pending || sale.unconfirmed;
  const blocked =
    lines.length === 0 || !totals.cart || Boolean(settled.problem) || lines.some((line) => lineProblem(line, stock));

  const edit = (change: (state: CartState) => CartState): CartState => {
    setProblem(null);
    return update(change);
  };
  const add = (item: CatalogItem): PickResult => {
    const { fractional } = UNIT_INFO[item.unit];
    const inCart = quantityInCart(state.lines, item.id);
    const left = dec(item.quantity).minus(inCart);
    let by = dec(1);
    if (!allowNegative && left.lessThan(by)) {
      if (!fractional || left.lessThanOrEqualTo(0)) {
        const text = dec(item.quantity).greaterThan(0)
          ? `Більше немає: ${itemName(item)}, на складі ${formatQuantity(item.quantity, item.unit)}`
          : `Немає на складі: ${itemName(item)}`;
        return { kind: "danger", text };
      }
      by = left;
    }
    const next = edit((cart) => ({ ...cart, lines: addToCart(cart.lines, item, by) }));
    return {
      kind: "success",
      text: `${itemName(item)}: ${formatQuantity(quantityInCart(next.lines, item.id), item.unit)} у чеку`,
    };
  };
  const tap = (item: CatalogItem): void => {
    const result = add(item);
    if (result.kind === "danger") toast.error(result.text);
  };
  const withUndo = (message: string, change: (cart: CartState) => CartState): void => {
    const before = state;
    edit(change);
    toast(message, { action: { label: "Повернути", onClick: () => edit(() => before) } });
  };
  const remove = (id: string): void => {
    const line = lines.find(({ item }) => item.id === id);
    if (line)
      withUndo(`Прибрано: ${itemName(line.item)}`, (cart) => ({
        ...cart,
        lines: cart.lines.filter(({ item }) => item.id !== id),
      }));
  };
  const submit = (): void => {
    if (blocked || locked || !online || !totals.cart) return;
    setProblem(null);
    void sale.run({
      warehouseId: warehouse?.id,
      ...cartPayload(lines, state.discount),
      payments: settled.payments,
      cashReceived: settled.cashReceived,
      comment: state.comment,
      expectedTotal: totals.cart.total.toFixed(),
    });
  };

  const total = totals.cart ? formatMoney(totals.cart.total) : "–";
  const checkoutBody = (
    <Checkout
      lines={lines}
      state={state}
      totals={totals}
      stock={stock}
      canDiscount={can("sales.discount")}
      payment={payment}
      settled={settled}
      problem={problem}
      action={sale}
      onLine={(id, patch) =>
        edit((cart) => ({
          ...cart,
          lines: cart.lines.map((line) => (line.item.id === id ? { ...line, ...patch } : line)),
        }))
      }
      onRemove={remove}
      onDiscount={(discount) => edit((cart) => ({ ...cart, discount }))}
      onComment={(comment) => update((cart) => ({ ...cart, comment }))}
      onPayment={setPayment}
    />
  );
  const confirm = (
    <Button
      variant="sale"
      size="lg"
      className="min-w-0 flex-1"
      pending={sale.pending}
      disabled={blocked || sale.unconfirmed || !online}
      onClick={submit}
    >
      Провести продаж
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Продаж"
        actions={
          <>
            {warehouses.length > 1 && (
              <Select
                aria-label="Склад, з якого продаємо"
                value={warehouse?.id}
                disabled={locked}
                wrapperClassName="w-[min(12rem,calc(100vw-11.5rem))] lg:w-52"
                onChange={(event) => {
                  const warehouseId = event.target.value;
                  edit((cart) => ({ ...cart, warehouseId }));
                }}
              >
                {warehouses.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
            <Button asChild variant="ghost" size="icon" className="lg:hidden">
              <Link href="/sales" aria-label="Історія чеків">
                <ReceiptText className="size-[1.375rem]" />
              </Link>
            </Button>
            <Button asChild variant="secondary" className="max-lg:hidden">
              <Link href="/sales">
                <ReceiptText /> Історія чеків
              </Link>
            </Button>
          </>
        }
      >
        <div inert={locked} className="lg:hidden">
          <ProductPicker
            onSelect={add}
            warehouseId={warehouse?.id}
            suggest={false}
            placeholder="Назва, артикул, код"
            scannerContent={(close) =>
              lines.length > 0 && (
                <ScannerTotal count={lines.length} total={total} onCheckout={() => (close(), setCheckout(true))} />
              )
            }
          />
        </div>
      </PageHeader>

      <Unconfirmed action={sale} what="продаж" className="mb-4 lg:hidden" />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_23rem] xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div inert={locked} className="min-w-0">
          <ProductPicker
            onSelect={add}
            warehouseId={warehouse?.id}
            suggest={false}
            focusOnDesktop
            className="mb-5 max-lg:hidden"
            placeholder="Назва, артикул або штрихкод"
          />
          {popular.length > 0 ? (
            <section>
              <h2 className="mb-2 px-1 text-base font-semibold">Часто купують</h2>
              <ul className="divide-y overflow-hidden rounded-2xl border bg-card lg:grid lg:grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] lg:gap-2 lg:divide-y-0 lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent 2xl:grid-cols-3">
                {popular.map((entry) => {
                  const item = fresh.get(entry.id) ?? entry;
                  const inCart = quantityInCart(state.lines, item.id);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => tap(item)}
                        className="flex w-full items-center px-4 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:-outline-offset-2 active:bg-accent lg:h-full lg:rounded-xl lg:border lg:bg-card lg:px-3"
                      >
                        <CatalogItemContent
                          item={item}
                          badge={inCart.isZero() ? null : <span aria-label="Уже в чеку">{formatNumber(inCart)}</span>}
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : (
            <Section>
              <EmptyState
                icon={PackagePlus}
                title="У каталозі ще немає товарів"
                description={
                  can("products.manage")
                    ? "Додайте товар і його залишок, після цього він з'явиться в касі."
                    : "Коли їх додадуть, вони з'являться тут."
                }
              >
                {can("products.manage") && (
                  <Button asChild>
                    <Link href="/products?add=1">Додати товар</Link>
                  </Button>
                )}
              </EmptyState>
            </Section>
          )}
        </div>

        <aside
          aria-label="Чек"
          className="sticky top-5 flex max-h-[calc(100dvh-2.5rem)] flex-col overflow-hidden rounded-2xl border bg-card max-lg:hidden"
        >
          <div className="flex min-h-14 items-center justify-between gap-3 border-b pr-2 pl-5">
            <h2 className="text-base font-semibold">Чек</h2>
            {lines.length > 0 && !locked && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => withUndo("Чек очищено", (cart) => ({ ...cart, lines: [], discount: null, comment: "" }))}
              >
                Очистити
              </Button>
            )}
          </div>
          {desktop && (lines.length > 0 || sale.unconfirmed) ? (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{checkoutBody}</div>
              <div className="flex border-t p-4">{confirm}</div>
            </>
          ) : (
            <EmptyState
              icon={ShoppingBasket}
              title="Чек порожній"
              description="Знайдіть товар, відскануйте штрихкод або виберіть зі списку."
            />
          )}
        </aside>
      </div>

      {lines.length > 0 && (
        <>
          <div aria-hidden className="h-20 lg:hidden" />
          <div className="fixed inset-x-0 bottom-[calc(var(--nav)+env(safe-area-inset-bottom))] z-30 flex animate-in items-center gap-3 border-t bg-card py-3 pr-[calc(env(safe-area-inset-right)+1rem)] pl-[calc(env(safe-area-inset-left)+1rem)] duration-200 slide-in-from-bottom-4 lg:hidden keyboard:hidden">
            <p className="min-w-0 flex-1 tabular-nums">
              <span className="block text-xs text-muted-foreground">{formatCount(lines.length, POSITIONS_FORMS)}</span>
              <span className="block truncate text-xl leading-tight font-display">{total}</span>
            </p>
            <Button variant="sale" size="lg" onClick={() => setCheckout(true)}>
              До оплати
            </Button>
          </div>
        </>
      )}
      <ResponsiveDialog
        open={checkout && !desktop && lines.length > 0}
        onOpenChange={setCheckout}
        title="Чек"
        description={warehouses.length > 1 ? `Склад: ${warehouse?.name}` : undefined}
        footer={
          <div className="flex items-center gap-4">
            <p className="shrink-0 tabular-nums">
              <span className="block text-xs text-muted-foreground">До сплати</span>
              <span className="block text-xl leading-tight font-display">{total}</span>
            </p>
            {confirm}
          </div>
        }
      >
        {checkoutBody}
      </ResponsiveDialog>
      {receipt && <SaleReceipt sale={receipt} onClose={() => setReceipt(null)} />}
    </>
  );
}

const ScannerTotal = ({ count, total, onCheckout }: { count: number; total: string; onCheckout: () => void }) => (
  <div className="flex items-center justify-between gap-3">
    <p className="min-w-0 tabular-nums">
      <span className="block text-xs text-muted-foreground">{formatCount(count, POSITIONS_FORMS)}</span>
      <span className="block truncate text-xl leading-tight font-display">{total}</span>
    </p>
    <Button variant="sale" onClick={onCheckout}>
      До оплати
    </Button>
  </div>
);
