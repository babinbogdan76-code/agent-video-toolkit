"use client";

import { PackageSearch } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { POST } from "@/app/api/sales/[id]/returns/route";
import { itemName } from "@/components/catalog/catalog-item";
import { type PickResult, ProductPicker } from "@/components/catalog/product-picker";
import { EmptyState } from "@/components/feedback/empty-state";
import { Notice } from "@/components/feedback/notice";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { Field } from "@/components/form/field";
import { GuardedForm } from "@/components/form/guarded-form";
import { QuantityStepper } from "@/components/form/quantity-stepper";
import { SubmitBar } from "@/components/form/submit-bar";
import { Fact, Facts, Section, Stack } from "@/components/layout/page";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import {
  type CartLine,
  type DiscountDraft,
  addToCart,
  cartPayload,
  priceCart,
  quantityInCart,
  toCartItem,
} from "@/features/sales/cart";
import { CartLines, type StockCheck, lineProblem } from "@/features/sales/cart-lines";
import { DiscountEditor } from "@/features/sales/discount-editor";
import { type PaymentDraft, PaymentFields, settlePayment } from "@/features/sales/payment";
import { useAction } from "@/hooks/use-action";
import { useCatalogItems } from "@/hooks/use-catalog-items";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { useUnsavedGuard } from "@/hooks/use-schema-form";
import { DEVICE_PREFIX } from "@/lib/device";
import { dec, sum } from "@/lib/decimal";
import type { RateTable } from "@/lib/domain/currency";
import { returnAmounts, settleExchange } from "@/lib/domain/returns";
import { formatMoney, formatQuantity } from "@/lib/format";
import { RETURN_REASON_LABELS, type ReturnCondition, type ReturnReason } from "@/lib/labels";
import { UNIT_INFO } from "@/lib/units";
import type { SaleDetails } from "@/server/services/sales";

export interface ReturnFormProps {
  sale: Pick<SaleDetails, "id" | "number" | "total"> & {
    warehouse: { id: string; name: string };
    items: Pick<
      SaleDetails["items"][number],
      | "id"
      | "variantId"
      | "productName"
      | "variantName"
      | "unit"
      | "quantity"
      | "unitPrice"
      | "total"
      | "returnedQuantity"
      | "returnable"
    >[];
    /** Чим платив покупець: так само пропонуємо повернути гроші. */
    paidBy: "CASH" | "CASHLESS";
  };
  rates: RateTable;
  allowNegative: boolean;
}

const CONDITIONS: { value: ReturnCondition; label: string }[] = [
  { value: "RESALABLE", label: "На склад" },
  { value: "DAMAGED", label: "Пошкоджено" },
  { value: "DEFECTIVE", label: "Брак" },
];
/** Причина підказує стан товару, але останнє слово за людиною, яка тримає його в руках. */
const SUGGESTED: Partial<Record<ReturnReason, ReturnCondition>> = { DEFECT: "DEFECTIVE", DAMAGED: "DAMAGED" };

