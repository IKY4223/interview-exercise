import path from "node:path";

// Можно переопределить модель в server/.env (например, gemini-3.5-flash-lite).
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.6-flash";
export const GEMINI_TIMEOUT_MS = 30_000;

// Все настройки сервера в одном месте. Веса адаптации добавим сюда же.

// Порт указан и в client/vite.config.ts (прокси), при смене менять оба.
export const PORT = 3001;

// Ключ читается только на сервере и в браузер не передаётся.
// «Ключ задан» не значит «ключ рабочий»: это выяснится при первом запросе к Gemini.
export const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() ?? "";

export const AI_AVAILABLE = GEMINI_API_KEY !== "";

// Wikimedia просит указывать понятный User-Agent. Можно переопределить через .env.
export const WIKIMEDIA_USER_AGENT =
  process.env.WIKIMEDIA_USER_AGENT?.trim() || "QuizFactory/0.1 (local educational prototype)";

export const PAGEVIEWS_BASE_URL = "https://wikimedia.org/api/rest_v1/metrics/pageviews";
export const WIKIPEDIA_BASE_URL = "https://ru.wikipedia.org/wiki";
export const RU_WIKIPEDIA_API_URL = "https://ru.wikipedia.org/w/api.php";
export const COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php";
export const WIKIMEDIA_TIMEOUT_MS = 10_000;
export const TOPICS_LIMIT = 10;

export const MAX_TEXT_FRAGMENTS = 15;
export const MIN_FRAGMENT_LENGTH = 80;
export const MAX_FRAGMENT_LENGTH = 700;

export const MAX_IMAGES = 8;
export const MIN_IMAGE_WIDTH = 300;
export const MIN_IMAGE_HEIGHT = 200;
export const IMAGE_THUMB_WIDTH = 800;

const serverDir = path.join(import.meta.dirname, "..");
export const ENV_FILE = path.join(serverDir, ".env");
export const DB_PATH = path.join(serverDir, "data", "app.db");
export const DEMO_DIR = path.join(serverDir, "demo");

// Параметры адаптации сложности (шаг 9).
export const RATING_START = 2.0;
export const RATING_MIN = 1.0;
export const RATING_MAX = 3.0;
export const RATING_STEP_CORRECT = 0.4;
export const RATING_STEP_CORRECT_HINT = 0.2;
export const RATING_STEP_WRONG = -0.4;
export const RATING_EASY_MAX = 1.7;
export const RATING_HARD_MIN = 2.3;
export const PHOTO_MAX_HINTS = 2;