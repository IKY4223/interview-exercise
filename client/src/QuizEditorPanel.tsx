import { useEffect, useState } from "react";
import {
  ApiError,
  deleteQuestion,
  getQuizDetail,
  updateQuestion,
  updateQuizStatus,
} from "./api";
import type { Question, QuizDetail, QuizFormat, QuizStatus } from "./api";

const STATUS_LABELS: Record<QuizStatus, string> = {
  created: "Создан",
  editing: "На проверке",
  ready: "Готов",
  failed: "Ошибка",
};

const DIFFICULTY_LABELS: Record<number, string> = {
  1: "Лёгкий",
  2: "Средний",
  3: "Сложный",
};

type QuestionDraft = {
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string;
  reviewed: boolean;
};

function toDraft(q: Question): QuestionDraft {
  return {
    text: q.text,
    options: [...q.options],
    correctIndex: q.correctIndex,
    difficulty: q.difficulty,
    explanation: q.explanation ?? "",
    reviewed: q.reviewed,
  };
}

function isSameDraft(a: QuestionDraft, b: QuestionDraft): boolean {
  return (
    a.text === b.text &&
    a.correctIndex === b.correctIndex &&
    a.difficulty === b.difficulty &&
    a.explanation === b.explanation &&
    a.reviewed === b.reviewed &&
    a.options.length === b.options.length &&
    a.options.every((opt, i) => opt === b.options[i])
  );
}

