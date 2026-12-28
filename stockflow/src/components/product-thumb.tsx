import { Package } from "lucide-react";
import { cn } from "@/lib/utils";

interface ProductThumbProps {
  id: string | null | undefined;
  size?: "thumb" | "full";
  /** Опис для програм читання з екрана. Поруч із назвою товару не потрібен. */
  alt?: string;
  className?: string;
  eager?: boolean;
}

/** Фото товару зі сховища або нейтральна заглушка. Зменшену копію створено під час завантаження. */
export function ProductThumb({ id, size = "thumb", alt = "", className, eager }: ProductThumbProps) {
  if (!id) {
    return (
      <span
        aria-hidden
        className={cn("grid size-12 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground", className)}
      >
        <Package className="size-[42%]" strokeWidth={1.5} />
      </span>
    );
  }
  return (
    // Зображення захищене входом і вже зменшене сервером, тому оптимізатор Next.js тут не потрібен.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/photos/${id}?size=${size}`}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className={cn("size-12 shrink-0 rounded-lg bg-muted object-cover", className)}
    />
  );
}
