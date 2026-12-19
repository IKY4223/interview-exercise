import { z } from "zod";
import {
  FORMAT_RULES,
  MIN_QUESTIONS_PER_QUIZ,
  TRUE_FALSE_OPTIONS,
} from "./formats.ts";
import type { QuizFormat, QuizMechanic } from "./formats.ts";

export type ValidationMaterial = {
  id: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
};

export type ValidatedQuestion = {
  format: QuizFormat;
  mechanic: QuizMechanic;
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  materialId: number;
  materialPosition: number;
  sourceQuote: string | null;
  reviewed: false; // вопросы никогда не становятся проверенными автоматически
};

export type RejectedQuestion = {
  index: number;
  reasons: string[];
  raw: unknown;
};

export type ValidationResult = {
  ok: boolean;
  format: QuizFormat;
  mechanic: QuizMechanic;
  accepted: ValidatedQuestion[];
  rejected: RejectedQuestion[];
  rawError: string | null;
  byDifficulty: { 1: number; 2: number; 3: number };
};

const EnvelopeSchema = z.object({
  questions: z.array(z.unknown()),
});

const RawQuestionSchema = z.object({
  text: z.string().trim().min(1, { error: "Пустой текст вопроса" }),
  options: z
    .array(z.string().trim().min(1, { error: "Пустой вариант ответа" }))
    .min(2, { error: "Минимум 2 варианта ответа" })
    .max(4, { error: "Максимум 4 варианта ответа" }),
  correctIndex: z.number().int({ error: "Индекс ответа должен быть целым числом" }).min(0),
  difficulty: z
    .number()
    .int({ error: "Сложность должна быть целым числом" })
    .min(1, { error: "Сложность должна быть от 1 до 3" })
    .max(3, { error: "Сложность должна быть от 1 до 3" }),
  explanation: z.string().trim().min(1).optional().nullable(),
  materialPosition: z
    .number()
    .int({ error: "Номер материала должен быть целым числом" })
    .min(1, { error: "Номер материала должен быть не меньше 1" }),
  sourceQuote: z.string().trim().optional().nullable(),
});

const MIN_QUOTE_LENGTH = 10;

