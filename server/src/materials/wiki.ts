import {
  COMMONS_API_URL,
  IMAGE_THUMB_WIDTH,
  MAX_FRAGMENT_LENGTH,
  MAX_IMAGES,
  MAX_TEXT_FRAGMENTS,
  MIN_FRAGMENT_LENGTH,
  MIN_IMAGE_HEIGHT,
  MIN_IMAGE_WIDTH,
  RU_WIKIPEDIA_API_URL,
  WIKIMEDIA_TIMEOUT_MS,
  WIKIMEDIA_USER_AGENT,
} from "../config.ts";

export type MaterialStage = "text_loading" | "image_loading";

export type FetchedTextMaterial = {
  kind: "text";
  content: string;
  sourceUrl: string;
};

export type FetchedImageMaterial = {
  kind: "image";
  content: string | null; // подпись/описание из Commons (необязательно)
  subjectTitle: string;   // название статьи (ответ для «Кто на фото»)
  sourceUrl: string;      // страница файла на Wikimedia Commons
  imageUrl: string;       // прямой адрес картинки или превью
  author: string | null;
  license: string;
  licenseUrl: string | null;
};

export type SkippedImages = {
  notPhotoOrIcon: number;
  notOnCommons: number;
  tooSmall: number;
  missingLicense: number;
  missingAttribution: number;
};

export type FetchImagesResult = {
  images: FetchedImageMaterial[];
  skipped: SkippedImages;
};

export type FetchMaterialsOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxFragments?: number;
  maxImages?: number;
};

export class MaterialFetchError extends Error {
  readonly stage: MaterialStage;

  constructor(stage: MaterialStage, message: string) {
    super(message);
    this.name = "MaterialFetchError";
    this.stage = stage;
  }
}

const STOP_SECTIONS = new Set([
  "см. также",
  "примечания",
  "литература",
  "ссылки",
  "источники",
  "комментарии",
  "библиография",
  "дополнительная литература",
  "внешние ссылки",
]);

const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

// Явно служебные иконки и логотипы Википедии/Commons, которые не годятся как иллюстрации темы.
const ICON_NAME_PATTERN =
  /(commons-logo|wikimedia-logo|wikipedia-logo|disambig|padlock|ambox|question_book|stub_icon|nuvola|edit-clear|blue_pencil|increase2|decrease2|steady2|red_pog|green_pog)/i;

const PUBLIC_DOMAIN_PATTERN = /^(public\s*domain(\s+mark)?|pd(\b|[-_\s])|pdm\b|cc0(\b|[-_\s])|cc-0\b|cc\s+zero\b)/i;

export function stripHtml(input: string): string {
  const withoutScripts = input.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const withoutTags = withoutScripts.replace(/<[^>]*>/g, " ");
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => safeCodePoint(Number.parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => safeCodePoint(Number.parseInt(hex, 16)));
}

function safeCodePoint(code: number): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
}

export function isPublicDomainLicense(license: string): boolean {
  return PUBLIC_DOMAIN_PATTERN.test(license.trim());
}

export function isHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return /^https?:\/\/\S+$/i.test(trimmed);
}

// Правило происхождения картинок:
// - всегда обязательны imageUrl, subjectTitle, license, sourceUrl;
// - для public domain / PD / CC0 автор и ссылка на лицензию необязательны;
// - для остальных лицензий без автора или licenseUrl картинку отбрасываем.
export function hasValidAttribution(image: {
  sourceUrl?: string | null;
  imageUrl?: string | null;
  subjectTitle?: string | null;
  license?: string | null;
  author?: string | null;
  licenseUrl?: string | null;
}): "ok" | "missing_license" | "missing_attribution" {
  const license = image.license?.trim() ?? "";
  if (!license || !image.imageUrl?.trim() || !image.subjectTitle?.trim() || !image.sourceUrl?.trim()) {
    return "missing_license";
  }
  if (isPublicDomainLicense(license)) {
    return "ok";
  }
  if (!image.author?.trim() || !isHttpUrl(image.licenseUrl)) {
    return "missing_attribution";
  }
  return "ok";
}

export function splitIntoFragments(
  extract: string,
  options: { maxFragments?: number; minLength?: number; maxLength?: number } = {},
): string[] {
  const maxFragments = options.maxFragments ?? MAX_TEXT_FRAGMENTS;
  const minLength = options.minLength ?? MIN_FRAGMENT_LENGTH;
  const maxLength = options.maxLength ?? MAX_FRAGMENT_LENGTH;

  const blocks = extract
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);

  const fragments: string[] = [];

  for (const block of blocks) {
    if (STOP_SECTIONS.has(block.toLowerCase())) break;
    if (isLikelyHeading(block)) continue;

    for (const chunk of splitLongParagraph(block, maxLength)) {
      if (chunk.length < minLength) continue;
      fragments.push(chunk);
      if (fragments.length >= maxFragments) return fragments;
    }
  }

  return fragments;
}

