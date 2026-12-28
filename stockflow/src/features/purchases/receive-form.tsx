"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { POST } from "@/app/api/purchases/[id]/receive/route";
import { findByCode } from "@/components/catalog/product-picker";
import { DraftNotice } from "@/components/feedback/draft-notice";
import { Notice } from "@/components/feedback/notice";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { Field } from "@/components/form/field";
import { GuardedForm } from "@/components/form/guarded-form";
import { QuantityStepper } from "@/components/form/quantity-stepper";
import { SubmitBar } from "@/components/form/submit-bar";
import { Section, Stack } from "@/components/layout/page";
import { ProductThumb } from "@/components/product-thumb";
import { ScanButton } from "@/components/scanner/scan-button";
import type { ScanStatus } from "@/components/scanner/scanner";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { showProblem, useAction } from "@/hooks/use-action";
import { useDraft } from "@/hooks/use-draft";
import { dec, sum } from "@/lib/decimal";
import { DEVICE_PREFIX } from "@/lib/device";
import { POSITIONS_FORMS, formatCount, formatQuantity } from "@/lib/format";
import { receiveSchema } from "@/lib/schemas/purchases";
import { UNIT_INFO, type Unit } from "@/lib/units";

export interface ReceiveItem {
  id: string;
  variantId: string;
  name: string;
  label: string;
  sku: string;
  barcode: string | null;
  unit: Unit;
  thumbId: string | null;
  ordered: string;
  received: string;
  remaining: string;
}

interface ReceiveFormProps {
  purchase: { id: string; number: string; warehouseId: string };
  items: ReceiveItem[];
  warehouses: { id: string; name: string }[];
}

interface ReceiveDraft {
  quantities: Record<string, string>;
  /** Людина рахує сама: підставлені числа вже не діють. */
  counting: boolean;
  warehouseId: string;
  comment: string;
}

