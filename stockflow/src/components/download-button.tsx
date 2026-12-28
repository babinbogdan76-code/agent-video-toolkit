"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { showProblem } from "@/hooks/use-action";
import { fetchFile } from "@/lib/api";

/**
 * На телефоні готовий файл відкриває меню «Поширити»: звідти його зберігають у «Файли» або надсилають.
 * Застосунок, доданий на початковий екран iPhone, інакше показав би файл без кнопки повернення.
 */
async function deliver(file: File): Promise<void> {
  const share = () => navigator.share({ files: [file] });
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await share();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      // Файл готувався довше, ніж браузер пам'ятає дотик: меню відкриється після ще одного.
      toast.success("Файл готовий", {
        duration: 60_000,
        action: { label: "Зберегти", onClick: () => void share().catch(() => undefined) },
      });
    }
    return;
  }
  const address = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = address;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

export function DownloadButton({
  url,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "onClick" | "pending"> & { url: string }) {
  const [pending, setPending] = useState(false);
  const download = async (): Promise<void> => {
    setPending(true);
    try {
      await deliver(await fetchFile(url));
    } catch (error) {
      showProblem(error);
    } finally {
      setPending(false);
    }
  };
  return <Button variant="outline" {...props} pending={pending} onClick={() => void download()} />;
}
