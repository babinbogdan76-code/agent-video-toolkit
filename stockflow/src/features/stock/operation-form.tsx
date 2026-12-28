"use client";

import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, PackageSearch, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { POST } from "@/app/api/stock/operations/route";
import { LineCard } from "@/components/catalog/line-card";
import { MissingLine } from "@/components/catalog/missing-line";
import { ProductPicker } from "@/components/catalog/product-picker";
import { DraftNotice } from "@/components/feedback/draft-notice";
import { EmptyState } from "@/components/feedback/empty-state";
import { Notice } from "@/components/feedback/notice";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { Field } from "@/components/form/field";
import { NumberInput } from "@/components/form/fields";
import { GuardedForm } from "@/components/form/guarded-form";
import { QuantityStepper } from "@/components/form/quantity-stepper";
import { SubmitBar } from "@/components/form/submit-bar";
import { Section, Stack } from "@/components/layout/page";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { useAction } from "@/hooks/use-action";
import { useCatalogItems } from "@/hooks/use-catalog-items";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { useDraft } from "@/hooks/use-draft";
import { useOnline } from "@/hooks/use-online";
import { dec } from "@/lib/decimal";
import { DEVICE_PREFIX } from "@/lib/device";
import { POSITIONS_FORMS, formatCount, formatQuantity } from "@/lib/format";
import { stockOperationSchema } from "@/lib/schemas/stock";
import { UNIT_INFO } from "@/lib/units";
import { cn } from "@/lib/utils";

export type OperationType = "RECEIPT" | "WRITE_OFF" | "ADJUSTMENT" | "TRANSFER";

interface Line {
  id: string;
  quantity: string;
  unitCost: string;
}

/** Усе, що ввела людина. Назви й залишки товарів щоразу приходять із сервера. */
interface OperationDraft {
  type: OperationType;
  warehouseId: string;
  targetId: string;
  reason: string;
  lines: Line[];
}

interface OperationFormProps {
  initialType: OperationType;
  /** Товар, з картки якого відкрили форму. Для кожного своя чернетка. */
  source?: string;
  warehouses: { id: string; name: string; isDefault: boolean }[];
  initialItems: CatalogItem[];
  backHref: string;
}

const COPY: Record<
  OperationType,
  { submit: string; success: string; reason: string; suggestions: string[]; hint: string }
> = {
  RECEIPT: {
    submit: "Провести надходження",
    success: "Надходження проведено",
    reason: "Звідки товар",
    hint: "Для товару без оформленої закупівлі. Якщо купуєте в постачальника, створіть закупівлю: вона врахує доставку й борг.",
    suggestions: ["Початковий залишок", "Знайдено на складі", "Власне виробництво"],
  },
  WRITE_OFF: {
    submit: "Списати",
    success: "Товар списано",
    reason: "Причина списання",
    hint: "Собівартість списаного товару потрапить у збитки та зменшить чистий прибуток.",
    suggestions: ["Бій або пошкодження", "Закінчився термін", "Для власних потреб", "Втрата"],
  },
  ADJUSTMENT: {
    submit: "Виправити залишки",
    success: "Залишки виправлено",
    reason: "Причина коригування",
    hint: "Вкажіть, скільки товару є насправді. Різницю порахуємо самі, а в журналі лишиться запис.",
    suggestions: ["Помилка обліку", "Пересорт", "Перерахунок"],
  },
  TRANSFER: {
    submit: "Перемістити",
    success: "Товар переміщено",
    reason: "Коментар",
    hint: "Загальна кількість і собівартість товару не зміняться.",
    suggestions: [],
  },
};

