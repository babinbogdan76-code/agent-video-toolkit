import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetPasswordSchema } from "@/lib/schemas/auth";
import { db } from "@/server/db/client";
import { forgotPassword, login, register, resetPassword } from "@/server/services/accounts";
import { invite } from "@/server/services/users";
import { createOrg, key } from "./support/factory";

// Налаштування пошти читаються один раз, тому вказуються до завантаження серверних модулів.
vi.hoisted(() =>
  Object.assign(process.env, { RESEND_API_KEY: "re_test_key", EMAIL_FROM: "StockFlow <no-reply@example.test>" }),
);

interface Letter {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
}

/** Поштового сервісу в тестах немає: перевіряється, що саме йому надіслано і як застосунок переживає його відмову. */
const mail = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const accepted = () => Promise.resolve(Response.json({ id: "letter-1" }));
const letters = (): Letter[] => mail.mock.calls.map(([, init]) => JSON.parse(init.body as string) as Letter);
const linkIn = (letter: Letter): URL => new URL(/https?:\/\/\S+/.exec(letter.text)![0]);

beforeEach(() => {
  mail.mockReset().mockImplementation(accepted);
  vi.stubGlobal("fetch", mail);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const request = new Request("http://localhost:3000/api/auth", { method: "POST" });
const info = { ip: "203.0.113.9" };
const PASSWORD = "Kava-z-molokom-27";

async function person(): Promise<string> {
  const email = `${key()}@example.test`;
  await register(
    { name: "Олена", email, password: PASSWORD, organizationName: "Крамниця" },
    request,
    info,
    new Headers(),
  );
  return email;
}

describe("листи", () => {
  it("відновлення пароля: лист веде на сторінку нового пароля, і посилання з нього працює", async () => {
    const email = await person();
    expect(await forgotPassword(email)).toEqual({ ok: true });
    await vi.waitFor(() => expect(mail).toHaveBeenCalledTimes(1));

    const [url, init] = mail.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init).toMatchObject({
      method: "POST",
      headers: { authorization: "Bearer re_test_key", "content-type": "application/json" },
    });
    const [letter] = letters();
    expect(letter).toMatchObject({
      from: "StockFlow <no-reply@example.test>",
      to: [email],
      subject: "Відновлення пароля StockFlow",
    });
    const link = linkIn(letter!);
    expect(link.origin + link.pathname).toBe("http://localhost:3000/reset-password");
    expect(letter!.html).toContain(link.href);

    await resetPassword(
      resetPasswordSchema.parse({ token: link.searchParams.get("token"), password: "Novyi-parol-2027" }),
    );
    await expect(login({ email, password: "Novyi-parol-2027" }, request, info, new Headers())).resolves.toEqual({
      ok: true,
    });
  });

  it("невідома адреса: та сама відповідь, але листа немає", async () => {
    expect(await forgotPassword(`${key()}@example.test`)).toEqual({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mail).not.toHaveBeenCalled();
  });

  it("відповідь не чекає на поштовий сервіс, а його відмова видна лише в журналі, без адреси", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const email = await person();
    let answer: (response: Response) => void = () => undefined;
    mail.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    expect(await forgotPassword(email)).toEqual({ ok: true });
    await vi.waitFor(() => expect(mail).toHaveBeenCalledTimes(1));
    expect(log).not.toHaveBeenCalled();

    answer(
      Response.json({ message: `You can only send testing emails to your own address (${email})` }, { status: 403 }),
    );
    await vi.waitFor(() => expect(log).toHaveBeenCalledTimes(1));
    const line = log.mock.calls[0]![0] as string;
    expect(JSON.parse(line)).toMatchObject({ level: "error", message: "Лист для відновлення пароля не надіслано" });
    expect(line).toContain("Поштовий сервіс відповів кодом 403: You can only send testing emails");
    expect(line).not.toContain(email);
  });

  it("запрошення: лист надіслано, а назва організації не може додати в нього розмітку", async () => {
    const ctx = await createOrg();
    const role = await db().role.findFirstOrThrow({ where: { tenantId: ctx.tenantId, key: "MANAGER" } });
    const email = `${key()}@example.test`;
    const result = await invite({ ...ctx, organizationName: 'Дім <img src="x">' }, { email, roleId: role.id });
    expect(result.sent).toBe(true);
    const [letter] = letters();
    expect(letter!.to).toEqual([email]);
    expect(linkIn(letter!).href).toBe(result.url);
    expect(letter!.html).toContain("Дім &lt;img src=&quot;x&quot;&gt;");
    expect(letter!.html).not.toContain("<img");
  });

  it("поштовий сервіс недоступний: запрошення створено, а посилання повернуто для ручного надсилання", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mail.mockRejectedValue(new TypeError("fetch failed"));
    const ctx = await createOrg();
    const role = await db().role.findFirstOrThrow({ where: { tenantId: ctx.tenantId, key: "MANAGER" } });
    const result = await invite(ctx, { email: `${key()}@example.test`, roleId: role.id });
    expect(result).toMatchObject({ sent: false, url: expect.stringMatching(/\/invite\/\S+$/) });
    expect(await db().invitation.count({ where: { tenantId: ctx.tenantId, revokedAt: null } })).toBe(1);
  });
});
