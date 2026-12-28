"use client";

import { CloudAlert, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { PageProblem } from "@/components/feedback/page-problem";
import { Button } from "@/components/ui/button";

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <PageProblem
      icon={CloudAlert}
      title="Не вдалося завантажити сторінку"
      description={`Перевірте інтернет і спробуйте ще раз. Ваші дані не змінено.${error.digest ? ` Код помилки: ${error.digest}.` : ""}`}
    >
      <Button
        pending={pending}
        onClick={() =>
          startTransition(() => {
            router.refresh();
            reset();
          })
        }
      >
        <RotateCw /> Спробувати ще раз
      </Button>
    </PageProblem>
  );
}
