"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFieldArray, useWatch } from "react-hook-form";
import { toast } from "sonner";
import type { POST } from "@/app/api/products/route";
import type { PUT } from "@/app/api/products/[id]/route";
import { DraftNotice } from "@/components/feedback/draft-notice";
import { Notice } from "@/components/feedback/notice";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { BarcodeField } from "@/components/form/barcode-field";
import { NumberField, SelectField, TextField, TextareaField } from "@/components/form/fields";
import { GuardedForm } from "@/components/form/guarded-form";
import { PriceField } from "@/components/form/price-field";
import { SubmitBar } from "@/components/form/submit-bar";
import { Section, Stack } from "@/components/layout/page";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { CategoryDialog } from "@/features/products/category-dialog";
import { type VariantFormValues, emptyVariant } from "@/features/products/defaults";
import { PhotoPicker, uploadPhotos } from "@/features/products/photo-picker";
import { SupplierDialog } from "@/features/suppliers/supplier-dialog";
import { type ActionOptions, useAction } from "@/hooks/use-action";
import { useFormDraft } from "@/hooks/use-draft";
import { type SchemaForm, applyFieldErrors, useSchemaForm, useUnsavedGuard } from "@/hooks/use-schema-form";
import { dec } from "@/lib/decimal";
import { DEVICE_PREFIX } from "@/lib/device";
import { type Currency, type RateTable, convert } from "@/lib/domain/currency";
import { margin, markup } from "@/lib/domain/finance";
import { formatMoney, formatPercent } from "@/lib/format";
import { type ProductFormValues, productSchema } from "@/lib/schemas/catalog";
import { cleanNumber } from "@/lib/schemas/common";
import { UNITS, UNIT_INFO } from "@/lib/units";

interface ProductFormProps {
  product?: { id: string; values: ProductFormValues; hasMovements: boolean };
  categories: { id: string; name: string; parentId: string | null }[];
  suppliers: { id: string; name: string }[];
  rates: RateTable;
  photosEnabled: boolean;
  initial: ProductFormValues;
}

const NEW = "__new__";

