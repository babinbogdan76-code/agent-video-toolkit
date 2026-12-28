/**
 * Запуск pg_dump і pg_restore. Цей файл, dump.ts і storage/bucket.ts використовують і застосунок, і сценарії з теки
 * scripts, які Node.js виконує без збірки, тому тут немає імпортів через @ та server-only.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";

/** Помилка, текст якої можна показати людині: у ньому немає адрес, імен користувачів і паролів. */
export class BackupError extends Error {}

type Tool = "pg_dump" | "pg_restore";

const TIMEOUT_MS = 20 * 60_000;

/** Пароль передається змінними середовища: аргументи процесу видно всім користувачам комп'ютера. */
function connectionEnv(url: string): Record<string, string> {
  const { hostname, port, username, password, pathname, searchParams } = new URL(url);
  const sslmode = searchParams.get("sslmode");
  return {
    PGHOST: hostname.replace(/^\[(.*)\]$/, "$1"),
    PGPORT: port || "5432",
    PGUSER: decodeURIComponent(username),
    PGPASSWORD: decodeURIComponent(password),
    PGDATABASE: decodeURIComponent(pathname.slice(1)),
    ...(sslmode ? { PGSSLMODE: sslmode } : {}),
  };
}

function installedMajor(tool: Tool): number | null {
  const { status, stdout } = spawnSync(tool, ["--version"], { encoding: "utf8" });
  const major = status === 0 ? /(\d+)(\.\d+)?/.exec(stdout)?.[1] : undefined;
  return major ? Number(major) : null;
}

export const dockerAvailable = (): boolean =>
  spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8" }).status === 0;

interface Runner {
  major: number;
  docker: boolean;
}

/**
 * Версія інструмента має збігатися з версією сервера: старіший pg_dump відмовляється копіювати новішу базу,
 * а новіший pg_restore надсилає налаштування, яких стара база не знає.
 */
function choose(tool: Tool, major: number): Runner {
  const installed = installedMajor(tool);
  if (installed === major) return { major, docker: false };
  if (dockerAvailable()) return { major, docker: true };
  if (tool === "pg_dump" && installed !== null && installed > major) return { major: installed, docker: false };
  throw new BackupError(
    `Потрібна програма ${tool} версії ${major}, а ${installed ? `встановлено ${installed}` : "її не встановлено"}. Встановіть PostgreSQL ${major} або запустіть Docker.`,
  );
}

interface Files {
  input?: string;
  output?: string;
}

/** Повертає версію інструмента, який виконав роботу. */
export async function runPostgresTool(
  tool: Tool,
  major: number,
  url: string,
  args: string[],
  files: Files,
): Promise<number> {
  const runner = choose(tool, major);
  const connection = connectionEnv(url);
  let command: string = tool;
  let commandArgs = args;
  if (runner.docker) {
    // У Linux контейнер бачить мережу комп'ютера напряму, у macOS і Windows через окрему назву.
    const direct = process.platform === "linux";
    if (!direct && ["localhost", "127.0.0.1", "::1"].includes(connection.PGHOST!))
      connection.PGHOST = "host.docker.internal";
    const variables = Object.keys(connection).flatMap((name) => ["-e", name]);
    command = "docker";
    commandArgs = [
      "run",
      "--rm",
      "-i",
      ...(direct ? ["--network", "host"] : []),
      ...variables,
      `postgres:${major}-alpine`,
      tool,
      ...args,
    ];
  }
  const input = files.input ? openSync(files.input, "r") : null;
  const output = files.output ? openSync(files.output, "w", 0o600) : null;
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, commandArgs, {
        env: { ...process.env, ...connection },
        stdio: [input ?? "ignore", output ?? "ignore", "pipe"],
        timeout: TIMEOUT_MS,
      });
      let errors = "";
      child.stderr!.on("data", (chunk: Buffer) => {
        errors = (errors + chunk.toString("utf8")).slice(-4_000);
      });
      child.on("error", reject);
      child.on("close", (code, signal) =>
        code === 0
          ? resolve()
          : reject(new Error(`${tool}: ${errors.trim() || `завершено з кодом ${code ?? signal}`}`)),
      );
    });
  } finally {
    if (input !== null) closeSync(input);
    if (output !== null) closeSync(output);
  }
  return runner.major;
}