function QuestionSourceBox({ question }: { question: Question }) {
  const [imgError, setImgError] = useState(false);
  const { material } = question;

  if (material.kind === "image") {
    return (
      <div className="editor-source">
        <p className="editor-source-title">
          <strong>Источник:</strong> Картинка №{material.position}
          {material.subjectTitle ? ` · объект: «${material.subjectTitle}»` : ""}
        </p>
        <div className="editor-source-image-row">
          {!imgError && material.imageUrl ? (
            <img
              className="editor-source-thumb"
              src={material.imageUrl}
              alt={material.subjectTitle ?? `Картинка ${material.position}`}
              loading="lazy"
              onError={() => setImgError(true)}
            />
          ) : (
            <span className="muted-inline">Превью не загрузилось</span>
          )}
          <div className="editor-source-meta">
            <div>
              Автор: <strong>{material.author || "не указан (public domain)"}</strong>
            </div>
            <div>
              Лицензия:{" "}
              {material.licenseUrl ? (
                <a href={material.licenseUrl} target="_blank" rel="noreferrer">
                  {material.license}
                </a>
              ) : (
                <strong>{material.license}</strong>
              )}
            </div>
            <a href={material.sourceUrl} target="_blank" rel="noreferrer">
              Страница файла на Commons
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="editor-source">
      <p className="editor-source-title">
        <strong>Источник:</strong> Фрагмент №{material.position}{" "}
        <a href={material.sourceUrl} target="_blank" rel="noreferrer">
          Открыть статью
        </a>
      </p>
      {question.sourceQuote && (
        <blockquote className="editor-quote">«{question.sourceQuote}»</blockquote>
      )}
    </div>
  );
}

type QuestionEditorCardProps = {
  question: Question;
  index: number;
  format: QuizFormat;
  onQuizUpdated: (quiz: QuizDetail) => void;
};

function QuestionEditorCard({
  question,
  index,
  format,
  onQuizUpdated,
}: QuestionEditorCardProps) {
  const [draft, setDraft] = useState<QuestionDraft>(() => toDraft(question));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [savedNote, setSavedNote] = useState(false);

  useEffect(() => {
    setDraft(toDraft(question));
  }, [question]);

  const dirty = !isSameDraft(draft, toDraft(question));
  const isTrueFalse = format === "true_false";
  const busy = saving || deleting;

  async function handleSave() {
    setSaving(true);
    setError("");
    setSavedNote(false);
    try {
      const res = await updateQuestion(question.id, {
        text: draft.text,
        options: draft.options,
        correctIndex: draft.correctIndex,
        difficulty: draft.difficulty,
        explanation: draft.explanation.trim() ? draft.explanation : null,
        reviewed: draft.reviewed,
      });
      onQuizUpdated(res.quiz);
      setSavedNote(true);
    } catch (e) {
      setError(formatError(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Удалить вопрос №${index + 1}? Это действие нельзя отменить.`)) {
      return;
    }
    setDeleting(true);
    setError("");
    try {
      const res = await deleteQuestion(question.id);
      onQuizUpdated(res.quiz);
    } catch (e) {
      setError(formatError(e));
      setDeleting(false);
    }
  }

  return (
    <li className={question.reviewed ? "editor-card editor-card-reviewed" : "editor-card"}>
      <div className="editor-card-head">
        <div className="topic-title-row">
          <span className="rank-badge">Вопрос №{index + 1}</span>
          <span className="diff-badge">{DIFFICULTY_LABELS[question.difficulty]}</span>
          <span className={question.reviewed ? "status-badge status-ready" : "status-badge status-editing"}>
            {question.reviewed ? "Проверен" : "Не проверен"}
          </span>
        </div>
        <button className="btn-danger-ghost" onClick={handleDelete} disabled={busy}>
          {deleting ? "Удаляю…" : "Удалить"}
        </button>
      </div>

      <label className="editor-field">
        <span>Текст вопроса</span>
        <textarea
          rows={2}
          value={draft.text}
          onChange={(e) => {
            setSavedNote(false);
            setDraft((prev) => ({ ...prev, text: e.target.value }));
          }}
        />
      </label>

      <div className="editor-field">
        <span>Варианты ответа (отметьте правильный)</span>
        <div className="editor-options">
          {draft.options.map((opt, optIdx) => (
            <div key={optIdx} className="editor-option-row">
              <input
                type="radio"
                name={`correct-${question.id}`}
                checked={draft.correctIndex === optIdx}
                onChange={() => {
                  setSavedNote(false);
                  setDraft((prev) => ({ ...prev, correctIndex: optIdx }));
                }}
                aria-label={`Вариант ${optIdx + 1} — правильный`}
              />
              <input
                type="text"
                value={opt}
                readOnly={isTrueFalse}
                onChange={(e) => {
                  const value = e.target.value;
                  setSavedNote(false);
                  setDraft((prev) => ({
                    ...prev,
                    options: prev.options.map((o, i) => (i === optIdx ? value : o)),
                  }));
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="editor-row-2">
        <label className="editor-field">
          <span>Сложность</span>
          <select
            value={draft.difficulty}
            onChange={(e) => {
              setSavedNote(false);
              setDraft((prev) => ({
                ...prev,
                difficulty: Number(e.target.value) as 1 | 2 | 3,
              }));
            }}
          >
            <option value={1}>1 — Лёгкий</option>
            <option value={2}>2 — Средний</option>
            <option value={3}>3 — Сложный</option>
          </select>
        </label>

        <label className="editor-checkbox">
          <input
            type="checkbox"
            checked={draft.reviewed}
            onChange={(e) => {
              setSavedNote(false);
              setDraft((prev) => ({ ...prev, reviewed: e.target.checked }));
            }}
          />
          <span>Проверено редактором</span>
        </label>
      </div>

      <label className="editor-field">
        <span>Пояснение к ответу</span>
        <textarea
          rows={2}
          value={draft.explanation}
          placeholder="Необязательно"
          onChange={(e) => {
            setSavedNote(false);
            setDraft((prev) => ({ ...prev, explanation: e.target.value }));
          }}
        />
      </label>

      <QuestionSourceBox question={question} />

      {error && (
        <div className="notice notice-error" role="alert" style={{ marginBottom: 0 }}>
          <p>{error}</p>
        </div>
      )}

      <div className="editor-card-actions">
        <button
          className="btn-primary"
          onClick={handleSave}
          disabled={busy || !dirty}
        >
          {saving ? "Сохраняю…" : "Сохранить правку"}
        </button>
        {dirty && (
          <button
            onClick={() => {
              setError("");
              setSavedNote(false);
              setDraft(toDraft(question));
            }}
            disabled={busy}
          >
            Отменить
          </button>
        )}
        {savedNote && !dirty && <span className="saved-note">Сохранено ✓</span>}
      </div>
    </li>
  );
}

type QuizEditorPanelProps = {
  quizId: number;
  onBack: () => void;
};

export function QuizEditorPanel({ quizId, onBack }: QuizEditorPanelProps) {
  const [quiz, setQuiz] = useState<QuizDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    setStatusError("");

    getQuizDetail(quizId)
      .then((data) => {
        if (!cancelled) setQuiz(data.quiz);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(formatError(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [quizId, reloadTick]);

  async function handleStatusChange(nextStatus: "editing" | "ready") {
    if (!quiz) return;
    setStatusSaving(true);
    setStatusError("");
    try {
      const res = await updateQuizStatus(quiz.id, nextStatus);
      setQuiz(res.quiz);
    } catch (e) {
      setStatusError(formatError(e));
    } finally {
      setStatusSaving(false);
    }
  }

  const unreviewedCount = quiz ? quiz.questionCount - quiz.reviewedCount : 0;

  return (
    <section className="panel" aria-labelledby="editor-heading">
      <div className="materials-topbar">
        <button className="back-btn" onClick={onBack}>
          ← К теме и опросникам
        </button>
      </div>

      {loading && <p className="muted">Загружаю вопросы опросника…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && quiz && (
        <>
          <div className="panel-header">
            <div>
              <div className="topic-title-row">
                <h2 id="editor-heading">Редактор: {quiz.title}</h2>
                <span className={`status-badge status-${quiz.status}`}>
                  {STATUS_LABELS[quiz.status]}
                </span>
              </div>
              <p className="muted">{quiz.description}</p>
              <div className="quiz-meta-row" style={{ marginTop: 8 }}>
                <span>Вопросов: <strong>{quiz.questionCount}</strong></span>
                <span>
                  Проверено: <strong>{quiz.reviewedCount} / {quiz.questionCount}</strong>
                </span>
                <span>
                  {quiz.mechanic === "photo_blur"
                    ? `Размытое фото · до ${quiz.maxPoints} б.`
                    : `Выбор ответа · ${quiz.maxPoints} б.`}
                </span>
              </div>
            </div>

            {quiz.status !== "failed" && (
              <div className="materials-actions">
                {quiz.status !== "ready" ? (
                  <button
                    className="btn-primary"
                    onClick={() => handleStatusChange("ready")}
                    disabled={statusSaving || quiz.questionCount < 5}
                  >
                    {statusSaving ? "Сохраняю…" : "Отметить «Готов»"}
                  </button>
                ) : (
                  <button
                    onClick={() => handleStatusChange("editing")}
                    disabled={statusSaving}
                  >
                    {statusSaving ? "Сохраняю…" : "Вернуть в редактирование"}
                  </button>
                )}
              </div>
            )}
          </div>

          {quiz.status !== "ready" && quiz.questionCount < 5 && (
            <p className="notice notice-error">
              В опроснике меньше 5 вопросов ({quiz.questionCount}) — отметить его готовым пока нельзя.
            </p>
          )}

          {quiz.status !== "ready" && quiz.questionCount >= 5 && unreviewedCount > 0 && (
            <p className="notice notice-info">
              Непроверенных вопросов: <strong>{unreviewedCount}</strong>. Перед публикацией рекомендуется проверить факты по источникам ниже.
            </p>
          )}

          {statusError && (
            <div className="notice notice-error" role="alert">
              <p>{statusError}</p>
            </div>
          )}

          {quiz.questions.length === 0 ? (
            <div className="empty-state">
              <p>В этом опроснике пока нет вопросов.</p>
            </div>
          ) : (
            <ul className="editor-list">
              {quiz.questions.map((question, index) => (
                <QuestionEditorCard
                  key={question.id}
                  question={question}
                  index={index}
                  format={quiz.format}
                  onQuizUpdated={setQuiz}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function formatError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}