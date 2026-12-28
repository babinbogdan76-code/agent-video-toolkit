export interface Finding {
  /** Чим небезпечна команда. */
  reason: string;
  /** Сама команда, скорочена для журналу. */
  statement: string;
}

interface Statement {
  /** Команда без коментарів. Вміст рядків і тіл функцій прибрано, щоб слова в них не приймати за команди. */
  text: string;
  /** Тіла в доларових лапках: у командах DO вони виконуються відразу. */
  bodies: string[];
}

/** Розбирає SQL на команди: коментарі, рядки в лапках і доларові лапки не заважають. */
export function splitStatements(sql: string): Statement[] {
  const statements: Statement[] = [];
  let text = "";
  let bodies: string[] = [];
  const finish = (): void => {
    const trimmed = text.replace(/\s+/g, " ").trim();
    if (trimmed) statements.push({ text: trimmed, bodies });
    text = "";
    bodies = [];
  };
  let at = 0;
  while (at < sql.length) {
    const rest = sql.slice(at, at + 2);
    if (rest === "--") {
      const end = sql.indexOf("\n", at);
      at = end < 0 ? sql.length : end;
    } else if (rest === "/*") {
      at = endOfComment(sql, at);
      text += " ";
    } else if (sql[at] === "'" || sql[at] === '"') {
      const quote = sql[at]!;
      const end = endOfQuoted(sql, at, quote);
      text += quote === '"' ? sql.slice(at, end) : "''";
      at = end;
    } else if (sql[at] === "$") {
      const tag = /^\$[A-Za-z_\d]*\$/.exec(sql.slice(at, at + 64))?.[0];
      const end = tag ? sql.indexOf(tag, at + tag.length) : -1;
      if (tag && end >= 0) {
        bodies.push(sql.slice(at + tag.length, end));
        text += "$$";
        at = end + tag.length;
      } else {
        text += sql[at++];
      }
    } else if (sql[at] === ";") {
      finish();
      at++;
    } else {
      text += sql[at++];
    }
  }
  finish();
  return statements;
}

function endOfComment(sql: string, start: number): number {
  let depth = 0;
  for (let at = start; at < sql.length; at++) {
    if (sql.startsWith("/*", at)) {
      depth++;
      at++;
    } else if (sql.startsWith("*/", at)) {
      depth--;
      at++;
      if (depth === 0) return at + 1;
    }
  }
  return sql.length;
}

function endOfQuoted(sql: string, start: number, quote: string): number {
  for (let at = start + 1; at < sql.length; at++) {
    if (sql[at] !== quote) continue;
    if (sql[at + 1] !== quote) return at + 1;
    at++;
  }
  return sql.length;
}

/** Команда без вмісту дужок: умова WHERE підзапиту не означає, що умову має вся команда. */
function outsideParentheses(text: string): string {
  let depth = 0;
  let out = "";
  for (const [part] of text.matchAll(/"(?:[^"]|"")*"|[()]|[^"()]+/g)) {
    if (part === ")") depth--;
    if (depth === 0) out += part;
    if (part === "(") depth++;
  }
  return out;
}

const RULES: [RegExp, string][] = [
  [/^DROP\s+(TABLE|SCHEMA|DATABASE|MATERIALIZED\s+VIEW|SEQUENCE)\b/i, "видаляє дані разом із таблицею"],
  [/^DROP\b.*\bCASCADE\b/i, "видаляє все, що залежить від об'єкта"],
  [/^TRUNCATE\b/i, "очищує таблицю"],
  [/^(WITH\b.*\)\s*)?DELETE\s+FROM\b/i, "видаляє рядки"],
  [/^(WITH\b.*\)\s*)?UPDATE\b(?!.*\bWHERE\b)/i, "змінює всі рядки таблиці"],
  // DROP CONSTRAINT, DEFAULT, NOT NULL та подібні даних не торкаються.
  [
    /^ALTER\s+TABLE\b.*\bDROP\s+(?!CONSTRAINT\b|DEFAULT\b|NOT\s+NULL\b|EXPRESSION\b|IDENTITY\b)/i,
    "видаляє стовпець із даними",
  ],
  [
    /^ALTER\s+TABLE\b.*\bALTER\s+(COLUMN\s+)?("[^"]+"|\S+)\s+(SET\s+DATA\s+)?TYPE\b/i,
    "змінює тип стовпця: дані можуть втратити точність",
  ],
  [
    /^ALTER\s+(TABLE|TYPE|SCHEMA|SEQUENCE)\b.*\bRENAME\b/i,
    "перейменовує об'єкт: версія, яка ще працює, його не знайде",
  ],
];

const IN_BLOCK = /\b(DROP\s+(TABLE|SCHEMA|COLUMN)|TRUNCATE|DELETE\s+FROM)\b/i;

const NOT_TRANSACTIONAL =
  /^(BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|VACUUM|REINDEX|(CREATE|DROP)\s+DATABASE|ALTER\s+SYSTEM)\b|\bCONCURRENTLY\b|^ALTER\s+TYPE\b.*\bADD\s+VALUE\b/i;

/** Чи можна виконати міграцію в транзакції, яку потім відкотимо. */
export const isTransactional = (sql: string): boolean =>
  !splitStatements(sql).some(({ text }) => NOT_TRANSACTIONAL.test(text));

/** Команди, які можуть безповоротно втратити дані або зламати версію, що ще працює під час оновлення. */
export function destructiveStatements(sql: string): Finding[] {
  return splitStatements(sql).flatMap(({ text, bodies }) => {
    const statement = text.length > 160 ? `${text.slice(0, 157)}...` : text;
    const outline = outsideParentheses(text);
    const reasons = RULES.filter(([rule]) => rule.test(outline)).map(([, reason]) => reason);
    if (/^DO\b/i.test(text) && bodies.some((body) => IN_BLOCK.test(body.replace(/--.*$/gm, ""))))
      reasons.push("видаляє дані у блоці DO");
    return reasons.map((reason) => ({ reason, statement }));
  });
}
