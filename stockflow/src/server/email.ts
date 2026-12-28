import "server-only";
import { env, isEmailConfigured } from "@/server/env";
import { AppError } from "@/server/errors";

interface Email {
  to: string;
  subject: string;
  /** Абзаци листа. Екрануються перед вставкою в HTML. */
  paragraphs: string[];
  action?: { label: string; url: string };
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderEmail({ subject, paragraphs, action }: Omit<Email, "to">): { html: string; text: string } {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px;line-height:1.5">${escapeHtml(p)}</p>`).join("");
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:14px 22px;border-radius:12px;background:#17181c;color:#fff;text-decoration:none;font-weight:600">${escapeHtml(action.label)}</a></p><p style="margin:0;color:#667;font-size:13px;line-height:1.5;word-break:break-all">${escapeHtml(action.url)}</p>`
    : "";
  return {
    html: `<!doctype html><html lang="uk"><body style="margin:0;padding:32px 20px;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;font-size:16px;color:#17181c;background:#fff"><div style="max-width:480px;margin:0 auto"><h1 style="font-size:22px;margin:0 0 20px">${escapeHtml(subject)}</h1>${body}${button}</div></body></html>`,
    text: [subject, ...paragraphs, action ? `${action.label}: ${action.url}` : ""].filter(Boolean).join("\n\n"),
  };
}

/**
 * Надсилання через HTTPS API Resend. SMTP не використовується: Railway блокує вихідний SMTP на базових тарифах.
 */
export async function sendEmail(email: Email): Promise<void> {
  if (!isEmailConfigured()) {
    throw new AppError("NOT_CONFIGURED", "Надсилання листів не налаштоване. Зверніться до власника організації.");
  }
  const { RESEND_API_KEY, EMAIL_FROM } = env();
  const { html, text } = renderEmail(email);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: EMAIL_FROM, to: [email.to], subject: email.subject, html, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    // Причину («домен не підтверджено») бачить у журналі той, хто налаштовує пошту. Адреси журнал приховує сам.
    const { message } = (await response.json().catch(() => ({}))) as { message?: string };
    throw new AppError(
      "UNAVAILABLE",
      `Поштовий сервіс відповів кодом ${response.status}${message ? `: ${message.slice(0, 200)}` : ""}`,
    );
  }
}
