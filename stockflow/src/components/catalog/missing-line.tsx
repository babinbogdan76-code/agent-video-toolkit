import { Button } from "@/components/ui/button";

/** Рядок відновленої форми, доки товар завантажується або якщо його вже немає в каталозі. */
export function MissingLine({ loading, onRemove }: { loading: boolean; onRemove: () => void }) {
  return (
    <li className="flex min-h-16 items-center justify-between gap-3 px-4 py-3 text-sm text-muted-foreground">
      <span role="status">{loading ? "Завантажую товар" : "Цього товару вже немає в каталозі."}</span>
      {!loading && (
        <Button variant="secondary" size="sm" onClick={onRemove}>
          Прибрати
        </Button>
      )}
    </li>
  );
}
