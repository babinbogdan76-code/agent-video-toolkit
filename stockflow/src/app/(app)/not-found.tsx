import { SearchX } from "lucide-react";
import { PageProblem } from "@/components/feedback/page-problem";

export default function NotFound() {
  return (
    <PageProblem
      icon={SearchX}
      title="Сторінку не знайдено"
      description="Можливо, запис видалено або посилання застаріло."
    />
  );
}
