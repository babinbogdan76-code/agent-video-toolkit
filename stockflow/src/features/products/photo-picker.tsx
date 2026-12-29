"use client";

import { Camera, ImagePlus, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import type { POST } from "@/app/api/products/[id]/photos/route";
import { uploadFile } from "@/lib/api";
import { PHOTO_ACCEPT, prepareImage } from "@/lib/image";
import { cn } from "@/lib/utils";

export const MAX_PHOTOS = 12;

/** Надсилає фото по черзі: на мобільному інтернеті це надійніше, ніж усі одразу. */
export async function uploadPhotos(
  productId: string,
  files: readonly File[],
  onProgress?: (done: number) => void,
): Promise<{ failed: string[] }> {
  const failed: string[] = [];
  for (const [index, file] of files.entries()) {
    try {
      await uploadFile<typeof POST>(`/api/products/${productId}/photos`, await prepareImage(file));
    } catch (error) {
      failed.push(`${file.name}: ${error instanceof Error ? error.message : "не вдалося завантажити"}`);
    }
    onProgress?.(index + 1);
  }
  return { failed };
}

/**
 * Фото для товару, якого ще немає: файли чекають на пристрої, доки товар не збережено, і тоді завантажуються. Форма
 * лишається на екрані до кінця: якби вона зникла раніше, застосунок згорнули б, і телефон обірвав би завантаження.
 */
export function useNewPhotos() {
  const [files, setFiles] = useState<File[]>([]);
  const [uploaded, setUploaded] = useState<number | null>(null);
  const upload = async (productId: string): Promise<void> => {
    if (files.length === 0) return;
    setUploaded(0);
    const { failed } = await uploadPhotos(productId, files, setUploaded);
    setUploaded(null);
    if (failed.length > 0)
      toast.error(
        failed.length < files.length ? "Товар додано, але частина фото не завантажилася" : "Товар додано, але без фото",
        { description: failed.join("\n"), duration: 10_000 },
      );
  };
  const progress =
    uploaded === null ? null : `Товар додано. Завантажуємо фото: ${uploaded}\u00a0з\u00a0${files.length}`;
  return { files, setFiles, upload, progress };
}

export function PhotoPicker({
  photos: { files, setFiles },
  disabled,
}: {
  photos: ReturnType<typeof useNewPhotos>;
  disabled?: boolean;
}) {
  return (
    <ul className="flex flex-wrap gap-2.5">
      {files.map((file, index) => (
        <li key={`${file.name}-${file.lastModified}-${index}`} className="relative">
          <Preview file={file} />
          <button
            type="button"
            disabled={disabled}
            aria-label={`Прибрати фото ${index + 1}`}
            onClick={() => setFiles(files.filter((_, i) => i !== index))}
            className="absolute -top-2 -right-2 grid size-8 place-items-center rounded-full border bg-popover text-foreground"
          >
            <X className="size-4" />
          </button>
        </li>
      ))}
      {files.length < MAX_PHOTOS && (
        <li>
          <AddPhotoTile disabled={disabled} onFiles={(added) => setFiles([...files, ...added].slice(0, MAX_PHOTOS))} />
        </li>
      )}
    </ul>
  );
}

function Preview({ file }: { file: File }) {
  const [broken, setBroken] = useState(false);
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  if (broken)
    return (
      <span className="grid size-20 place-items-center rounded-xl bg-muted p-1 text-center text-2xs break-all text-muted-foreground">
        {file.name}
      </span>
    );
  // eslint-disable-next-line @next/next/no-img-element -- локальний файл із пристрою
  return <img src={url} alt="" onError={() => setBroken(true)} className="size-20 rounded-xl bg-muted object-cover" />;
}

export function AddPhotoTile({
  onFiles,
  disabled,
  className,
  label = "Додати фото",
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  className?: string;
  label?: string;
}) {
  const id = useId();
  return (
    <>
      <input
        id={id}
        type="file"
        accept={PHOTO_ACCEPT}
        multiple
        disabled={disabled}
        className="peer sr-only"
        onChange={(event) => {
          const chosen = [...(event.target.files ?? [])];
          event.target.value = "";
          if (chosen.length > 0) onFiles(chosen);
        }}
      />
      <label
        htmlFor={id}
        className={cn(
          "grid size-20 cursor-pointer place-items-center content-center gap-1 rounded-xl border border-dashed border-input text-2xs font-medium text-muted-foreground transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:pointer-events-none peer-disabled:opacity-50 hover:bg-accent hover:text-foreground",
          className,
        )}
      >
        <span className="flex gap-1" aria-hidden>
          <Camera className="size-5 lg:hidden" />
          <ImagePlus className="size-5 max-lg:hidden" />
        </span>
        {label}
      </label>
    </>
  );
}
