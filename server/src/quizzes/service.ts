import type { DatabaseSync } from "node:sqlite";
import { AI_AVAILABLE, DEMO_DIR } from "../config.ts";
import { listMaterialsByTopic } from "../materials/repository.ts";
import type { MaterialDto } from "../materials/repository.ts";
import { getTopicById } from "../topics/repository.ts";
import type { TopicDto } from "../topics/repository.ts";
import { loadDemoQuizRawResponse } from "./demoResponses.ts";
import { FORMAT_RULES, QUIZ_FORMATS } from "./formats.ts";
import type { QuizFormat } from "./formats.ts";
import { generateWithGemini, GenerationError } from "./gemini.ts";
import { buildQuizPrompt } from "./prompts.ts";
import {
  ensureQuizRow,
  getQuizDetail,
  getQuizRowById,
  listQuizzesByTopic,
  markQuizFailed,
  saveQuizRawResponse,
  saveValidatedQuestions,
} from "./repository.ts";
import type { QuizDetailDto, QuizSummaryDto } from "./repository.ts";
import { validateQuizResponse } from "./validate.ts";
import type { RejectedQuestion } from "./validate.ts";

export type RawQuizGenerator = (params: {
  topic: TopicDto;
  format: QuizFormat;
  prompt: string;
  materials: MaterialDto[];
}) => Promise<string>;

export type QuizPipelineOptions = {
  aiAvailable?: boolean;
  demoDir?: string;
  fetchImpl?: typeof fetch;
  generateRaw?: RawQuizGenerator; // подмена для тестов
  saveQuestions?: typeof saveValidatedQuestions; // подмена для тестов сбоя saving
};

export type FormatRunResult = {
  quiz: QuizSummaryDto;
  mode: "demo" | "ai" | "retry_saved";
  rejectedCount: number;
  rejected: RejectedQuestion[];
};

export async function generateAllQuizzesForTopic(
  db: DatabaseSync,
  topicId: number,
  options: QuizPipelineOptions = {},
): Promise<{ quizzes: QuizSummaryDto[]; results: FormatRunResult[] }> {
  const topic = getTopicById(db, topicId);
  if (!topic) throw new Error(`Тема ${topicId} не найдена`);

  const results: FormatRunResult[] = [];
  for (const format of QUIZ_FORMATS) {
    const row = ensureQuizRow(db, topicId, format);
    results.push(await runQuizPipeline(db, topic, row.id, format, { ...options, forceGenerate: true }));
  }
  return {
    quizzes: listQuizzesByTopic(db, topicId),
    results,
  };
}

export async function retryQuiz(
  db: DatabaseSync,
  quizId: number,
  options: QuizPipelineOptions & { regenerate?: boolean } = {},
): Promise<{ quiz: QuizDetailDto; result: FormatRunResult } | null> {
  const row = getQuizRowById(db, quizId);
  if (!row) return null;
  const topic = getTopicById(db, row.topic_id);
  if (!topic) return null;

  const canReuseRaw =
    !options.regenerate &&
    row.raw_response !== null &&
    row.raw_response.length > 0 &&
    (row.error_stage === "validation" || row.error_stage === "saving");

  const result = await runQuizPipeline(db, topic, row.id, row.format, {
    ...options,
    forceGenerate: !canReuseRaw,
    savedRawResponse: canReuseRaw ? row.raw_response! : undefined,
  });

  const detail = getQuizDetail(db, row.id)!;
  return { quiz: detail, result };
}

