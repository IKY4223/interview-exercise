import path from "node:path";

// Все настройки сервера в одном месте. Веса адаптации добавим сюда же.

// Порт указан и в client/vite.config.ts (прокси), при смене менять оба.
export const PORT = 3001;

// Ключ читается только на сервере и в браузер не передаётся.
// «Ключ задан» не значит «ключ рабочий»: это выяснится при первом запросе к Gemini.
export const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() ?? "";

export const AI_AVAILABLE = GEMINI_API_KEY !== "";

const serverDir = path.join(import.meta.dirname, "..");
export const ENV_FILE = path.join(serverDir, ".env");
export const DB_PATH = path.join(serverDir, "data", "app.db");
export const DEMO_DIR = path.join(serverDir, "demo");