// Снимает возможную обёртку ```json ... ``` вокруг ответа модели.
export function extractJsonText(rawResponse: string): string {
  const trimmed = rawResponse.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

// Нормализация текста для сверки цитат и дубликатов: единые пробелы, прямые кавычки и дефисы.
export function normalizeForSearch(text: string): string {
  return text
    .replace(/[«»„“”]/g, '"')
    .replace(/[’‘]/g, "'")
    .replace(/[–—−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function quoteExistsInFragment(quote: string, fragment: string): boolean {
  const normalizedQuote = normalizeForSearch(quote);
  if (normalizedQuote.length < MIN_QUOTE_LENGTH) return false;
  return normalizeForSearch(fragment).includes(normalizedQuote);
}

// Извлекает числа из текста, нормализуя русские разделители тысяч (1 200) и запятую (3,5).
export function extractNumbers(text: string): string[] {
  const normalized = text
    .replace(/(?<=\d)[\s\u00A0\u202F]+(?=\d{3}(?!\d))/g, "")
    .replace(/(?<=\d),(?=\d)/g, ".");
  return normalized.match(/\d+(?:\.\d+)?/g) ?? [];
}

export function hasMatchingNumberInQuote(answer: string, quote: string): boolean {
  const answerNumbers = extractNumbers(answer);
  if (answerNumbers.length === 0) return false;
  const quoteNumbers = new Set(extractNumbers(quote));
  return answerNumbers.some((n) => quoteNumbers.has(n));
}

// Вырезает все вхождения ответа из цитаты (без учёта регистра), чтобы ответ не остался в тексте.
export function maskAnswerInQuote(quote: string, answer: string): string | null {
  const trimmedAnswer = answer.trim();
  if (!trimmedAnswer) return null;
  const escaped = trimmedAnswer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "gi");
  const masked = quote.replace(pattern, "______");
  return masked !== quote ? masked : null;
}

export function validateQuizResponse(
  format: QuizFormat,
  rawResponse: string,
  materials: ValidationMaterial[],
  minAccepted = MIN_QUESTIONS_PER_QUIZ,
): ValidationResult {
  const rule = FORMAT_RULES[format];
  const byDifficulty = { 1: 0, 2: 0, 3: 0 };

  const failTopLevel = (rawError: string): ValidationResult => ({
    ok: false,
    format,
    mechanic: rule.mechanic,
    accepted: [],
    rejected: [],
    rawError,
    byDifficulty,
  });

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(extractJsonText(rawResponse));
  } catch {
    return failTopLevel("Ответ модели не является корректным JSON.");
  }

  const envelope = EnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) {
    return failTopLevel("В ответе модели ожидается объект с массивом questions.");
  }

  const materialMap = new Map<string, ValidationMaterial>();
  for (const m of materials) {
    materialMap.set(`${m.kind}:${m.position}`, m);
  }

  const accepted: ValidatedQuestion[] = [];
  const rejected: RejectedQuestion[] = [];
  const seenTexts = new Set<string>();

  envelope.data.questions.forEach((rawItem, index) => {
    const outcome = validateOneQuestion(format, rawItem, materialMap, seenTexts);
    if ("question" in outcome) {
      accepted.push(outcome.question);
      byDifficulty[outcome.question.difficulty]++;
      seenTexts.add(normalizeForSearch(outcome.question.text));
    } else {
      rejected.push({ index, reasons: outcome.reasons, raw: rawItem });
    }
  });

  return {
    ok: accepted.length >= minAccepted,
    format,
    mechanic: rule.mechanic,
    accepted,
    rejected,
    rawError:
      accepted.length >= minAccepted
        ? null
        : `Годных вопросов ${accepted.length} из ${minAccepted}`,
    byDifficulty,
  };
}

function validateOneQuestion(
  format: QuizFormat,
  rawItem: unknown,
  materialMap: Map<string, ValidationMaterial>,
  seenTexts: Set<string>,
): { question: ValidatedQuestion } | { reasons: string[] } {
  const rule = FORMAT_RULES[format];
  const parsed = RawQuestionSchema.safeParse(rawItem);
  if (!parsed.success) {
    const reasons = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    });
    return { reasons };
  }

  const q = parsed.data;
  const reasons: string[] = [];

  const hasValidCorrectIndex = q.correctIndex < q.options.length;
  if (!hasValidCorrectIndex) {
    reasons.push(`Индекс правильного ответа (${q.correctIndex}) вне списка вариантов (0..${q.options.length - 1}).`);
  }

  if (q.options.length !== rule.optionsCount) {
    reasons.push(`Для формата «${rule.title}» нужно ровно ${rule.optionsCount} варианта ответа.`);
  }

  const optionKeys = new Set(q.options.map((o) => normalizeForSearch(o)));
  if (optionKeys.size !== q.options.length) {
    reasons.push("Варианты ответа повторяются.");
  }

  const material = materialMap.get(`${rule.materialKind}:${q.materialPosition}`);
  if (!material) {
    const kindLabel = rule.materialKind === "text" ? "Текстовый фрагмент" : "Картинка";
    reasons.push(`${kindLabel} №${q.materialPosition} не найден в материалах темы.`);
    return { reasons };
  }

  let finalText = q.text;
  let finalOptions = [...q.options];
  let finalQuote: string | null = null;
  const correctAnswer = hasValidCorrectIndex ? q.options[q.correctIndex] : null;

  if (format === "true_false" && q.options.length === 2) {
    const matchesCanonical =
      normalizeForSearch(q.options[0]) === normalizeForSearch(TRUE_FALSE_OPTIONS[0]) &&
      normalizeForSearch(q.options[1]) === normalizeForSearch(TRUE_FALSE_OPTIONS[1]);
    if (!matchesCanonical) {
      reasons.push("Для «Правда или миф» нужны варианты «Правда» и «Миф» в этом порядке.");
    } else {
      finalOptions = [...TRUE_FALSE_OPTIONS];
    }
  }

  if (rule.materialKind === "text") {
    const fragment = material.content ?? "";
    const quote = q.sourceQuote?.trim() ?? "";
    if (!quote) {
      reasons.push("Не указана цитата-источник (sourceQuote).");
    } else if (quote.length < MIN_QUOTE_LENGTH) {
      reasons.push(`Цитата слишком короткая (минимум ${MIN_QUOTE_LENGTH} символов).`);
    } else if (!quoteExistsInFragment(quote, fragment)) {
      reasons.push(`Цитата не найдена во фрагменте №${material.position}.`);
    } else {
      finalQuote = quote;
    }

    if (finalQuote && correctAnswer !== null && format === "numbers") {
      if (!hasMatchingNumberInQuote(correctAnswer, finalQuote)) {
        reasons.push("Число из правильного ответа должно присутствовать в цитате.");
      }
    }

    if (finalQuote && correctAnswer !== null && format === "blank") {
      const masked = maskAnswerInQuote(finalQuote, correctAnswer);
      if (!masked) {
        reasons.push("Правильный ответ не найден в цитате — нельзя вырезать пропуск.");
      } else {
        // Сервер сам формирует текст вопроса из цитаты, чтобы модель не «засветила» ответ.
        finalText = `Заполните пропуск: «${masked}»`;
      }
    }
  } else {
    // Формат «Кто на фото»: правильный ответ берётся из метаданных картинки (subjectTitle).
    const subjectTitle = material.subjectTitle?.trim() ?? "";
    if (!subjectTitle) {
      reasons.push(`У картинки №${material.position} отсутствует название объекта (subjectTitle).`);
    } else if (correctAnswer !== null) {
      if (normalizeForSearch(correctAnswer) !== normalizeForSearch(subjectTitle)) {
        reasons.push(
          `Для «Кто на фото» правильный ответ должен совпадать с названием объекта картинки («${subjectTitle}»).`,
        );
      } else {
        finalOptions[q.correctIndex] = subjectTitle;
        if (normalizeForSearch(finalText).includes(normalizeForSearch(subjectTitle))) {
          reasons.push("Текст вопроса не должен раскрывать название объекта на фото.");
        }
      }
    }
  }

  if (reasons.length > 0) {
    return { reasons };
  }

  if (seenTexts.has(normalizeForSearch(finalText))) {
    return { reasons: ["Дубликат вопроса в опроснике."] };
  }

  return {
    question: {
      format,
      mechanic: rule.mechanic,
      text: finalText,
      options: finalOptions,
      correctIndex: q.correctIndex,
      difficulty: q.difficulty as 1 | 2 | 3,
      explanation: q.explanation ?? null,
      materialId: material.id,
      materialPosition: material.position,
      sourceQuote: finalQuote,
      reviewed: false,
    },
  };
}