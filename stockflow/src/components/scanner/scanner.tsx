"use client";

import { Camera, CircleAlert, CircleCheck, Flashlight, FlashlightOff, TriangleAlert, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type CameraState, useCamera } from "@/components/scanner/use-camera";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export interface ScanStatus {
  kind: "success" | "warning" | "danger";
  text: string;
  /** Новий номер запускає спалах рамки навіть для того самого тексту. */
  stamp: number;
}

export interface ScannerProps {
  onClose: () => void;
  onCode: (code: string) => void;
  title?: string;
  hint?: string;
  status?: ScanStatus | null;
  children?: React.ReactNode;
}

const PROBLEMS: Partial<Record<CameraState, { title: string; text: string; retry?: string }>> = {
  denied: {
    title: "Немає дозволу на камеру",
    text: "Дозвольте камеру для цього сайту. На iPhone: «Параметри», «Програми», «Safari», «Камера», потім поверніться сюди. Або введіть код вручну.",
    retry: "Увімкнути камеру",
  },
  missing: {
    title: "Камеру не знайдено",
    text: "На цьому пристрої немає камери. Введіть код вручну або скористайтеся сканером, підключеним як клавіатура.",
  },
  unsupported: {
    title: "Камера недоступна",
    text: "Браузер дозволяє камеру лише на захищеній адресі, яка починається з https. Введіть код вручну.",
  },
  failed: {
    title: "Камера не запустилася",
    text: "Можливо, її зайняла інша програма. Закрийте її та спробуйте ще раз.",
    retry: "Увімкнути камеру",
  },
  unloaded: {
    title: "Сканер не завантажився",
    text: "Перевірте інтернет і спробуйте ще раз. Або введіть код вручну.",
    retry: "Спробувати ще раз",
  },
};

const STATUS = {
  success: { icon: CircleCheck, className: "text-success", flash: "[--flash:var(--sale)]" },
  warning: { icon: TriangleAlert, className: "text-warning", flash: "[--flash:var(--warning)]" },
  danger: { icon: CircleAlert, className: "text-destructive", flash: "[--flash:var(--destructive)]" },
};

/** Високий сигнал підтверджує зчитування, низький каже про невдачу: око дивиться на товар, а не на екран. */
function useBeep(): (success: boolean) => void {
  const audio = useRef<AudioContext | null>(null);
  return (success) => {
    navigator.vibrate?.(success ? 60 : [60, 60, 60]);
    try {
      audio.current ??= new AudioContext();
      const { current } = audio;
      void current.resume();
      const oscillator = current.createOscillator();
      const gain = current.createGain();
      oscillator.frequency.value = success ? 1_320 : 330;
      gain.gain.setValueAtTime(0.12, current.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, current.currentTime + 0.14);
      oscillator.connect(gain).connect(current.destination);
      oscillator.start();
      oscillator.stop(current.currentTime + 0.15);
    } catch {
      // звук недоступний: лишається спалах рамки та текст
    }
  };
}

export default function Scanner({
  onClose,
  onCode,
  title = "Сканування",
  hint = "Наведіть камеру на штрихкод",
  status,
  children,
}: ScannerProps) {
  const beep = useBeep();
  const [manual, setManual] = useState("");
  const { video, state, torch, toggleTorch, restart } = useCamera((code) => {
    beep(true);
    onCode(code);
  });
  const heard = useRef(status?.stamp);
  const alarm = useEffectEvent(() => beep(false));
  useEffect(() => {
    if (!status || status.stamp === heard.current) return;
    heard.current = status.stamp;
    if (status.kind === "danger") alarm();
  }, [status]);
  const problem = PROBLEMS[state];
  const { icon: StatusIcon, className: statusTone, flash } = STATUS[status?.kind ?? "success"];

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="fixed inset-0 z-70 flex flex-col bg-black px-safe text-white outline-none"
        >
          <div className="flex items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2">
            <DialogPrimitive.Close
              aria-label="Закрити сканер"
              className="grid size-11 place-items-center rounded-xl hover:bg-white/15 focus-visible:outline-white"
            >
              <X className="size-6" />
            </DialogPrimitive.Close>
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-center text-base font-semibold">
              {title}
            </DialogPrimitive.Title>
            {torch === null ? (
              <span className="size-11" />
            ) : (
              <button
                type="button"
                onClick={toggleTorch}
                aria-label="Ліхтарик"
                aria-pressed={torch}
                className="grid size-11 place-items-center rounded-xl hover:bg-white/15 focus-visible:outline-white"
              >
                {torch ? <FlashlightOff className="size-6" /> : <Flashlight className="size-6" />}
              </button>
            )}
          </div>

          <div className="relative min-h-0 flex-1 overflow-hidden">
            <video
              ref={video}
              muted
              playsInline
              aria-label="Зображення з камери"
              className={cn("size-full object-cover", state !== "ready" && "invisible")}
            />
            {state === "ready" && (
              <>
                <div
                  key={status?.stamp}
                  aria-hidden
                  className={cn(
                    "absolute top-1/2 left-1/2 h-[min(38%,15rem)] w-[min(86%,28rem)] -translate-x-1/2 -translate-y-1/2 rounded-3xl border-[3px] border-white/90 shadow-[0_0_0_100vmax_rgb(0_0_0/0.45)]",
                    status && "animate-[scan-flash_700ms_ease-out]",
                    flash,
                  )}
                />
                <p className="absolute inset-x-0 bottom-3 px-6 text-center text-sm text-white/90">{hint}</p>
              </>
            )}
            {state === "starting" && (
              <div className="absolute inset-0 grid place-items-center">
                <Spinner label="Вмикаю камеру" className="size-8" />
              </div>
            )}
            {problem && (
              <div
                role="alert"
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-8 text-center"
              >
                <Camera aria-hidden className="mb-2 size-9 text-white/70" strokeWidth={1.5} />
                <p className="text-base font-semibold">{problem.title}</p>
                <p className="max-w-sm text-sm text-pretty text-white/75">{problem.text}</p>
                {problem.retry && (
                  <button
                    type="button"
                    onClick={restart}
                    className="mt-3 h-11 rounded-xl bg-white px-5 text-sm font-semibold text-black focus-visible:outline-white"
                  >
                    {problem.retry}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="mb-(--keyboard) grid gap-3 rounded-t-3xl bg-popover px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] text-popover-foreground sm:mx-auto sm:w-full sm:max-w-xl keyboard:pb-3">
            <div aria-live="polite" className="empty:hidden">
              {status && (
                <p className="flex items-start gap-2.5 text-sm font-medium">
                  <StatusIcon aria-hidden className={cn("size-5 shrink-0", statusTone)} />
                  <span className="min-w-0 break-words">{status.text}</span>
                </p>
              )}
            </div>
            {children}
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const code = manual.trim();
                if (!code) return;
                setManual("");
                onCode(code);
              }}
            >
              <Input
                value={manual}
                onChange={(event) => setManual(event.target.value)}
                aria-label="Штрихкод або артикул"
                placeholder="Штрихкод або артикул"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="characters"
                spellCheck={false}
                enterKeyHint="done"
              />
              <Button type="submit" variant="secondary" disabled={!manual.trim()}>
                Ввести
              </Button>
            </form>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
