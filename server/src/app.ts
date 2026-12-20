import express from "express";
import type { ErrorRequestHandler, Express } from "express";
import type { DatabaseSync } from "node:sqlite";
import { AI_AVAILABLE } from "./config.ts";
import {
  listMaterialsByTopic,
  MaterialsLockedError,
  replaceImageMaterials,
  replaceTextMaterials,
} from "./materials/repository.ts";
import {
  getAttemptDetail,
  getSessionState,
  listPlayableTopics,
  PlayError,
  resetSession,
  startAttempt,
  submitAnswer,
} from "./play/service.ts";
import { fetchImageMaterials, fetchTextMaterials, MaterialFetchError } from "./materials/wiki.ts";
import { getQuizDetail, listQuizzesByTopic } from "./quizzes/repository.ts";
import { generateAllQuizzesForTopic, retryQuiz } from "./quizzes/service.ts";
import type { QuizPipelineOptions } from "./quizzes/service.ts";
import { fetchPopularTopics, TopicFetchError } from "./topics/pageviews.ts";
import { getTopicById, listTopics, saveFetchedTopics } from "./topics/repository.ts";
import { deleteQuestion, EditorError, updateQuestion, updateQuizStatus } from "./quizzes/editor.ts";

export type AppOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  topicsLimit?: number;
  quizPipeline?: QuizPipelineOptions;
};

function parseTopicId(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const id = Number.parseInt(raw, 10);
  return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

// Приложение создаётся с переданной базой, чтобы маршруты можно было тестировать на :memory: без порта.
export function createApp(db: DatabaseSync, options: AppOptions = {}): Express {
  const app = express();

  app.use(express.json());

  // Клиент узнаёт только, доступен ли AI. Сам ключ ему не отдаётся.
  app.get("/api/status", (_req, res) => {
    res.json({ ok: true, aiAvailable: AI_AVAILABLE });
  });

  app.get("/api/topics", (_req, res) => {
    res.json({ topics: listTopics(db) });
  });

  app.post("/api/topics/refresh", async (_req, res, next) => {
    try {
      const result = await fetchPopularTopics({
        fetchImpl: options.fetchImpl,
        now: options.now?.(),
        limit: options.topicsLimit,
      });
      // Сохраняем только после того, как все HTTP-запросы успешно завершились.
      const saveResult = saveFetchedTopics(db, result.topics);
      res.json({
        statsDate: result.statsDate,
        topStatsUrl: result.topStatsUrl,
        saved: saveResult.saved,
        skippedDemo: saveResult.skippedDemo,
        topics: listTopics(db),
      });
    } catch (error) {
      if (error instanceof TopicFetchError) {
        res.status(502).json({ error: error.message, stage: "topics_loading" });
        return;
      }
      next(error);
    }
  });

  app.get("/api/topics/:id/materials", (req, res) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена" });
      return;
    }
    const { texts, images } = listMaterialsByTopic(db, id);
    res.json({ topic, texts, images });
  });

  app.post("/api/topics/:id/materials/text", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы", stage: "text_loading" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена", stage: "text_loading" });
      return;
    }
    if (topic.isDemo) {
      res.status(409).json({
        error: "Для демо-снимка материалы уже сохранены и не перезаписываются с Википедии.",
        stage: "text_loading",
      });
      return;
    }
    try {
      const fetched = await fetchTextMaterials(topic.title, topic.url, {
        fetchImpl: options.fetchImpl,
      });
      const texts = replaceTextMaterials(db, id, fetched);
      res.json({ texts });
    } catch (error) {
      if (error instanceof MaterialsLockedError) {
        res.status(409).json({ error: error.message, stage: error.stage });
        return;
      }
      if (error instanceof MaterialFetchError) {
        res.status(502).json({ error: error.message, stage: error.stage });
        return;
      }
      next(error);
    }
  });

  app.post("/api/topics/:id/materials/images", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы", stage: "image_loading" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена", stage: "image_loading" });
      return;
    }
    if (topic.isDemo) {
      res.status(409).json({
        error: "Для демо-снимка картинки уже сохранены и не перезаписываются с Commons.",
        stage: "image_loading",
      });
      return;
    }
    try {
      const fetched = await fetchImageMaterials(topic.title, {
        fetchImpl: options.fetchImpl,
      });
      const images = replaceImageMaterials(db, id, fetched.images);
      res.json({ images, skipped: fetched.skipped });
    } catch (error) {
      if (error instanceof MaterialsLockedError) {
        res.status(409).json({ error: error.message, stage: error.stage });
        return;
      }
      if (error instanceof MaterialFetchError) {
        res.status(502).json({ error: error.message, stage: error.stage });
        return;
      }
      next(error);
    }
  });

  app.get("/api/topics/:id/quizzes", (req, res) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена" });
      return;
    }
    res.json({ topic, quizzes: listQuizzesByTopic(db, id) });
  });

  app.post("/api/topics/:id/quizzes/generate", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы", stage: "generation" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена", stage: "generation" });
      return;
    }
    try {
      const outcome = await generateAllQuizzesForTopic(db, id, {
        fetchImpl: options.fetchImpl,
        ...options.quizPipeline,
      });
      res.json(outcome);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/quizzes/:id", (req, res) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    const quiz = getQuizDetail(db, id);
    if (!quiz) {
      res.status(404).json({ error: "Опросник не найден" });
      return;
    }
    res.json({ quiz });
  });

  app.post("/api/quizzes/:id/retry", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    const regenerate = req.body?.regenerate === true;
    try {
      const outcome = await retryQuiz(db, id, {
        fetchImpl: options.fetchImpl,
        regenerate,
        ...options.quizPipeline,
      });
      if (!outcome) {
        res.status(404).json({ error: "Опросник не найден" });
        return;
      }
      res.json(outcome);
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/quizzes/:id/status", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    try {
      res.json(updateQuizStatus(db, id, req.body));
    } catch (error) {
      if (error instanceof EditorError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.put("/api/questions/:id", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор вопроса" });
      return;
    }
    try {
      res.json(updateQuestion(db, id, req.body));
    } catch (error) {
      if (error instanceof EditorError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.delete("/api/questions/:id", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор вопроса" });
      return;
    }
    try {
      res.json(deleteQuestion(db, id));
    } catch (error) {
      if (error instanceof EditorError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  
    app.get("/api/play/quizzes", (_req, res) => {
    res.json({ items: listPlayableTopics(db) });
  });

  app.get("/api/session/:sessionId", (req, res, next) => {
    try {
      res.json(getSessionState(db, req.params.sessionId));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/session/:sessionId/reset", (req, res, next) => {
    try {
      res.json(resetSession(db, req.params.sessionId));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/quizzes/:id/attempts", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    try {
      res.status(201).json(startAttempt(db, id, req.body));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.get("/api/attempts/:id", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор попытки" });
      return;
    }
    try {
      res.json(getAttemptDetail(db, id, req.query.sessionId));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/attempts/:id/answers", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор попытки" });
      return;
    }
    try {
      res.json(submitAnswer(db, id, req.body));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Такого адреса нет" })
  });

  // Любая необработанная ошибка превращается в понятное сообщение, а подробности остаются в консоли.
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    console.error(error);
    res.status(500).json({ error: "Внутренняя ошибка сервера" });
  };
  app.use(handleError);

  return app;
}