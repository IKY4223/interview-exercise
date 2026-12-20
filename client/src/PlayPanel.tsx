import { useEffect, useState } from "react";
import {
  ApiError,
  getAttemptDetail,
  getPlayableQuizzes,
  getSessionState,
  resetSession,
  startAttempt,
  submitAnswer,
} from "./api";
import type {
  AnswerFeedback,
  AttemptSummary,
  PlayableTopic,
  PlayQuestion,
  QuizStatus,
  RatingHistoryItem,
  SessionInfo,
} from "./api";
import { getBrowserSessionId } from "./session";

const STATUS_LABELS: Record<QuizStatus, string> = {
  created: "Создан",
  editing: "На проверке",
  ready: "Готов",
  failed: "Ошибка",
};

const BLUR_BY_HINTS = [16, 7, 0] as const;

type ActivePlay = {
  attempt: AttemptSummary;
  question: PlayQuestion | null;
  pendingNext: PlayQuestion | null;
  feedback: AnswerFeedback | null;
  ratingChange: { ratingBefore: number; ratingAfter: number; delta: number } | null;
  answers: AnswerFeedback[];
  deletedQuestionsCount: number;
};

type PlayPanelProps = {
  initialQuizId: number | null;
  onInitialQuizConsumed: () => void;
  onGoToEditor: () => void;
};