/** Повна картка товару: опис, ціни, облік і варіанти. */
export function ProductForm({ product, categories, suppliers, rates, photosEnabled, initial }: ProductFormProps) {
  const router = useRouter();
  const { can, tenantId, userId } = useSession();
  const start = product?.values ?? initial;
  const form = useSchemaForm(productSchema, start);
  const draft = useFormDraft(form, `product:${product?.id ?? "new"}`, start, Boolean(product));
  const variants = useFieldArray({ control: form.control, name: "variants", keyName: "key" });
  const [photos, setPhotos] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [extraCategories, setExtraCategories] = useState<typeof categories>([]);
  const [extraSuppliers, setExtraSuppliers] = useState<typeof suppliers>([]);
  const [dialog, setDialog] = useState<"category" | "supplier" | null>(null);
  // Текст і ціни збереже чернетка, а вибрані фото пристрій не пам'ятає.
  useUnsavedGuard(photos.length > 0 && !form.formState.isSubmitSuccessful);

  const shared = {
    idempotent: !product,
    refresh: false,
    onProblem: (error) => applyFieldErrors(form, error),
  } satisfies ActionOptions<unknown>;
  const create = useAction<typeof POST>("POST", "/api/products", {
    ...shared,
    persist: `${DEVICE_PREFIX}product:${tenantId}:${userId}`,
    onSuccess: async (created) => {
      draft.close();
      if (photos.length > 0) {
        setUploading(true);
        const { failed } = await uploadPhotos(created.id, photos);
        if (failed.length > 0)
          toast.error("Товар додано, але частина фото не завантажилася", { description: failed.join("\n") });
      }
      toast.success("Товар додано");
      router.replace(`/products/${created.id}`);
      router.refresh();
    },
  });
  const update = useAction<typeof PUT>("PUT", `/api/products/${product?.id}`, {
    ...shared,
    success: "Зміни збережено",
    onSuccess: () => {
      draft.close();
      router.replace(`/products/${product!.id}`);
      router.refresh();
    },
  });
  const action = product ? update : create;
  const unit = useWatch({ control: form.control, name: "unit" }) ?? "PCS";
  const many = variants.fields.length > 1;
  const allCategories = [
    ...categories,
    ...extraCategories.filter((item) => !categories.some((known) => known.id === item.id)),
  ];
  const allSuppliers = [
    ...suppliers,
    ...extraSuppliers.filter((item) => !suppliers.some((known) => known.id === item.id)),
  ];

  /** Пункт «Створити…» відкриває діалог, а поле лишається з попереднім значенням. */
  const choose = (name: "categoryId" | "supplierId", select: HTMLSelectElement): void => {
    if (select.value === NEW) {
      select.value = form.getValues(name) ?? "";
      setDialog(name === "categoryId" ? "category" : "supplier");
    } else {
      form.setValue(name, select.value, { shouldDirty: true, shouldValidate: true });
    }
  };

  const addVariant = (): void => {
    const last = form.getValues("variants").at(-1);
    // Ціни та облік зазвичай однакові для всіх варіантів, тому копіюються з попереднього.
    const next: VariantFormValues = last
      ? {
          ...last,
          id: undefined,
          sku: "",
          barcode: "",
          color: "",
          size: "",
          model: "",
          configuration: "",
          openingQuantity: "",
        }
      : emptyVariant();
    variants.append(next, { focusName: `variants.${variants.fields.length}.color` });
  };

  return (
    <GuardedForm
      onSubmit={() => void form.handleSubmit((values) => void (product ? update.run(values) : create.run(values)))()}
    >
      <Stack className="lg:max-w-4xl">
        {!action.unconfirmed && (
          <DraftNotice draft={draft}>
            {!product && photosEnabled && "Якщо ви вибирали фото, додайте їх ще раз."}
          </DraftNotice>
        )}
        <Unconfirmed action={action} what="товар" />
        <Section title="Про товар">
          <div className="grid gap-4 md:grid-cols-2">
            <TextField
              form={form}
              name="name"
              label="Назва"
              className="md:col-span-2"
              autoComplete="off"
              autoFocus={!product}
            />
            <SelectField
              form={form}
              name="categoryId"
              label="Категорія"
              optional
              onChange={(event) => choose("categoryId", event.target)}
            >
              <option value="">Без категорії</option>
              {allCategories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
              <option value={NEW}>Створити категорію…</option>
            </SelectField>
            {can("suppliers.view") && (
              <SelectField
                form={form}
                name="supplierId"
                label="Постачальник"
                optional
                onChange={(event) => choose("supplierId", event.target)}
              >
                <option value="">Не вказано</option>
                {allSuppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
                {can("suppliers.manage") && <option value={NEW}>Додати постачальника…</option>}
              </SelectField>
            )}
            <SelectField
              form={form}
              name="unit"
              label="Одиниця виміру"
              disabled={product?.hasMovements}
              hint={product?.hasMovements ? "За товаром уже є операції, тому одиниця не змінюється." : undefined}
            >
              {UNITS.map((value) => (
                <option key={value} value={value}>
                  {UNIT_INFO[value].name} ({UNIT_INFO[value].short})
                </option>
              ))}
            </SelectField>
            <TextareaField form={form} name="description" label="Опис" optional className="md:col-span-2" />
          </div>
        </Section>

        {!product && photosEnabled && (
          <Section title="Фото">
            <PhotoPicker files={photos} onChange={setPhotos} disabled={action.pending || uploading} />
          </Section>
        )}

        {variants.fields.map((field, index) => (
          <VariantSection
            key={field.key}
            form={form}
            index={index}
            title={many ? `Варіант ${index + 1}` : "Ціна та облік"}
            many={many}
            unit={UNIT_INFO[unit].short}
            rates={rates}
            isNew={!field.id}
            onRemove={() => variants.remove(index)}
          />
        ))}

        <div>
          <Button
            variant="outline"
            onClick={addVariant}
            disabled={variants.fields.length >= 200}
            className="h-auto min-h-11 max-w-full shrink py-2 whitespace-normal lg:min-h-10"
          >
            <Plus /> {many ? "Додати варіант" : "Є кілька кольорів, розмірів або моделей"}
          </Button>
          {many && (
            <p className="mt-2 px-1 text-xs text-muted-foreground">
              Кожен варіант має власний артикул, ціну та залишок.
            </p>
          )}
        </div>

        <Section title="Примітки">
          <TextareaField
            form={form}
            name="notes"
            label="Примітки для себе"
            optional
            hint="Їх бачать лише працівники вашої організації."
          />
        </Section>
      </Stack>

      <SubmitBar className="lg:max-w-4xl">
        <Button
          variant="secondary"
          disabled={action.pending || uploading}
          onClick={() => {
            draft.close();
            router.back();
          }}
        >
          Скасувати
        </Button>
        <Button type="submit" pending={action.pending || uploading} disabled={action.unconfirmed}>
          {product ? "Зберегти" : "Додати товар"}
        </Button>
      </SubmitBar>

      {dialog === "category" && (
        <CategoryDialog
          parents={allCategories.filter((category) => !category.parentId)}
          onClose={() => setDialog(null)}
          onSaved={(category) => {
            const parent = allCategories.find((item) => item.id === category.parentId);
            setExtraCategories((items) => [
              ...items,
              { ...category, name: parent ? `${parent.name} / ${category.name}` : category.name },
            ]);
            setTimeout(() => form.setValue("categoryId", category.id, { shouldDirty: true }));
          }}
        />
      )}
      {dialog === "supplier" && (
        <SupplierDialog
          onClose={() => setDialog(null)}
          onSaved={(supplier) => {
            setExtraSuppliers((items) => [...items, supplier]);
            setTimeout(() => form.setValue("supplierId", supplier.id, { shouldDirty: true }));
          }}
        />
      )}
    </GuardedForm>
  );
}

interface VariantSectionProps {
  form: SchemaForm<typeof productSchema>;
  index: number;
  title: string;
  many: boolean;
  unit: string;
  rates: RateTable;
  isNew: boolean;
  onRemove: () => void;
}

function VariantSection({ form, index, title, many, unit, rates, isNew, onRemove }: VariantSectionProps) {
  const { can } = useSession();
  const field = <K extends keyof VariantFormValues>(name: K) => `variants.${index}.${name}` as const;
  return (
    <Section
      title={title}
      actions={
        many && (
          <Button variant="destructive-ghost" size="sm" onClick={onRemove}>
            <Trash2 /> Прибрати
          </Button>
        )
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        {many && (
          <>
            <TextField form={form} name={field("color")} label="Колір" optional autoComplete="off" />
            <TextField form={form} name={field("size")} label="Розмір" optional autoComplete="off" />
            <TextField form={form} name={field("model")} label="Модель" optional autoComplete="off" />
            <TextField form={form} name={field("configuration")} label="Комплектація" optional autoComplete="off" />
          </>
        )}
        <PriceField form={form} name={field("salePrice")} currencyName={field("saleCurrency")} label="Ціна продажу" />
        {can("costs.view") && (
          <PriceField
            form={form}
            name={field("purchasePrice")}
            currencyName={field("purchaseCurrency")}
            label="Закупівельна ціна"
            optional
          />
        )}
        {can("costs.view") && <PriceHint form={form} index={index} rates={rates} />}
        {isNew && can("stock.adjust") && (
          <NumberField
            form={form}
            name={field("openingQuantity")}
            label="Зараз у наявності"
            optional
            suffix={unit}
            placeholder="0"
            hint="Потрапить на основний склад як надходження."
          />
        )}
        <NumberField
          form={form}
          name={field("minStock")}
          label="Мінімальний залишок"
          optional
          suffix={unit}
          hint="Попередимо, коли товару стане стільки або менше."
        />
        <BarcodeField form={form} name={field("barcode")} />
        <TextField
          form={form}
          name={field("sku")}
          label="Артикул (SKU)"
          placeholder={isNew ? "Створиться автоматично" : undefined}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <TextField
          form={form}
          name={field("storageLocation")}
          label="Місце зберігання"
          optional
          placeholder="Наприклад, стелаж 2, полиця 3"
          autoComplete="off"
        />
        <NumberField
          form={form}
          name={field("weightKg")}
          label="Вага одиниці"
          optional
          suffix="кг"
          hint="Для розподілу доставки за вагою."
        />
      </div>
    </Section>
  );
}

/** Націнка рахується одразу під час введення цін. */
function PriceHint({
  form,
  index,
  rates,
}: {
  form: SchemaForm<typeof productSchema>;
  index: number;
  rates: RateTable;
}) {
  const [salePrice, saleCurrency, purchasePrice, purchaseCurrency] = useWatch({
    control: form.control,
    name: [
      `variants.${index}.salePrice`,
      `variants.${index}.saleCurrency`,
      `variants.${index}.purchasePrice`,
      `variants.${index}.purchaseCurrency`,
    ],
  });
  const parse = (value: string | null | undefined) => {
    const text = cleanNumber(value ?? "");
    return /^\d+(\.\d*)?$/.test(text) ? dec(text) : null;
  };
  const sale = parse(salePrice);
  const purchase = parse(purchasePrice);
  if (!sale || !purchase || purchase.isZero()) return null;
  const known = (currency: Currency = "UAH"): boolean => currency === "UAH" || Boolean(rates[currency]);
  if (!known(saleCurrency) || !known(purchaseCurrency)) {
    return <Notice className="md:col-span-2">Щоб порахувати націнку, вкажіть курс валюти в налаштуваннях.</Notice>;
  }
  const price = convert(sale, saleCurrency ?? "UAH", "UAH", rates);
  const cost = convert(purchase, purchaseCurrency ?? "UAH", "UAH", rates);
  const profit = price.minus(cost);
  return (
    <p className="rounded-xl bg-muted px-3.5 py-2.5 text-sm md:col-span-2">
      {profit.isNegative() ? (
        <span className="font-medium text-destructive">
          Ціна продажу нижча за закупівельну на {formatMoney(profit.abs(), "UAH")}.
        </span>
      ) : (
        <>
          З одиниці лишається <b className="font-semibold tabular-nums">{formatMoney(profit, "UAH")}</b>. Націнка{" "}
          {formatPercent(markup(price, cost))}, маржа {formatPercent(margin(price, cost))}.
        </>
      )}
    </p>
  );
}
