import { existsSync, readFileSync } from "node:fs";
import { createRailwayContext, project, type ServiceNode } from "railway/iac";
import { afterEach, describe, expect, it, vi } from "vitest";

const define = async (environment: string) => {
  vi.resetModules();
  const { default: program } = await import("../../.railway/railway");
  const { resources = [] } = await program(createRailwayContext({ environment }), project);
  const all = resources.flat();
  return { all, web: all.find((resource): resource is ServiceNode => resource.type === "service")! };
};

describe("опис інфраструктури Railway", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("вебсервіс збирається з Dockerfile, спершу застосовує міграції і стає доступним лише готовим", async () => {
    const { web } = await define("production");
    expect(web.build).toMatchObject({ builder: "DOCKERFILE", dockerfilePath: "Dockerfile" });
    expect(web.deploy).toMatchObject({
      healthcheckPath: "/api/health",
      restartPolicyType: "ON_FAILURE",
      sleepApplication: false,
    });
    expect(existsSync("src/app/api/health/route.ts")).toBe(true);
    const [command] = web.deploy!.preDeployCommand!;
    const script = /^node migrate\/(\S+)$/.exec(command!)![1]!;
    expect(existsSync(script), "сценарій міграцій існує").toBe(true);
    expect(readFileSync("scripts/bundle-migrator.ts", "utf8")).toContain(`"${script}"`);
  });

  it("секрети не записані у файлі, а база і сховище підключені посиланнями", async () => {
    const { web, all } = await define("production");
    expect(web.variables!.BETTER_AUTH_SECRET).toEqual({ type: "preserve" });
    for (const name of ["DATABASE_URL", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"])
      expect(web.variables![name], name).toMatchObject({ type: "reference" });
    expect(all.map(({ type }) => type).sort()).toEqual(["bucket", "database", "service"]);
    expect(web.networking?.tcpProxies ?? {}, "порти назовні не відкрито").toEqual({});
  });

  it("застосунок і база стоять в одному регіоні, застосунок в одному екземплярі", async () => {
    const { web, all } = await define("production");
    const database = all.find((resource) => resource.type === "database")!;
    expect(web.deploy!.multiRegionConfig).toEqual({ "europe-west4-drams3a": { numReplicas: 1 } });
    expect(database.deploy!.multiRegionConfig).toEqual(web.deploy!.multiRegionConfig);
  });

  it("обмежений логін бази: адресу з паролем файл не чіпає, а міграції виконує власник бази", async () => {
    expect((await define("production")).web.variables).not.toHaveProperty("MIGRATION_DATABASE_URL");
    vi.stubEnv("STOCKFLOW_LIMITED_LOGIN", "true");
    const { web } = await define("production");
    expect(web.variables!.DATABASE_URL).toEqual({ type: "preserve" });
    expect(web.variables!.MIGRATION_DATABASE_URL).toMatchObject({ type: "reference" });
  });

  it("копії тому вмикаються лише на прохання, бо потребують тарифу Pro, а тестове середовище засинає", async () => {
    const schedules = async (environment: string) =>
      (await define(environment)).all.flatMap((resource) =>
        resource.type === "database" ? (resource.volume?.backupSchedules ?? []) : [],
      );
    expect(await schedules("production")).toEqual([]);
    vi.stubEnv("STOCKFLOW_VOLUME_BACKUPS", "true");
    expect(await schedules("production")).toEqual(["DAILY", "WEEKLY", "MONTHLY"]);
    expect(await schedules("staging")).toEqual([]);
    const staging = await define("staging");
    expect(staging.web.source).toMatchObject({ branch: "staging" });
    expect(staging.web.deploy).toMatchObject({ sleepApplication: true });
  });

  it("усі змінні з опису відомі застосунку", async () => {
    const { web } = await define("production");
    const example = readFileSync(".env.example", "utf8");
    for (const name of Object.keys(web.variables!)) expect(example, name).toMatch(new RegExp(`^(# )?${name}=`, "m"));
  });

  it("інструкція для панелі задає ті самі змінні й команди, що й файл", async () => {
    const { web } = await define("production");
    const guide = readFileSync("RAILWAY_DEPLOYMENT.md", "utf8");
    const editor = /Raw Editor\*\*:\n\n```\n(.*?)```/s.exec(guide)![1]!;
    expect(editor.match(/^\w+(?==)/gm)!.sort()).toEqual(Object.keys(web.variables!).sort());
    const port = /^PORT=(\d+)$/m.exec(editor)![1];
    expect(JSON.stringify(web.variables!.PORT)).toContain(`"${port}"`);
    expect(guide, "той самий порт для домену").toContain(`Якщо Railway запитає порт, впишіть \`${port}\``);
    const { preDeployCommand, healthcheckPath, healthcheckTimeout, restartPolicyMaxRetries } = web.deploy!;
    for (const [field, value] of [
      ["Pre-deploy Command", `\`${preDeployCommand![0]}\``],
      ["Healthcheck Path", `\`${healthcheckPath}\``],
      ["Healthcheck Timeout", `\`${healthcheckTimeout}\``],
      ["Restart Policy", `On Failure, ${restartPolicyMaxRetries} спроб`],
    ])
      expect(guide).toContain(`| ${field} | ${value} |`);
  });
});
