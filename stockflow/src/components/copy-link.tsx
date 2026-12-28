"use client";

import { Check, Copy, Share } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { selectOnFocus } from "@/lib/select-on-focus";

/** Посилання, яке людина має передати далі: скопіювати або надіслати через меню «Поширити». */
export function CopyLink({ url, label, title }: { url: string; label: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const [canShare] = useState(
    () =>
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      window.matchMedia("(pointer: coarse)").matches,
  );
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error("Браузер не дозволив копіювання. Виділіть посилання і скопіюйте його вручну.");
    }
  };
  return (
    <div className="grid gap-2">
      <Input readOnly value={url} aria-label={label} onFocus={selectOnFocus} className="text-sm" />
      <div className="flex flex-wrap-reverse gap-2 *:flex-1">
        <Button variant={canShare ? "outline" : "default"} onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />} {copied ? "Скопійовано" : "Скопіювати"}
        </Button>
        {canShare && (
          <Button onClick={() => void navigator.share({ title, url }).catch(() => undefined)}>
            <Share /> Надіслати
          </Button>
        )}
      </div>
    </div>
  );
}
