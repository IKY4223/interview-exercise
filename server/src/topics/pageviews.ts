import {
  PAGEVIEWS_BASE_URL,
  TOPICS_LIMIT,
  WIKIMEDIA_TIMEOUT_MS,
  WIKIMEDIA_USER_AGENT,
  WIKIPEDIA_BASE_URL,
} from "../config.ts";

export type PageviewTopArticle = {
  article: string;
  views: number;
  rank: number;
};

export type FetchedTopic = {
  title: string;
  url: string;
  views: number;
  rank: number;
  avg7d: number;
  statsDate: string;
  statsUrl: string;
};

export type TopicRefreshResult = {
  statsDate: string;
  topStatsUrl: string;
  topics: FetchedTopic[];
};

export type PopularityInfo = {
  ratio: number | null; // views / avg7d; null, если avg7d === 0
  reason: string;
};

export type FetchPopularTopicsOptions = {
  limit?: number;
  now?: Date;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

// Отдельный класс, чтобы маршруты отличали сбой загрузки тем от внутренней ошибки сервера.
export class TopicFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopicFetchError";
  }
}

const EXACT_SERVICE_PAGES = new Set([
  "заглавная_страница",
  "main_page",
  "-",
  "404.php",
]);

const SERVICE_NAMESPACES = [
  "служебная:",
  "special:",
  "википедия:",
  "wikipedia:",
  "участник:",
  "участница:",
  "user:",
  "обсуждение:",
  "talk:",
  "обсуждение_участника:",
  "обсуждение_участницы:",
  "обсуждение_википедии:",
  "обсуждение_файла:",
  "обсуждение_шаблона:",
  "обсуждение_категории:",
  "обсуждение_портала:",
  "обсуждение_проекта:",
  "обсуждение_модуля:",
  "обсуждение_справки:",
  "файл:",
  "file:",
  "медиа:",
  "media:",
  "шаблон:",
  "template:",
  "категория:",
  "category:",
  "портал:",
  "portal:",
  "проект:",
  "project:",
  "модуль:",
  "module:",
  "медиавики:",
  "mediawiki:",
  "справка:",
  "help:",
  "инкубатор:",
  "черновик:",
  "draft:",
];

// Дни по UTC, которые пробуем для /top: Wikimedia иногда публикует «вчера» с задержкой до ~48 ч.
const CANDIDATE_DAY_OFFSETS = [1, 2, 3];

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
const avgFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

export function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function shiftUtcDays(date: Date, deltaDays: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + deltaDays);
  return copy;
}

export function toCompactDate(isoDate: string): string {
  return isoDate.replaceAll("-", "");
}

export function toPathDate(isoDate: string): string {
  return isoDate.replaceAll("-", "/");
}

export function buildTopUrl(isoDate: string): string {
  return `${PAGEVIEWS_BASE_URL}/top/ru.wikipedia/all-access/${toPathDate(isoDate)}`;
}

export function buildArticleStatsUrl(article: string, startIso: string, endIso: string): string {
  return (
    `${PAGEVIEWS_BASE_URL}/per-article/ru.wikipedia/all-access/user/` +
    `${encodeURIComponent(article)}/daily/${toCompactDate(startIso)}/${toCompactDate(endIso)}`
  );
}

export function buildWikipediaUrl(article: string): string {
  return `${WIKIPEDIA_BASE_URL}/${encodeURIComponent(article)}`;
}

// Фильтруем по известным пространствам имён, а не по любому двоеточию: у статей оно бывает.
export function isServicePage(article: string): boolean {
  const normalized = article.trim().replaceAll(" ", "_").toLowerCase();
  if (normalized === "" || EXACT_SERVICE_PAGES.has(normalized)) return true;
  return SERVICE_NAMESPACES.some((prefix) => normalized.startsWith(prefix));
}

// Целые: 1 раз, 2–4 раза, 5–20 раз, 21 раз, 22 раза. Дроби всегда «раза» (1,5 раза, 14,2 раза).
export function timesWord(ratio: number): "раз" | "раза" {
  const tenths = Math.round(ratio * 10);
  if (tenths % 10 !== 0) return "раза";
  const whole = Math.abs(tenths / 10);
  const mod10 = whole % 10;
  const mod100 = whole % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "раза";
  return "раз";
}

export function explainPopularity(input: {
  rank: number;
  views: number;
  avg7d: number;
  statsDate: string;
}): PopularityInfo {
  const viewsText = numberFmt.format(input.views);
  const head = `№${input.rank} в топе за ${input.statsDate} (${viewsText} просм.)`;

  if (input.avg7d === 0) {
    return {
      ratio: null,
      reason: `${head}; за предыдущие 7 дней просмотров не было — резкий всплеск или новая статья`,
    };
  }

  const ratio = Math.round((input.views / input.avg7d) * 10) / 10;
  const ratioText = ratio.toFixed(1).replace(".", ",");
  const avgText = avgFmt.format(input.avg7d);

  if (ratio >= 1.5) {
    return {
      ratio,
      reason: `${head}; в ${ratioText} ${timesWord(ratio)} выше среднего за 7 дней (${avgText})`,
    };
  }
  if (ratio >= 1.0) {
    return {
      ratio,
      reason: `${head}; примерно на уровне среднего за 7 дней (${avgText}, ×${ratioText})`,
    };
  }
  return {
    ratio,
    reason: `${head}; стабильно популярная тема (×${ratioText} от среднего за 7 дней, ${avgText})`,
  };
}

