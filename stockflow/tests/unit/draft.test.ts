import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_LIFETIME_MS, createDraftStore, draftKey, dropStaleDrafts } from "@/lib/draft";

const EMPTY = { supplier: "", items: [] as { id: string; quantity: string }[] };
const FILLED = { supplier: "s1", items: [{ id: "v1", quantity: "3" }] };
const KEY = draftKey("user-1", "tenant-1", "purchase:new");

/** Сховище браузера: ключі лежать на самому об'єкті, як у справжнього localStorage. */
function fakeStorage(): Storage {
  const methods = {
    getItem(this: Record<string, string>, key: string) {
      return Object.hasOwn(this, key) ? this[key]! : null;
    },
    setItem(this: Record<string, string>, key: string, value: string) {
      this[key] = value;
    },
    removeItem(this: Record<string, string>, key: string) {
      delete this[key];
    },
  };
  return Object.create(methods) as Storage;
}
const keys = () => Object.keys(localStorage);

describe("чернетка форми на пристрої", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", fakeStorage());
    vi.useRealTimers();
  });

  it("повертає введене після нового відкриття, а порожню форму не запам'ятовує", () => {
    const first = createDraftStore(KEY, EMPTY, false);
    expect(first.restored()).toBeNull();
    first.save(EMPTY);
    expect(keys()).toEqual([]);
    first.save(FILLED);
    expect(createDraftStore(KEY, EMPTY, false).restored()?.value).toEqual(FILLED);
    first.save({ items: [], supplier: "" });
    expect(keys(), "повернули все, як було").toEqual([]);
  });

  it("порожня форма, яку щойно відкрили, не стирає збереженого, доки його не показано", () => {
    createDraftStore(KEY, EMPTY, false).save(FILLED);
    const store = createDraftStore(KEY, EMPTY, false);
    store.save(EMPTY);
    store.save(null);
    expect(store.restored()?.value).toEqual(FILLED);
    expect(keys()).toEqual([KEY]);
  });

  it("«Почати спочатку» стирає, але дає повернути; після збереження на сервері нічого не лишається", () => {
    createDraftStore(KEY, EMPTY, false).save(FILLED);
    const store = createDraftStore(KEY, EMPTY, false);
    const heard = vi.fn();
    store.subscribe(heard);
    store.restored();
    const edited = { ...FILLED, supplier: "s2" };
    store.save(edited);
    expect(store.startOver()).toEqual(edited);
    expect(heard).toHaveBeenCalledOnce();
    expect(store.restored()).toBeNull();
    store.save(EMPTY);
    expect(keys()).toEqual([]);
    store.save(edited);
    expect(keys()).toEqual([KEY]);
    store.close();
    store.save(edited);
    expect(keys()).toEqual([]);
  });

  it("форма наявного запису діє, лише доки сам запис не змінився", () => {
    createDraftStore(KEY, FILLED, true).save({ ...FILLED, supplier: "s2" });
    expect(createDraftStore(KEY, { ...FILLED }, true).restored()?.value.supplier).toBe("s2");
    expect(createDraftStore(KEY, { ...FILLED, items: [] }, true).restored(), "запис змінив хтось інший").toBeNull();
    expect(createDraftStore(KEY, EMPTY, false).restored()).toBeNull();
  });

  it("не відновлює простроченого, пошкодженого і того, що не підходить до нової версії форми", () => {
    const restore = () => createDraftStore(KEY, EMPTY, false).restored();
    createDraftStore(KEY, EMPTY, false).save(FILLED);
    vi.useFakeTimers({ now: Date.now() + DRAFT_LIFETIME_MS + 1000 });
    expect(restore()).toBeNull();
    vi.useRealTimers();
    for (const raw of [
      "",
      "null",
      "{",
      "[]",
      "7",
      '{"savedAt":"x","value":{}}',
      JSON.stringify({ savedAt: Date.now(), base: null, value: { supplier: "s", items: "рядок" } }),
      JSON.stringify({ savedAt: Date.now(), base: null, value: null }),
    ]) {
      localStorage.setItem(KEY, raw);
      expect(restore(), raw).toBeNull();
    }
    localStorage.setItem(KEY, JSON.stringify({ savedAt: Date.now(), base: null, value: { supplier: "s1" } }));
    expect(restore()?.value, "нового поля в чернетці ще не було").toEqual({ supplier: "s1", items: [] });
  });

  it("прибирає прострочене і форми попередньої людини, решти не чіпає", () => {
    const foreign = draftKey("user-2", "tenant-1", "purchase:new");
    const old = draftKey("user-1", "tenant-1", "product:new");
    createDraftStore(KEY, EMPTY, false).save(FILLED);
    createDraftStore(foreign, EMPTY, false).save(FILLED);
    localStorage.setItem(
      old,
      JSON.stringify({ savedAt: Date.now() - DRAFT_LIFETIME_MS - 1, base: null, value: FILLED }),
    );
    localStorage.setItem("stockflow:cart:tenant-1:user-2", "{}");
    dropStaleDrafts("user-1");
    expect(keys().sort()).toEqual([KEY, "stockflow:cart:tenant-1:user-2"].sort());
  });

  it("без доступу до сховища форма працює, лише не запам'ятовується", () => {
    vi.stubGlobal("localStorage", undefined);
    const store = createDraftStore(KEY, EMPTY, false);
    expect(store.restored()).toBeNull();
    store.save(FILLED);
    expect(store.startOver()).toEqual(FILLED);
    store.close();
    dropStaleDrafts("user-1");
  });
});
