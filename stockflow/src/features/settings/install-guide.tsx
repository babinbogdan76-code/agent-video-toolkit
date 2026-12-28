"use client";

import { CircleCheck, Ellipsis, Share, SquarePlus } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Notice } from "@/components/feedback/notice";
import { Section } from "@/components/layout/page";
import { Button } from "@/components/ui/button";

/** Подія Chromium: браузер дозволяє показати власну кнопку встановлення. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
}

type Platform = "ios" | "android" | "desktop";
const never = (): (() => void) => () => undefined;

function detectPlatform(): Platform {
  // iPad видає себе за Mac, але має сенсорний екран.
  if (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  )
    return "ios";
  return /Android/.test(navigator.userAgent) ? "android" : "desktop";
}
const isInstalled = (): boolean =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const Step = ({ number, children }: { number: number; children: React.ReactNode }) => (
  <li className="flex gap-3">
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold tabular-nums"
    >
      {number}
    </span>
    <span className="min-w-0 pt-0.5 text-sm text-pretty">{children}</span>
  </li>
);
const Icon = ({ as: Glyph }: { as: typeof Share }) => (
  <Glyph aria-hidden className="mx-0.5 inline size-[1.15em] align-[-0.2em]" />
);

const GUIDES: Record<Platform, { title: string; steps: React.ReactNode[]; note?: string }> = {
  ios: {
    title: "iPhone та iPad",
    steps: [
      <>Відкрийте цей сайт у браузері Safari.</>,
      <>
        Торкніться кнопки «Поширити» <Icon as={Share} />. Якщо її не видно, вона в меню <Icon as={Ellipsis} />.
      </>,
      <>
        Прокрутіть список і виберіть пункт із плюсом <Icon as={SquarePlus} />, «На початковий екран».
      </>,
      <>Торкніться «Додати». Далі відкривайте StockFlow зі значка й увійдіть ще раз.</>,
    ],
    note: "Точні назви кнопок залежать від версії iOS, значки ті самі.",
  },
  android: {
    title: "Android",
    steps: [
      <>Відкрийте цей сайт у Chrome.</>,
      <>Торкніться меню з трьома крапками праворуч угорі.</>,
      <>Виберіть «Встановити застосунок» або «Додати на головний екран».</>,
    ],
  },
  desktop: {
    title: "Комп'ютер",
    steps: [
      <>Відкрийте цей сайт у Chrome або Edge.</>,
      <>Натисніть значок встановлення праворуч в адресному рядку.</>,
      <>Підтвердьте встановлення.</>,
    ],
  },
};

export function InstallGuide() {
  const platform = useSyncExternalStore<Platform>(never, detectPlatform, () => "ios");
  const installed = useSyncExternalStore(never, isInstalled, () => false);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const keep = (event: Event): void => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", keep);
    return () => window.removeEventListener("beforeinstallprompt", keep);
  }, []);

  const order: Platform[] = [platform, ...(["ios", "android", "desktop"] as const).filter((item) => item !== platform)];
  return (
    <div className="grid gap-5 lg:max-w-2xl">
      {installed && (
        <Notice kind="success" title="StockFlow уже на цьому пристрої">
          Ви відкрили його як застосунок. Кроки нижче стануть у пригоді для інших пристроїв.
        </Notice>
      )}
      {prompt && !installed && (
        <Notice
          title="Цей браузер може встановити StockFlow одразу"
          actions={
            <Button size="sm" onClick={() => void prompt.prompt().finally(() => setPrompt(null))}>
              Встановити
            </Button>
          }
        />
      )}
      {order.map((key) => (
        <Section key={key} title={GUIDES[key].title}>
          <ol className="grid gap-3">
            {GUIDES[key].steps.map((step, index) => (
              <Step key={index} number={index + 1}>
                {step}
              </Step>
            ))}
          </ol>
          {GUIDES[key].note && <p className="mt-3 text-xs text-muted-foreground">{GUIDES[key].note}</p>}
        </Section>
      ))}
      <Section title="Що це дає">
        <ul className="grid gap-2 text-sm">
          {[
            "Відкривається одним дотиком, на весь екран, без адресного рядка.",
            "Не займає пам'ять телефона і завжди має останню версію.",
            "Для роботи потрібен інтернет: без нього продажі та складські операції не проводяться, щоб облік лишався точним.",
          ].map((text) => (
            <li key={text} className="flex gap-2.5">
              <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />{" "}
              <span className="text-pretty">{text}</span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
