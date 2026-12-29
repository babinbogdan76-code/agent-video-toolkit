"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import type { GET as BarcodeRoute } from "@/app/api/catalog/barcode/[code]/route";
import { CatalogItemContent, itemName } from "@/components/catalog/catalog-item";
import { ScanButton } from "@/components/scanner/scan-button";
import type { ScanStatus } from "@/components/scanner/scanner";
import { KEYBOARD_MIN } from "@/components/shell/keyboard-inset";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { type CatalogItem, useCatalogSearch } from "@/hooks/use-catalog-search";
import { showProblem } from "@/hooks/use-action";
import { useSteadyList } from "@/hooks/use-steady-list";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

export type PickResult = Pick<ScanStatus, "kind" | "text">;

interface ProductPickerProps {
  /** Може повернути підсумок: нову кількість у чеку або причину, чому товар не додано. */
  onSelect: (item: CatalogItem) => PickResult | void;
  warehouseId?: string | null;
  price?: "sale" | "purchase" | "none";
  placeholder?: string;
  /** Уже додані варіанти позначаються, щоб не додати їх двічі випадково. */
  selected?: ReadonlySet<string>;
  className?: string;
  /** Одразу готове до введення на комп'ютері. На телефоні клавіатура сама не відкривається. */
  focusOnDesktop?: boolean;
  /** Показувати найходовіші товари, коли поле порожнє. */
  suggest?: boolean;
  scannerContent?: React.ComponentProps<typeof ScanButton>["scannerContent"];
  invalid?: boolean;
}

/** Схоже на штрихкод або артикул, а не на слово: такий код шукаємо точно. */
const CODE = /^[\dA-Z][\w.-]{3,}$/i;

export const findByCode = async (code: string, warehouseId?: string | null): Promise<CatalogItem | null> => {
  const query = warehouseId ? `?warehouse=${warehouseId}` : "";
  return (await api<typeof BarcodeRoute>("GET", `/api/catalog/barcode/${encodeURIComponent(code)}${query}`)).item;
};

/** Пошук товару за назвою, артикулом чи штрихкодом. Результати відкриваються під полем. */
export function ProductPicker({
  onSelect,
  warehouseId,
  price = "sale",
  placeholder = "Знайти товар і додати",
  selected,
  className,
  focusOnDesktop,
  suggest = true,
  scannerContent,
  invalid,
}: ProductPickerProps) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const [raised, setRaised] = useState(false);
  const visible = open && (suggest || text.trim() !== "");
  const search = useCatalogSearch(text, { warehouseId, enabled: visible, suggest });
  const { loading, loaded, error, query } = search;
  const { items, panel, settling, moved, press, release } = useSteadyList(search.items);

  useEffect(() => {
    if (focusOnDesktop && window.matchMedia("(min-width: 1024px)").matches) input.current?.focus();
  }, [focusOnDesktop]);

  // Підказки відкриваються під полем, а на телефоні там стоїть клавіатура. Щойно вона піднялася, поле переїжджає під
  // шапку сторінки, і над клавіатурою видно кілька товарів, а не один. У касі поле вже стоїть у шапці, рухати нічого.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!open || !viewport || !window.matchMedia("(pointer: coarse)").matches) return;
    const check = (): void => {
      if (!root.current || viewport.height > window.innerHeight - KEYBOARD_MIN) return;
      viewport.removeEventListener("resize", check);
      setRaised(root.current.getBoundingClientRect().top > window.innerHeight / 5);
    };
    const frame = requestAnimationFrame(check);
    viewport.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", check);
      setRaised(false);
    };
  }, [open]);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (raised) root.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  }, [raised]);

  const choose = (item: CatalogItem, scanning = false): PickResult => {
    setText("");
    setActive(0);
    setOpen(false);
    // На телефоні клавіатура ховається, щоб було видно доданий товар і кнопку внизу. На комп'ютері можна вводити далі.
    if (window.matchMedia("(pointer: coarse)").matches) input.current?.blur();
    const result = onSelect(item) ?? { kind: "success", text: `Додано: ${itemName(item)}` };
    if (result.kind === "danger" && !scanning) toast.error(result.text);
    return result;
  };
  /** Сканер лишається відкритим, тому результат показуємо в ньому, а не під ним. */
  const lookup = async (code: string, scanning: boolean): Promise<void> => {
    try {
      const item = await findByCode(code, warehouseId);
      const result: PickResult = item
        ? choose(item, scanning)
        : { kind: "danger", text: `Товару з кодом ${code} немає в каталозі.` };
      if (scanning) setStatus({ ...result, stamp: Date.now() });
      else if (!item) {
        toast.error(result.text);
        // Наступний код із ручного сканера має замінити цей, а не дописатися до нього.
        input.current?.select();
      }
    } catch (problem) {
      showProblem(problem);
    }
  };

  return (
    <div
      ref={root}
      className={cn("relative", className)}
      onBlur={(event) => {
        if (!root.current?.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      {/* Коротку сторінку інакше не було б куди прокрутити. */}
      {raised && <span aria-hidden className="pointer-events-none absolute top-0 left-0 h-dvh w-px" />}
      <Search
        aria-hidden
        className="pointer-events-none absolute top-[1.375rem] left-3.5 size-[1.125rem] -translate-y-1/2 text-muted-foreground lg:top-5"
      />
      <Input
        ref={input}
        type="search"
        role="combobox"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={visible && items[active] ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        aria-label={placeholder}
        aria-invalid={invalid || undefined}
        placeholder={placeholder}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        value={text}
        className="pr-12 pl-10"
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            setActive((index) => Math.min(items.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1))));
          } else if (event.key === "Enter") {
            event.preventDefault();
            // Ручний сканер вводить код швидше, ніж встигає пошук: тоді шукаємо саме за кодом.
            if (loading && CODE.test(text.trim())) void lookup(text.trim(), false);
            else if (!loading && visible && items[active]) choose(items[active]);
          } else if (event.key === "Escape" && open) {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      />
      <ScanButton
        className="absolute top-0 right-0 lg:size-10"
        continuous
        status={status}
        hint="Скануйте товари один за одним"
        scannerContent={scannerContent}
        onCode={(code) => void lookup(code, true)}
      />
      {visible && (
        <div
          ref={panel}
          // Дотик до списку або до порожнього місця в ньому не забирає фокус із поля, інакше підказки закрилися б.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain rounded-2xl border bg-popover p-1.5 shadow-lg keyboard:max-h-[min(22rem,calc(var(--visible)-env(safe-area-inset-top)-8.625rem))] cramped:max-h-[calc(var(--visible)-4.5rem)]"
        >
          <ul id={listId} role="listbox" aria-label="Знайдені товари" aria-busy={loading || settling}>
            {items.map((item, index) => (
              <li
                key={item.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={cn(
                  "cursor-pointer rounded-xl px-2.5 py-2 transition-opacity",
                  index === active && "bg-accent",
                  (loading || moved(index)) && "opacity-60",
                )}
                onPointerMove={() => setActive(index)}
                onPointerDown={() => press(index)}
                onClick={() => {
                  if (release()) choose(item);
                }}
              >
                <CatalogItemContent item={item} price={price} />
                {selected?.has(item.id) && (
                  <span className="mt-0.5 block pl-14 text-xs text-muted-foreground">Уже додано</span>
                )}
              </li>
            ))}
          </ul>
          {items.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {error ??
                (!loaded || loading ? (
                  <Spinner className="mx-auto" label="Пошук" />
                ) : query ? (
                  "Нічого не знайдено"
                ) : (
                  "У каталозі ще немає товарів"
                ))}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