function isLikelyHeading(line: string): boolean {
  // В plain-формате MediaWiki заголовки разделов идут отдельной строкой без знака конца предложения.
  return line.length < 60 && !/[.!?…»)]$/.test(line);
}

function splitLongParagraph(paragraph: string, maxLength: number): string[] {
  if (paragraph.length <= maxLength) return [paragraph];

  const sentences = paragraph.split(/(?<=[.!?…])\s+/);
  const result: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
      continue;
    }
    if (current.length + 1 + sentence.length <= maxLength) {
      current = `${current} ${sentence}`;
    } else {
      result.push(current);
      current = sentence;
    }
  }
  if (current) result.push(current);
  return result;
}

export function normalizeToCommonsTitle(ruFileTitle: string): string {
  const trimmed = ruFileTitle.trim();
  const withoutPrefix = trimmed.replace(/^(файл|file):/i, "");
  return `File:${withoutPrefix}`;
}

export function isCandidateImageFile(fileTitle: string): boolean {
  const normalized = fileTitle.trim().replaceAll(" ", "_");
  if (!ALLOWED_IMAGE_EXTENSIONS.test(normalized)) return false;
  return !ICON_NAME_PATTERN.test(normalized);
}

export async function fetchTextMaterials(
  topicTitle: string,
  fallbackSourceUrl: string,
  options: FetchMaterialsOptions = {},
): Promise<FetchedTextMaterial[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? WIKIMEDIA_TIMEOUT_MS;
  const maxFragments = options.maxFragments ?? MAX_TEXT_FRAGMENTS;

  const url = buildApiUrl(RU_WIKIPEDIA_API_URL, {
    action: "query",
    prop: "extracts|info",
    explaintext: "1",
    exsectionformat: "plain",
    inprop: "url",
    redirects: "1",
    format: "json",
    formatversion: "2",
    titles: topicTitle,
  });

  const data = await fetchApiJson("text_loading", url, fetchImpl, timeoutMs);
  const pages = readPagesArray("text_loading", data);
  const page = pages[0];

  if (!isRecord(page) || page.missing === true) {
    throw new MaterialFetchError("text_loading", `Статья «${topicTitle}» не найдена в русской Википедии.`);
  }

  const extract = typeof page.extract === "string" ? page.extract : "";
  if (!extract.trim()) {
    throw new MaterialFetchError("text_loading", `В статье «${topicTitle}» не оказалось доступного текста.`);
  }

  const sourceUrl =
    typeof page.canonicalurl === "string" && isHttpUrl(page.canonicalurl)
      ? page.canonicalurl
      : typeof page.fullurl === "string" && isHttpUrl(page.fullurl)
        ? page.fullurl
        : fallbackSourceUrl;

  const fragments = splitIntoFragments(extract, { maxFragments });
  if (fragments.length === 0) {
    throw new MaterialFetchError(
      "text_loading",
      `В статье «${topicTitle}» слишком мало текста для создания фрагментов.`,
    );
  }

  return fragments.map((content) => ({
    kind: "text",
    content,
    sourceUrl,
  }));
}

