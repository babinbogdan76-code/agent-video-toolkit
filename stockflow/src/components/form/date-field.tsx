"use client";

import type { FieldValues } from "react-hook-form";
import { TextField } from "@/components/form/fields";

type DateFieldProps<V extends FieldValues, T> = Omit<React.ComponentProps<typeof TextField<V, T>>, "type">;

/** Системний вибір дати: на iPhone це звичний календар. */
export const DateField = <V extends FieldValues, T>(props: DateFieldProps<V, T>) => (
  <TextField {...props} type="date" />
);
