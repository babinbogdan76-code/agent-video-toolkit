"use client";

import { PackageSearch, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useFieldArray, useWatch } from "react-hook-form";
import type { POST } from "@/app/api/purchases/route";
import type { PUT } from "@/app/api/purchases/[id]/route";
import { LineCard } from "@/components/catalog/line-card";
import { MissingLine } from "@/components/catalog/missing-line";
import { ProductPicker } from "@/components/catalog/product-picker";
import { DraftNotice } from "@/components/feedback/draft-notice";
import { EmptyState } from "@/components/feedback/empty-state";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { DateField } from "@/components/form/date-field";
import { NumberField, SelectField, TextareaField } from "@/components/form/fields";
import { GuardedForm } from "@/components/form/guarded-form";
import { SubmitBar } from "@/components/form/submit-bar";
import { Columns, Fact, Facts, Section, Stack } from "@/components/layout/page";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { SupplierDialog } from "@/features/suppliers/supplier-dialog";
import { type ActionOptions, useAction } from "@/hooks/use-action";
import { useCatalogItems } from "@/hooks/use-catalog-items";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { useFormDraft } from "@/hooks/use-draft";
import { useOnline } from "@/hooks/use-online";
import { type SchemaForm, applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { dec } from "@/lib/decimal";
import { DEVICE_PREFIX } from "@/lib/device";
import { CURRENCIES, type Currency, type RateTable, convert } from "@/lib/domain/currency";
import { DomainError } from "@/lib/domain/error";
import { type PurchaseTotals, calculatePurchase } from "@/lib/domain/purchase";
import { CURRENCY_SYMBOL, formatMoney, inputNumber } from "@/lib/format";
import { ALLOCATION_LABELS, PURCHASE_COST_LABELS, currencyTitle } from "@/lib/labels";
import { typedNumber } from "@/lib/schemas/common";
import { type PurchaseFormValues, allocationMethods, purchaseCostTypes, purchaseSchema } from "@/lib/schemas/purchases";
import { UNIT_INFO } from "@/lib/units";
import { cn } from "@/lib/utils";

interface PurchaseFormProps {
  purchase?: { id: string; number: string; status: "DRAFT" | "ORDERED" };
  /** З чого почали нову закупівлю: постачальник, товар або попередня закупівля. Для кожного початку своя чернетка. */
  source?: string;
  initial: PurchaseFormValues;
  /** Товари, які вже є у формі. */
  items: CatalogItem[];
  suppliers: { id: string; name: string; currency: Currency }[];
  warehouses: { id: string; name: string }[];
  rates: RateTable;
}

const NEW = "__new__";
const rateText = (rates: RateTable, currency: Currency): string =>
  currency === "UAH" ? "1" : inputNumber(rates[currency]);

/** Підсумок рахує та сама функція, що й сервер. Поки в рядках є незаповнені числа, вони вважаються нулями. */
function preview(
  values: PurchaseFormValues,
  items: ReadonlyMap<string, CatalogItem>,
): { totals: PurchaseTotals | null; problem: string | null } {
  const rate = values.currency === "UAH" ? dec(1) : typedNumber(values.exchangeRate);
  if (!rate || rate.isZero()) return { totals: null, problem: "Вкажіть курс, щоб побачити собівартість у гривні." };
  const lines = values.items.map((line) => ({
    quantity: typedNumber(line.quantity) ?? dec(0),
    unitPrice: typedNumber(line.unitPrice) ?? dec(0),
    weightKg: items.get(line.variantId)?.weight_kg,
  }));
  if (lines.length === 0 || lines.some((line) => line.quantity.isZero())) return { totals: null, problem: null };
  try {
    const costs = (values.costs ?? []).map((cost) => ({
      amount: typedNumber(cost.amount) ?? dec(0),
      exchangeRate: cost.currency === "UAH" ? 1 : (typedNumber(cost.exchangeRate) ?? dec(0)),
    }));
    return {
      totals: calculatePurchase(lines, costs, {
        exchangeRate: rate,
        allocation: values.allocationMethod ?? "BY_VALUE",
      }),
      problem: null,
    };
  } catch (error) {
    if (error instanceof DomainError) return { totals: null, problem: error.message };
    throw error;
  }
}

export function PurchaseForm({
  purchase,
  source = "new",
  initial,
  items: initialItems,
  suppliers,
  warehouses,
  rates,
}: PurchaseFormProps) {
  const router = useRouter();
  const online = useOnline();
  const { can, tenantId, userId } = useSession();
  const form = useSchemaForm(purchaseSchema, initial);
  const draft = useFormDraft(form, `purchase:${purchase?.id ?? source}`, initial, Boolean(purchase));
  const lines = useFieldArray({ control: form.control, name: "items", keyName: "key" });
  const costs = useFieldArray({ control: form.control, name: "costs", keyName: "key" });
  const [picked, setPicked] = useState<ReadonlyMap<string, CatalogItem>>(
    () => new Map(initialItems.map((item) => [item.id, item])),
  );
  const [extraSuppliers, setExtraSuppliers] = useState<typeof suppliers>([]);
  const [addingSupplier, setAddingSupplier] = useState(false);
  const values = useWatch({ control: form.control }) as PurchaseFormValues;
  // Чернетка пам'ятає лише, які товари вибрано. Їхні назви та ціни приходять із сервера.
  const missing = values.items.map((line) => line.variantId).filter((id) => !picked.has(id));
  const { items: found, loading } = useCatalogItems(missing, null, Number(online));
  const catalog = useMemo(() => new Map([...found, ...picked]), [found, picked]);
  const { totals, problem } = preview(values, catalog);
  const currency = values.currency;
  const allSuppliers = [
    ...suppliers,
    ...extraSuppliers.filter((item) => !suppliers.some((known) => known.id === item.id)),
  ];

  const shared = {
    onSuccess: draft.close,
    onProblem: (error) => applyFieldErrors(form, error),
    leave: ({ id }) => router.replace(`/purchases/${id}`),
  } satisfies ActionOptions<typeof POST>;
  const create = useAction<typeof POST>("POST", "/api/purchases", {
    ...shared,
    idempotent: true,
    persist: `${DEVICE_PREFIX}purchase:${tenantId}:${userId}`,
    success: (result) => `Закупівлю ${result.number} збережено`,
  });
  const update = useAction<typeof PUT>("PUT", `/api/purchases/${purchase?.id}`, {
    ...shared,
    success: "Зміни збережено",
  });
  const action = purchase ? update : create;
  const submit = (place: boolean) =>
    form.handleSubmit((output) => void (purchase ? update : create).run({ ...output, place }));

  /** Ціна з картки товару, перерахована у валюту закупівлі. */
  const suggestedPrice = (item: CatalogItem, target: Currency): string => {
    if (!item.purchase_price || dec(item.purchase_price).isZero()) return "";
    try {
      return inputNumber(
        convert(item.purchase_price, item.purchase_currency, target, rates).toDecimalPlaces(
          item.purchase_currency === target ? 4 : 2,
        ),
      );
    } catch {
      return "";
    }
  };
  const setCurrency = (next: Currency): void => {
    form.setValue("currency", next, { shouldDirty: true });
    form.setValue("exchangeRate", rateText(rates, next), {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    // Ціни, які людина не змінювала, перераховуються разом із валютою.
    form.getValues("items").forEach((line, index) => {
      const item = catalog.get(line.variantId);
      if (item && (line.unitPrice === "" || line.unitPrice === suggestedPrice(item, currency)))
        form.setValue(`items.${index}.unitPrice`, suggestedPrice(item, next), { shouldDirty: true });
    });
  };
  const setSupplier = (id: string, known = allSuppliers): void => {
    form.setValue("supplierId", id, { shouldDirty: true, shouldValidate: true });
    const supplier = known.find((candidate) => candidate.id === id);
    if (supplier && supplier.currency !== currency && !form.getFieldState("currency").isDirty)
      setCurrency(supplier.currency);
  };
  const add = (item: CatalogItem): void => {
    setPicked((known) => new Map(known).set(item.id, item));
    const index = form.getValues("items").findIndex((line) => line.variantId === item.id);
    if (index < 0) {
      lines.append(
        { variantId: item.id, quantity: "1", unitPrice: suggestedPrice(item, currency) },
        { shouldFocus: false },
      );
    } else {
      const quantity = typedNumber(form.getValues(`items.${index}.quantity`)) ?? dec(0);
      form.setValue(`items.${index}.quantity`, inputNumber(quantity.plus(1)), { shouldDirty: true });
    }
    form.clearErrors("items");
  };

  return (
    <GuardedForm onSubmit={() => void submit(true)()}>
      <Columns>
        <Stack>
          {!action.unconfirmed && <DraftNotice draft={draft}>Перевірте дату та курс.</DraftNotice>}
          <Unconfirmed action={action} what="закупівлю" />
          <Section title="Постачальник і умови">
            <div className="field-columns grid gap-4 sm:grid-cols-2">
              <SelectField
                form={form}
                name="supplierId"
                label="Постачальник"
                className="sm:col-span-2"
                onChange={(event) => {
                  if (event.target.value === NEW) {
                    event.target.value = form.getValues("supplierId");
                    setAddingSupplier(true);
                  } else {
                    setSupplier(event.target.value);
                  }
                }}
              >
                <option value="">Оберіть постачальника</option>
                {allSuppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
                {can("suppliers.manage") && <option value={NEW}>Додати постачальника…</option>}
              </SelectField>
              <SelectField
                form={form}
                name="currency"
                label="Валюта закупівлі"
                onChange={(event) => setCurrency(event.target.value as Currency)}
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {currencyTitle(code)}
                  </option>
                ))}
              </SelectField>
              {currency !== "UAH" && (
                <NumberField
                  form={form}
                  name="exchangeRate"
                  label={`Курс, грн за 1 ${currency}`}
                  hint="Зафіксується в цій закупівлі."
                />
              )}
              <DateField form={form} name="orderDate" label="Дата замовлення" />
              <DateField form={form} name="expectedDate" label="Очікувана доставка" optional />
              {warehouses.length > 1 && (
                <SelectField form={form} name="warehouseId" label="Куди доставити">
                  {warehouses.map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>
                      {warehouse.name}
                    </option>
                  ))}
                </SelectField>
              )}
            </div>
          </Section>

          <Section title="Товари">
            <ProductPicker
              onSelect={add}
              price="purchase"
              selected={new Set(values.items.map((line) => line.variantId))}
              invalid={Boolean(form.formState.errors.items)}
            />
            <ItemsError form={form} />
            {lines.fields.length === 0 ? (
              <EmptyState
                icon={PackageSearch}
                title="Товарів ще немає"
                description="Знайдіть товар або відскануйте штрихкод. Повторне сканування додає ще одну одиницю."
                className="pt-8 pb-4"
              />
            ) : (
              <ul className="-mx-4 mt-3 -mb-4 divide-y border-t">
                {lines.fields.map((field, index) => {
                  const item = catalog.get(field.variantId);
                  if (!item)
                    return <MissingLine key={field.key} loading={loading} onRemove={() => lines.remove(index)} />;
                  const line = totals?.lines[index];
                  return (
                    <LineCard key={field.key} item={item} onRemove={() => lines.remove(index)}>
                      <NumberField
                        form={form}
                        name={`items.${index}.quantity`}
                        label="Кількість"
                        suffix={UNIT_INFO[item.unit].short}
                        className="max-w-[8.5rem] min-w-[6.5rem] flex-1"
                      />
                      <NumberField
                        form={form}
                        name={`items.${index}.unitPrice`}
                        label="Ціна одиниці"
                        suffix={CURRENCY_SYMBOL[currency]}
                        className="max-w-44 min-w-32 flex-[1.4]"
                      />
                      {line && (
                        <p className="min-w-32 flex-1 pb-2 text-right text-xs text-muted-foreground lg:pb-1.5">
                          <span className="block text-sm font-semibold text-foreground tabular-nums">
                            {formatMoney(line.lineTotal, currency)}
                          </span>
                          собівартість одиниці{" "}
                          <span className="whitespace-nowrap tabular-nums">{formatMoney(line.landedUnitCost)}</span>
                        </p>
                      )}
                    </LineCard>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section
            title="Додаткові витрати"
            description="Доставка, пакування та комісії входять у собівартість товару."
            actions={
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  costs.append(
                    { type: "SHIPPING", amount: "", currency: "UAH", exchangeRate: "1", comment: "" },
                    { focusName: `costs.${costs.fields.length}.amount` },
                  )
                }
              >
                <Plus /> Додати
              </Button>
            }
          >
            {costs.fields.length === 0 ? (
              <p className="text-sm text-muted-foreground">Додаткових витрат немає.</p>
            ) : (
              <>
                <ul className="-mx-4 -mt-4 divide-y">
                  {costs.fields.map((field, index) => {
                    const code = values.costs?.[index]?.currency ?? "UAH";
                    return (
                      <li
                        key={field.key}
                        className="grid grid-cols-[minmax(0,1fr)_6rem] items-end gap-3 px-4 py-3.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_6rem_minmax(0,1fr)_auto]"
                      >
                        <SelectField form={form} name={`costs.${index}.type`} label="Вид" className="max-sm:col-span-2">
                          {purchaseCostTypes.map((type) => (
                            <option key={type} value={type}>
                              {PURCHASE_COST_LABELS[type]}
                            </option>
                          ))}
                        </SelectField>
                        <NumberField
                          form={form}
                          name={`costs.${index}.amount`}
                          label="Сума"
                          suffix={CURRENCY_SYMBOL[code]}
                        />
                        <SelectField
                          form={form}
                          name={`costs.${index}.currency`}
                          label="Валюта"
                          onChange={(event) => {
                            const next = event.target.value as Currency;
                            form.setValue(`costs.${index}.currency`, next, { shouldDirty: true });
                            form.setValue(
                              `costs.${index}.exchangeRate`,
                              next === currency ? form.getValues("exchangeRate") : rateText(rates, next),
                              { shouldDirty: true },
                            );
                          }}
                        >
                          {CURRENCIES.map((option) => (
                            <option key={option} value={option}>
                              {option}
                            </option>
                          ))}
                        </SelectField>
                        {code !== "UAH" ? (
                          <NumberField form={form} name={`costs.${index}.exchangeRate`} label="Курс" />
                        ) : (
                          <span className="max-sm:hidden" />
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => costs.remove(index)}
                          aria-label="Прибрати витрату"
                          className={cn(
                            "justify-self-end text-muted-foreground max-sm:col-start-2",
                            code === "UAH" && "max-sm:-my-2",
                          )}
                        >
                          <Trash2 />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
                <SelectField
                  form={form}
                  name="allocationMethod"
                  label="Як розподілити між товарами"
                  hint="За вартістю: дорожчий товар бере більшу частку. За вагою: потрібна вага одиниці в картці товару."
                  className="border-t pt-4 sm:max-w-md sm:border-0 sm:pt-1"
                >
                  {allocationMethods.map((method) => (
                    <option key={method} value={method}>
                      {ALLOCATION_LABELS[method]}
                    </option>
                  ))}
                </SelectField>
              </>
            )}
          </Section>

          <Section title="Коментар">
            <TextareaField
              form={form}
              name="comment"
              label="Коментар до закупівлі"
              hideLabel
              rows={3}
              placeholder="Номер замовлення, домовленості, трек-номер"
            />
          </Section>
        </Stack>

        <Stack className="xl:sticky xl:top-5">
          <Section title="Разом">
            <Facts>
              <Fact label="Товари">{formatMoney(totals?.subtotal ?? 0, currency)}</Fact>
              {(values.costs?.length ?? 0) > 0 && (
                <Fact label="Додаткові витрати">{formatMoney(totals?.extraTotal ?? 0, currency)}</Fact>
              )}
              <Fact label="До сплати" strong className="border-t pt-2.5 text-lg">
                {formatMoney(totals?.total ?? 0, currency)}
              </Fact>
              {currency !== "UAH" && <Fact label="У гривні за курсом">{formatMoney(totals?.totalBase ?? 0)}</Fact>}
            </Facts>
            {problem && <p className="mt-3 text-xs font-medium text-warning">{problem}</p>}
            <p className="mt-3 text-xs text-muted-foreground">
              Залишки на складі зміняться, лише коли ви отримаєте товар.
            </p>
          </Section>
        </Stack>
      </Columns>

      <SubmitBar>
        {purchase?.status !== "ORDERED" && (
          <Button
            variant="secondary"
            pending={action.pending}
            disabled={action.unconfirmed}
            onClick={() => void submit(false)()}
          >
            <span className="max-sm:hidden">Зберегти чернетку</span>
            <span className="sm:hidden">У чернетки</span>
          </Button>
        )}
        <Button type="submit" pending={action.pending} disabled={action.unconfirmed}>
          {purchase?.status === "ORDERED" ? "Зберегти зміни" : "Замовити"}
        </Button>
      </SubmitBar>

      {addingSupplier && (
        <SupplierDialog
          onClose={() => setAddingSupplier(false)}
          onSaved={(supplier) => {
            setExtraSuppliers((known) => [...known, supplier]);
            // Новий пункт з'являється у списку після перемальовування, тож вибираємо його наступним кроком.
            requestAnimationFrame(() => setSupplier(supplier.id, [...allSuppliers, supplier]));
          }}
        />
      )}
    </GuardedForm>
  );
}

function ItemsError({ form }: { form: SchemaForm<typeof purchaseSchema> }) {
  const error = form.formState.errors.items;
  const message = error?.message ?? error?.root?.message;
  return message ? (
    <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">
      {message}
    </p>
  ) : null;
}
