/**
 * Головне вже збережено, а дія ще триває: рядок над кнопками каже, чого чекаємо. На комп'ютері він ліворуч від них.
 * У розмітці йде після кнопок: на вузькому екрані їхній ряд переноситься знизу вгору.
 */
export const ActionProgress = ({ children }: { children: string }) => (
  <p role="status" className="min-w-full text-sm text-balance lg:order-first lg:mr-auto lg:min-w-0 lg:self-center">
    {children}
  </p>
);
