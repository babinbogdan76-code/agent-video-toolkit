"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type * as React from "react";
import { createContext, useContext, useRef } from "react";
import { toast } from "sonner";
import type { POST } from "@/app/api/products/route";
import { BarcodeField } from "@/components/form/barcode-field";
import { Field } from "@/components/form/field";
import { FormDialog } from "@/components/form/form-dialog";
import { NumberField, TextField } from "@/components/form/fields";
import { PriceField } from "@/components/form/price-field";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { emptyProduct } from "@/features/products/defaults";
import { PhotoPicker, useNewPhotos } from "@/features/products/photo-picker";
import { useAction } from "@/hooks/use-action";
import { useAddParam } from "@/hooks/use-add-param";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { productSchema } from "@/lib/schemas/catalog";

interface QuickAddDialogProps {
  onClose: () => void;
  photosEnabled: boolean;
  /** Код, який щойно відсканували і не знайшли в каталозі. */
  barcode?: string;
}

/** Швидке додавання: обов'язкові лише назва й ціна. Решту можна дописати пізніше в картці товару. */
export function QuickAddDialog({ onClose, photosEnabled, barcode = "" }: QuickAddDialogProps) {
  const { can } = useSession();
  const router = useRouter();
  const photos = useNewPhotos();
  const another = useRef(false);
  const closed = useRef(false);
  const close = (): void => {
    closed.current = true;
    onClose();
  };
  const initial = () => {
    const product = emptyProduct();
    return { ...product, variants: [{ ...product.variants[0]!, barcode }] };
  };
  const form = useSchemaForm(productSchema, initial());
  const create = useAction<typeof POST>("POST", "/api/products", {
    idempotent: true,
    onProblem: (error) => applyFieldErrors(form, error),
    onSuccess: async (created) => {
      const title = form.getValues("name").trim();
      await photos.upload(created.id);
      toast.success(`Додано: ${title}`, {
        action: { label: "Відкрити", onClick: () => router.push(`/products/${created.id}`) },
      });
      // Доки завантажувалися фото, вікно могли закрити й відкрити нове для наступного товару.
      if (closed.current) return;
      if (!another.current) return close();
      photos.setFiles([]);
      form.reset(emptyProduct());
      form.setFocus("name");
    },
  });
  const submit = (next: boolean) => (): void => {
    another.current = next;
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && close()}
      title="Новий товар"
      form={form}
      action={create}
      what="товар"
      submitLabel="Додати"
      progress={photos.progress}
      onSubmit={(values) => void create.run(values)}
      footer={
        <Button
          variant="secondary"
          disabled={create.pending || create.unconfirmed}
          onClick={() => {
            submit(true)();
            void form.handleSubmit((values) => create.run(values).finally(submit(false)))();
          }}
        >
          Додати ще один
        </Button>
      }
    >
      <TextField form={form} name="name" label="Назва" autoFocus autoComplete="off" />
      <PriceField form={form} name="variants.0.salePrice" currencyName="variants.0.saleCurrency" label="Ціна продажу" />
      {can("costs.view") && (
        <PriceField
          form={form}
          name="variants.0.purchasePrice"
          currencyName="variants.0.purchaseCurrency"
          label="Закупівельна ціна"
          optional
        />
      )}
      <div className="field-columns grid gap-4 sm:grid-cols-2">
        {can("stock.adjust") && (
          <NumberField
            form={form}
            name="variants.0.openingQuantity"
            label="Зараз у наявності"
            optional
            suffix="шт."
            placeholder="0"
          />
        )}
        <BarcodeField form={form} name="variants.0.barcode" />
      </div>
      {photosEnabled && (
        <Field label="Фото" optional>
          {() => <PhotoPicker photos={photos} disabled={create.pending} />}
        </Field>
      )}
      <p className="text-xs text-muted-foreground">
        Потрібні варіанти, категорія чи постачальник?{" "}
        <Link href="/products/new" className="font-medium text-foreground underline underline-offset-4">
          Відкрийте повну форму
        </Link>
      </p>
    </FormDialog>
  );
}

const OpenQuickAdd = createContext<() => void>(() => undefined);

/**
 * Вікно швидкого додавання одне на сторінку, хоча кнопок дві: у шапці та в порожньому каталозі. Друга зникає після
 * першого ж товару, і якби вікно належало їй, воно зникло б разом із нею посеред «Додати ще один».
 */
export function QuickAdd({ photosEnabled, children }: { photosEnabled: boolean; children: React.ReactNode }) {
  const { can } = useSession();
  const [open, setOpen] = useAddParam();
  return (
    <OpenQuickAdd value={() => setOpen(true)}>
      {children}
      {open && can("products.manage") && (
        <QuickAddDialog photosEnabled={photosEnabled} onClose={() => setOpen(false)} />
      )}
    </OpenQuickAdd>
  );
}

export function QuickAddButton({ wide }: { wide?: boolean }) {
  const open = useContext(OpenQuickAdd);
  return (
    <Button onClick={open} className={wide ? undefined : "max-lg:size-11 max-lg:px-0"} aria-label="Додати товар">
      <Plus /> <span className={wide ? undefined : "max-lg:hidden"}>Додати товар</span>
    </Button>
  );
}
