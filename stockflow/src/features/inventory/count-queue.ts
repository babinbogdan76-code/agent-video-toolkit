import { ApiError } from "@/lib/api";
import { dec } from "@/lib/decimal";
import { DEVICE_PREFIX, deviceKeys, readDevice, writeDevice } from "@/lib/device";
import { newId } from "@/lib/id";
import type { Unit } from "@/lib/units";

const PREFIX = `${DEVICE_PREFIX}count:`;
/** Стільки ж часу сервер пам'ятає ключі операцій. Пізніше він уже не відрізнив би повтор від нового запису. */
const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface CountState {
  expected: string;
  counted: string | null;
}

/** Мінімум, потрібний для запису: рядок списку і товар зі сканера мають різну будову. */
export interface Countable {
  id: string;
  name: string;
  unit: Unit;
}

/** Підрахунок, запис якого сервер ще не підтвердив. */
export interface PendingCount {
  /** Ключ операції: скільки разів її не надсилай, сервер запише один раз. */
  key: string;
  item: Countable;
  mode: "set" | "add";
  /** null повертає товар до непорахованих. */
  quantity: string | null;
  /** Що було записано, коли людина рахувала. Немає поля: пристрій цього не знав. */
  before?: string | null;
  at: number;
  /** Запит уже йшов на сервер. Чи його виконано, невідомо, тож змінювати таку операцію не можна. */
  sent: boolean;
}

/**
 * Число, яке людина бачить, доки сервер не відповів. `known`: що записано за даними сторінки. undefined: додано до
 * невідомого, тож показати можна лише саму добавку.
 */
export const countedOf = (
  { mode, quantity, before }: PendingCount,
  known?: string | null,
): string | null | undefined => {
  if (mode === "set") return quantity;
  const start = before === undefined ? known : before;
  return start === undefined ? undefined : add(start, quantity);
};

const add = (value: string | null, more: string | null): string => dec(value).plus(dec(more)).toFixed();

/** Те, що ще не надсилали, об'єднується: десять сканувань одного товару без зв'язку стають одним записом. */
export function addPending(pending: readonly PendingCount[], next: PendingCount): PendingCount[] {
  const last = pending.findLast(({ item }) => item.id === next.item.id);
  if (!last || last.sent) return [...pending, next];
  const merged: PendingCount =
    next.mode === "set"
      ? { ...next, before: last.before ?? null }
      : { ...last, quantity: add(last.quantity, next.quantity), at: next.at };
  const others = pending.filter((operation) => operation !== last);
  // Порахували й передумали, а сервер про це ще не знає: записувати нічого.
  return merged.quantity === null && merged.before === null ? others : [...others, merged];
}

const parse = (raw: string | null): readonly PendingCount[] => {
  try {
    const stored = JSON.parse(raw ?? "null") as { version: number; pending: PendingCount[] } | null;
    if (stored?.version === 1) return stored.pending.filter(({ at }) => Date.now() - at < LIFETIME_MS);
  } catch {
    // пошкоджений запис
  }
  return [];
};

export interface CountingState {
  pending: readonly PendingCount[];
  /** Товари, підрахунок яких саме записується. Решту з pending не записано. */
  writing: readonly string[];
  /** Відповіді сервера: вони новіші за дані, з якими відкрито сторінку. */
  results: ReadonlyMap<string, CountState & { at: number }>;
  /** Коли сервер востаннє щось записав або відхилив. */
  answeredAt: number;
}

export const NOTHING_COUNTED: CountingState = { pending: [], writing: [], results: new Map(), answeredAt: 0 };

/** Відмова стосується самого числа: повтор нічого не змінить. Решту помилок варто спробувати ще раз пізніше. */
const isFinal = (error: unknown): error is ApiError =>
  error instanceof ApiError && ["CONFLICT", "NOT_FOUND", "VALIDATION"].includes(error.code) && !isClosed(error);

/** Інвентаризацію вже завершено або скасовано: незаписане лишається на пристрої, щоб людина його побачила. */
const isClosed = (error: unknown): boolean =>
  error instanceof ApiError && typeof error.details === "object" && error.details !== null && "status" in error.details;

const actualState = ({ details }: ApiError): CountState | null => {
  const row = details as { expected_quantity: string; counted_quantity: string | null } | undefined;
  return row?.expected_quantity === undefined
    ? null
    : { expected: row.expected_quantity, counted: row.counted_quantity };
};

export interface Refusal {
  item: Countable;
  error: ApiError;
}

export interface CountQueueOptions {
  storageKey: string;
  send: (operation: PendingCount) => Promise<CountState>;
  /** Сервер не прийняв ці числа: їх треба порахувати ще раз. */
  onRefused: (refusals: Refusal[]) => void;
  /** Записати зараз не вдалося. Числа лишаються на пристрої. */
  onInterrupted: (error: unknown) => void;
}

/** refused: сервер не прийняв число. unsaved: воно лише на цьому пристрої. */
export type CountOutcome = "saved" | "refused" | "unsaved";

