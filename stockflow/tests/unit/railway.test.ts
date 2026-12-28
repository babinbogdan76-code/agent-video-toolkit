import { existsSync, readFileSync } from "node:fs";
import { createRailwayContext, project, type ServiceNode } from "railway/iac";
import { describe, expect, it } from "vitest";
import program from "../../.railway/railway";

const define = async (environment: string) => {
  const { resources = [] } = await program(createRailwayContext({ environment }), project);
  const all = resources.flat();
  return { all, web: all.find((resource): resource is ServiceNode => resource.type === "service")! };
};

describe("опис інфраструктури Railway", () => {
  it("вебсервіс збирається з Dockerfile, спершу застосовує міграції і стає доступним лише готовим", async () => {
    const { web } = await define("production");
    expect(web.build).toMatchObject({ builder: "DOCKERFILE", dockerfilePath: "Dockerfile" });
    expect(web.deploy).toMatchObject({ healthcheckPath: "/api/ready", restartPolicyType: "ON_FAILURE", sleepApplication: false });
    expect(existsSync("src/app/api/ready/route.ts")).toBe(true);
    const [command] = web.deploy!.preDeployCommand!;
    const script = /^node migrate\/(\S+)$/.exec(command!)![1]!;
    expect(existsSync(script), "сценарій міграцій існує").toBe(true);
    expect(readFileSync("scripts/bundle-migrator.ts", "utf8")).toContain(`"${script}"`);
  });

  it("секрети не записані у файлі, а база і сховище підключені посиланнями", async () => {
    const { web, all } = await define("production");
    expect(web.variables!.BETTER_AUTH_SECRET).toEqual({ type: "preserve" });
    for (const name of ["DATABASE_URL", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) expect(web.variables![name], name).toMatchObject({ type: "reference" });
    expect(all.map(({ type }) => type).sort()).toEqual(["bucket", "database", "service"]);
    expect(web.networking?.tcpProxies ?? {}, "порти назовні не відкрито").toEqual({});
  });

  it("для production є щоденні, щотижневі та щомісячні копії, а тестове середовище засинає", async () => {
    const production = await define("production");
    expect(production.all.find(({ type }) => type === "database")).toMatchObject({ volume: { backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"] } });
    const staging = await define("staging");
    expect(staging.web.source).toMatchObject({ branch: "staging" });
    expect(staging.web.deploy).toMatchObject({ sleepApplication: true });
  });

  it("усі змінні з опису відомі застосунку", async () => {
    const { web } = await define("production");
    const example = readFileSync(".env.example", "utf8");
    for (const name of Object.keys(web.variables!)) expect(example, name).toMatch(new RegExp(`^${name}=`, "m"));
  });
});
