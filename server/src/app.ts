import express from "express";
import type { ErrorRequestHandler } from "express";
import { AI_AVAILABLE } from "./config.ts";

// Приложение отдельно от запуска, чтобы его можно было тестировать без порта.
export const app = express();

app.use(express.json());

// Клиент узнаёт только, доступен ли AI. Сам ключ ему не отдаётся.
app.get("/api/status", (_req, res) => {
  res.json({ ok: true, aiAvailable: AI_AVAILABLE });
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
