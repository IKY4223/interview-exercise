import { useEffect, useState } from "react";
import {
  ApiError,
  generateTopicQuizzes,
  getTopicQuizzes,
  retryQuiz,
} from "./api";
import type { QuizStatus, QuizSummary } from "./api";

const STATUS_LABELS: Record<QuizStatus, string> = {
  created: "Создан",
  editing: "На проверке",
  ready: "Готов",
  failed: "Ошибка",
};

const STAGE_LABELS: Record<string, string> = {
  generation: "генерация",
  validation: "проверка",
  saving: "сохранение",
};

type QuizzesSectionProps = {
  topicId: number;
  hasMaterials: boolean;
  isDemo: boolean;
  onEditQuiz: (quizId: number) => void;
  onPlayQuiz: (quizId: number) => void;
};

export function QuizzesSection({
  topicId,
  hasMaterials,
  isDemo,
  onEditQuiz,
  onPlayQuiz,
}: QuizzesSectionProps) {
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [generating, setGenerating] = useState(false);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    setActionError("");

    getTopicQuizzes(topicId)
      .then((data) => {
        if (!cancelled) setQuizzes(data.quizzes);
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : String(error));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [topicId, reloadTick]);

  async function handleGenerateAll() {
    setGenerating(true);
    setActionError("");
    try {
      const data = await generateTopicQuizzes(topicId);
      setQuizzes(data.quizzes);
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setGenerating(false);
    }
  }

  async function handleRetry(quizId: number, regenerate = false) {
    setRetryingId(quizId);
    setActionError("");
    try {
      const data = await retryQuiz(quizId, regenerate);
      setQuizzes((prev) =>
        prev.map((q) => (q.id === quizId ? { ...q, ...data.quiz } : q)),
      );
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setRetryingId(null);
    }
  }

  const busy = generating || retryingId !== null;
  const canGenerate = isDemo || hasMaterials;

  return (
    <div className="section-block">
      <div className="panel-header" style={{ marginBottom: 12 }}>
        <div>
          <h3 className="section-title" style={{ marginBottom: 4 }}>
            Опросники по теме ({quizzes.length}/5)
          </h3>
          <p className="muted">
            {isDemo
              ? "Для демо-снимка ответы берутся из сохранённого файла без обращения к Gemini."
              : "Создаются 5 форматов (4 текстовых + «Кто на фото»). Запас до 9 вопросов, игроку — 5."}
          </p>
        </div>

        <button
          className="btn-primary"
          onClick={handleGenerateAll}
          disabled={loading || busy || !canGenerate}
        >
          {generating
            ? "Создаю опросники…"
            : quizzes.length > 0
              ? "Пересоздать все 5"
              : "Создать 5 опросников"}
        </button>
      </div>

      {!canGenerate && (
        <p className="notice notice-info">
          Сначала загрузите материалы выше, затем можно будет создать опросники.
        </p>
      )}

      {actionError && (
        <div className="notice notice-error" role="alert">
          <p>{actionError}</p>
        </div>
      )}

      {loading && <p className="muted">Загружаю список опросников…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && quizzes.length === 0 && (
        <div className="empty-state">
          <p>Опросники для этой темы ещё не созданы.</p>
          {canGenerate && (
            <p className="muted">Нажмите «Создать 5 опросников».</p>
          )}
        </div>
      )}

      {!loading && !loadError && quizzes.length > 0 && (
        <ul className="quiz-list">
          {quizzes.map((quiz) => {
            const isRetrying = retryingId === quiz.id;
            const hasSavedRaw =
              quiz.hasRawResponse &&
              (quiz.errorStage === "validation" || quiz.errorStage === "saving");

            return (
              <li key={quiz.id} className="quiz-card">
                <div className="quiz-card-top">
                  <div>
                    <div className="topic-title-row">
                      <strong className="quiz-title">{quiz.title}</strong>
                      <span className={`status-badge status-${quiz.status}`}>
                        {STATUS_LABELS[quiz.status]}
                      </span>
                    </div>
                    <p className="muted">{quiz.description}</p>
                  </div>

                  <span className="rank-badge">
                    {quiz.mechanic === "photo_blur"
                      ? `Размытое фото · до ${quiz.maxPoints} б.`
                      : `Выбор ответа · ${quiz.maxPoints} б.`}
                  </span>
                </div>

                <div className="quiz-meta-row">
                  <span>Вопросов: <strong>{quiz.questionCount}</strong></span>
                  <span>Проверено редактором: <strong>{quiz.reviewedCount}</strong></span>
                </div>

                {quiz.status !== "failed" && quiz.questionCount > 0 && (
                  <div className="quiz-card-actions">
                    <button className="btn-secondary" onClick={() => onEditQuiz(quiz.id)}>
                      Редактировать вопросы
                    </button>
                    <button className="btn-primary" onClick={() => onPlayQuiz(quiz.id)}>
                      Пройти
                    </button>
                  </div>
                )}

                {quiz.status === "failed" && quiz.errorMessage && (
                  <div className="notice notice-error quiz-error-box" role="alert">
                    <p>
                      {quiz.errorStage && (
                        <strong>
                          Этап: {STAGE_LABELS[quiz.errorStage] ?? quiz.errorStage}.{" "}
                        </strong>
                      )}
                      {quiz.errorMessage}
                    </p>
                    <div className="quiz-error-actions">
                      <button
                        onClick={() => handleRetry(quiz.id, false)}
                        disabled={busy}
                      >
                        {isRetrying
                          ? "Повторяю…"
                          : hasSavedRaw
                            ? "Повторить проверку/сохранение"
                            : "Повторить этап"}
                      </button>
                      {hasSavedRaw && (
                        <button
                          onClick={() => handleRetry(quiz.id, true)}
                          disabled={busy}
                        >
                          Сгенерировать заново
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function formatError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}