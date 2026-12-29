import { phoneEntries } from "@/lib/phone";
import { cn } from "@/lib/utils";

/** Кожен номер окремим рядком і окремим посиланням: дотик набирає саме його. */
export const Phones = ({ value, className }: { value: string; className?: string }) =>
  phoneEntries(value).map(({ text, dial }) =>
    dial ? (
      <a key={text} href={`tel:${dial}`} className={cn("block", className)}>
        {text}
      </a>
    ) : (
      <span key={text} className={cn("block", className)}>
        {text}
      </span>
    ),
  );
