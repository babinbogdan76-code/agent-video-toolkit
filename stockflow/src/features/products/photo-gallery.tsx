"use client";

import { ChevronLeft, ChevronRight, Star, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { DELETE } from "@/app/api/photos/[id]/route";
import type { PATCH } from "@/app/api/products/[id]/photos/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { AddPhotoTile, MAX_PHOTOS, uploadPhotos } from "@/features/products/photo-picker";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/utils";

interface PhotoGalleryProps {
  productId: string;
  name: string;
  photos: { id: string; width: number; height: number }[];
  editable: boolean;
}

/** Фото товару: перше є головним, його видно у списках і на касі. */
export function PhotoGallery({ productId, name, photos, editable }: PhotoGalleryProps) {
  const router = useRouter();
  const [current, setCurrent] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const reorder = useAction<typeof PATCH>("PATCH", `/api/products/${productId}/photos`, {
    success: "Головне фото змінено",
    onSuccess: () => setCurrent(0),
  });
  const index = Math.min(current, Math.max(0, photos.length - 1));
  const photo = photos[index];

  const upload = async (files: File[]): Promise<void> => {
    const chosen = files.slice(0, MAX_PHOTOS - photos.length);
    setProgress({ done: 0, total: chosen.length });
    const { failed } = await uploadPhotos(productId, chosen, (done) => setProgress({ done, total: chosen.length }));
    setProgress(null);
    if (failed.length > 0)
      toast.error(failed.length < chosen.length ? "Не все завантажилося" : "Фото не завантажено", {
        description: failed.join("\n"),
        duration: 10_000,
      });
    else toast.success(chosen.length === 1 ? "Фото додано" : "Фото додано до товару");
    if (files.length > chosen.length) toast.info(`У товару може бути не більше ${MAX_PHOTOS} фото.`);
    router.refresh();
  };
  const step = (delta: number): void => setCurrent((index + delta + photos.length) % photos.length);

  if (!photo && !editable) return null;
  return (
    <div className="grid gap-3">
      {photo && (
        <button
          type="button"
          onClick={() => setZoom(true)}
          aria-label="Відкрити фото на весь екран"
          className="block overflow-hidden rounded-2xl border bg-card"
        >
          <ProductThumb
            id={photo.id}
            size="full"
            alt={name}
            eager
            className="aspect-[4/3] h-auto w-full rounded-none object-contain"
          />
        </button>
      )}
      {(photos.length > 1 || editable) && (
        <ul className="-mx-4 scrollbar-none flex gap-2.5 overflow-x-auto px-4 py-0.5 sm:mx-0 sm:flex-wrap sm:px-0.5">
          {photos.map((item, position) => (
            <li key={item.id} className="shrink-0">
              <button
                type="button"
                onClick={() => setCurrent(position)}
                aria-label={`Фото ${position + 1} з ${photos.length}`}
                aria-current={position === index || undefined}
                className={cn(
                  "block rounded-xl border-2 p-0.5",
                  position === index ? "border-foreground" : "border-transparent",
                )}
              >
                <ProductThumb id={item.id} className="size-15" />
              </button>
            </li>
          ))}
          {editable && photos.length < MAX_PHOTOS && (
            <li className="shrink-0 self-center">
              <AddPhotoTile
                disabled={Boolean(progress)}
                onFiles={(files) => void upload(files)}
                label={progress ? `${progress.done} з ${progress.total}` : photo ? "Ще фото" : "Додати фото"}
                className={photo ? "size-16" : "size-24"}
              />
            </li>
          )}
        </ul>
      )}

      {photo && (
        <Dialog open={zoom} onOpenChange={setZoom}>
          <DialogContent aria-describedby={undefined} className="max-h-[96dvh] max-w-3xl overflow-hidden p-0">
            <DialogTitle className="sr-only">Фото товару «{name}»</DialogTitle>
            <div className="relative min-h-0 flex-1 bg-black">
              <ProductThumb
                id={photo.id}
                size="full"
                alt={name}
                className="h-auto max-h-[76dvh] w-full rounded-none bg-black object-contain"
              />
              {photos.length > 1 && (
                <>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label="Попереднє фото"
                    onClick={() => step(-1)}
                    className="absolute top-1/2 left-2 -translate-y-1/2"
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label="Наступне фото"
                    onClick={() => step(1)}
                    className="absolute top-1/2 right-2 -translate-y-1/2"
                  >
                    <ChevronRight />
                  </Button>
                </>
              )}
            </div>
            {editable && (
              <div className="flex flex-wrap gap-2 p-3">
                {index > 0 && (
                  <Button
                    variant="secondary"
                    pending={reorder.pending}
                    onClick={() =>
                      void reorder.run({
                        ids: [photo.id, ...photos.filter((item) => item.id !== photo.id).map((item) => item.id)],
                      })
                    }
                  >
                    <Star /> Зробити головним
                  </Button>
                )}
                <ConfirmAction<typeof DELETE>
                  method="DELETE"
                  url={`/api/photos/${photo.id}`}
                  title="Видалити це фото?"
                  confirmLabel="Видалити"
                  destructive
                  success="Фото видалено"
                  onSuccess={() => setZoom(false)}
                  trigger={
                    <Button variant="destructive-ghost">
                      <Trash2 /> Видалити
                    </Button>
                  }
                />
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