export interface CountQueue {
  subscribe: (listener: () => void) => () => void;
  state: () => CountingState;
  /** Запам'ятовує підрахунок на пристрої. Сервер про нього дізнається лише після write. */
  add: (operation: Pick<PendingCount, "item" | "mode" | "quantity" | "before">) => void;
  /** Записує підрахунки цих товарів і відповідає, чим закінчилося для кожного. */
  write: (ids: readonly string[]) => Promise<CountOutcome[]>;
  /** Замінює незаписане: порожній список забуває його, а попередній повертає. */
  replace: (pending: readonly PendingCount[]) => void;
}

export const countQueueKey = (userId: string, tenantId: string, countId: string): string =>
  `${PREFIX}${userId}:${tenantId}:${countId}`;

const productsIn = (key: string): number => new Set(parse(readDevice(key)).map(({ item }) => item.id)).size;

/** Скільки товарів ця людина порахувала, але ще не записала, в усіх інвентаризаціях разом. */
export const unsavedProducts = (userId: string): number =>
  deviceKeys(`${PREFIX}${userId}:`).reduce((total, key) => total + productsIn(key), 0);

/** Прострочені підрахунки пристрій забуває. Чужі, на відміну від форм, лишаються: цін у них немає, а записати їх ще треба. */
export function dropStaleCounts(): void {
  for (const key of deviceKeys(PREFIX)) if (productsIn(key) === 0) writeDevice(key, null);
}

/**
 * Підрахунки, зроблені на цьому пристрої. Кожен спершу лягає у сховище пристрою і лише потім іде на сервер, тому
 * обрив зв'язку, перезавантаження сторінки чи дзвінок посеред лічби нічого не гублять.
 *
 * Запити йдуть строго по черзі: швидкі натискання не обженуть одне одного дорогою до сервера.
 */
export function createCountQueue({ storageKey, send, onRefused, onInterrupted }: CountQueueOptions): CountQueue {
  const listeners = new Set<() => void>();
  let state: CountingState = { ...NOTHING_COUNTED, pending: parse(readDevice(storageKey)) };
  let running = false;
  const refused = new Set<string>();

  const update = (change: Partial<CountingState>): void => {
    state = { ...state, ...change };
    if (change.pending) {
      const { pending } = change;
      writeDevice(storageKey, pending.length > 0 ? JSON.stringify({ version: 1, pending }) : null);
    }
    for (const listener of listeners) listener();
  };
  const withResult = (id: string, result: CountState | null): Partial<CountingState> => ({
    results: result ? new Map(state.results).set(id, { ...result, at: Date.now() }) : state.results,
    answeredAt: Date.now(),
  });

  const run = async (): Promise<void> => {
    running = true;
    const refusals: Refusal[] = [];
    let interruption: unknown;
    while (state.writing.length > 0) {
      const id = state.writing[0]!;
      const next = state.pending.find(({ item }) => item.id === id);
      if (!next) {
        update({ writing: state.writing.slice(1) });
        continue;
      }
      const operation = { ...next, sent: true };
      update({ pending: state.pending.map((one) => (one.key === next.key ? operation : one)) });
      try {
        const result = await send(operation);
        update({ pending: state.pending.filter(({ key }) => key !== operation.key), ...withResult(id, result) });
      } catch (error) {
        if (isFinal(error)) {
          // Наступні записи цього товару спиралися на число, якого немає, тому відпадають разом із ним.
          refusals.push({ item: operation.item, error });
          refused.add(id);
          update({
            pending: state.pending.filter(({ item }) => item.id !== id),
            ...withResult(id, actualState(error)),
          });
        } else {
          interruption = error;
          update({ writing: [], ...(isClosed(error) ? { answeredAt: Date.now() } : {}) });
        }
      }
    }
    // Одразу після циклу, без await між ними: інакше запис, доданий у цю мить, лишився б у черзі назавжди.
    running = false;
    if (refusals.length > 0) onRefused(refusals);
    if (interruption) onInterrupted(interruption);
  };

  const onStorage = (event: StorageEvent): void => {
    if (event.key !== storageKey) return;
    state = { ...state, pending: parse(event.newValue) };
    for (const listener of listeners) listener();
  };

  return {
    subscribe: (listener) => {
      if (listeners.size === 0) window.addEventListener("storage", onStorage);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener("storage", onStorage);
      };
    },
    state: () => state,
    add: (operation) => {
      refused.delete(operation.item.id);
      update({ pending: addPending(state.pending, { ...operation, key: newId(), at: Date.now(), sent: false }) });
    },
    write: (ids) =>
      new Promise((resolve) => {
        const settled = (): void => {
          if (ids.some((id) => state.writing.includes(id))) return;
          listeners.delete(settled);
          const unsaved = new Set(state.pending.map(({ item }) => item.id));
          resolve(ids.map((id) => (unsaved.has(id) ? "unsaved" : refused.has(id) ? "refused" : "saved")));
        };
        listeners.add(settled);
        update({ writing: [...new Set([...state.writing, ...ids])] });
        if (!running) void run();
      }),
    replace: (pending) => update({ pending }),
  };
}