/** Складські операції без документа постачальника чи покупця. Усі чотири мають спільний список товарів. */
export function OperationForm({ initialType, source = "new", warehouses, initialItems, backHref }: OperationFormProps) {
  const router = useRouter();
  const online = useOnline();
  const { can, tenantId, userId } = useSession();
  const initial: OperationDraft = {
    type: initialType,
    warehouseId: warehouses.find((warehouse) => warehouse.isDefault)?.id ?? warehouses[0]?.id ?? "",
    targetId: "",
    reason: "",
    lines: initialItems.map(({ id }) => ({ id, quantity: "", unitCost: "" })),
  };
  const [state, setState] = useState(initial);
  const { type, warehouseId, targetId, reason, lines } = state;
  const change = (part: Partial<OperationDraft>): void => setState((all) => ({ ...all, ...part }));
  const setLines = (update: (lines: Line[]) => Line[]): void =>
    setState((all) => ({ ...all, lines: update(all.lines) }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const draft = useDraft(`operation:${initialType}:${source}`, initial, (value) => {
    setState(value);
    setErrors({});
  });
  const { save } = draft;
  useEffect(() => save(state.reason || state.lines.some((line) => line.quantity) ? state : null), [save, state]);

  const [picked, setPicked] = useState<ReadonlyMap<string, CatalogItem>>(
    () => new Map(initialItems.map((item) => [item.id, item])),
  );
  const { items: fresh, loading } = useCatalogItems(
    lines.map((line) => line.id),
    warehouseId || null,
    Number(online),
  );
  const catalog = useMemo(() => new Map([...fresh, ...picked]), [fresh, picked]);
  const copy = COPY[type];
  const targets = warehouses.filter((warehouse) => warehouse.id !== warehouseId);

  const operation = useAction<typeof POST>("POST", "/api/stock/operations", {
    idempotent: true,
    persist: `${DEVICE_PREFIX}operation:${tenantId}:${userId}`,
    refresh: false,
    success: (result) => `${copy.success}: ${formatCount(result.lines, POSITIONS_FORMS)}`,
    onSuccess: () => {
      draft.close();
      router.push(backHref);
      router.refresh();
    },
    onProblem: (error) => {
      setErrors(error.fields);
      return false;
    },
  });

  const update = (id: string, part: Partial<Line>): void =>
    setLines((all) => all.map((line) => (line.id === id ? { ...line, ...part } : line)));
  const add = (item: CatalogItem): void => {
    setErrors({});
    setPicked((known) => new Map(known).set(item.id, item));
    setLines((all) => {
      const existing = all.find((line) => line.id === item.id);
      if (!existing) return [...all, { id: item.id, quantity: type === "ADJUSTMENT" ? "" : "1", unitCost: "" }];
      // Повторне сканування того самого товару додає ще одну одиницю.
      return all.map((line) =>
        line === existing && type !== "ADJUSTMENT"
          ? {
              ...line,
              quantity: dec(line.quantity || 0)
                .plus(1)
                .toFixed(),
            }
          : line,
      );
    });
  };

  const submit = (): void => {
    const parsed = stockOperationSchema.safeParse({
      type,
      warehouseId,
      toWarehouseId: targetId,
      reason,
      items: lines.map((line) =>
        type === "ADJUSTMENT"
          ? { variantId: line.id, actualQuantity: line.quantity }
          : { variantId: line.id, quantity: line.quantity, ...(type === "RECEIPT" ? { unitCost: line.unitCost } : {}) },
      ),
    });
    if (parsed.success) {
      setErrors({});
      void operation.run(parsed.data);
      return;
    }
    const problems: Record<string, string> = {};
    for (const issue of parsed.error.issues) problems[issue.path.join(".")] ??= issue.message;
    setErrors(problems);
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
  };

  const types = [
    ...(can("stock.adjust")
      ? [
          { value: "RECEIPT" as const, label: "Надходження", icon: <ArrowDownToLine /> },
          { value: "WRITE_OFF" as const, label: "Списання", icon: <ArrowUpFromLine /> },
          { value: "ADJUSTMENT" as const, label: "Виправити", icon: <SlidersHorizontal /> },
        ]
      : []),
    ...(can("stock.transfer") ? [{ value: "TRANSFER" as const, label: "Перемістити", icon: <ArrowLeftRight /> }] : []),
  ];

  return (
    <GuardedForm onSubmit={submit}>
      <Stack className="lg:max-w-3xl">
        {types.length > 1 && (
          <Segmented
            label="Тип операції"
            value={type}
            options={types}
            onValueChange={(next) => {
              change({ type: next });
              setErrors({});
            }}
            className={cn(types.length > 3 && "max-sm:grid max-sm:grid-cols-2")}
          />
        )}
        {!operation.unconfirmed && <DraftNotice draft={draft} />}
        <Unconfirmed action={operation} what="операцію" />
        <Section>
          <div className="grid gap-4 sm:grid-cols-2">
            <p className="text-sm text-muted-foreground sm:col-span-2">{copy.hint}</p>
            {type === "TRANSFER" && warehouses.length < 2 ? (
              <Notice className="sm:col-span-2" title="Потрібен другий склад">
                Для переміщення має бути щонайменше два склади.{" "}
                {can("settings.manage") && (
                  <Link href="/settings/warehouses" className="font-medium underline underline-offset-4">
                    Додати склад
                  </Link>
                )}
              </Notice>
            ) : (
              <>
                {(warehouses.length > 1 || type === "TRANSFER") && (
                  <Field label={type === "TRANSFER" ? "Звідки" : "Склад"} error={errors.warehouseId}>
                    {(control) => (
                      <Select
                        {...control}
                        value={warehouseId}
                        onChange={(event) =>
                          change({
                            warehouseId: event.target.value,
                            ...(event.target.value === targetId && { targetId: "" }),
                          })
                        }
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
                {type === "TRANSFER" && (
                  <Field label="Куди" error={errors.toWarehouseId}>
                    {(control) => (
                      <Select
                        {...control}
                        value={targetId}
                        onChange={(event) => change({ targetId: event.target.value })}
                      >
                        <option value="">Оберіть склад</option>
                        {targets.map((warehouse) => (
                          <option key={warehouse.id} value={warehouse.id}>
                            {warehouse.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                )}
              </>
            )}
            <Field label={copy.reason} optional={type === "TRANSFER"} error={errors.reason} className="sm:col-span-2">
              {(control) => (
                <>
                  <Input
                    {...control}
                    value={reason}
                    maxLength={300}
                    onChange={(event) => change({ reason: event.target.value })}
                  />
                  {copy.suggestions.length > 0 && (
                    <span className="flex flex-wrap gap-2 pt-1">
                      {copy.suggestions.map((suggestion) => (
                        <Button
                          key={suggestion}
                          variant={reason === suggestion ? "default" : "outline"}
                          size="sm"
                          onClick={() => change({ reason: suggestion })}
                        >
                          {suggestion}
                        </Button>
                      ))}
                    </span>
                  )}
                </>
              )}
            </Field>
          </div>
        </Section>

        <Section title="Товари">
          <ProductPicker
            onSelect={add}
            warehouseId={warehouseId || null}
            price="none"
            selected={new Set(lines.map((line) => line.id))}
            invalid={Boolean(errors.items)}
          />
          {errors.items && (
            <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">
              {errors.items}
            </p>
          )}
          {lines.length === 0 ? (
            <EmptyState
              icon={PackageSearch}
              title="Товарів ще не вибрано"
              description="Знайдіть товар за назвою або відскануйте штрихкод."
              className="pt-8 pb-4"
            />
          ) : (
            <ul className="-mx-4 mt-3 -mb-4 divide-y border-t">
              {lines.map((line, index) => {
                const item = catalog.get(line.id);
                const remove = (): void => setLines((all) => all.filter((other) => other.id !== line.id));
                if (!item) return <MissingLine key={line.id} loading={loading} onRemove={remove} />;
                const stock = fresh.get(line.id)?.quantity;
                const info = UNIT_INFO[item.unit];
                const field = type === "ADJUSTMENT" ? "actualQuantity" : "quantity";
                const difference =
                  type === "ADJUSTMENT" && stock !== undefined && line.quantity !== ""
                    ? dec(line.quantity).minus(stock)
                    : null;
                return (
                  <LineCard
                    key={line.id}
                    item={item}
                    onRemove={remove}
                    error={errors[`items.${index}.${field}`] ?? errors[`items.${index}.variantId`]}
                    note={
                      stock === undefined ? (
                        "Уточнюю залишок"
                      ) : (
                        <>
                          За обліком {formatQuantity(stock, item.unit)}
                          {difference && !difference.isZero() && (
                            <b className="ml-1.5 font-semibold text-foreground">
                              різниця {formatQuantity(difference, item.unit, { sign: true })}
                            </b>
                          )}
                        </>
                      )
                    }
                  >
                    <Field label={type === "ADJUSTMENT" ? `Насправді, ${info.short}` : `Кількість, ${info.short}`}>
                      {() => (
                        <QuantityStepper
                          value={line.quantity}
                          onChange={(quantity) => update(line.id, { quantity })}
                          label={`Кількість: ${item.product_name}`}
                          fractional={info.fractional}
                          invalid={Boolean(errors[`items.${index}.${field}`])}
                        />
                      )}
                    </Field>
                    {type === "RECEIPT" && can("costs.view") && (
                      <Field label="Собівартість одиниці, ₴" error={errors[`items.${index}.unitCost`]} className="w-44">
                        {(control) => (
                          <NumberInput
                            {...control}
                            value={line.unitCost}
                            placeholder="Поточна"
                            onChange={(event) => update(line.id, { unitCost: event.target.value })}
                          />
                        )}
                      </Field>
                    )}
                  </LineCard>
                );
              })}
            </ul>
          )}
        </Section>
      </Stack>
      <SubmitBar className="lg:max-w-3xl">
        <Button
          variant="secondary"
          disabled={operation.pending}
          onClick={() => {
            draft.close();
            router.back();
          }}
        >
          Скасувати
        </Button>
        <Button
          type="submit"
          pending={operation.pending}
          disabled={operation.unconfirmed || lines.length === 0}
          variant={type === "WRITE_OFF" ? "destructive" : "default"}
        >
          {copy.submit}
        </Button>
      </SubmitBar>
    </GuardedForm>
  );
}
