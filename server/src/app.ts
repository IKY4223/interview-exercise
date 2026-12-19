import express from "express";
import type { ErrorRequestHandler, Express } from "express";
import type { DatabaseSync } from "node:sqlite";
import { AI_AVAILABLE } from "./config.ts";
import { fetchPopularTopics, TopicFetchError } from "./topics/pageviews.ts";
import { listTopics, saveFetchedTopics } from "./topics/repository.ts";

export type AppOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  topicsLimit?: number;
};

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

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Такого адреса нет" });
  });

  // Любая необработанная ошибка превращается в понятное сообщение, а подробности остаются в консоли.
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    console.error(error);
    res.status(500).json({ error: "Внутренняя ошибка сервера" });
  };
  app.use(handleError);

  return app;
}