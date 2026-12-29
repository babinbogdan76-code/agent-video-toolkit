import { Archive, Ellipsis, FileSpreadsheet, FolderTree, Package, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page";
import { type FilterField, Filters } from "@/components/list/filters";
import { Pagination, withParams } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FindByCode } from "@/features/products/find-by-code";
import { ProductList } from "@/features/products/product-list";
import { QuickAdd, QuickAddButton } from "@/features/products/quick-add";
import { productListSchema } from "@/lib/schemas/catalog";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { isStorageConfigured } from "@/server/env";
import { PRODUCTS_PAGE_SIZE, listProducts } from "@/server/repositories/catalog";
import { categoryOptions } from "@/server/services/categories";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Товари" };

const SORTS = [
  { value: "name", label: "За назвою" },
  { value: "newest", label: "Спочатку нові" },
  { value: "updated", label: "Нещодавно змінені" },
  { value: "price", label: "Спочатку дешевші" },
  { value: "priceDesc", label: "Спочатку дорожчі" },
  { value: "quantity", label: "Спочатку малий залишок" },
  { value: "quantityDesc", label: "Спочатку великий залишок" },
];

export default async function ProductsPage({ searchParams }: PageProps<"/products">) {
  const ctx = await requirePage("products.view");
  const query = productListSchema.parse(await searchParams);
  const { list, categories, suppliers } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listProducts(tx, ctx, query),
    categories: await categoryOptions(tx, ctx),
    suppliers: can(ctx, "suppliers.view") ? await supplierOptions(tx, query.supplier) : [],
  }));
  const manage = can(ctx, "products.manage");
  const photosEnabled = isStorageConfigured();
  const params = {
    q: query.q,
    category: query.category,
    supplier: query.supplier,
    stock: query.stock === "all" ? undefined : query.stock,
    archived: query.archived,
    sort: query.sort === "name" ? undefined : query.sort,
  };
  const filtered = Boolean(query.q || query.category || query.supplier || query.stock !== "all");
  // У порожньому каталозі додавання пропонує сама сторінка, друга така кнопка в шапці зайва.
  const empty = list.items.length === 0 && !filtered && query.page === 1;

  const fields: FilterField[] = [
    {
      name: "stock",
      label: "Наявність",
      options: [
        { value: "all", label: "Будь-яка наявність" },
        { value: "in", label: "Є в наявності" },
        { value: "low", label: "Закінчується" },
        { value: "out", label: "Немає в наявності" },
      ],
    },
    {
      name: "category",
      label: "Категорія",
      all: "Усі категорії",
      options: categories.map(({ id, name }) => ({ value: id, label: name })),
    },
    ...(suppliers.length > 0
      ? [
          {
            name: "supplier",
            label: "Постачальник",
            all: "Усі постачальники",
            options: suppliers.map(({ id, name }) => ({ value: id, label: name })),
          },
        ]
      : []),
    { name: "sort", label: "Порядок", options: SORTS },
  ];

  return (
    <QuickAdd photosEnabled={photosEnabled}>
      <PageHeader
        title={query.archived ? "Архів товарів" : "Товари"}
        back={query.archived ? { href: "/products", label: "Товари" } : undefined}
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Інші дії">
                  <Ellipsis className="size-6" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {manage && (
                  <DropdownMenuItem asChild>
                    <Link href="/products/categories">
                      <FolderTree /> Категорії
                    </Link>
                  </DropdownMenuItem>
                )}
                {(can(ctx, "data.import") || can(ctx, "data.export")) && (
                  <DropdownMenuItem asChild>
                    <Link href="/data">
                      <FileSpreadsheet /> Імпорт та експорт
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link href={query.archived ? "/products" : "/products?archived=1"}>
                    <Archive /> {query.archived ? "До каталогу" : "Архів"}
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {manage && !query.archived && !empty && <QuickAddButton />}
          </>
        }
      >
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          <SearchField placeholder="Назва, артикул, код" className="lg:max-w-md lg:min-w-72">
            <FindByCode photosEnabled={photosEnabled} />
          </SearchField>
          <Filters fields={fields} />
        </div>
      </PageHeader>

      {list.items.length > 0 ? (
        <>
          <ProductList
            items={list.items}
            total={list.total}
            categories={categories}
            suppliers={suppliers.filter((supplier) => !supplier.archived)}
            archived={Boolean(query.archived)}
          />
          <Pagination
            pathname="/products"
            params={params}
            page={query.page}
            pageSize={PRODUCTS_PAGE_SIZE}
            total={list.total}
          />
        </>
      ) : !empty ? (
        <EmptyState
          icon={SearchX}
          title="Нічого не знайдено"
          description="Спробуйте іншу назву або приберіть частину фільтрів."
        >
          <Button asChild variant="secondary">
            <Link href={withParams("/products", { archived: query.archived })}>Скинути пошук і фільтри</Link>
          </Button>
        </EmptyState>
      ) : query.archived ? (
        <EmptyState
          icon={Archive}
          title="Архів порожній"
          description="Тут зберігаються товари, які ви більше не продаєте."
        />
      ) : (
        <EmptyState
          icon={Package}
          title="У каталозі ще немає товарів"
          description={
            manage
              ? "Додайте перший товар: досить назви та ціни. Якщо маєте список у таблиці, завантажте його одним файлом."
              : "Коли їх додадуть, вони з'являться тут."
          }
        >
          {manage && <QuickAddButton wide />}
          {can(ctx, "data.import") && (
            <Button asChild variant="secondary">
              <Link href="/data">Завантажити з таблиці</Link>
            </Button>
          )}
        </EmptyState>
      )}
    </QuickAdd>
  );
}
