import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";

export function PageProblem({
  icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[70dvh] place-items-center">
      <EmptyState heading icon={icon} title={title} description={description}>
        {children}
        <Button asChild variant="secondary">
          <Link href="/">На головну</Link>
        </Button>
      </EmptyState>
    </div>
  );
}
