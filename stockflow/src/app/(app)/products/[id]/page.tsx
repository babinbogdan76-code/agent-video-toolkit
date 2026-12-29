import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Archive, SlidersHorizontal } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/feedback/notice";
import { Figure } from "@/components/figure";
import { Columns, Fact, Facts, PageHeader, Row, Section, Stack } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PhotoGallery } from "@/features/products/photo-gallery";
import { ProductActions } from "@/features/products/product-actions";
import { StockLevel } from "@/features/products/stock-level";
import { Movements } from "@/features/stock/movements";
import { dec, sum } from "@/lib/decimal";
import { convert } from "@/lib/domain/currency";
import { margin, markup } from "@/lib/domain/finance";
import { formatDate, formatMoney, formatPercent, formatQuantity, variantLabel } from "@/lib/format";
import { UNIT_INFO } from "@/lib/units";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { isStorageConfigured } from "@/server/env";
import { orNotFound } from "@/server/page";
import { listMovements } from "@/server/repositories/stock";
import { type ProductDetails, getProduct } from "@/server/services/products";
import { loadRates } from "@/server/services/rates";

export const metadata: Metadata = { title: "Товар" };

const RECENT = 8;

export default async function ProductPage({ params }: PageProps<"/products/[id]">) {
  const ctx = await requirePage("products.view");
  const { id } = await params;
  const { product, movements, warehouses, rates } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => ({
      product: await getProduct(tx, ctx, id),
      movements: can(ctx, "stock.view") ? await listMovements(tx, ctx, { q: "", product: id }, RECENT) : null,
      warehouses: await tx.warehouse.count({ where: { archivedAt: null } }),
      rates: await loadRates(tx, ctx),
    })),
  );
  const { timezone } = ctx.settings;
  const archived = Boolean(product.archivedAt);
  const variants = product.variants.filter((variant) => !variant.archivedAt || !dec(variant.quantity).isZero());
  const single = variants.length === 1 ? variants[0]! : null;
  const quantity = sum(variants.map((variant) => variant.quantity));
  const stockCost = variants.every((variant) => variant.stockCost !== null)
    ? sum(variants.map((variant) => variant.stockCost!))
    : null;
  const low = variants.some(
    (variant) => dec(variant.minStock).greaterThan(0) && dec(variant.quantity).lessThanOrEqualTo(variant.minStock),
  );
  const stock = variants.flatMap((variant) =>
    variant.warehouses.map((warehouse) => ({ ...warehouse, variant: variantLabel(variant) })),
  );
  const operation = (type: string): string =>
    `/stock/operation?type=${type}${single ? `&variant=${single.id}` : `&product=${product.id}`}`;

  return (
    <>
      <PageHeader
        title={product.name}
        back={{ href: archived ? "/products?archived=1" : "/products", label: "Товари" }}
        actions={<ProductActions id={product.id} archived={archived} />}
      />
      <Columns>
        <Stack className="max-xl:contents">
          {archived && (
            <Notice title="Товар в архіві">
              <Archive aria-hidden className="mr-1 inline size-4" /> Його не видно в каталозі та на касі. Щоб змінити
              або продати його, поверніть товар з архіву через меню.
            </Notice>
          )}
          <PhotoGallery
            productId={product.id}
            name={product.name}
            photos={product.attachments}
            editable={can(ctx, "products.manage") && !archived && isStorageConfigured()}
          />
          {single ? (
            <SingleVariant variant={single} unit={product.unit} rates={rates} />
          ) : (
            <VariantList variants={variants} unit={product.unit} />
          )}
          {movements && (
            <Section
              title="Останні рухи"
              className="max-xl:order-2"
              flush
              actions={
                movements.items.length > 0 && (
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/stock/movements?product=${product.id}`}>Уся історія</Link>
                  </Button>
                )
              }
            >
              {movements.items.length > 0 ? (
                <Movements
                  items={movements.items}
                  timezone={timezone}
                  showProduct={false}
                  showWarehouse={warehouses > 1}
                  compact
                />
              ) : (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">Товар ще не надходив на склад.</p>
              )}
            </Section>
          )}
        </Stack>

        <Stack className="max-xl:contents">
          <Section title="Залишок" className="max-xl:order-1">
            <div className="flex items-end justify-between gap-4">
              <StockLevel quantity={quantity} unit={product.unit} low={low} className="text-2xl font-display" />
              {stockCost && !stockCost.isZero() && (
                <p className="text-right text-xs text-muted-foreground">за собівартістю {formatMoney(stockCost)}</p>
              )}
            </div>
            {stock.length > 1 && (
              <Facts className="mt-3 border-t pt-3">
                {stock.map((item, index) => (
                  <Fact key={index} label={item.variant ? `${item.variant}, ${item.name}` : item.name}>
                    {formatQuantity(item.quantity, product.unit)}
                  </Fact>
                ))}
              </Facts>
            )}
            {!archived && (can(ctx, "stock.adjust") || can(ctx, "stock.transfer")) && (
              <div className="mt-4 flex flex-wrap gap-2 *:flex-1">
                {can(ctx, "stock.adjust") && (
                  <>
                    <OperationLink href={operation("RECEIPT")} icon={<ArrowDownToLine />} label="Надходження" />
                    <OperationLink href={operation("WRITE_OFF")} icon={<ArrowUpFromLine />} label="Списання" />
                    <OperationLink href={operation("ADJUSTMENT")} icon={<SlidersHorizontal />} label="Виправити" />
                  </>
                )}
                {can(ctx, "stock.transfer") && (
                  <OperationLink href={operation("TRANSFER")} icon={<ArrowLeftRight />} label="Перемістити" />
                )}
              </div>
            )}
          </Section>

          <Section title="Про товар" className="max-xl:order-3">
            <Facts>
              <Fact label="Категорія">
                {product.category
                  ? [product.category.parent?.name, product.category.name].filter(Boolean).join(" / ")
                  : "Без категорії"}
              </Fact>
              {can(ctx, "suppliers.view") && (
                <Fact label="Постачальник">
                  {product.supplier ? (
                    <Link
                      href={`/suppliers/${product.supplier.id}`}
                      className="underline decoration-border underline-offset-4 hover:decoration-foreground"
                    >
                      {product.supplier.name}
                    </Link>
                  ) : (
                    "Не вказано"
                  )}
                </Fact>
              )}
              <Fact label="Одиниця виміру">{UNIT_INFO[product.unit].name}</Fact>
              <Fact label="Додано">
                {formatDate(product.createdAt, timezone)}
                {product.createdBy && (
                  <span className="block text-xs text-muted-foreground">{product.createdBy.name}</span>
                )}
              </Fact>
              <Fact label="Змінено">{formatDate(product.updatedAt, timezone)}</Fact>
            </Facts>
            {product.description && (
              <p className="mt-3 border-t pt-3 text-sm break-words whitespace-pre-line">{product.description}</p>
            )}
            {product.notes && (
              <p className="mt-3 border-t pt-3 text-sm break-words whitespace-pre-line text-muted-foreground">
                <span className="block text-xs font-medium">Примітки</span>
                {product.notes}
              </p>
            )}
            <p className="mt-3 border-t pt-3 text-2xs break-all text-muted-foreground">ID: {product.id}</p>
          </Section>
        </Stack>
      </Columns>
    </>
  );
}

const OperationLink = ({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) => (
  <Button asChild variant="secondary">
    <Link href={href}>
      {icon} {label}
    </Link>
  </Button>
);

type Variant = ProductDetails["variants"][number];

function SingleVariant({
  variant,
  unit,
  rates,
}: {
  variant: Variant;
  unit: ProductDetails["unit"];
  rates: Awaited<ReturnType<typeof loadRates>>;
}) {
  const known = (currency: Variant["saleCurrency"]): boolean => currency === "UAH" || Boolean(rates[currency]);
  const comparable =
    variant.purchasePrice &&
    !dec(variant.purchasePrice).isZero() &&
    known(variant.saleCurrency) &&
    known(variant.purchaseCurrency);
  const price = comparable ? convert(variant.salePrice, variant.saleCurrency, "UAH", rates) : null;
  const cost = comparable ? convert(variant.purchasePrice!, variant.purchaseCurrency, "UAH", rates) : null;
  return (
    <Section title="Ціна та облік">
      <div className="@container flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <p>
          <span className="block text-xs text-muted-foreground">Ціна продажу</span>
          <Figure className="fit-3xl">{formatMoney(variant.salePrice, variant.saleCurrency)}</Figure>
        </p>
        {price && cost && (
          <p className="text-sm text-muted-foreground">
            Націнка {formatPercent(markup(price, cost))}, маржа {formatPercent(margin(price, cost))}
          </p>
        )}
      </div>
      <Facts className="mt-4 border-t pt-4">
        {variant.purchasePrice && (
          <Fact label="Закупівельна ціна">{formatMoney(variant.purchasePrice, variant.purchaseCurrency)}</Fact>
        )}
        {variant.unitCost && (
          <Fact label="Собівартість одиниці" hint="За фактичними надходженнями">
            {formatMoney(variant.unitCost)}
          </Fact>
        )}
        {variantLabel(variant) && <Fact label="Варіант">{variantLabel(variant)}</Fact>}
        <Fact label="Артикул">{variant.sku}</Fact>
        <Fact label="Штрихкод">{variant.barcode ?? "Немає"}</Fact>
        <Fact label="Мінімальний залишок">
          {dec(variant.minStock).isZero() ? "Не вказано" : formatQuantity(variant.minStock, unit)}
        </Fact>
        <Fact label="Місце зберігання">{variant.storageLocation ?? "Не вказано"}</Fact>
        {variant.weightKg && <Fact label="Вага одиниці">{formatQuantity(variant.weightKg)} кг</Fact>}
      </Facts>
    </Section>
  );
}

function VariantList({ variants, unit }: { variants: Variant[]; unit: ProductDetails["unit"] }) {
  return (
    <Section title={`Варіанти (${variants.length})`} flush>
      <ul className="divide-y">
        {variants.map((variant) => (
          <Row
            key={variant.id}
            title={
              <>
                {variantLabel(variant) || variant.sku} {variant.archivedAt && <Badge>В архіві</Badge>}
              </>
            }
            subtitle={
              <>
                {[variant.sku, variant.barcode, variant.storageLocation].filter(Boolean).join(", ")}
                {variant.purchasePrice && (
                  <span className="block">
                    Закупівля {formatMoney(variant.purchasePrice, variant.purchaseCurrency)}
                  </span>
                )}
                {variant.unitCost && <span className="block">Собівартість {formatMoney(variant.unitCost)}</span>}
              </>
            }
            value={formatMoney(variant.salePrice, variant.saleCurrency)}
            detail={
              <StockLevel
                quantity={variant.quantity}
                unit={unit}
                low={dec(variant.minStock).greaterThan(0) && dec(variant.quantity).lessThanOrEqualTo(variant.minStock)}
              />
            }
          />
        ))}
      </ul>
    </Section>
  );
}
