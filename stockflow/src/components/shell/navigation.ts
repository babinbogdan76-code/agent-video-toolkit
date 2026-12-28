import {
  ArrowLeftRight,
  Boxes,
  Calculator,
  ChartColumn,
  ClipboardCheck,
  House,
  type LucideIcon,
  Package,
  ReceiptText,
  Settings,
  ShoppingBag,
  Truck,
  Undo2,
  Users,
  Wallet,
  HandCoins,
} from "lucide-react";
import type { PermissionKey } from "@/lib/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Досить будь-якого з дозволів. Без списку пункт бачать усі. */
  needs?: readonly PermissionKey[];
  description?: string;
}

export const HOME: NavItem = { href: "/", label: "Головна", icon: House };
export const PRODUCTS: NavItem = { href: "/products", label: "Товари", icon: Package, needs: ["products.view"] };
export const SELL: NavItem = { href: "/sale", label: "Продаж", icon: ShoppingBag, needs: ["sales.create"] };
export const STOCK: NavItem = { href: "/stock", label: "Склад", icon: Boxes, needs: ["stock.view"] };
export const RECEIPTS: NavItem = {
  href: "/sales",
  label: "Чеки",
  icon: ReceiptText,
  needs: ["sales.create", "sales.viewAll"],
  description: "Історія продажів",
};

export const NAV_GROUPS: readonly { title: string; items: readonly NavItem[] }[] = [
  {
    title: "Облік",
    items: [
      PRODUCTS,
      STOCK,
      {
        href: "/inventory",
        label: "Інвентаризація",
        icon: ClipboardCheck,
        needs: ["inventory.count"],
        description: "Звірка залишків із полицею",
      },
    ],
  },
  {
    title: "Продажі",
    items: [
      RECEIPTS,
      {
        href: "/returns",
        label: "Повернення",
        icon: Undo2,
        needs: ["returns.create", "sales.viewAll"],
        description: "Повернення, обмін і брак",
      },
    ],
  },
  {
    title: "Закупівлі",
    items: [
      {
        href: "/purchases",
        label: "Закупівлі",
        icon: Truck,
        needs: ["purchases.view"],
        description: "Замовлення та отримання",
      },
      {
        href: "/suppliers",
        label: "Постачальники",
        icon: Users,
        needs: ["suppliers.view"],
        description: "Контакти й борги",
      },
      {
        href: "/calculator",
        label: "Калькулятор імпорту",
        icon: Calculator,
        needs: ["purchases.view"],
        description: "Собівартість товару з доставкою",
      },
    ],
  },
  {
    title: "Гроші",
    items: [
      {
        href: "/finance",
        label: "Фінанси",
        icon: Wallet,
        needs: ["finance.view"],
        description: "Прибуток, рух грошей, борги",
      },
      {
        href: "/expenses",
        label: "Витрати",
        icon: HandCoins,
        needs: ["finance.view"],
        description: "Оренда, реклама, доставка",
      },
      {
        href: "/reports",
        label: "Звіти",
        icon: ChartColumn,
        needs: ["finance.view"],
        description: "Товари та категорії за прибутком",
      },
    ],
  },
  {
    title: "Керування",
    items: [
      {
        href: "/data",
        label: "Імпорт та експорт",
        icon: ArrowLeftRight,
        needs: ["data.import", "data.export"],
        description: "CSV та Excel",
      },
      { href: "/settings", label: "Налаштування", icon: Settings, description: "Профіль, вигляд, параметри обліку" },
    ],
  },
];

export const isAllowed = (item: NavItem, permissions: readonly PermissionKey[]): boolean =>
  !item.needs || item.needs.some((key) => permissions.includes(key));

export const isActive = (href: string, pathname: string): boolean =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
