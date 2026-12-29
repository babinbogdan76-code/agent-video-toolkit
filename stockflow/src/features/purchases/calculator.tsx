"use client";

import { Bookmark, Calculator as CalculatorIcon, MoreHorizontal, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { useWatch } from "react-hook-form";
import type { POST } from "@/app/api/calculations/route";
import type { DELETE, PUT } from "@/app/api/calculations/[id]/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { EmptyState } from "@/components/feedback/empty-state";
import { Figure } from "@/components/figure";
import { NumberField, SelectField, TextField } from "@/components/form/fields";
import { FormDialog } from "@/components/form/form-dialog";
import { PriceField } from "@/components/form/price-field";
import { Columns, Fact, Facts, Section, Stack } from "@/components/layout/page";
import { Split } from "@/components/layout/split";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { type RateTable } from "@/lib/domain/currency";
import { DomainError } from "@/lib/domain/error";
import { type ImportCalculatorResult, calculateImport } from "@/lib/domain/import-calculator";
import { formatDate, formatMoney, formatNumber, formatPercent, inputNumber } from "@/lib/format";
import { withSelected } from "@/lib/options";
import { calculationSchema } from "@/lib/schemas/purchases";
import { cn } from "@/lib/utils";
import type { CalculationItem } from "@/server/services/calculations";

const inputSchema = calculationSchema.shape.input;
type Input = CalculationItem["input"];

interface CalculatorProps {
  saved: CalculationItem[];
  suppliers: { id: string; name: string }[];
  rates: RateTable;
  timezone: string;
}

/** Збережений розрахунок зберігає числа з крапкою, у полях вони мають бути з комою. */
const toFields = ({ rates, salePrice, ...input }: Input): Input => ({
  ...input,
  unitPrice: inputNumber(input.unitPrice),
  quantity: inputNumber(input.quantity),
  unitWeight: inputNumber(input.unitWeight),
  deliveryPerKg: inputNumber(input.deliveryPerKg),
  packagingPerUnit: inputNumber(input.packagingPerUnit),
  commissionPercent: inputNumber(input.commissionPercent),
  commissionFixed: inputNumber(input.commissionFixed),
  rates: { USD: inputNumber(rates.USD), EUR: inputNumber(rates.EUR) || null, CNY: inputNumber(rates.CNY) },
  salePrice: inputNumber(salePrice),
});

/** Калькулятор імпорту рахує на екрані без запитів до сервера. Зберігаються лише вхідні дані та підсумок. */
export function Calculator({ saved, suppliers, rates, timezone }: CalculatorProps) {
  const { can } = useSession();
  const blank: Input = {
    unitPrice: "",
    priceCurrency: "CNY",
    quantity: "1",
    unitWeight: "",
    deliveryPerKg: "",
    deliveryCurrency: "USD",
    packagingPerUnit: "0",
    packagingCurrency: "UAH",
    commissionPercent: "0",
    commissionFixed: "0",
    commissionCurrency: "UAH",
    rates: { USD: inputNumber(rates.USD), EUR: inputNumber(rates.EUR) || null, CNY: inputNumber(rates.CNY) },
    salePrice: "",
  };
  const form = useSchemaForm(inputSchema, blank);
  const [current, setCurrent] = useState<CalculationItem | null>(null);
  const [saving, setSaving] = useState<Input | null>(null);
  const [removing, setRemoving] = useState<CalculationItem | null>(null);
  const values = useWatch({ control: form.control });
  const parsed = inputSchema.safeParse(values);
  let result: ImportCalculatorResult | null = null;
  let problem: string | null = null;
  if (parsed.success) {
    try {
      result = calculateImport({ ...parsed.data, rates: { UAH: 1, ...parsed.data.rates } });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      problem = error.message;
    }
  }
  const usesEuro = [
    values.priceCurrency,
    values.deliveryCurrency,
    values.packagingCurrency,
    values.commissionCurrency,
  ].includes("EUR");
  const open = (item: CalculationItem): void => {
    setCurrent(item);
    form.reset(toFields(item.input));
    window.scrollTo({ top: 0 });
  };

  return (
    <Columns>
      <Stack className="max-xl:contents">
        <Section
          title={current ? current.title : "Новий розрахунок"}
          actions={
            current && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCurrent(null);
                  form.reset(blank);
                }}
              >
                Почати новий
              </Button>
            )
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <PriceField form={form} name="unitPrice" currencyName="priceCurrency" label="Ціна одиниці" />
            <NumberField form={form} name="quantity" label="Кількість" />
            <NumberField form={form} name="unitWeight" label="Вага одиниці" suffix="кг" />
            <PriceField form={form} name="deliveryPerKg" currencyName="deliveryCurrency" label="Доставка за кілограм" />
            <PriceField
              form={form}
              name="packagingPerUnit"
              currencyName="packagingCurrency"
              label="Пакування одиниці"
            />
            <NumberField
              form={form}
              name="commissionPercent"
              label="Комісія посередника"
              suffix="%"
              hint="Від вартості товару."
            />
            <PriceField
              form={form}
              name="commissionFixed"
              currencyName="commissionCurrency"
              label="Фіксована комісія"
              hint="За все замовлення: банк, викуп, оформлення."
            />
            <NumberField
              form={form}
              name="salePrice"
              label="Ціна продажу"
              suffix="₴"
              optional
              hint="Покаже прибуток і націнку."
            />
          </div>
          <fieldset className="mt-5 border-t pt-4">
            <legend className="float-left mb-3 w-full text-sm font-semibold">Курси до гривні</legend>
            <div className="clear-both grid grid-cols-2 gap-4 sm:grid-cols-3">
              <NumberField form={form} name="rates.CNY" label="1 юань" suffix="₴" />
              <NumberField form={form} name="rates.USD" label="1 долар" suffix="₴" />
              {usesEuro && <NumberField form={form} name="rates.EUR" label="1 євро" suffix="₴" />}
            </div>
            {result?.cnyToUsd && (
              <p className="mt-2 text-xs text-muted-foreground">
                За цими курсами 1 ¥ коштує {formatNumber(result.cnyToUsd, { max: 4 })} $.
              </p>
            )}
          </fieldset>
        </Section>

        <Section title="Збережені розрахунки" flush className="max-xl:order-2">
          {saved.length === 0 ? (
            <EmptyState
              icon={Bookmark}
              title="Збережених розрахунків немає"
              description="Збережіть розрахунок, щоб повернутися до нього або порівняти постачальників."
              className="py-8"
            />
          ) : (
            <ul className="divide-y">
              {saved.map((item) => (
                <li key={item.id} className={cn("flex items-center", current?.id === item.id && "bg-accent/60")}>
                  <button
                    type="button"
                    onClick={() => open(item)}
                    className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left hover:bg-accent/60 focus-visible:-outline-offset-2"
                  >
                    <Split
                      as="span"
                      className="items-center"
                      end={
                        <>
                          <span className="block text-sm font-semibold tabular-nums">
                            {formatMoney(item.result.unitCost)}
                          </span>
                          <span className="block text-xs text-muted-foreground">за одиницю</span>
                        </>
                      }
                    >
                      <span className="line-clamp-2 text-sm font-medium break-words">{item.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[item.supplier?.name, formatDate(item.updatedAt, timezone)].filter(Boolean).join(", ")}
                      </span>
                    </Split>
                  </button>
                  {can("purchases.manage") && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Дії: ${item.title}`}
                          className="mr-1 text-muted-foreground"
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => open(item)}>
                          <CalculatorIcon /> Відкрити
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(item)}>
                          <Trash2 /> Видалити
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </Stack>

      <Stack className="max-xl:order-1 xl:sticky xl:top-5">
        <Section title="Собівартість">
          <p className="@container">
            <span className="block text-xs text-muted-foreground">Повна собівартість одиниці</span>
            <Figure className="fit-3xl">{result ? formatMoney(result.unitCost) : "–"}</Figure>
            {result?.unitCostUsd && (
              <span className="ml-2 text-sm text-muted-foreground tabular-nums">
                {formatMoney(result.unitCostUsd, "USD")}
              </span>
            )}
          </p>
          {problem && <p className="mt-2 text-xs font-medium text-warning">{problem}</p>}
          {!result && !problem && (
            <p className="mt-2 text-xs text-muted-foreground">Заповніть ціну, вагу, доставку та курси.</p>
          )}
          {result && (
            <>
              <Facts className="mt-4 border-t pt-4">
                <Fact label="Товар">{formatMoney(result.goods)}</Fact>
                <Fact label="Доставка" hint={`${formatNumber(result.totalWeight, { max: 3 })} кг разом`}>
                  {formatMoney(result.delivery)}
                </Fact>
                <Fact label="Пакування">{formatMoney(result.packaging)}</Fact>
                <Fact label="Комісії">{formatMoney(result.commission)}</Fact>
                <Fact label="Усе замовлення" strong className="border-t pt-2.5">
                  {formatMoney(result.total)}
                  {result.totalUsd && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {formatMoney(result.totalUsd, "USD")}
                    </span>
                  )}
                </Fact>
              </Facts>
              {result.profitPerUnit && (
                <Facts className="mt-4 border-t pt-4">
                  <Fact label="Прибуток з одиниці" strong>
                    <span className={cn(result.profitPerUnit.isNegative() && "text-destructive")}>
                      {formatMoney(result.profitPerUnit)}
                    </span>
                  </Fact>
                  <Fact label="Націнка">{formatPercent(result.markup)}</Fact>
                  <Fact label="Маржинальність">{formatPercent(result.margin)}</Fact>
                </Facts>
              )}
            </>
          )}
          {can("purchases.manage") && (
            <Button
              className="mt-5 w-full"
              disabled={!result}
              onClick={() =>
                void form.handleSubmit((input) => setSaving({ ...input, salePrice: input.salePrice ?? null }))()
              }
            >
              <Save /> {current ? "Зберегти зміни" : "Зберегти розрахунок"}
            </Button>
          )}
        </Section>
      </Stack>

      {saving && (
        <SaveDialog
          input={saving}
          current={current}
          suppliers={suppliers}
          onClose={() => setSaving(null)}
          onSaved={() => {
            setSaving(null);
            setCurrent(null);
            form.reset(blank);
          }}
        />
      )}
      {removing && (
        <ConfirmAction<typeof DELETE>
          open
          onOpenChange={(next) => !next && setRemoving(null)}
          method="DELETE"
          url={`/api/calculations/${removing.id}`}
          title="Видалити розрахунок?"
          description={removing.title}
          confirmLabel="Видалити"
          destructive
          success="Розрахунок видалено"
          onSuccess={() => {
            if (current?.id === removing.id) setCurrent(null);
            setRemoving(null);
          }}
        />
      )}
    </Columns>
  );
}

function SaveDialog({
  input,
  current,
  suppliers,
  onClose,
  onSaved,
}: {
  input: Input;
  current: CalculationItem | null;
  suppliers: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const form = useSchemaForm(calculationSchema, {
    title: current?.title ?? "",
    supplierId: current?.supplierId ?? "",
    input,
  });
  const create = useAction<typeof POST>("POST", "/api/calculations", {
    success: "Розрахунок збережено",
    onSuccess: onSaved,
    onProblem: (error) => applyFieldErrors(form, error),
  });
  const update = useAction<typeof PUT>("PUT", `/api/calculations/${current?.id}`, {
    success: "Розрахунок оновлено",
    onSuccess: onSaved,
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={current ? "Зберегти зміни" : "Зберегти розрахунок"}
      form={form}
      action={current ? update : create}
      submitLabel="Зберегти"
      onSubmit={(values) => void (current ? update.run(values) : create.run(values))}
    >
      <TextField
        form={form}
        name="title"
        label="Назва"
        placeholder="Наприклад, чохли iPhone 16, авіа"
        autoFocus
        autoComplete="off"
      />
      <SelectField form={form} name="supplierId" label="Постачальник" optional>
        <option value="">Не вказано</option>
        {withSelected(suppliers, current?.supplier).map((supplier) => (
          <option key={supplier.id} value={supplier.id}>
            {supplier.name}
          </option>
        ))}
      </SelectField>
    </FormDialog>
  );
}
