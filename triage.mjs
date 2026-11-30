import { classify as mockClassify } from "./mock-ai.mjs";

export const TOPICS = new Set(["delivery", "pricing", "other"]);
export const MODEL_TIMEOUT_MS = 300;

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

// Проверяет сырой ответ модели. Любое отклонение от контракта возвращает null:
// модель не обязана быть исправной, поэтому её вывод считается недоверенным вводом.
function parseModelOutput(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  const { topic, draft } = data;
  if (typeof topic !== "string" || !TOPICS.has(topic)) return null;
  if (typeof draft !== "string" || draft.trim() === "") return null;
  return { status: "ready", topic, draft };
}

// Ждёт модель не дольше timeoutMs. Если модель игнорирует signal, Promise.race
// всё равно вернёт управление вовремя.
async function askModel(classify, text, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Model timeout"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([classify(text, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Никогда не бросает исключение: при любом сбое модели возвращает manual_review.
export async function triage(text, { classify = mockClassify, timeoutMs = MODEL_TIMEOUT_MS } = {}) {
  try {
    const raw = await askModel(classify, text, timeoutMs);
    return parseModelOutput(raw) ?? MANUAL_REVIEW;
  } catch {
    return MANUAL_REVIEW;
  }
}

// Проверяет тело запроса. Возвращает текст заявки или null, если ввод некорректен.
export function parseRequestBody(rawBody) {
  let data;
  try {
    data = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  const { text } = data;
  if (typeof text !== "string" || text.trim() === "") return null;
  return text;
}
