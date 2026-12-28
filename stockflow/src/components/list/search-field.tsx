"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useFilters } from "@/hooks/use-filters";
import { cn } from "@/lib/utils";

interface SearchFieldProps {
  placeholder: string;
  name?: string;
  className?: string;
  children?: React.ReactNode;
}

/** Пошук по списку: запит іде на сервер після короткої паузи у введенні. */
export function SearchField({ placeholder, name = "q", className, children }: SearchFieldProps) {
  const { values, apply, pending } = useFilters();
  const applied = values.get(name) ?? "";
  const [text, setText] = useState(applied);
  const [seen, setSeen] = useState(applied);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Адресу змінили ззовні (наприклад, «Скинути фільтри»): поле показує нове значення.
  if (applied !== seen) {
    setSeen(applied);
    setText(applied);
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  const submit = (value: string, delay: number): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const next = value.trim();
      setSeen(next);
      apply({ [name]: next });
    }, delay);
  };

  return (
    <form
      role="search"
      className={cn("relative flex-1", className)}
      onSubmit={(event) => {
        event.preventDefault();
        submit(text, 0);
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
        onChange={(event) => {
          setText(event.target.value);
          submit(event.target.value, 300);
        }}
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
                submit("", 0);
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
