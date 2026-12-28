import { z } from "zod";
import type { PermissionKey } from "@/lib/permissions";

interface Dataset {
  key: string;
  name: string;
  description: string;
  /** Дозволи на додачу до data.export: вивантажити можна лише те, що користувач і так бачить на екрані. */
  permissions: readonly PermissionKey[];
  /** Чи обмежується вивантаження періодом. */
  period: boolean;
}

export const EXPORT_DATASETS = [
  {
    key: "products",
    name: "Товари",
    description: "Картки товарів і варіантів. Файл можна змінити й завантажити назад",
    permissions: ["products.view"],
    period: false,
  },
  {
    key: "stock",
    name: "Залишки",
    description: "Кількість і вартість товарів на кожному складі",
    permissions: ["stock.view"],
    period: false,
  },
  {
    key: "movements",
    name: "Рух товарів",
    description: "Журнал усіх складських операцій",
    permissions: ["stock.view"],
    period: true,
  },
  {
    key: "sales",
    name: "Продажі",
    description: "Чеки з товарами, знижками та поверненнями",
    permissions: ["sales.viewAll"],
    period: true,
  },
  {
    key: "purchases",
    name: "Закупівлі",
    description: "Закупівлі з товарами, додатковими витратами та оплатами",
    permissions: ["purchases.view"],
    period: true,
  },
  {
    key: "expenses",
    name: "Витрати",
    description: "Усі витрати з категоріями та оплатою",
    permissions: ["finance.view"],
    period: true,
  },
  {
    key: "report-profit",
    name: "Звіт про прибуток",
    description: "Виручка, собівартість, витрати та прибуток за днями або місяцями",
    permissions: ["finance.view"],
    period: true,
  },
  {
    key: "report-products",
    name: "Прибутковість товарів",
    description: "Виручка, прибуток і маржа кожного товару",
    permissions: ["finance.view"],
    period: true,
  },
  {
    key: "report-categories",
    name: "Прибутковість категорій",
    description: "Виручка, прибуток і маржа кожної категорії",
    permissions: ["finance.view"],
    period: true,
  },
] as const satisfies readonly Dataset[];

export type ExportDataset = (typeof EXPORT_DATASETS)[number]["key"];

export const exportQuerySchema = z.object({
  format: z.enum(["csv", "xlsx"]).default("xlsx"),
  period: z.string().max(20).optional(),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
  warehouse: z.uuid().optional().catch(undefined),
});
