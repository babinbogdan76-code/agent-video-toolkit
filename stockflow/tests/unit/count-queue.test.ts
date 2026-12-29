import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CountQueueOptions,
  type CountState,
  type PendingCount,
  type Refusal,
  addPending,
  countQueueKey,
  countedOf,
  createCountQueue,
  dropStaleCounts,
  unsavedProducts,
} from "@/features/inventory/count-queue";
import { ApiError, NoResponseError } from "@/lib/api";
import { fakeStorage } from "./support/storage";

const KEY = countQueueKey("user-1", "tenant-1", "count-1");
const LAMP = { id: "lamp", name: "Лампа", unit: "PCS" } as const;
const CUP = { id: "cup", name: "Чашка", unit: "PCS" } as const;

const operation = (change: Partial<PendingCount>): PendingCount => ({
  key: "k1",
  item: LAMP,
  mode: "set",
  quantity: "5",
  before: null,
  at: 1,
  sent: false,
  ...change,
});
const set = (item: PendingCount["item"], quantity: string | null, before: string | null = null) =>
  ({ item, mode: "set", quantity, before }) as const;
const add = (item: PendingCount["item"], before?: string | null) =>
  ({ item, mode: "add", quantity: "1", before }) as const;
const stored = (): PendingCount[] =>
  (JSON.parse(localStorage.getItem(KEY) ?? '{"pending":[]}') as { pending: PendingCount[] }).pending;
const conflict = (counted: string) =>
  new ApiError(409, {
    code: "CONFLICT",
    message: `тим часом уже записано ${counted}`,
    details: { expected_quantity: "9", counted_quantity: counted },
  });

/** Черга й умовний сервер. Відповідь на кожен запит задає тест. */
function open(answer: (sent: PendingCount, attempt: number) => CountState | Error) {
  const sent: PendingCount[] = [];
  const refusals: Refusal[] = [];
  const interruptions: unknown[] = [];
  let active = 0;
  const options: CountQueueOptions = {
    storageKey: KEY,
    send: async (one) => {
      expect(++active, "запити йдуть по одному").toBe(1);
      sent.push(one);
      const reply = answer(one, sent.length);
      await Promise.resolve();
      active--;
      if (reply instanceof Error) throw reply;
      return reply;
    },
    onRefused: (list) => refusals.push(...list),
    onInterrupted: (error) => interruptions.push(error),
  };
  return { queue: createCountQueue(options), reopen: () => createCountQueue(options), sent, refusals, interruptions };
}

describe("підрахунок, якого сервер ще не підтвердив", () => {
  it("сканування без зв'язку об'єднуються, а нове число замінює попереднє", () => {
    let pending = addPending([], operation({ mode: "add", quantity: "1", before: "2" }));
    pending = addPending(pending, operation({ key: "k2", item: CUP }));
    pending = addPending(pending, operation({ key: "k3", mode: "add", quantity: "1", before: "3", at: 7 }));
    expect(pending.map(({ key, item, quantity, at }) => [key, item.id, quantity, at])).toEqual([
      ["k2", "cup", "5", 1],
      ["k1", "lamp", "2", 7],
    ]);
    expect(countedOf(pending[1]!)).toBe("4");
    pending = addPending(pending, operation({ key: "k4", quantity: "9", before: "4" }));
    expect(pending[1]).toMatchObject({ key: "k4", mode: "set", quantity: "9", before: "2" });
    pending = addPending(pending, operation({ key: "k5", mode: "add", quantity: "1", before: "9" }));
    expect(pending[1]).toMatchObject({ mode: "set", quantity: "10", before: "2" });
  });

  it("надіслану операцію не змінює: наступна стає за нею", () => {
    const pending = addPending([operation({ sent: true })], operation({ key: "k2", quantity: "6", before: "5" }));
    expect(pending.map(({ key, quantity }) => [key, quantity])).toEqual([
      ["k1", "5"],
      ["k2", "6"],
    ]);
  });

  it("порахували й скинули, доки сервер про це не знав: записувати нічого", () => {
    expect(addPending([operation({})], operation({ key: "k2", quantity: null, before: "5" }))).toEqual([]);
    expect(addPending([operation({ before: "3" })], operation({ quantity: null, before: "5" }))).toHaveLength(1);
  });

  it("кількість товару з іншої сторінки списку не вигадує", () => {
    const unknown = operation({ mode: "add", quantity: "1", before: undefined });
    expect(countedOf(unknown)).toBeUndefined();
    expect(countedOf(unknown, "4")).toBe("5");
    expect(countedOf(unknown, null)).toBe("1");
    expect(addPending([unknown], operation({ quantity: "7", before: "1" }))[0]).toMatchObject({ before: null });
  });
});

