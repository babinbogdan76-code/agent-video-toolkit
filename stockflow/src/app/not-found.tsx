import { SearchX } from "lucide-react";
import { PageProblem } from "@/components/feedback/page-problem";

export default function NotFound() {
  return (
    <main>
      <PageProblem
        icon={SearchX}
        title="Сторінку не знайдено"
        description="Перевірте адресу або поверніться на головну."
      />
    </main>
  );
}
