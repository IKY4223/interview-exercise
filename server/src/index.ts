import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "./app.ts";
import { PORT, AI_AVAILABLE, DB_PATH, DEMO_DIR, ENV_FILE } from "./config.ts";
import { openDatabase } from "./db/database.ts";
import { readDemoFiles, saveDemoTopics } from "./db/demo.ts";

function prepareDatabase(): DatabaseSync {
  const db = openDatabase(DB_PATH);
  const added = saveDemoTopics(db, readDemoFiles(DEMO_DIR));
  console.log(`База: ${DB_PATH} (добавлено демо-тем: ${added})`);
  return db;
}

// Если ключ не прочитан, подсказываем, где искать причину.
function describeMode(): string {
  if (AI_AVAILABLE) return "AI (ключ задан, рабочий ли он, выяснится при генерации)";
  const reason = existsSync(ENV_FILE)
    ? "файл server/.env найден, но GEMINI_API_KEY в нём пуст или не прочитан: " +
      "проверьте, что строка не закомментирована, а кодировка UTF-8 без BOM"
    : "файла server/.env нет";
  return `Demo (${reason})`;
}

let db: DatabaseSync;
try {
  db = prepareDatabase();
  process.on("exit", () => db.close());
} catch (error) {
  console.error("Не удалось подготовить базу данных:", error instanceof Error ? error.message : error);
  process.exit(1);
}

const app = createApp(db);

// Авторизации нет, поэтому сервер слушает только этот компьютер.
app.listen(PORT, "127.0.0.1", (error) => {
  if (error) {
    console.error(`Не удалось запустить сервер на порту ${PORT}:`, error.message);
    process.exit(1);
  }
  console.log(`Сервер: http://127.0.0.1:${PORT}, режим ${describeMode()}`);
});