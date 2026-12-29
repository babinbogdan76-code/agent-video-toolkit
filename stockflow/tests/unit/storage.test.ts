import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let reply = { status: 200, body: "" };
let endpoint: string;

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

/** Модуль тримає одне з'єднання на процес, тому кожна адреса потребує нової копії модуля. */
async function connect(address = endpoint) {
  vi.resetModules();
  vi.stubEnv("S3_ENDPOINT", address);
  return import("@/server/storage/s3");
}

describe("сховище файлів", () => {
  const journal = vi.spyOn(console, "error");
  const server = createServer((request, response) => {
    request.resume().on("end", () => response.writeHead(reply.status).end(reply.body));
  });

  beforeAll(async () => {
    endpoint = await listen(server);
  });
  beforeEach(() => {
    journal.mockReset().mockImplementation(() => {});
    for (const [name, value] of Object.entries({
      DATABASE_URL: "postgresql://postgres@db/railway",
      BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
      S3_BUCKET: "photos",
      S3_ACCESS_KEY_ID: "access-key-id",
      S3_SECRET_ACCESS_KEY: "secret-value",
      S3_FORCE_PATH_STYLE: "true",
    }))
      vi.stubEnv(name, value);
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => server.close());

  const save = async (address?: string): Promise<unknown> =>
    (await connect(address)).putObject("photo", Buffer.from("1"), "image/webp").catch((error: unknown) => error);

  it.each([
    [403, "SignatureDoesNotMatch"],
    [404, "NoSuchBucket"],
  ])("відмова %d: користувач бачить, що не вдалося, а журнал називає причину", async (status, code) => {
    reply = { status, body: `<?xml version="1.0"?><Error><Code>${code}</Code><Message>…</Message></Error>` };
    expect(await save()).toMatchObject({
      code: "UNAVAILABLE",
      message: "Сховище файлів недоступне: не вдалося зберегти файл.",
    });
    const line = journal.mock.calls.flat().join("\n");
    expect(line).toContain(`код ${status}, ${code}`);
    expect(line).not.toMatch(/secret-value|access-key-id/);
  });

  it("сховище не відповідає: це не помилка сервера, причину видно в журналі", async () => {
    const stopped = createServer();
    const address = await listen(stopped);
    await new Promise((resolve) => stopped.close(resolve));
    expect(await save(address)).toMatchObject({ code: "UNAVAILABLE" });
    expect(journal.mock.calls.flat().join("\n")).toContain("ECONNREFUSED");
  });

  it("файлу немає: читання повертає порожньо, а повторне видалення не є помилкою", async () => {
    reply = { status: 404, body: "<Error><Code>NoSuchKey</Code></Error>" };
    const storage = await connect();
    expect(await storage.getObject("photo")).toBeNull();
    await storage.deleteObject("photo");
    expect(journal).not.toHaveBeenCalled();
  });
});
