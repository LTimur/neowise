import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { server } from "../server.mjs";
import { triage } from "../triage.mjs";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

describe("triage(): сбои модели ведут к ручному разбору", () => {
  const failures = {
    "таймаут модели": "Нужна доставка [timeout]",
    "ошибка провайдера": "Нужна доставка [error]",
    "ответ не JSON": "Нужна доставка [bad-json]",
    "неизвестная тема": "Нужна доставка [bad-topic]",
    "пустой черновик из пробелов": "Нужна доставка [empty-draft]",
  };

  for (const [name, text] of Object.entries(failures)) {
    test(name, async () => {
      assert.deepEqual(await triage(text), MANUAL_REVIEW);
    });
  }

  test("таймаут укладывается в лимит 300 мс, а не ждёт модель целиком", async () => {
    const startedAt = performance.now();
    await triage("Нужна доставка [timeout]");
    assert.ok(performance.now() - startedAt < 600, "ожидание модели не ограничено");
  });

  test("модель, которая игнорирует signal, тоже не блокирует ответ", async () => {
    const neverAnswers = () => new Promise(() => {});
    assert.deepEqual(await triage("текст", { classify: neverAnswers, timeoutMs: 50 }), MANUAL_REVIEW);
  });

  test("ответ модели с неожиданной формой тоже считается сбоем", async () => {
    for (const raw of ["null", "[]", '"строка"', "{}", '{"topic":"pricing"}', '{"topic":"pricing","draft":5}']) {
      assert.deepEqual(await triage("текст", { classify: async () => raw }), MANUAL_REVIEW, raw);
    }
  });
});

describe("triage(): успешные ответы", () => {
  test("доставка", async () => {
    const result = await triage("Когда будет доставка?");
    assert.equal(result.status, "ready");
    assert.equal(result.topic, "delivery");
    assert.ok(result.draft.trim().length > 0);
  });

  test("цена", async () => {
    assert.equal((await triage("Какая цена?")).topic, "pricing");
  });

  test("остальное", async () => {
    assert.equal((await triage("Здравствуйте")).topic, "other");
  });
});

describe("POST /api/triage", () => {
  let baseUrl;

  before(async () => {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => new Promise((resolve) => server.close(resolve)));

  async function post(body) {
    const reply = await fetch(`${baseUrl}/api/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    return { status: reply.status, body: await reply.json() };
  }

  test("пустой, отсутствующий и нестроковый ввод и битый JSON дают 400", async () => {
    for (const body of ['{"text":""}', '{"text":"   "}', "{}", '{"text":42}', '{"text":null}', "not json", "[]", "null", ""]) {
      const reply = await post(body);
      assert.equal(reply.status, 400, `body: ${body}`);
      assert.deepEqual(reply.body, { status: "invalid_input" }, `body: ${body}`);
    }
  });

  test("слишком большое тело даёт 400", async () => {
    const reply = await post(JSON.stringify({ text: "а".repeat(200_000) }));
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body, { status: "invalid_input" });
  });

  test("сбой модели даёт 200 и manual_review", async () => {
    const reply = await post(JSON.stringify({ text: "доставка [bad-json]" }));
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, MANUAL_REVIEW);
  });

  test("успех даёт 200 и ready с темой и черновиком", async () => {
    const reply = await post(JSON.stringify({ text: "Какая цена?" }));
    assert.equal(reply.status, 200);
    assert.equal(reply.body.status, "ready");
    assert.equal(reply.body.topic, "pricing");
    assert.ok(reply.body.draft.trim().length > 0);
  });

  test("неизвестный путь даёт 404", async () => {
    const reply = await fetch(`${baseUrl}/nope`);
    assert.equal(reply.status, 404);
  });
});
