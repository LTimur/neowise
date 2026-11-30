import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseRequestBody, triage } from "./triage.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const MAX_BODY_BYTES = 100_000;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

// Читает тело запроса, но хранит не больше MAX_BODY_BYTES. Слишком большое тело считается некорректным вводом.
// Остаток тела дочитываем без хранения, иначе ответ уйдёт раньше окончания запроса и соединение сломается.
async function readBody(request) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) tooLarge = true;
    if (!tooLarge) chunks.push(chunk);
  }
  return tooLarge ? null : Buffer.concat(chunks).toString("utf8");
}

async function handleTriage(request, response) {
  const body = await readBody(request);
  const text = body === null ? null : parseRequestBody(body);
  if (text === null) return json(response, 400, { status: "invalid_input" });
  return json(response, 200, await triage(text));
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch {
    json(response, 500, { status: "server_error" });
  }
});

// Запускаем сервер только при прямом запуске (node server.mjs), чтобы тесты могли импортировать его без порта.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
