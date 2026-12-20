export type Status = { ok: boolean; aiAvailable: boolean };
export type QuizFormat = "warmup" | "true_false" | "numbers" | "blank" | "photo";
export type QuizMechanic = "choice" | "photo_blur";
export type QuizStatus = "created" | "editing" | "ready" | "failed";
export type QuizErrorStage = "generation" | "validation" | "saving";

export type QuestionMaterial = {
  id: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
  sourceUrl: string;
  imageUrl: string | null;
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
};

export type Question = {
  id: number;
  quizId: number;
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  sourceQuote: string | null;
  reviewed: boolean;
  material: QuestionMaterial;
};

export type QuizDetail = QuizSummary & {
  questions: Question[];
};

export type QuizDetailResponse = {
  quiz: QuizDetail;
};

export type UpdateQuestionInput = {
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  reviewed: boolean;
};

export type UpdateQuestionResponse = {
  question: Question;
  quiz: QuizDetail;
};

export type QuizSummary = {
  id: number;
  topicId: number;
  format: QuizFormat;
  title: string;
  description: string;
  mechanic: QuizMechanic;
  maxPoints: number;
  status: QuizStatus;
  errorStage: QuizErrorStage | null;
  errorMessage: string | null;
  hasRawResponse: boolean;
  questionCount: number;
  reviewedCount: number;
};

export type TopicQuizzesResponse = {
  topic: Topic;
  quizzes: QuizSummary[];
};

export type GenerateQuizzesResponse = {
  quizzes: QuizSummary[];
};

export type RetryQuizResponse = {
  quiz: QuizSummary;
};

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

export type Material = {
  id: number;
  topicId: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
  sourceUrl: string;
  imageUrl: string | null;
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
};

export type SkippedImages = {
  notPhotoOrIcon: number;
  notOnCommons: number;
  tooSmall: number;
  missingLicense: number;
  missingAttribution: number;
};

export type TopicMaterialsResponse = {
  topic: Topic;
  texts: Material[];
  images: Material[];
};

export type LoadTextMaterialsResponse = {
  texts: Material[];
};

export type LoadImageMaterialsResponse = {
  images: Material[];
  skipped: SkippedImages;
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

export function getTopicMaterials(topicId: number) {
  return request<TopicMaterialsResponse>(`/api/topics/${topicId}/materials`);
}

export function loadTopicText(topicId: number) {
  return request<LoadTextMaterialsResponse>(`/api/topics/${topicId}/materials/text`, {
    method: "POST",
  });
}

export function loadTopicImages(topicId: number) {
  return request<LoadImageMaterialsResponse>(`/api/topics/${topicId}/materials/images`, {
    method: "POST",
  });
}

export function getTopicQuizzes(topicId: number) {
  return request<TopicQuizzesResponse>(`/api/topics/${topicId}/quizzes`);
}

export function generateTopicQuizzes(topicId: number) {
  return request<GenerateQuizzesResponse>(`/api/topics/${topicId}/quizzes/generate`, {
    method: "POST",
  });
}

export function retryQuiz(quizId: number, regenerate = false) {
  return request<RetryQuizResponse>(`/api/quizzes/${quizId}/retry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ regenerate }),
  });
}

export function getQuizDetail(quizId: number) {
  return request<QuizDetailResponse>(`/api/quizzes/${quizId}`);
}

export function updateQuizStatus(quizId: number, status: "editing" | "ready") {
  return request<QuizDetailResponse>(`/api/quizzes/${quizId}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
}

export function updateQuestion(questionId: number, input: UpdateQuestionInput) {
  return request<UpdateQuestionResponse>(`/api/questions/${questionId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function deleteQuestion(questionId: number) {
  return request<QuizDetailResponse>(`/api/questions/${questionId}`, {
    method: "DELETE",
  });
}