export async function fetchImageMaterials(
  topicTitle: string,
  options: FetchMaterialsOptions = {},
): Promise<FetchImagesResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? WIKIMEDIA_TIMEOUT_MS;
  const maxImages = options.maxImages ?? MAX_IMAGES;

  const skipped: SkippedImages = {
    notPhotoOrIcon: 0,
    notOnCommons: 0,
    tooSmall: 0,
    missingLicense: 0,
    missingAttribution: 0,
  };

  // 1. Запрашиваем заглавную картинку и список файлов статьи в русской Википедии.
  const ruUrl = buildApiUrl(RU_WIKIPEDIA_API_URL, {
    action: "query",
    prop: "pageimages|images",
    piprop: "name",
    imlimit: "30",
    redirects: "1",
    format: "json",
    formatversion: "2",
    titles: topicTitle,
  });

  const ruData = await fetchApiJson("image_loading", ruUrl, fetchImpl, timeoutMs);
  const ruPage = readPagesArray("image_loading", ruData)[0];
  if (!isRecord(ruPage) || ruPage.missing === true) {
    throw new MaterialFetchError("image_loading", `Статья «${topicTitle}» не найдена в русской Википедии.`);
  }

  const candidateOrder = collectCandidateFiles(ruPage);
  const filteredTitles: string[] = [];
  for (const rawTitle of candidateOrder) {
    if (!isCandidateImageFile(rawTitle)) {
      skipped.notPhotoOrIcon++;
      continue;
    }
    filteredTitles.push(normalizeToCommonsTitle(rawTitle));
  }

  if (filteredTitles.length === 0) {
    return { images: [], skipped };
  }

  // Запрашиваем метаданные на Wikimedia Commons (до 20 файлов за один вызов).
  const batch = filteredTitles.slice(0, 20);
  const commonsUrl = buildApiUrl(COMMONS_API_URL, {
    action: "query",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: String(IMAGE_THUMB_WIDTH),
    format: "json",
    formatversion: "2",
    titles: batch.join("|"),
  });

  const commonsData = await fetchApiJson("image_loading", commonsUrl, fetchImpl, timeoutMs);
  const commonsPages = readPagesArray("image_loading", commonsData);
  const byNormalizedTitle = new Map<string, Record<string, unknown>>();
  for (const p of commonsPages) {
    if (isRecord(p) && typeof p.title === "string") {
      byNormalizedTitle.set(p.title.replaceAll("_", " ").toLowerCase(), p);
    }
  }

  const images: FetchedImageMaterial[] = [];

  for (const requestedTitle of batch) {
    if (images.length >= maxImages) break;

    const page = byNormalizedTitle.get(requestedTitle.replaceAll("_", " ").toLowerCase());
    if (!page || page.missing === true || !Array.isArray(page.imageinfo) || !isRecord(page.imageinfo[0])) {
      skipped.notOnCommons++;
      continue;
    }

    const info = page.imageinfo[0];
    const mime = typeof info.mime === "string" ? info.mime.toLowerCase() : "";
    const width = typeof info.width === "number" ? info.width : 0;
    const height = typeof info.height === "number" ? info.height : 0;
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      skipped.notPhotoOrIcon++;
      continue;
    }
    if (width < MIN_IMAGE_WIDTH || height < MIN_IMAGE_HEIGHT) {
      skipped.tooSmall++;
      continue;
    }

    const meta = isRecord(info.extmetadata) ? info.extmetadata : {};
    const imageUrl =
      typeof info.thumburl === "string" && isHttpUrl(info.thumburl)
        ? info.thumburl
        : typeof info.url === "string" && isHttpUrl(info.url)
          ? info.url
          : "";
    const sourceUrl =
      typeof info.descriptionurl === "string" && isHttpUrl(info.descriptionurl)
        ? info.descriptionurl
        : "";
    const license = readMetaText(meta, "LicenseShortName");
    const rawLicenseUrl = readMetaRaw(meta, "LicenseUrl");
    const licenseUrl = isHttpUrl(rawLicenseUrl) ? rawLicenseUrl.trim() : null;
    const author = readMetaText(meta, "Artist") || null;
    const rawCaption = readMetaText(meta, "ImageDescription");
    const content = rawCaption ? truncateText(rawCaption, 240) : null;

    const check = hasValidAttribution({
      sourceUrl,
      imageUrl,
      subjectTitle: topicTitle,
      license,
      author,
      licenseUrl,
    });
    if (check === "missing_license") {
      skipped.missingLicense++;
      continue;
    }
    if (check === "missing_attribution") {
      skipped.missingAttribution++;
      continue;
    }

    images.push({
      kind: "image",
      content,
      subjectTitle: topicTitle,
      sourceUrl,
      imageUrl,
      author,
      license,
      licenseUrl,
    });
  }

  return { images, skipped };
}

function collectCandidateFiles(ruPage: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const add = (title: string) => {
    const key = normalizeToCommonsTitle(title).replaceAll("_", " ").toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(title);
  };

  // Заглавная картинка статьи идёт первой: она чаще всего лучше всего подходит для «Кто на фото».
  if (typeof ruPage.pageimage === "string" && ruPage.pageimage.trim()) {
    add(`File:${ruPage.pageimage}`);
  }
  if (Array.isArray(ruPage.images)) {
    for (const img of ruPage.images) {
      if (isRecord(img) && typeof img.title === "string" && img.title.trim()) {
        add(img.title);
      }
    }
  }
  return result;
}

function readMetaRaw(meta: Record<string, unknown>, key: string): string {
  const entry = meta[key];
  if (!isRecord(entry) || typeof entry.value !== "string") return "";
  return entry.value.trim();
}

function readMetaText(meta: Record<string, unknown>, key: string): string {
  return stripHtml(readMetaRaw(meta, key));
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildApiUrl(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

async function fetchApiJson(
  stage: MaterialStage,
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const serviceName = stage === "text_loading" ? "русской Википедии" : "Wikimedia Commons / Википедии";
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
    throw new MaterialFetchError(stage, `Не удалось подключиться к API ${serviceName}: ${reason}`);
  }

  if (response.status === 429) {
    throw new MaterialFetchError(stage, `API ${serviceName} временно ограничил запросы (429). Попробуйте позже.`);
  }
  if (!response.ok) {
    throw new MaterialFetchError(stage, `API ${serviceName} вернул ошибку HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch {
    throw new MaterialFetchError(stage, `API ${serviceName} вернул некорректный JSON.`);
  }
}

function readPagesArray(stage: MaterialStage, data: unknown): unknown[] {
  if (!isRecord(data) || !isRecord(data.query) || !Array.isArray(data.query.pages)) {
    throw new MaterialFetchError(stage, "Неожиданный формат ответа MediaWiki API.");
  }
  return data.query.pages;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}