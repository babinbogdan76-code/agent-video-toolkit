"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { Fact, Facts, Section } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import type { ImportResult } from "@/server/services/imports";

export function ImportSummary({ result, onAgain }: { result: ImportResult; onAgain: () => void }) {
  const facts: [string, number][] = [
    ["Нових товарів", result.created],
    ["Нових варіантів", result.variants],
    ["Оновлено", result.updated],
    ["Оприбутковано позицій", result.stocked],
    ["Нових категорій", result.categories],
    ["Нових постачальників", result.suppliers],
    ["Пропущено без змін", result.skipped],
    ["Пропущено через помилки", result.errors],
  ];
  return (
    <Section className="lg:max-w-xl">
      <div className="flex items-center gap-3">
        <CircleCheck aria-hidden className="size-8 shrink-0 text-success" strokeWidth={1.75} />
        <h2 className="text-lg font-semibold">Товари завантажено</h2>
      </div>
      <Facts className="mt-4">
        {facts
          .filter(([, value]) => value > 0)
          .map(([label, value]) => (
            <Fact key={label} label={label}>
              {formatNumber(value)}
            </Fact>
          ))}
      </Facts>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/products?sort=newest">До товарів</Link>
        </Button>
        <Button variant="outline" onClick={onAgain}>
          Завантажити ще файл
        </Button>
      </div>
    </Section>
  );
}
