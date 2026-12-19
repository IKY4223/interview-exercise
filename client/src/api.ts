export type Status = { ok: boolean; aiAvailable: boolean };

export type PopularityInfo = {
  ratio: number | null;
  reason: string;
};

export type Topic = {
  id: number;
  title: string;
  url: string;
  views: number;
  rank: number;
  avg7d: number;
  statsDate: string;
  statsUrl: string;
  topStatsUrl: string;
  isDemo: boolean;
  popularity: PopularityInfo;
};

export type TopicsResponse = {
  topics: Topic[];
};

export type RefreshTopicsResponse = {
  statsDate: string;
  topStatsUrl: string;
  saved: number;
  skippedDemo: number;
  topics: Topic[];
};

export class ApiError extends Error {
  readonly stage?: string;

  constructor(message: string, stage?: string) {
    super(message);
    this.name = "ApiError";
    this.stage = stage;
  }
}

// Любой сбой запроса превращается в ApiError с текстом для пользователя и этапом сбоя (если сервер его прислал).
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError("Нет связи с сервером. Проверьте, что он запущен.");
  }
  if (!response.ok) {
    throw await readError(response);
  }
  return response.json();
}

async function readError(response: Response): Promise<ApiError> {
  try {
    const body = await response.json();
    if (typeof body.error === "string") {
      return new ApiError(body.error, typeof body.stage === "string" ? body.stage : undefined);
    }
  } catch {
    // Тело не JSON: так отвечает прокси Vite, когда сервер остановлен.
  }
  return new ApiError("Сервер не отвечает. Проверьте, что он запущен.");
}

export function getStatus() {
  return request<Status>("/api/status");
}

export function getTopics() {
  return request<TopicsResponse>("/api/topics");
}

export function refreshTopics() {
  return request<RefreshTopicsResponse>("/api/topics/refresh", { method: "POST" });
}