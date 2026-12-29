"use client";

import { ScanBarcode } from "lucide-react";
import { useState } from "react";
import Scanner, { type ScannerProps } from "@/components/scanner/scanner";
import { Button } from "@/components/ui/button";

type ScanButtonProps = Omit<React.ComponentProps<typeof Button>, "onClick" | "title"> &
  Pick<ScannerProps, "onCode" | "status" | "hint"> & {
    scannerTitle?: string;
    /** Сканер лишається відкритим для наступного коду. */
    continuous?: boolean;
    /** Вміст під камерою. Функція отримує спосіб закрити сканер. */
    scannerContent?: React.ReactNode | ((close: () => void) => React.ReactNode);
  };

/** Кнопка, яка відкриває камеру. */
export function ScanButton({
  onCode,
  status,
  hint,
  scannerTitle,
  continuous,
  scannerContent,
  children,
  ...button
}: ScanButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={children ? undefined : "Сканувати штрихкод"}
        {...button}
        onClick={() => setOpen(true)}
      >
        {children ?? <ScanBarcode className="size-[1.375rem]" />}
      </Button>
      {open && (
        <Scanner
          title={scannerTitle}
          hint={hint}
          status={status}
          onClose={() => setOpen(false)}
          onCode={(code) => {
            if (!continuous) setOpen(false);
            onCode(code);
          }}
        >
          {typeof scannerContent === "function" ? scannerContent(() => setOpen(false)) : scannerContent}
        </Scanner>
      )}
    </>
  );
}
