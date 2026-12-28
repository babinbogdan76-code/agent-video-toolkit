/**
 * Маленьке S3-сумісне сховище в пам'яті: тести завантажують справжні фото, але не потребують акаунта в хмарі.
 * Приймає лише підписані запити до своєї корзини, як справжнє.
 */
import { createServer } from "node:http";

const PORT = Number(process.env.E2E_STORAGE_PORT ?? 3190);
const files = new Map();

createServer(async (request, response) => {
  const send = (status, body, headers = {}) => response.writeHead(status, headers).end(body);
  if (request.url === "/health") return send(200, "ok");
  if (!request.headers.authorization?.startsWith("AWS4-HMAC-SHA256 Credential=e2e-access-key/"))
    return send(403, "SignatureDoesNotMatch");
  if (!request.url.startsWith("/e2e-photos/")) return send(404, "NoSuchBucket");

  if (request.method === "PUT") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    files.set(request.url, { data: Buffer.concat(chunks), type: request.headers["content-type"] });
    return send(200);
  }
  if (request.method === "DELETE") {
    files.delete(request.url);
    return send(204);
  }
  const file = files.get(request.url);
  return file ? send(200, file.data, { "content-type": file.type }) : send(404, "NoSuchKey");
}).listen(PORT);
