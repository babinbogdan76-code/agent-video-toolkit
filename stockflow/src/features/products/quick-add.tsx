"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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
import { PhotoPicker, uploadPhotos } from "@/features/products/photo-picker";
import { useAction } from "@/hooks/use-action";
import { useAddParam } from "@/hooks/use-add-param";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { productSchema } from "@/lib/schemas/catalog";

interface QuickAddDialogProps {
  onClose: () => void;
  photosEnabled: boolean;
  /** Код, який щойно відсканували і не знайшли в каталозі. */
  barcode?: string;
  name?: string;
  onCreated?: (created: { id: string; variantId: string }) => void;
}

/** Швидке додавання: обов'язкові лише назва й ціна. Решту можна дописати пізніше в картці товару. */
export function QuickAddDialog({ onClose, photosEnabled, barcode = "", name = "", onCreated }: QuickAddDialogProps) {
  const { can } = useSession();
  const router = useRouter();
  const [photos, setPhotos] = useState<File[]>([]);
  const another = useRef(false);
  const initial = () => {
    const product = emptyProduct();
    return { ...product, name, variants: [{ ...product.variants[0]!, barcode }] };
  };
  const form = useSchemaForm(productSchema, initial());
  const create = useAction<typeof POST>("POST", "/api/products", {
    idempotent: true,
    onProblem: (error) => applyFieldErrors(form, error),
    onSuccess: (created) => {
      const title = form.getValues("name").trim();
      toast.success(`Додано: ${title}`, {
        action: { label: "Відкрити", onClick: () => router.push(`/products/${created.id}`) },
      });
      if (photos.length > 0) {
        void uploadPhotos(created.id, photos).then(({ failed }) => {
          if (failed.length > 0) toast.error("Фото не завантажено", { description: failed.join("\n") });
          router.refresh();
        });
      }
      onCreated?.({ id: created.id, variantId: created.variantIds[0]! });
      if (!another.current) return onClose();
      setPhotos([]);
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
      onOpenChange={(open) => !open && onClose()}
      title="Новий товар"
      form={form}
      action={create}
      what="товар"
      submitLabel="Додати"
      onSubmit={(values) => void create.run(values)}
      footer={
        !onCreated && (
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
        )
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
      <div className="grid gap-4 sm:grid-cols-2">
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
          {() => <PhotoPicker files={photos} onChange={setPhotos} disabled={create.pending} />}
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

export function QuickAddButton({ photosEnabled }: { photosEnabled: boolean }) {
  const [open, setOpen] = useAddParam();
  return (
    <>
      <Button onClick={() => setOpen(true)} className="max-lg:size-11 max-lg:px-0" aria-label="Додати товар">
        <Plus /> <span className="max-lg:hidden">Додати товар</span>
      </Button>
      {open && <QuickAddDialog photosEnabled={photosEnabled} onClose={() => setOpen(false)} />}
    </>
  );
}
