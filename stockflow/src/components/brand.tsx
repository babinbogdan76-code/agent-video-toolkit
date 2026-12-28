import { cn } from "@/lib/utils";

/** Знак StockFlow: три коробки на жовтому ціннику, зсунуті сходинкою. Такий самий малюнок має іконка застосунку. */
export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 512 512" aria-hidden className={cn("size-9", className)}>
    <rect width="512" height="512" rx="116" fill="#ffd021" />
    <g fill="#14171c">
      <rect x="184" y="122" width="220" height="76" rx="16" />
      <rect x="146" y="218" width="220" height="76" rx="16" />
      <rect x="108" y="314" width="220" height="76" rx="16" />
    </g>
  </svg>
);

export const Wordmark = ({ className }: { className?: string }) => (
  <span className={cn("flex items-center gap-2.5", className)}>
    <Logo />
    <span className="text-xl font-display">StockFlow</span>
  </span>
);