export function ReturnForm({ sale, rates, allowNegative }: ReturnFormProps) {
  const router = useRouter();
  const { can, tenantId } = useSession();
  const single = sale.items.length === 1;
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    single ? { [sale.items[0]!.id]: sale.items[0]!.returnable } : {},
  );
  const [conditions, setConditions] = useState<Record<string, ReturnCondition>>({});
  const [reason, setReason] = useState<ReturnReason | null>(null);
  const [comment, setComment] = useState("");
  const [mode, setMode] = useState<"REFUND" | "EXCHANGE">("REFUND");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState<DiscountDraft>(null);
  const [payment, setPayment] = useState<PaymentDraft>({ mode: sale.paidBy, cash: "", received: "" });
  const [attempted, setAttempted] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const suggested = (reason && SUGGESTED[reason]) ?? "RESALABLE";
  const conditionOf = (id: string): ReturnCondition => conditions[id] ?? suggested;
  const returning = sale.items.flatMap((item) => {
    const quantity = dec(quantities[item.id] || 0);
    if (quantity.isZero()) return [];
    const over = quantity.greaterThan(item.returnable);
    return [
      {
        item,
        quantity,
        over,
        condition: conditionOf(item.id),
        total: over ? dec(0) : returnAmounts({ ...item, costTotal: 0 }, quantity).total,
      },
    ];
  });
  const returnTotal = sum(returning.map((line) => line.total));

  const { items: fresh, loading } = useCatalogItems(
    lines.map((line) => line.item.id),
    sale.warehouse.id,
    version,
  );
  // Придатний товар повернеться на склад у тій самій операції, тож його вже можна видати на обмін.
  const available = new Map<string, CatalogItem>(
    [...fresh].map(([id, item]) => {
      const back = returning
        .filter((line) => line.item.variantId === id && line.condition === "RESALABLE")
        .map((line) => line.quantity);
      return [id, { ...item, quantity: sum([item.quantity, ...back]).toFixed() }];
    }),
  );
  const stock: StockCheck = { items: available, loading, allowNegative };
  const current = lines.map((line): CartLine => {
    const item = fresh.get(line.item.id);
    return item ? { ...line, item: toCartItem(item) } : line;
  });
  const totals = priceCart(current, discount, rates);
  const exchange = mode === "EXCHANGE";
  const { toPay, toRefund } = settleExchange(returnTotal, exchange ? (totals.cart?.total ?? 0) : 0);
  const settled = settlePayment(payment, exchange && toPay.greaterThan(0) ? toPay : toRefund, { cashReceived: false });

  const action = useAction<typeof POST>("POST", `/api/sales/${sale.id}/returns`, {
    idempotent: true,
    persist: `${DEVICE_PREFIX}return:${tenantId}:${sale.id}`,
    refresh: false,
    success: (result) =>
      `${result.exchange ? "Обмін" : "Повернення"} ${result.number} проведено на ${formatMoney(result.total)}`,
    onSuccess: () => {
      router.replace(`/sales/${sale.id}`);
      router.refresh();
    },
    onProblem: (error) => {
      setProblem(error.message);
      setVersion((value) => value + 1);
      if (error.code === "PRICE_CHANGED" || error.code === "CONFLICT") router.refresh();
      return true;
    },
  });
  useUnsavedGuard(returning.length > 0 && Boolean(reason) && !action.pending);

  const add = (item: CatalogItem): PickResult => {
    const next = addToCart(lines, item, dec(1));
    setProblem(null);
    setLines(next);
    return {
      kind: "success",
      text: `${itemName(item)}: ${formatQuantity(quantityInCart(next, item.id), item.unit)} на обмін`,
    };
  };

  const problems = {
    items: returning.length === 0 ? "Вкажіть, скільки товару повертають" : null,
    over: returning.some((line) => line.over),
    reason: reason ? null : "Оберіть причину",
    exchange: exchange && lines.length === 0 ? "Додайте товар, який отримає покупець" : null,
  };
  const blocked =
    Boolean(problems.items || problems.over || problems.reason || problems.exchange || settled.problem) ||
    (exchange && (!totals.cart || current.some((line) => lineProblem(line, stock))));

  const submit = (): void => {
    setAttempted(true);
    if (blocked || !reason) return;
    setProblem(null);
    void action.run({
      reason,
      comment,
      items: returning.map(({ item, quantity, condition }) => ({
        saleItemId: item.id,
        quantity: quantity.toFixed(),
        condition,
      })),
      refunds: toRefund.greaterThan(0) ? settled.payments : [],
      exchange:
        exchange && totals.cart
          ? {
              ...cartPayload(current, discount),
              payments: toPay.greaterThan(0) ? settled.payments : [],
              expectedTotal: totals.cart.total.toFixed(),
            }
          : null,
    });
  };

  const total = exchange ? totals.cart?.total : returnTotal;
  return (
    <GuardedForm onSubmit={submit}>
      <Stack className="lg:max-w-3xl">
        <Unconfirmed action={action} what="повернення" />
        {problem && (
          <Notice kind="danger" title="Не проведено">
            {problem}
          </Notice>
        )}
        <Section
          title="Що повертають"
          flush
          actions={
            !single && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setQuantities(Object.fromEntries(sale.items.map((item) => [item.id, item.returnable])))}
              >
                Усе
              </Button>
            )
          }
        >
          <ul className="divide-y">
            {sale.items.map((item) => {
              const quantity = quantities[item.id] ?? "0";
              const line = returning.find((entry) => entry.item.id === item.id);
              return (
                <li key={item.id} className="px-4 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium break-words">{item.productName}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {[
                          item.variantName,
                          `продано ${formatQuantity(item.quantity, item.unit)} на ${formatMoney(item.total)}`,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                      {dec(item.returnedQuantity).greaterThan(0) && (
                        <p className="text-xs text-warning tabular-nums">
                          Уже повернено {formatQuantity(item.returnedQuantity, item.unit)}
                        </p>
                      )}
                    </div>
                    {line && !line.over && (
                      <p className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(line.total)}</p>
                    )}
                  </div>
                  <div className="mt-2.5 grid gap-2.5 sm:flex sm:items-center sm:justify-between">
                    <QuantityStepper
                      value={quantity}
                      max={item.returnable}
                      onChange={(next) => setQuantities({ ...quantities, [item.id]: next })}
                      label={`Кількість до повернення: ${item.productName}`}
                      fractional={UNIT_INFO[item.unit].fractional}
                      invalid={line?.over || (attempted && Boolean(problems.items))}
                    />
                    {line && (
                      <Segmented
                        label={`Стан товару: ${item.productName}`}
                        value={line.condition}
                        options={CONDITIONS}
                        onValueChange={(condition) => setConditions({ ...conditions, [item.id]: condition })}
                        className="sm:max-w-80 [&_button]:flex-auto"
                      />
                    )}
                  </div>
                  {line?.over && (
                    <p role="alert" className="mt-2 text-xs font-medium text-destructive">
                      Можна повернути не більше {formatQuantity(item.returnable, item.unit)}: стільки лишилося від цього
                      чека.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {attempted && problems.items && (
            <p role="alert" className="px-4 pb-3.5 text-xs font-medium text-destructive">
              {problems.items}
            </p>
          )}
        </Section>
        {returning.some((line) => line.condition !== "RESALABLE") && (
          <p className="-mt-3 px-1 text-xs text-pretty text-muted-foreground">
            Пошкоджений і бракований товар на склад не повернеться. Його собівартість залишиться у витратах цього
            продажу.
          </p>
        )}

        <Section title="Причина">
          <div role="group" aria-label="Причина повернення" className="flex flex-wrap gap-2">
            {(Object.entries(RETURN_REASON_LABELS) as [ReturnReason, string][]).map(([key, label]) => (
              <Button
                key={key}
                variant={reason === key ? "default" : "outline"}
                size="sm"
                aria-pressed={reason === key}
                onClick={() => setReason(key)}
              >
                {label}
              </Button>
            ))}
          </div>
          {attempted && problems.reason && (
            <p role="alert" className="mt-2 text-xs font-medium text-destructive">
              {problems.reason}
            </p>
          )}
          <Field label="Коментар" optional className="mt-4">
            {(control) => (
              <Textarea
                {...control}
                rows={2}
                maxLength={500}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
            )}
          </Field>
        </Section>

        <Section title="Розрахунок">
          <div className="grid gap-4">
            <Segmented
              label="Що отримає покупець"
              value={mode}
              options={[
                { value: "REFUND", label: "Гроші" },
                { value: "EXCHANGE", label: "Інший товар" },
              ]}
              onValueChange={setMode}
            />
            {exchange && (
              <>
                <ProductPicker
                  onSelect={add}
                  warehouseId={sale.warehouse.id}
                  placeholder="Товар на обмін"
                  selected={new Set(lines.map((line) => line.item.id))}
                  invalid={attempted && Boolean(problems.exchange)}
                />
                {lines.length === 0 ? (
                  <EmptyState
                    icon={PackageSearch}
                    title="Товар на обмін не вибрано"
                    description={`Видаємо зі складу «${sale.warehouse.name}».`}
                    className="py-4"
                  />
                ) : (
                  <CartLines
                    lines={current}
                    totals={totals}
                    stock={stock}
                    canDiscount={can("sales.discount")}
                    onChange={(id, patch) =>
                      setLines(lines.map((line) => (line.item.id === id ? { ...line, ...patch } : line)))
                    }
                    onRemove={(id) => setLines(lines.filter((line) => line.item.id !== id))}
                  />
                )}
                {can("sales.discount") && lines.length > 0 && (
                  <div>
                    {discount ? (
                      <DiscountEditor value={discount} onChange={setDiscount} label="Знижка на новий чек" />
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-ml-3"
                        onClick={() => setDiscount({ type: "PERCENT", value: "" })}
                      >
                        Знижка на новий чек
                      </Button>
                    )}
                  </div>
                )}
                {(totals.problem || (attempted && problems.exchange)) && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {totals.problem ?? problems.exchange}
                  </p>
                )}
              </>
            )}
            <Facts className={exchange ? "border-t pt-4" : undefined}>
              <Fact label="Сума повернення" strong={!exchange}>
                {formatMoney(returnTotal)}
              </Fact>
              {exchange && (
                <>
                  <Fact label="Новий товар">{totals.cart ? formatMoney(totals.cart.total) : "–"}</Fact>
                  <Fact
                    label={
                      toPay.greaterThan(0)
                        ? "Доплачує покупець"
                        : toRefund.greaterThan(0)
                          ? "Повертаємо різницю"
                          : "Без доплати"
                    }
                    strong
                    className="text-lg"
                  >
                    {formatMoney(toPay.greaterThan(0) ? toPay : toRefund)}
                  </Fact>
                </>
              )}
            </Facts>
            <PaymentFields
              due={exchange && toPay.greaterThan(0) ? toPay : toRefund}
              draft={payment}
              onChange={setPayment}
              settled={settled}
              cashReceived={false}
            />
          </div>
        </Section>
      </Stack>
      <SubmitBar className="lg:max-w-3xl">
        <Button variant="secondary" disabled={action.pending} onClick={() => router.back()}>
          Скасувати
        </Button>
        <Button type="submit" pending={action.pending} disabled={action.unconfirmed}>
          {exchange
            ? "Провести обмін"
            : `Повернути${total && total.greaterThan(0) && !problems.over ? ` ${formatMoney(total)}` : ""}`}
        </Button>
      </SubmitBar>
    </GuardedForm>
  );
}
