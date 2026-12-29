import { DEVICE_PREFIX, deviceKeys, readDevice, writeDevice } from "@/lib/device";

const PREFIX = `${DEVICE_PREFIX}draft:`;
/** Про форму, до якої людина не повернулася за три дні, пристрій забуває. */
export const DRAFT_LIFETIME_MS = 3 * 24 * 60 * 60 * 1000;

interface Stored<T> {
  savedAt: number;
  /** Запис, який почали редагувати. Якщо він уже змінився, стара форма затерла б чужу роботу. */
  base: string | null;
  value: T;
}

export interface DraftStore<T extends object> {
  readonly initial: T;
  subscribe: (listener: () => void) => () => void;
  /** Те, що лишилося від попереднього відкриття форми. */
  restored: () => Stored<T> | null;
  /** null: у формі ще немає нічого, що шкода втратити. */
  save: (value: T | null) => void;
  /** Забуває відновлене і повертає те, що було у формі: випадкове натискання можна скасувати. */
  startOver: () => T | null;
  /** Форму збережено на сервері або від неї відмовилися: далі нічого не записувати. */
  close: () => void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Однаковий рядок для однакових даних незалежно від порядку полів. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    isRecord(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item,
  );

/** Поля, у яких уже не те, що було на початку. */
export const changed = <T extends object>(value: T, initial: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(value).filter(([name, item]) => canonical(item) !== canonical(initial[name as keyof T])),
  ) as Partial<T>;

function parse(raw: string | null): Stored<unknown> | null {
  try {
    const { savedAt, base, value } = JSON.parse(raw ?? "null") as Stored<unknown>;
    if (typeof savedAt === "number" && Date.now() - savedAt < DRAFT_LIFETIME_MS)
      return { savedAt, base: base ?? null, value };
  } catch {
    // пошкоджений або порожній запис: чернетки немає
  }
  return null;
}

/** Після оновлення застосунку форма могла змінитися: чернетка з іншою будовою її зламала б. */
const fits = <T extends object>(value: unknown, initial: T): value is T =>
  isRecord(value) &&
  Object.entries(initial).every(([name, example]) => {
    const saved = value[name];
    return saved === undefined || (Array.isArray(saved) === Array.isArray(example) && typeof saved === typeof example);
  });

export const draftKey = (userId: string, tenantId: string, name: string): string =>
  `${PREFIX}${userId}:${tenantId}:${name}`;

/**
 * Чернетка форми на пристрої. iPhone вивантажує сторінку, коли людина переходить в інший застосунок,
 * і без чернетки наполовину введена закупівля зникала б.
 */
export function createDraftStore<T extends object>(key: string, initial: T, editing: boolean): DraftStore<T> {
  const untouched = canonical(initial);
  const base = editing ? untouched : null;
  const listeners = new Set<() => void>();
  let restored: Stored<T> | null | undefined;
  let latest: T | null = null;
  let written = false;
  let closed = false;

  const read = (): Stored<T> | null => {
    if (restored === undefined) {
      const stored = parse(readDevice(key));
      restored =
        stored && stored.base === base && fits(stored.value, initial)
          ? { ...stored, value: { ...initial, ...stored.value } }
          : null;
    }
    return restored;
  };

  return {
    initial,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restored: read,
    save: (value) => {
      if (closed) return;
      latest = value;
      if (value && canonical(value) !== untouched) {
        written = true;
        writeDevice(key, JSON.stringify({ savedAt: Date.now(), base, value } satisfies Stored<T>));
      } else if (written) {
        // Людина повернула все, як було. Порожню форму, яку щойно відкрили, це не стосується: її чернетку ще не показано.
        written = false;
        writeDevice(key, null);
      }
    },
    startOver: () => {
      const before = latest ?? read()?.value ?? null;
      written = true;
      restored = null;
      for (const listener of listeners) listener();
      return before;
    },
    close: () => {
      closed = true;
      writeDevice(key, null);
    },
  };
}

/** На спільному пристрої не мають лишатися форми попередньої людини, а в них бувають закупівельні ціни. */
export function dropStaleDrafts(userId: string): void {
  for (const key of deviceKeys(PREFIX))
    if (!key.startsWith(`${PREFIX}${userId}:`) || !parse(readDevice(key))) writeDevice(key, null);
}