export function parseTopArticles(data: unknown): PageviewTopArticle[] {
  const items = readItemsArray(data);
  const first = items[0];
  if (!isRecord(first) || !Array.isArray(first.articles)) {
    throw new TopicFetchError("Неожиданный формат ответа топа Wikimedia API.");
  }
  return first.articles.filter(isValidTopArticle);
}

export function parseAvg7d(data: unknown): number {
  const items = readItemsArray(data);
  let sum = 0;
  for (const item of items) {
    if (!isRecord(item) || !isNonNegativeInt(item.views)) {
      throw new TopicFetchError("Неожиданный формат ответа статистики статьи Wikimedia API.");
    }
    sum += item.views;
  }
  // Делим именно на 7, а не на items.length: если статья новая, пустые дни считаются как 0.
  return Math.round((sum / 7) * 100) / 100;
}

export async function fetchPopularTopics(
  options: FetchPopularTopicsOptions = {},
): Promise<TopicRefreshResult> {
  const limit = options.limit ?? TOPICS_LIMIT;
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? WIKIMEDIA_TIMEOUT_MS;

  const { statsDate, topStatsUrl, articles } = await fetchLatestTop(now, fetchImpl, timeoutMs);
  const selected = articles.filter((a) => !isServicePage(a.article)).slice(0, limit);
  if (selected.length === 0) {
    throw new TopicFetchError("В топе русской Википедии не нашлось подходящих статей.");
  }

  const targetDate = new Date(`${statsDate}T00:00:00Z`);
  const start7d = formatIsoDate(shiftUtcDays(targetDate, -7));
  const end7d = formatIsoDate(shiftUtcDays(targetDate, -1));

  // Запрашиваем историю по очереди, чтобы не создавать всплеск нагрузки на Wikimedia API.
  const topics: FetchedTopic[] = [];
  for (const item of selected) {
    const historyUrl = buildArticleStatsUrl(item.article, start7d, end7d);
    const historyData = await fetchJsonOrNullOn404(historyUrl, fetchImpl, timeoutMs);
    const avg7d = historyData === null ? 0 : parseAvg7d(historyData);

    topics.push({
      title: item.article.replaceAll("_", " "),
      url: buildWikipediaUrl(item.article),
      views: item.views,
      rank: item.rank,
      avg7d,
      statsDate,
      // В одной ссылке видны и 7 предыдущих дней для avg_7d, и просмотры за statsDate.
      statsUrl: buildArticleStatsUrl(item.article, start7d, statsDate),
    });
  }

  return { statsDate, topStatsUrl, topics };
}

async function fetchLatestTop(now: Date, fetchImpl: typeof fetch, timeoutMs: number) {
  for (const offset of CANDIDATE_DAY_OFFSETS) {
    const statsDate = formatIsoDate(shiftUtcDays(now, -offset));
    const topStatsUrl = buildTopUrl(statsDate);
    const data = await fetchJsonOrNullOn404(topStatsUrl, fetchImpl, timeoutMs);
    if (data === null) continue;
    return { statsDate, topStatsUrl, articles: parseTopArticles(data) };
  }
  throw new TopicFetchError(
    "Статистика просмотров русской Википедии за последние 3 дня ещё недоступна (404). Попробуйте позже.",
  );
}

async function fetchJsonOrNullOn404(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown | null> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        "User-Agent": WIKIMEDIA_USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new TopicFetchError(`Не удалось подключиться к Wikimedia Pageviews API: ${reason}`);
  }

  if (response.status === 404) return null;
  if (response.status === 429) {
    throw new TopicFetchError("Wikimedia API временно ограничил запросы (429). Попробуйте позже.");
  }
  if (!response.ok) {
    throw new TopicFetchError(`Wikimedia Pageviews API вернул ошибку HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch {
    throw new TopicFetchError("Wikimedia Pageviews API вернул некорректный JSON.");
  }
}

function readItemsArray(data: unknown): unknown[] {
  if (!isRecord(data) || !Array.isArray(data.items)) {
    throw new TopicFetchError("Неожиданный формат ответа Wikimedia API: нет массива items.");
  }
  return data.items;
}

function isValidTopArticle(value: unknown): value is PageviewTopArticle {
  return (
    isRecord(value) &&
    typeof value.article === "string" &&
    value.article.trim().length > 0 &&
    isNonNegativeInt(value.views) &&
    isNonNegativeInt(value.rank) &&
    value.rank >= 1
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}