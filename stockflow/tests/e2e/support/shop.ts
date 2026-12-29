import { randomInt, randomUUID } from "node:crypto";
import { type APIRequestContext, type APIResponse, request } from "@playwright/test";
import pg from "pg";
import { today } from "../../support/dates";
import { BASE_URL, DATABASE_URL } from "./server";

export const PASSWORD = "довга-фраза-для-входу-42";

export async function query<T extends pg.QueryResultRow>(text: string, values: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}

/** Різні люди в інтернеті мають різні адреси, тож обмеження частоти рахуються для кожного тесту окремо. */
export const visitorHeaders = (): Record<string, string> => ({
  "x-real-ip": `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`,
});

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type StorageState = Awaited<ReturnType<APIRequestContext["storageState"]>>;

/** Користувач, який працює через той самий HTTP API, що й застосунок. Готує дані й грає роль другого пристрою. */
export class Client {
  constructor(readonly http: APIRequestContext) {}

  static async open(storageState?: StorageState): Promise<Client> {
    return new Client(
      await request.newContext({
        baseURL: BASE_URL,
        storageState,
        extraHTTPHeaders: { origin: BASE_URL, ...visitorHeaders() },
      }),
    );
  }

  static async login(email: string, password = PASSWORD): Promise<Client> {
    const client = await Client.open();
    await client.call("POST", "/api/auth/login", { email, password });
    return client;
  }

  send(method: Method, path: string, body?: unknown, key: string = randomUUID()): Promise<APIResponse> {
    return this.http.fetch(path, { method, data: body, headers: { "idempotency-key": key } });
  }

  async call<T = { id: string }>(method: Method, path: string, body?: unknown, key?: string): Promise<T> {
    const response = await this.send(method, path, body, key);
    if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`);
    return (await response.json()) as T;
  }
}

export interface Product {
  id: string;
  variantId: string;
  name: string;
  price: string;
}

const EMPTY_VARIANT = {
  sku: "",
  barcode: "",
  color: "",
  size: "",
  model: "",
  configuration: "",
  purchasePrice: "",
  purchaseCurrency: "UAH",
  salePrice: "",
  saleCurrency: "UAH",
  minStock: "0",
  weightKg: "",
  storageLocation: "",
  openingQuantity: "",
};

/** Крамниця з власником. Кожен тест має свою, тому тести не заважають одне одному. */
export class Shop extends Client {
  private constructor(
    http: APIRequestContext,
    readonly name: string,
    readonly email: string,
    readonly tenantId: string,
    readonly warehouseId: string,
  ) {
    super(http);
  }

  static async create(): Promise<Shop> {
    const { http } = await Client.open();
    const id = randomUUID().slice(0, 8);
    const name = `Крамниця ${id}`;
    const email = `owner-${id}@example.test`;
    await new Client(http).call("POST", "/api/auth/register", {
      name: "Олена Власник",
      organizationName: name,
      email,
      password: PASSWORD,
    });
    const [row] = await query<{ tenant_id: string; id: string }>(
      "SELECT w.tenant_id, w.id FROM warehouses w JOIN organizations o ON o.id = w.tenant_id WHERE o.name = $1",
      [name],
    );
    return new Shop(http, name, email, row!.tenant_id, row!.id);
  }

  async product(
    options: { name?: string; price?: string; cost?: string; quantity?: string; categoryId?: string } & Partial<
      typeof EMPTY_VARIANT
    > = {},
  ): Promise<Product> {
    const {
      name = `Товар ${randomUUID().slice(0, 6)}`,
      price = "150",
      cost = "60",
      quantity = "10",
      categoryId = "",
      ...variant
    } = options;
    const created = await this.call<{ id: string; variantIds: string[] }>("POST", "/api/products", {
      name,
      description: "",
      categoryId,
      supplierId: "",
      unit: "PCS",
      notes: "",
      variants: [{ ...EMPTY_VARIANT, ...variant, purchasePrice: cost, salePrice: price, openingQuantity: quantity }],
    });
    return { id: created.id, variantId: created.variantIds[0]!, name, price };
  }

  async warehouse(name: string): Promise<string> {
    return (await this.call("POST", "/api/warehouses", { name, address: "" })).id;
  }

  async supplier(name = "Гончарня", currency = "UAH"): Promise<string> {
    return (
      await this.call("POST", "/api/suppliers", {
        name,
        contactName: "",
        phone: "",
        email: "",
        address: "",
        currency,
        notes: "",
      })
    ).id;
  }

  /** Замовлена закупівля, яку ще не отримали. */
  async purchase(product: Product, options: { shipping?: string; place?: boolean } = {}): Promise<string> {
    const { shipping, place = true } = options;
    const { id } = await this.call("POST", "/api/purchases", {
      supplierId: await this.supplier(),
      warehouseId: this.warehouseId,
      orderDate: today(),
      expectedDate: "",
      currency: "UAH",
      exchangeRate: "1",
      allocationMethod: "BY_VALUE",
      comment: "",
      items: [{ variantId: product.variantId, quantity: "10", unitPrice: "60" }],
      costs: shipping ? [{ type: "SHIPPING", amount: shipping, currency: "UAH", exchangeRate: "1", comment: "" }] : [],
      place,
    });
    return id;
  }

  sell(
    product: Product,
    quantity = "1",
    total = String(Number(product.price) * Number(quantity)),
    key?: string,
    client: Client = this,
  ): Promise<APIResponse> {
    return client.send(
      "POST",
      "/api/sales",
      {
        warehouseId: this.warehouseId,
        items: [{ variantId: product.variantId, quantity, discount: null }],
        discount: null,
        payments: [{ method: "CASH", amount: total }],
        cashReceived: "",
        comment: "",
        expectedTotal: total,
      },
      key,
    );
  }

  /** Працівник із вказаною роллю, який прийняв запрошення. */
  async employee(
    role: "ADMIN" | "MANAGER" | "EMPLOYEE",
    name = "Іван Працівник",
  ): Promise<{ client: Client; email: string; memberId: string }> {
    const email = `${role.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`;
    const [row] = await query<{ id: string }>("SELECT id FROM roles WHERE tenant_id = $1 AND key = $2", [
      this.tenantId,
      role,
    ]);
    const { url } = await this.call<{ url: string }>("POST", "/api/users/invitations", { email, roleId: row!.id });
    const client = await Client.open();
    await client.call("POST", "/api/invitations/accept", { token: url.split("/").pop(), name, password: PASSWORD });
    const [member] = await query<{ id: string }>(
      "SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1",
      [email],
    );
    return { client, email, memberId: member!.id };
  }

  /** Залишок на одному складі або на всіх разом. */
  async stock(product: Product, warehouseId: string | null = null): Promise<number> {
    const [row] = await query<{ quantity: string }>(
      `SELECT COALESCE(SUM(quantity), 0) AS quantity FROM stock_balances
        WHERE variant_id = $1 AND ($2::uuid IS NULL OR warehouse_id = $2)`,
      [product.variantId, warehouseId],
    );
    return Number(row!.quantity);
  }

  async salesCount(): Promise<number> {
    const [row] = await query<{ count: string }>("SELECT COUNT(*) FROM sales WHERE tenant_id = $1", [this.tenantId]);
    return Number(row!.count);
  }
}
