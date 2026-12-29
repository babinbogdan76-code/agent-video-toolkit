import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  ClipboardCheck,
  History,
  Plus,
  SearchX,
  SlidersHorizontal,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader, Row, Rows } from "@/components/layout/page";
import { type FilterField, Filters } from "@/components/list/filters";
import { Pagination } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CellText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FindByCode } from "@/features/products/find-by-code";
import { StockLevel } from "@/features/products/stock-level";
import { StockSummary } from "@/features/stock/stock-summary";
import { dec } from "@/lib/decimal";
import { DAYS_FORMS, VARIANTS_FORMS, formatCount, formatMoney, formatQuantity, variantLabel } from "@/lib/format";
import { stockListSchema } from "@/lib/schemas/stock";
import { cn, wrapLong } from "@/lib/utils";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { isStorageConfigured } from "@/server/env";
import {
  STOCK_PAGE_SIZE,
  type StockListItem,
  listStock,
  listWarehouses,
  stockTotals,
} from "@/server/repositories/stock";
import { categoryOptions } from "@/server/services/categories";

export const metadata: Metadata = { title: "Склад" };

const isLow = (item: StockListItem): boolean =>
  dec(item.min_stock).greaterThan(0) && dec(item.quantity).lessThanOrEqualTo(item.min_stock);