function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta.toFixed(1)}`;
  return delta.toFixed(1);
}

function ratingPercent(rating: number): number {
  return Math.max(0, Math.min(100, ((rating - 1) / 2) * 100));
}

function FeedbackSource({ feedback }: { feedback: AnswerFeedback }) {
  const { material } = feedback;
  if (material.kind === "image") {
    return (
      <div className="editor-source">
        <p className="editor-source-title">
          <strong>Источник:</strong> Картинка №{material.position} ·{" "}
          <a href={material.sourceUrl} target="_blank" rel="noreferrer">
            Страница файла на Commons
          </a>
        </p>
        <p className="muted-inline" style={{ margin: 0 }}>
          Автор: {material.author || "не указан (public domain)"} · Лицензия:{" "}
          {material.licenseUrl ? (
            <a href={material.licenseUrl} target="_blank" rel="noreferrer">
              {material.license}
            </a>
          ) : (
            material.license
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="editor-source">
      <p className="editor-source-title">
        <strong>Источник:</strong> Фрагмент №{material.position} ·{" "}
        <a href={material.sourceUrl} target="_blank" rel="noreferrer">
          Открыть статью
        </a>
      </p>
      {feedback.sourceQuote && (
        <blockquote className="editor-quote">«{feedback.sourceQuote}»</blockquote>
      )}
    </div>
  );
}

function AdaptationCard({
  session,
  history,
  resetting,
  onReset,
}: {
  session: SessionInfo;
  history: RatingHistoryItem[];
  resetting: boolean;
  onReset: () => void;
}) {
  const [showHistory, setShowHistory] = useState(false);

  return (
    <div className="adaptation-card">
      <div className="adaptation-head">
        <div>
          <span className="muted-inline">Ваш рейтинг сложности (сохраняется в этом браузере)</span>
          <div className="adaptation-rating-row">
            <strong className="adaptation-value">{session.rating.toFixed(1)}</strong>
            <span className={`diff-badge diff-level-${session.targetDifficulty}`}>
              Следующий вопрос: {session.targetDifficultyLabel}
            </span>
          </div>
        </div>

        <div className="adaptation-actions">
          <button onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? "Скрыть историю" : `История (${history.length})`}
          </button>
          <button className="btn-danger-ghost" onClick={onReset} disabled={resetting}>
            {resetting ? "Сбрасываю…" : "Сбросить"}
          </button>
        </div>
      </div>

      <div className="rating-meter" aria-label={`Рейтинг ${session.rating.toFixed(1)} из 3.0`}>
        <div className="rating-meter-track">
          <div className="rating-meter-fill" style={{ width: `${ratingPercent(session.rating)}%` }} />
          <span className="rating-threshold" style={{ left: "35%" }} title="Порог 1.7: переход к среднему" />
          <span className="rating-threshold" style={{ left: "65%" }} title="Порог 2.3: переход к сложному" />
        </div>
        <div className="rating-meter-labels">
          <span>1.0 · Лёгкий</span>
          <span>1.7</span>
          <span>2.3</span>
          <span>3.0 · Сложный</span>
        </div>
      </div>

      <p className="muted" style={{ fontSize: "0.84rem" }}>
        Верно без подсказки: +0.4 · с подсказкой: +0.2 · неверно: −0.4.
      </p>

      {showHistory && (
        <div className="rating-history">
          {history.length === 0 ? (
            <p className="muted" style={{ fontSize: "0.88rem" }}>
              Пока нет записей — ответьте на любой вопрос, чтобы увидеть изменение рейтинга.
            </p>
          ) : (
            <ul className="rating-history-list">
              {history.map((item) => (
                <li key={item.id} className="rating-history-row">
                  <span>
                    {item.quizTitle ?? "Опросник"} ·{" "}
                    {item.isCorrect === null
                      ? "вопрос удалён"
                      : item.isCorrect
                        ? item.hintsUsed && item.hintsUsed > 0
                          ? `верно (подсказок: ${item.hintsUsed})`
                          : "верно"
                        : "неверно"}
                  </span>
                  <span className={item.delta >= 0 ? "delta-pos" : "delta-neg"}>
                    {item.ratingBefore.toFixed(1)} → {item.ratingAfter.toFixed(1)} ({formatDelta(item.delta)})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function PlayPanel({
  initialQuizId,
  onInitialQuizConsumed,
  onGoToEditor,
}: PlayPanelProps) {
  const [sessionId] = useState<string>(() => getBrowserSessionId());
  const [items, setItems] = useState<PlayableTopic[]>([]);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [history, setHistory] = useState<RatingHistoryItem[]>([]);
  const [attempts, setAttempts] = useState<AttemptSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [active, setActive] = useState<ActivePlay | null>(null);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [startingId, setStartingId] = useState<number | null>(null);
  const [resetting, setResetting] = useState(false);
  const [actionError, setActionError] = useState("");

  const [imgError, setImgError] = useState(false);
  const [imgRetryKey, setImgRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");

    Promise.all([getPlayableQuizzes(), getSessionState(sessionId)])
      .then(([playable, state]) => {
        if (cancelled) return;
        setItems(playable.items);
        setSession(state.session);
        setHistory(state.history);
        setAttempts(state.attempts);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(formatError(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, reloadTick]);

  useEffect(() => {
    if (initialQuizId === null) return;
    onInitialQuizConsumed();
    void handleStartQuiz(initialQuizId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuizId]);

  async function refreshSessionSummary() {
    try {
      const state = await getSessionState(sessionId);
      setSession(state.session);
      setHistory(state.history);
      setAttempts(state.attempts);
    } catch {
      // Не сбрасываем экран результата, если фоновое обновление истории не прошло.
    }
  }

  async function handleStartQuiz(quizId: number) {
    setStartingId(quizId);
    setActionError("");
    setHintsUsed(0);
    setImgError(false);
    try {
      const data = await startAttempt(quizId, sessionId);
      setSession(data.session);
      setActive({
        attempt: data.attempt,
        question: data.currentQuestion,
        pendingNext: null,
        feedback: null,
        ratingChange: null,
        answers: [],
        deletedQuestionsCount: 0,
      });
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setStartingId(null);
    }
  }

  async function handleOpenAttempt(attemptId: number) {
    setActionError("");
    setHintsUsed(0);
    setImgError(false);
    try {
      const data = await getAttemptDetail(attemptId, sessionId);
      setSession(data.session);
      setActive({
        attempt: data.attempt,
        question: data.currentQuestion,
        pendingNext: null,
        feedback: null,
        ratingChange: null,
        answers: data.answers,
        deletedQuestionsCount: data.deletedQuestionsCount,
      });
    } catch (error) {
      setActionError(formatError(error));
    }
  }

  async function handleAnswer(chosenIndex: number) {
    if (!active || !active.question || active.feedback) return;
    setSubmitting(true);
    setActionError("");
    try {
      const res = await submitAnswer(active.attempt.id, {
        sessionId,
        questionId: active.question.id,
        chosenIndex,
        hintsUsed: active.question.mechanic === "photo_blur" ? hintsUsed : 0,
      });
      setSession(res.session);
      setActive((prev) =>
        prev
          ? {
              ...prev,
              attempt: res.attempt,
              pendingNext: res.nextQuestion,
              feedback: res.answer,
              ratingChange: res.ratingChange,
              answers: [...prev.answers, res.answer],
            }
          : null,
      );
      void refreshSessionSummary();
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setSubmitting(false);
    }
  }

  function handleNextQuestion() {
    if (!active) return;
    setHintsUsed(0);
    setImgError(false);
    setActive({
      ...active,
      question: active.pendingNext,
      pendingNext: null,
      feedback: null,
      ratingChange: null,
    });
  }

  async function handleResetSession() {
    if (!window.confirm("Сбросить рейтинг до 2.0 и удалить историю прохождений?")) return;
    setResetting(true);
    setActionError("");
    try {
      const state = await resetSession(sessionId);
      setSession(state.session);
      setHistory(state.history);
      setAttempts(state.attempts);
      setActive(null);
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setResetting(false);
    }
  }

  async function handleExitToList() {
    setActive(null);
    setActionError("");
    await refreshSessionSummary();
  }

  if (loading) {
    return (
      <section className="panel">
        <p className="muted">Загружаю игровой режим…</p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="panel">
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      </section>
    );
  }

  // Экран прохождения или итогов попытки.
  if (active) {
    const isFinished = active.question === null && active.feedback === null;
    const currentQ = active.question;
    const blurPx =
      currentQ && currentQ.mechanic === "photo_blur"
        ? active.feedback
          ? 0
          : BLUR_BY_HINTS[Math.min(hintsUsed, 2)]
        : 0;
    const potentialPoints = currentQ?.mechanic === "photo_blur" ? Math.max(1, 3 - hintsUsed) : 1;

    return (
      <section className="panel" aria-labelledby="play-heading">
        <div className="materials-topbar play-topbar">
          <button className="back-btn" onClick={handleExitToList}>
            ← К списку опросников
          </button>
          <div className="play-score-pills">
            <span className="rank-badge">
              Счёт: {active.attempt.score} / {active.attempt.maxScore}
            </span>
            {session && (
              <span className={`diff-badge diff-level-${session.targetDifficulty}`}>
                Рейтинг: {session.rating.toFixed(1)}
              </span>
            )}
          </div>
        </div>

        <h2 id="play-heading" style={{ margin: "0 0 12px" }}>
          {active.attempt.quizTitle}
        </h2>

        {actionError && (
          <div className="notice notice-error" role="alert">
            <p>{actionError}</p>
          </div>
        )}

        {!isFinished && currentQ && (
          <div className="play-question-card">
            <div className="play-question-meta">
              <span>
                Вопрос{" "}
                <strong>
                  {Math.min(
                    active.attempt.answeredCount + (active.feedback ? 0 : 1),
                    active.attempt.targetCount,
                  )}
                </strong>{" "}
                из <strong>{active.attempt.targetCount}</strong>
              </span>
              <span className={`diff-badge diff-level-${currentQ.difficulty}`}>
                Сложность: {currentQ.difficultyLabel}
              </span>
              <span className="muted-inline">
                {active.feedback ? `Начислено: ${active.feedback.points} б.` : `За верный ответ: ${potentialPoints} б.`}
              </span>
            </div>

            {currentQ.mechanic === "photo_blur" && (
              <div className="play-photo-block">
                <div className="play-photo-frame">
                  {!imgError && currentQ.imageUrl ? (
                    <img
                      key={imgRetryKey}
                      src={currentQ.imageUrl}
                      alt={currentQ.imageAlt ?? "Загаданная фотография"}
                      className={blurPx > 0 ? "play-photo-img blurred" : "play-photo-img"}
                      style={{ filter: `blur(${blurPx}px)` }}
                      onError={() => setImgError(true)}
                    />
                  ) : (
                    <div className="image-error" role="alert">
                      <p>
                        <strong>Этап: загрузка медиа.</strong> Не удалось загрузить фото.
                      </p>
                      <button
                        onClick={() => {
                          setImgError(false);
                          setImgRetryKey((k) => k + 1);
                        }}
                      >
                        Повторить
                      </button>
                    </div>
                  )}
                </div>

                {!active.feedback && (
                  <div className="play-hint-bar">
                    <button
                      onClick={() => setHintsUsed((h) => Math.min(2, h + 1))}
                      disabled={hintsUsed >= 2 || submitting}
                    >
                      {hintsUsed >= 2
                        ? "Все подсказки использованы"
                        : `Подсказка: уменьшить размытие (${hintsUsed}/2)`}
                    </button>
                    <span className="muted-inline">
                      Сейчас за верный ответ: <strong>{potentialPoints} б.</strong>
                    </span>
                  </div>
                )}
              </div>
            )}

            <p className="play-question-text">{currentQ.text}</p>

            <div className="play-options">
              {currentQ.options.map((opt, idx) => {
                let stateClass = "";
                if (active.feedback) {
                  if (idx === active.feedback.correctIndex) stateClass = " play-option-correct";
                  else if (idx === active.feedback.chosenIndex) stateClass = " play-option-wrong";
                }
                return (
                  <button
                    key={idx}
                    className={`play-option${stateClass}`}
                    onClick={() => handleAnswer(idx)}
                    disabled={submitting || Boolean(active.feedback)}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {active.feedback && (
              <div
                className={
                  active.feedback.isCorrect
                    ? "notice play-feedback-correct"
                    : "notice notice-error play-feedback-wrong"
                }
                role="status"
              >
                <p>
                  <strong>
                    {active.feedback.isCorrect
                      ? `Верно! +${active.feedback.points} б.`
                      : `Неверно. Правильный ответ: «${active.feedback.options[active.feedback.correctIndex]}».`}
                  </strong>
                </p>
                {active.ratingChange && (
                  <p>
                    Рейтинг:{" "}
                    <strong>
                      {active.ratingChange.ratingBefore.toFixed(1)} →{" "}
                      {active.ratingChange.ratingAfter.toFixed(1)} (
                      {formatDelta(active.ratingChange.delta)})
                    </strong>
                    {active.pendingNext && (
                      <>
                        {" "}
                        · следующий вопрос подобран под сложность{" "}
                        <strong>«{active.pendingNext.difficultyLabel}»</strong>
                      </>
                    )}
                  </p>
                )}
                {active.feedback.explanation && <p>{active.feedback.explanation}</p>}
                <FeedbackSource feedback={active.feedback} />
                <div style={{ marginTop: 12 }}>
                  <button className="btn-primary" onClick={handleNextQuestion}>
                    {active.pendingNext ? "Следующий вопрос" : "Посмотреть результат"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {isFinished && (
          <div className="play-summary">
            <div className="notice play-feedback-correct">
              <p style={{ fontSize: "1.15rem" }}>
                <strong>
                  Прохождение завершено! Результат: {active.attempt.score} из{" "}
                  {active.attempt.maxScore} б.
                </strong>
              </p>
              {session && (
                <p>
                  Текущий рейтинг сложности: <strong>{session.rating.toFixed(1)}</strong> (уровень:{" "}
                  {session.targetDifficultyLabel}).
                </p>
              )}
              {active.deletedQuestionsCount > 0 && (
                <p>
                  Часть вопросов ({active.deletedQuestionsCount}) была удалена редактором после
                  прохождения, но итоговый счёт сохранён.
                </p>
              )}
              <div className="quiz-error-actions" style={{ marginTop: 10 }}>
                <button
                  className="btn-primary"
                  onClick={() => handleStartQuiz(active.attempt.quizId)}
                >
                  Пройти ещё раз
                </button>
                <button onClick={handleExitToList}>К списку опросников</button>
              </div>
            </div>

            {active.answers.length > 0 && (
              <div className="section-block">
                <h3 className="section-title">Разбор ответов</h3>
                <ul className="editor-list">
                  {active.answers.map((ans, idx) => (
                    <li key={`${ans.questionId}-${idx}`} className="editor-card">
                      <div className="editor-card-head">
                        <span className="rank-badge">Вопрос №{idx + 1}</span>
                        <span
                          className={
                            ans.isCorrect ? "status-badge status-ready" : "status-badge status-failed"
                          }
                        >
                          {ans.isCorrect ? `Верно (+${ans.points} б.)` : "Неверно (0 б.)"}
                        </span>
                      </div>
                      <p style={{ margin: 0, fontWeight: 600 }}>{ans.questionText}</p>
                      <p style={{ margin: 0, fontSize: "0.92rem" }}>
                        Ваш ответ: <strong>{ans.options[ans.chosenIndex] ?? "—"}</strong>
                        {!ans.isCorrect && (
                          <>
                            {" "}
                            · Верный: <strong>{ans.options[ans.correctIndex]}</strong>
                          </>
                        )}
                      </p>
                      {ans.explanation && (
                        <p className="muted" style={{ margin: 0 }}>
                          {ans.explanation}
                        </p>
                      )}
                      <FeedbackSource feedback={ans} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  // Главный экран режима «Игрок».
  return (
    <section className="panel" aria-labelledby="play-home-heading">
      <div className="panel-header">
        <div>
          <h2 id="play-home-heading">Игровой режим</h2>
          <p className="muted">
            Выберите опросник. Сложность следующих вопросов подстраивается под ваш рейтинг.
          </p>
        </div>
      </div>

      {session && (
        <AdaptationCard
          session={session}
          history={history}
          resetting={resetting}
          onReset={handleResetSession}
        />
      )}

      {actionError && (
        <div className="notice notice-error" role="alert">
          <p>{actionError}</p>
        </div>
      )}

      {items.length === 0 ? (
        <div className="empty-state">
          <p>Пока нет готовых для игры опросников.</p>
          <p className="muted">
            Перейдите в «Редактор», выберите тему (например, демо-снимок «Гагарин, Юрий Алексеевич») и создайте 5 опросников.
          </p>
          <div style={{ marginTop: 12 }}>
            <button className="btn-primary" onClick={onGoToEditor}>
              Открыть редактор
            </button>
          </div>
        </div>
      ) : (
        <div className="play-topic-groups">
          {items.map(({ topic, quizzes }) => (
            <div key={topic.id} className="section-block" style={{ marginTop: 18 }}>
              <div className="topic-title-row" style={{ marginBottom: 10 }}>
                <h3 className="section-title" style={{ margin: 0 }}>
                  {topic.title}
                </h3>
                {topic.isDemo && <span className="demo-badge">Демо-снимок</span>}
              </div>

              <ul className="quiz-list">
                {quizzes.map((quiz) => (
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
                        <p className="muted" style={{ fontSize: "0.86rem" }}>
                          Вопросов в запасе: {quiz.questionCount} ·{" "}
                          {quiz.mechanic === "photo_blur"
                            ? "Размытое фото (3 / 2 / 1 б. по подсказкам)"
                            : "Выбор ответа (1 б.)"}
                        </p>
                      </div>
                      <button
                        className="btn-primary"
                        onClick={() => handleStartQuiz(quiz.id)}
                        disabled={startingId !== null}
                      >
                        {startingId === quiz.id ? "Запуск…" : "Пройти"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {attempts.length > 0 && (
        <div className="section-block">
          <h3 className="section-title">Недавние прохождения ({attempts.length})</h3>
          <ul className="rating-history-list">
            {attempts.map((a) => (
              <li key={a.id} className="rating-history-row">
                <span>
                  <strong>{a.quizTitle}</strong> · {a.score}/{a.maxScore} б.{" "}
                  <span className="muted-inline">
                    ({a.finishedAt ? "завершено" : `в процессе: ${a.answeredCount}/${a.targetCount}`})
                  </span>
                </span>
                <button className="back-btn" onClick={() => handleOpenAttempt(a.id)}>
                  {a.finishedAt ? "Разбор" : "Продолжить"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function formatError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}