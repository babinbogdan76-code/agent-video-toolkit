import { Lock } from "lucide-react";
import { PageProblem } from "@/components/feedback/page-problem";

export default function Forbidden() {
  return (
    <PageProblem
      icon={Lock}
      title="Немає доступу"
      description="Ваша роль не дозволяє відкрити цю сторінку. Зверніться до власника організації, якщо доступ потрібен для роботи."
    />
  );
}