export default async function StockPage({ searchParams }: PageProps<"/stock">) {
  const ctx = await requirePage("stock.view");
  const query = stockListSchema.parse(await searchParams);
  const { list, totals, warehouses, categories } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listStock(tx, ctx, query),
    totals: await stockTotals(tx, ctx, query.warehouse),
    warehouses: await listWarehouses(tx),
    categories: await categoryOptions(tx, ctx),
  }));
  const showCosts = can(ctx, "costs.view");
  const adjust = can(ctx, "stock.adjust");
  const transfer = can(ctx, "stock.transfer") && warehouses.length > 1;
  const filtered = Boolean(query.q || query.category || query.stock !== "all");
  const params = {
    q: query.q,
    warehouse: query.warehouse,
    category: query.category,
    stock: query.stock === "all" ? undefined : query.stock,
    sort: query.sort === "name" ? undefined : query.sort,
  };

  const fields: FilterField[] = [
    ...(warehouses.length > 1
      ? [
          {
            name: "warehouse",
            label: "Склад",
            all: "Усі склади",
            options: warehouses.map(({ id, name }) => ({ value: id, label: name })),
          },
        ]
      : []),
    {
      name: "stock",
      label: "Наявність",
      options: [
        { value: "all", label: "Будь-який залишок" },
        { value: "in", label: "Є в наявності" },
        { value: "low", label: "Закінчується" },
        { value: "out", label: "Немає" },
        { value: "slow", label: "Довго не продається" },
        ...(totals.negative > 0 ? [{ value: "negative", label: "Від'ємний" }] : []),
      ],
    },
    {
      name: "category",
      label: "Категорія",
      all: "Усі категорії",
      options: categories.map(({ id, name }) => ({ value: id, label: name })),
    },
    {
      name: "sort",
      label: "Порядок",
      options: [
        { value: "name", label: "За назвою" },
        { value: "quantity", label: "Спочатку малий залишок" },
        { value: "quantityDesc", label: "Спочатку великий залишок" },
        ...(showCosts ? [{ value: "costDesc", label: "Спочатку найдорожчі запаси" }] : []),
      ],
    },
  ];

  return (
    <>
      <PageHeader
        title="Склад"
        actions={
          <>
            <Button asChild variant="ghost" size="icon" className="lg:hidden">
              <Link href="/stock/movements" aria-label="Журнал рухів">
                <History className="size-[1.375rem]" />
              </Link>
            </Button>
            <Button asChild variant="secondary" className="max-lg:hidden">
              <Link href="/stock/movements">
                <History /> Журнал рухів
              </Link>
            </Button>
            {(adjust || transfer || can(ctx, "inventory.count")) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button className="max-lg:size-11 max-lg:px-0" aria-label="Нова операція">
                    <Plus /> <span className="max-lg:hidden">Операція</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {adjust && <OperationItem type="RECEIPT" icon={<ArrowDownToLine />} label="Надходження" />}
                  {adjust && <OperationItem type="WRITE_OFF" icon={<ArrowUpFromLine />} label="Списання" />}
                  {adjust && <OperationItem type="ADJUSTMENT" icon={<SlidersHorizontal />} label="Виправити залишок" />}
                  {transfer && <OperationItem type="TRANSFER" icon={<ArrowLeftRight />} label="Перемістити" />}
                  {can(ctx, "inventory.count") && (
                    <DropdownMenuItem asChild>
                      <Link href="/inventory">
                        <ClipboardCheck /> Інвентаризація
                      </Link>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      >
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          <SearchField placeholder="Назва, артикул, код" className="lg:max-w-md lg:min-w-72">
            <FindByCode photosEnabled={isStorageConfigured()} />
          </SearchField>
          <Filters fields={fields} />
        </div>
      </PageHeader>

      {!filtered && query.page === 1 && totals.products > 0 && (
        <StockSummary totals={totals} warehouse={query.warehouse} className="mb-5" />
      )}

      {list.items.length > 0 ? (
        <>
          <p className="mb-2 px-1 text-xs text-muted-foreground">{formatCount(list.total, VARIANTS_FORMS)}</p>
          <Rows className="lg:hidden">
            {list.items.map((item) => (
              <Row
                key={item.id}
                href={`/products/${item.product_id}`}
                leading={<ProductThumb id={item.thumb_id} />}
                title={item.product_name}
                subtitle={
                  <>
                    <span className="block truncate">{variantLabel(item) || item.sku}</span>
                    {item.storage_location && <span className="block truncate">{item.storage_location}</span>}
                    {item.idle_days !== null && (
                      <span className="block truncate">{formatCount(item.idle_days, DAYS_FORMS)} без продажів</span>
                    )}
                  </>
                }
                value={<StockLevel quantity={item.quantity} unit={item.unit} low={isLow(item)} />}
                detail={item.cost && !dec(item.cost).isZero() ? formatMoney(item.cost) : undefined}
                className="px-3.5 py-2.5"
              />
            ))}
          </Rows>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>Товар</TableHead>
                  <TableHead>Артикул</TableHead>
                  <TableHead from="wide">Категорія</TableHead>
                  <TableHead>Місце</TableHead>
                  {query.stock === "slow" && <TableHead numeric>Без продажів</TableHead>}
                  <TableHead numeric from="medium">
                    Мінімум
                  </TableHead>
                  <TableHead numeric>Залишок</TableHead>
                  {showCosts && (
                    <TableHead numeric from="medium">
                      Собівартість одиниці
                    </TableHead>
                  )}
                  {showCosts && <TableHead numeric>Вартість запасу</TableHead>}
                </tr>
              </TableHeader>
              <TableBody>
                {list.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="min-w-44">
                      <Link
                        href={`/products/${item.product_id}`}
                        prefetch={false}
                        className="flex items-center gap-3 rounded-lg"
                      >
                        <ProductThumb id={item.thumb_id} className="size-10" />
                        <span className="min-w-0">
                          <span className={cn("line-clamp-2 font-medium", wrapLong(item.product_name))}>
                            {item.product_name}
                          </span>
                          {variantLabel(item) && (
                            <span className="block text-xs text-muted-foreground">{variantLabel(item)}</span>
                          )}
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <CellText>{item.sku}</CellText>
                    </TableCell>
                    <TableCell from="wide" className="text-muted-foreground">
                      {item.category_name ?? "Без категорії"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{item.storage_location}</TableCell>
                    {item.idle_days !== null && (
                      <TableCell numeric>{formatCount(item.idle_days, DAYS_FORMS)}</TableCell>
                    )}
                    <TableCell numeric from="medium" className="text-muted-foreground">
                      {dec(item.min_stock).isZero() ? "–" : formatQuantity(item.min_stock)}
                    </TableCell>
                    <TableCell numeric>
                      <StockLevel quantity={item.quantity} unit={item.unit} low={isLow(item)} />
                    </TableCell>
                    {showCosts && (
                      <TableCell numeric from="medium" className="text-muted-foreground">
                        {dec(item.quantity).greaterThan(0) ? formatMoney(dec(item.cost).div(item.quantity)) : "–"}
                      </TableCell>
                    )}
                    {showCosts && <TableCell numeric>{formatMoney(item.cost)}</TableCell>}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            pathname="/stock"
            params={params}
            page={query.page}
            pageSize={STOCK_PAGE_SIZE}
            total={list.total}
          />
        </>
      ) : filtered || query.page > 1 ? (
        <EmptyState
          icon={SearchX}
          title="Нічого не знайдено"
          description="Спробуйте іншу назву або приберіть частину фільтрів."
        >
          <Button asChild variant="secondary">
            <Link href="/stock">Скинути пошук і фільтри</Link>
          </Button>
        </EmptyState>
      ) : (
        <EmptyState
          icon={Boxes}
          title="На складі ще порожньо"
          description={
            can(ctx, "products.manage")
              ? "Спершу додайте товари в каталог, потім оформіть закупівлю або надходження."
              : "Коли товар надійде, він з'явиться тут."
          }
        >
          <Button asChild>
            <Link href="/products">До каталогу</Link>
          </Button>
        </EmptyState>
      )}
    </>
  );
}

const OperationItem = ({ type, icon, label }: { type: string; icon: React.ReactNode; label: string }) => (
  <DropdownMenuItem asChild>
    <Link href={`/stock/operation?type=${type}`}>
      {icon} {label}
    </Link>
  </DropdownMenuItem>
);
