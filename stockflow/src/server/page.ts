import "server-only";
import { notFound } from "next/navigation";
import { isUuid } from "@/lib/id";
import { AppError } from "@/server/errors";

/** Для сторінок документів: неправильна або чужа адреса показує «не знайдено», а не помилку. */
export async function orNotFound<T>(id: string, load: () => Promise<T>): Promise<T> {
  if (!isUuid(id)) notFound();
  try {
    return await load();
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
}
