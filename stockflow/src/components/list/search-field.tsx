"use client";

import { Search, X } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useFilters } from "@/hooks/use-filters";
import { useOnline } from "@/hooks/use-online";
import { cn } from "@/lib/utils";

const PAUSE_MS = 300;

interface SearchFieldProps {
  placeholder: string;
  name?: string;
  className?: string;
  children?: React.ReactNode;
}

/** Пошук по списку: запит іде на сервер після короткої паузи у введенні. */
export function SearchField({ placeholder, name = "q", className, children }: SearchFieldProps) {
  const { values, apply, pending } = useFilters();
  const online = useOnline();
  const applied = values.get(name) ?? "";
  const [text, setText] = useState(applied);
  const [asked, setAsked] = useState(applied);

  // Адресу змінили ззовні, наприклад «Скинути фільтри»: поле показує нове значення. Поки відповідь на власний запит у
  // дорозі, набраного не чіпаємо: у повільній мережі людина встигає дописати слово.
  if (!pending && applied !== asked) {
    setAsked(applied);
    setText(applied);
  }

  const search = (value: string): void => {
    const next = value.trim();
    if (next !== asked && apply({ [name]: next })) setAsked(next);
  };
  const searchTyped = useEffectEvent(() => search(text));
  // Набране без зв'язку шукаємо, щойно він повернеться.
  useEffect(() => {
    const timer = setTimeout(() => searchTyped(), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, online]);

  return (
    <form
      role="search"
      className={cn("relative flex-1", className)}
      onSubmit={(event) => {
        event.preventDefault();
        search(text);
      }}
    >
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3.5 size-[1.125rem] -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className={cn("pl-10", children ? "pr-20" : "pr-11")}
      />
      <span className="absolute inset-y-0 right-1 flex items-center">
        {pending ? (
          <span className="grid size-9 place-items-center text-muted-foreground">
            <Spinner label="Пошук" />
          </span>
        ) : (
          text && (
            <button
              type="button"
              aria-label="Очистити пошук"
              className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:text-foreground"
              onClick={() => {
                setText("");
                search("");
              }}
            >
              <X className="size-4" />
            </button>
          )
        )}
        {children}
      </span>
    </form>
  );
}
