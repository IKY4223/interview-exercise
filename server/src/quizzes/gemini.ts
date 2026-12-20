import { GEMINI_API_KEY, GEMINI_MODEL, GEMINI_TIMEOUT_MS } from "../config.ts";

export class GenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationError";
  }
}

export type GeminiClientOptions = {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export async function generateWithGemini(
  prompt: string,
  options: GeminiClientOptions = {},
): Promise<string> {
  const apiKey = (options.apiKey ?? GEMINI_API_KEY).trim();
  const model = (options.model ?? GEMINI_MODEL).trim();
  const timeoutMs = options.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!apiKey) {
    throw new GenerationError("GEMINI_API_KEY не задан в server/.env.");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new GenerationError(`Не удалось подключиться к Gemini API: ${reason}`);
  }

  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new GenerationError(
      `Ключ Gemini отклонён или запрос запрещён (HTTP ${response.status}). Проверьте GEMINI_API_KEY и GEMINI_MODEL в server/.env.`,
    );
  }
  if (response.status === 404) {
    throw new GenerationError(
      `Модель Gemini «${model}» не найдена (HTTP 404). Проверьте GEMINI_MODEL в server/.env.`,
    );
  }
  if (response.status === 429) {
    throw new GenerationError(
      "Исчерпана квота или лимит запросов Gemini (HTTP 429). Попробуйте позже или выберите демо-снимок.",
    );
  }
  if (!response.ok) {
    throw new GenerationError(`Gemini API вернул ошибку HTTP ${response.status}.`);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GenerationError("Gemini API вернул некорректный JSON.");
  }

  const text = extractCandidateText(body);
  if (!text) {
    throw new GenerationError("Gemini вернул пустой ответ (возможно, сработала фильтрация).");
  }
  return text;
}

function extractCandidateText(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const candidates = (body as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const first = candidates[0] as { content?: { parts?: unknown } } | undefined;
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (typeof p === "object" && p !== null && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : ""))
    .join("")
    .trim();
}