/** Отримання поставки. Спершу підставлено все, що залишилося: повну поставку проводять одним дотиком. */
export function ReceiveForm({ purchase, items, warehouses }: ReceiveFormProps) {
  const router = useRouter();
  const { tenantId, userId } = useSession();
  const full = Object.fromEntries(items.map((item) => [item.id, item.remaining]));
  const initial: ReceiveDraft = { quantities: full, counting: false, warehouseId: purchase.warehouseId, comment: "" };
  const [state, setState] = useState(initial);
  const { quantities, counting, warehouseId, comment } = state;
  const change = (part: Partial<ReceiveDraft>): void => setState((all) => ({ ...all, ...part }));
  // Якщо тим часом отримали частину товару, порахуване раніше вже не діє: чернетка прив'язана до залишку закупівлі.
  const draft = useDraft(`receive:${purchase.id}`, initial, setState, true);
  const { save } = draft;
  useEffect(() => save(state), [save, state]);
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const action = useAction<typeof POST>("POST", `/api/purchases/${purchase.id}/receive`, {
    idempotent: true,
    persist: `${DEVICE_PREFIX}receive:${tenantId}:${userId}:${purchase.id}`,
    refresh: false,
    success: (result) => (result.status === "RECEIVED" ? "Увесь товар на складі" : "Товар на складі, решту очікуємо"),
    onSuccess: () => {
      draft.close();
      router.replace(`/purchases/${purchase.id}`);
      router.refresh();
    },
  });

  const overs = items.filter((item) => dec(quantities[item.id]).greaterThan(item.remaining));
  const lines = items.filter((item) => dec(quantities[item.id]).greaterThan(0));
  const complete = items.every((item) => dec(quantities[item.id]).equals(item.remaining));
  const set = (id: string, quantity: string): void => {
    setProblem(null);
    setState((all) => ({ ...all, quantities: { ...all.quantities, [id]: quantity } }));
  };

  /** Перше сканування обнуляє підставлені числа: далі рахується лише те, що справді приїхало. */
  const scan = async (code: string): Promise<void> => {
    try {
      const known = items.find((item) => item.barcode === code || item.sku === code);
      const found = known ? null : await findByCode(code);
      const item = known ?? items.find((candidate) => candidate.variantId === found?.id);
      if (!item) {
        setStatus({
          kind: "danger",
          text: found ? `«${found.product_name}» немає в цій закупівлі` : `Товару з кодом ${code} немає в каталозі`,
          stamp: Date.now(),
        });
        return;
      }
      const base = counting ? quantities : Object.fromEntries(items.map((candidate) => [candidate.id, "0"]));
      const next = dec(base[item.id]).plus(1);
      change({ counting: true, quantities: { ...base, [item.id]: next.toFixed() } });
      setStatus({
        kind: next.greaterThan(item.remaining) ? "danger" : "success",
        text: `${item.name}: ${formatQuantity(next)} з ${formatQuantity(item.remaining, item.unit)}`,
        stamp: Date.now(),
      });
    } catch (error) {
      showProblem(error);
    }
  };

  const submit = (): void => {
    const parsed = receiveSchema.safeParse({
      warehouseId,
      comment,
      items: lines.map((item) => ({ itemId: item.id, quantity: quantities[item.id] })),
    });
    if (!parsed.success) setProblem(parsed.error.issues[0]?.message ?? "Перевірте кількість.");
    else if (overs.length > 0)
      setProblem(
        `Отримано більше, ніж замовлено: ${overs.map((item) => item.name).join(", ")}. Зайве проведіть окремим надходженням.`,
      );
    else void action.run(parsed.data);
  };

  return (
    <GuardedForm onSubmit={submit}>
      <Stack className="lg:max-w-3xl">
        {!action.unconfirmed && <DraftNotice draft={draft} />}
        <Unconfirmed action={action} what="отримання" />
        {problem && <Notice kind="danger">{problem}</Notice>}
        <Section
          title="Що приїхало"
          flush
          actions={
            <span className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  change(
                    complete
                      ? { counting: true, quantities: Object.fromEntries(items.map((item) => [item.id, "0"])) }
                      : { counting: false, quantities: full },
                  )
                }
              >
                {complete ? "Обнулити" : "Усе приїхало"}
              </Button>
              <ScanButton
                variant="secondary"
                size="icon-sm"
                continuous
                status={status}
                hint="Скануйте кожну одиницю товару"
                onCode={(code) => void scan(code)}
              />
            </span>
          }
        >
          <ul className="divide-y">
            {items.map((item) => {
              const over = dec(quantities[item.id]).greaterThan(item.remaining);
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3.5">
                  <ProductThumb id={item.thumbId} className="size-11" />
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="text-sm font-medium break-words">{item.name}</p>
                    <p className="text-xs text-muted-foreground">{[item.label, item.sku].filter(Boolean).join(", ")}</p>
                    <p className={over ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
                      {over
                        ? "Більше, ніж замовлено: "
                        : dec(item.received).greaterThan(0)
                          ? "Залишилося отримати "
                          : "Замовлено "}
                      {formatQuantity(item.remaining, item.unit)}
                    </p>
                  </div>
                  <QuantityStepper
                    value={quantities[item.id] ?? "0"}
                    onChange={(value) => set(item.id, value)}
                    label={`Отримано: ${item.name}`}
                    fractional={UNIT_INFO[item.unit].fractional}
                    invalid={over}
                    className="ml-auto"
                  />
                </li>
              );
            })}
          </ul>
        </Section>
        <Section>
          <div className="grid gap-4 sm:grid-cols-2">
            {warehouses.length > 1 && (
              <Field label="На який склад">
                {(control) => (
                  <Select
                    {...control}
                    value={warehouseId}
                    onChange={(event) => change({ warehouseId: event.target.value })}
                  >
                    {warehouses.map((warehouse) => (
                      <option key={warehouse.id} value={warehouse.id}>
                        {warehouse.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            <Field label="Коментар" optional className={warehouses.length > 1 ? undefined : "sm:col-span-2"}>
              {(control) => (
                <Input
                  {...control}
                  value={comment}
                  maxLength={500}
                  placeholder="Номер накладної, стан упаковки"
                  onChange={(event) => change({ comment: event.target.value })}
                />
              )}
            </Field>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            {lines.length === 0
              ? "Вкажіть, скільки товару приїхало."
              : complete
                ? "Приїхало все, закупівля завершиться."
                : `Буде оприбутковано ${formatCount(lines.length, POSITIONS_FORMS)}, усього ${formatQuantity(sum(lines.map((item) => quantities[item.id] ?? "0")))} од. Решту можна отримати пізніше.`}
          </p>
        </Section>
      </Stack>
      <SubmitBar className="lg:max-w-3xl">
        <Button
          variant="secondary"
          disabled={action.pending}
          onClick={() => {
            draft.close();
            router.back();
          }}
        >
          Скасувати
        </Button>
        <Button type="submit" pending={action.pending} disabled={action.unconfirmed || lines.length === 0}>
          Отримати на склад
        </Button>
      </SubmitBar>
    </GuardedForm>
  );
}