async function runQuizPipeline(
  db: DatabaseSync,
  topic: TopicDto,
  quizId: number,
  format: QuizFormat,
  options: QuizPipelineOptions & { forceGenerate: boolean; savedRawResponse?: string },
): Promise<FormatRunResult> {
  const rule = FORMAT_RULES[format];
  const { texts, images } = listMaterialsByTopic(db, topic.id);
  const allMaterials = [...texts, ...images];
  const requiredMaterials = rule.materialKind === "image" ? images : texts;

  const finish = (
    mode: FormatRunResult["mode"],
    rejected: RejectedQuestion[] = [],
  ): FormatRunResult => {
    const summary = listQuizzesByTopic(db, topic.id).find((q) => q.id === quizId)!;
    return { quiz: summary, mode, rejectedCount: rejected.length, rejected };
  };

  let rawResponse: string;
  let mode: FormatRunResult["mode"];

  if (!options.forceGenerate && options.savedRawResponse !== undefined) {
    // Повтор только проверки/сохранения: модель повторно не вызываем.
    rawResponse = options.savedRawResponse;
    mode = "retry_saved";
  } else {
    if (requiredMaterials.length === 0) {
      const msg =
        rule.materialKind === "image"
          ? "Для опросника «Кто на фото» нет ни одной подходящей картинки с Wikimedia Commons."
          : "Для создания вопросов сначала загрузите текстовые фрагменты статьи.";
      markQuizFailed(db, quizId, "generation", msg);
      return finish(topic.isDemo ? "demo" : "ai");
    }

    const prompt = buildQuizPrompt(format, topic.title, allMaterials);
    try {
      const produced = await produceRawResponse(topic, format, prompt, allMaterials, options);
      rawResponse = produced.raw;
      mode = produced.mode;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      markQuizFailed(db, quizId, "generation", message);
      return finish(topic.isDemo ? "demo" : "ai");
    }

    // Сырой ответ сохраняем сразу до проверки, чтобы повтор validation/saving не тратил квоту AI.
    saveQuizRawResponse(db, quizId, rawResponse);
  }

  // Этап проверки (Zod + цитата + правила формата).
  const validation = validateQuizResponse(format, rawResponse, allMaterials);
  if (!validation.ok) {
    const details = buildValidationErrorMessage(validation.rawError, validation.rejected);
    markQuizFailed(db, quizId, "validation", details);
    return finish(mode, validation.rejected);
  }

  // Этап сохранения.
  const saveFn = options.saveQuestions ?? saveValidatedQuestions;
  try {
    saveFn(db, quizId, validation.accepted);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    markQuizFailed(db, quizId, "saving", `Не удалось сохранить вопросы в базу: ${message}`);
    return finish(mode, validation.rejected);
  }

  return finish(mode, validation.rejected);
}

async function produceRawResponse(
  topic: TopicDto,
  format: QuizFormat,
  prompt: string,
  materials: MaterialDto[],
  options: QuizPipelineOptions,
): Promise<{ raw: string; mode: "demo" | "ai" }> {
  if (options.generateRaw) {
    const raw = await options.generateRaw({ topic, format, prompt, materials });
    return { raw, mode: topic.isDemo ? "demo" : "ai" };
  }

  const demoDir = options.demoDir ?? DEMO_DIR;
  if (topic.isDemo) {
    const demoRaw = loadDemoQuizRawResponse(demoDir, topic.url, format);
    if (demoRaw !== null) {
      return { raw: demoRaw, mode: "demo" };
    }
    throw new GenerationError(
      `В демо-файле темы «${topic.title}» нет сохранённого ответа для формата «${FORMAT_RULES[format].title}».`,
    );
  }

  const aiAvailable = options.aiAvailable ?? AI_AVAILABLE;
  if (!aiAvailable) {
    throw new GenerationError(
      "Режим Demo: для живой темы задайте GEMINI_API_KEY в server/.env или выберите демо-снимок.",
    );
  }

  const raw = await generateWithGemini(prompt, { fetchImpl: options.fetchImpl });
  return { raw, mode: "ai" };
}

function buildValidationErrorMessage(rawError: string | null, rejected: RejectedQuestion[]): string {
  const base = rawError ?? "Проверка вопросов не пройдена.";
  const firstReasons = rejected
    .slice(0, 2)
    .map((r) => `вопрос #${r.index + 1}: ${r.reasons[0] ?? "ошибка"}`)
    .join("; ");
  return firstReasons ? `${base} (${firstReasons})` : base;
}