describe("черга запису підрахунків", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", fakeStorage());
    vi.stubGlobal("window", new EventTarget());
  });

  it("спершу лягає на пристрій, а після відповіді сервера зникає з нього", async () => {
    const { queue, sent } = open(() => ({ expected: "4", counted: "5" }));
    queue.add(set(LAMP, "5"));
    expect(stored()).toMatchObject([{ quantity: "5", sent: false }]);
    expect(await queue.write([LAMP.id])).toEqual(["saved"]);
    expect(sent).toMatchObject([{ quantity: "5", sent: true }]);
    expect(stored()).toEqual([]);
    expect(queue.state()).toMatchObject({ pending: [], writing: [] });
    expect(queue.state().results.get(LAMP.id)).toMatchObject({ expected: "4", counted: "5" });
  });

  it("обрив лишає число на пристрої, а після нового відкриття йде той самий ключ", async () => {
    const { queue, reopen, sent, interruptions } = open((_, attempt) =>
      attempt === 1 ? new NoResponseError() : { expected: "4", counted: "5" },
    );
    queue.add(set(LAMP, "5"));
    queue.add(set(CUP, "2"));
    expect(await queue.write([LAMP.id, CUP.id])).toEqual(["unsaved", "unsaved"]);
    expect(sent, "після обриву решту не надсилаємо").toHaveLength(1);
    expect(interruptions).toHaveLength(1);
    expect(queue.state()).toMatchObject({ writing: [], answeredAt: 0 });

    const next = reopen();
    expect(next.state().pending.map(({ item, sent: tried }) => [item.id, tried])).toEqual([
      ["lamp", true],
      ["cup", false],
    ]);
    next.add(set(LAMP, "6", "5"));
    expect(await next.write([LAMP.id, CUP.id])).toEqual(["saved", "saved"]);
    expect(sent.slice(1).map(({ item, quantity }) => [item.id, quantity])).toEqual([
      ["lamp", "5"],
      ["lamp", "6"],
      ["cup", "2"],
    ]);
    expect(sent[1]!.key).toBe(sent[0]!.key);
    expect(new Set(sent.map(({ key }) => key)).size).toBe(3);
    expect(stored()).toEqual([]);
  });

  it("відхилене сервером число не повторює, решту записує, а про відмови каже раз", async () => {
    const { queue, sent, refusals } = open(({ item }) =>
      item.id === LAMP.id ? conflict("7") : { expected: "2", counted: "2" },
    );
    queue.add(set(LAMP, "5"));
    const first = queue.write([LAMP.id]);
    // Доки перший запит летить, товар порахували ще раз. Без першого числа друге нічого не означає.
    queue.add(add(LAMP, "5"));
    queue.add(set(CUP, "2"));
    expect(await Promise.all([first, queue.write([CUP.id])])).toEqual([["refused"], ["saved"]]);
    expect(sent.map(({ item }) => item.id)).toEqual(["lamp", "cup"]);
    expect(refusals.map(({ item }) => item.id)).toEqual(["lamp"]);
    expect(queue.state().results.get(LAMP.id)).toMatchObject({ expected: "9", counted: "7" });
    expect(stored()).toEqual([]);

    queue.add(set(LAMP, "8", "7"));
    expect(queue.state().pending).toHaveLength(1);
  });

  it("інвентаризацію тим часом закрили: числа лишаються на пристрої, а сторінка просить свіжих даних", async () => {
    const closed = new ApiError(409, { code: "CONFLICT", message: "вже завершено", details: { status: "COMPLETED" } });
    const { queue, refusals, interruptions } = open(() => closed);
    queue.add(set(LAMP, "5"));
    expect(await queue.write([LAMP.id])).toEqual(["unsaved"]);
    expect([refusals, interruptions]).toEqual([[], [closed]]);
    expect(stored()).toHaveLength(1);
    expect(queue.state().answeredAt).toBeGreaterThan(0);
    const before = queue.state().pending;
    queue.replace([]);
    expect(stored()).toEqual([]);
    queue.replace(before);
    expect(stored()).toHaveLength(1);
  });

  it("число, яке порахували саме в мить завершення попереднього запису, не застрягає", async () => {
    const { queue, sent } = open(() => ({ expected: "1", counted: "1" }));
    let second: Promise<unknown> | null = null;
    queue.subscribe(() => {
      if (second || sent.length === 0 || queue.state().writing.length > 0) return;
      second = Promise.resolve();
      queue.add(set(CUP, "2"));
      second = queue.write([CUP.id]);
    });
    queue.add(set(LAMP, "1"));
    await queue.write([LAMP.id]);
    await second;
    queue.add(set(LAMP, "3", "1"));
    await queue.write([LAMP.id]);
    expect(sent.map(({ item, quantity }) => [item.id, quantity])).toEqual([
      ["lamp", "1"],
      ["cup", "2"],
      ["lamp", "3"],
    ]);
  });

  it("перед виходом рахує незаписане в усіх інвентаризаціях людини і прибирає з пристрою лише прострочене", () => {
    const keep = (key: string, ...pending: PendingCount[]): void =>
      localStorage.setItem(key, JSON.stringify({ version: 1, pending }));
    const now = Date.now();
    const old = countQueueKey("user-1", "tenant-1", "count-3");
    const foreign = countQueueKey("user-2", "tenant-1", "count-1");
    keep(KEY, operation({ at: now, sent: true }), operation({ key: "k2", at: now, quantity: "6" }));
    keep(countQueueKey("user-1", "tenant-2", "count-2"), operation({ key: "k3", at: now, item: CUP }));
    keep(old, operation({ key: "k4", at: now - 31 * 24 * 60 * 60 * 1000 }));
    keep(foreign, operation({ key: "k5", at: now }));
    expect(unsavedProducts("user-1")).toBe(2);
    dropStaleCounts();
    expect(localStorage.getItem(old)).toBeNull();
    expect(localStorage.getItem(foreign), "чужий підрахунок ще треба записати").not.toBeNull();
    expect(unsavedProducts("user-1")).toBe(2);
    expect(unsavedProducts("user-3")).toBe(0);
  });

  it("давнє, пошкоджене і чуже не показує, а зміни з іншої вкладки бачить", () => {
    const { reopen } = open(() => new NoResponseError());
    localStorage.setItem(KEY, "{");
    expect(reopen().state().pending).toEqual([]);
    const month = 31 * 24 * 60 * 60 * 1000;
    const pending = [operation({ at: Date.now() - month }), operation({ key: "k2", at: Date.now() })];
    localStorage.setItem(KEY, JSON.stringify({ version: 1, pending }));
    expect(
      reopen()
        .state()
        .pending.map(({ key }) => key),
    ).toEqual(["k2"]);

    const queue = reopen();
    const seen = vi.fn();
    const unsubscribe = queue.subscribe(seen);
    const event = (key: string) =>
      Object.assign(new Event("storage"), { key, newValue: JSON.stringify({ version: 1, pending: [] }) });
    window.dispatchEvent(event("stockflow:count:other"));
    expect(queue.state().pending).toHaveLength(1);
    window.dispatchEvent(event(KEY));
    expect(queue.state().pending).toEqual([]);
    expect(seen).toHaveBeenCalledOnce();
    unsubscribe();
  });
});
