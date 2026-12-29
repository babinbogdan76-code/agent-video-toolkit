"use client";

import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/feedback/notice";
import { Button } from "@/components/ui/button";
import { countedOf } from "@/features/inventory/count-queue";
import { useCounting } from "@/features/inventory/counting";
import { useOnline } from "@/hooks/use-online";
import { PRODUCTS_FORMS, formatCount, formatQuantity } from "@/lib/format";

/**
 * Порахованого без зв'язку сервер ще не має. Застосунок не вважає його записаним і не записує потай: каже, скільки
 * його, і пропонує записати, щойно це можливо.
 */
export function UnsavedCounts({ hint = "Поки що лише на цьому пристрої" }: { hint?: string }) {
  const { pending, writing, write } = useCounting();
  const online = useOnline();
  const [saving, setSaving] = useState(false);
  const ids = [...new Set(pending.map(({ item }) => item.id))];
  if (ids.length === 0 || (!saving && ids.every((id) => writing.includes(id)))) return null;

  const save = async (): Promise<void> => {
    setSaving(true);
    const outcomes = await write(ids);
    setSaving(false);
    const saved = outcomes.filter((outcome) => outcome === "saved").length;
    if (saved > 0) toast.success(`Записано ${formatCount(saved, PRODUCTS_FORMS)}`);
  };
  return (
    <div
      role="status"
      className="flex w-full min-w-0 items-center gap-2.5 rounded-xl bg-warning-soft py-2 pr-2 pl-3 text-sm"
    >
      <TriangleAlert aria-hidden className="size-5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Не записано {formatCount(ids.length, PRODUCTS_FORMS)}</span>
        <span className="block text-xs">{hint}</span>
      </span>
      <Button size="sm" pending={saving} disabled={!online} onClick={() => void save()}>
        Записати
      </Button>
    </div>
  );
}

const WHY = {
  COMPLETED: "інвентаризацію тим часом завершено. Якщо залишки відрізняються, виправте їх коригуванням.",
  CANCELLED: "інвентаризацію тим часом скасовано. Залишки не змінилися.",
  IN_PROGRESS: "дозволу рахувати у вас уже немає. Передайте числа тим, хто продовжує підрахунок.",
} as const;

/** Записати пораховане на цьому пристрої вже не можна. Числа не зникають мовчки. */
export function LostCounts({ status }: { status: keyof typeof WHY }) {
  const { pending, replace } = useCounting();
  if (pending.length === 0) return null;
  const items = [...new Map(pending.map((operation) => [operation.item.id, operation])).values()];
  const drop = (): void => {
    replace([]);
    toast("Незаписане прибрано", {
      duration: 10_000,
      action: { label: "Повернути", onClick: () => replace(pending) },
    });
  };
  return (
    <Notice
      kind="warning"
      className="mb-5"
      title={`Не записано ${formatCount(items.length, PRODUCTS_FORMS)}`}
      actions={
        <Button size="sm" variant="outline" onClick={drop}>
          Прибрати
        </Button>
      }
    >
      Їх порахували без зв&apos;язку, а {WHY[status]}
      <ul className="mt-2 grid gap-1">
        {items.map((operation) => {
          const { item, quantity } = operation;
          const counted = countedOf(operation);
          return (
            <li key={item.id}>
              {item.name}:{" "}
              <b className="font-semibold whitespace-nowrap">
                {counted === null
                  ? "скинуто"
                  : counted === undefined
                    ? formatQuantity(quantity, item.unit, { sign: true })
                    : formatQuantity(counted, item.unit)}
              </b>
            </li>
          );
        })}
      </ul>
    </Notice>
  );
}
