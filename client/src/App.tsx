import { useEffect, useState } from "react";
import { getStatus } from "./api";
import type { Status } from "./api";
import { MaterialsPanel } from "./MaterialsPanel";
import { PlayPanel } from "./PlayPanel";
import { QuizEditorPanel } from "./QuizEditorPanel";
import { TopicsPanel } from "./TopicsPanel";

type AppMode = "editor" | "player";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  const [mode, setMode] = useState<AppMode>("editor");
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);
  const [editingQuizId, setEditingQuizId] = useState<number | null>(null);
  const [quickPlayQuizId, setQuickPlayQuizId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    getStatus()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  function handlePlayQuiz(quizId: number) {
    setQuickPlayQuizId(quizId);
    setMode("player");
  }

  return (
    <main className="page">
      <header className="app-header">
        <div>
          <h1>Фабрика опросников</h1>
          {loading && <p className="muted">Проверяю сервер…</p>}
          {status && !loading && (
            <p className="status-pill" style={{ display: "inline-block", marginTop: 6 }}>
              Режим: {status.aiAvailable ? "AI (ключ задан, проверка при генерации)" : "Demo"}
            </p>
          )}
        </div>

        {status && !loading && (
          <nav className="mode-switch" aria-label="Выбор режима">
            <button
              className={mode === "editor" ? "mode-tab mode-tab-active" : "mode-tab"}
              onClick={() => setMode("editor")}
            >
              Редактор
            </button>
            <button
              className={mode === "player" ? "mode-tab mode-tab-active" : "mode-tab"}
              onClick={() => setMode("player")}
            >
              Игрок
            </button>
          </nav>
        )}
      </header>

      {error && (
        <div className="notice notice-error" role="alert">
          <p>{error}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Проверить снова</button>
        </div>
      )}

      {status && !loading && mode === "editor" && selectedTopicId === null && (
        <TopicsPanel onSelectTopic={(topic) => setSelectedTopicId(topic.id)} />
      )}

      {status && !loading && mode === "editor" && selectedTopicId !== null && editingQuizId === null && (
        <MaterialsPanel
          topicId={selectedTopicId}
          onBack={() => setSelectedTopicId(null)}
          onEditQuiz={(quizId) => setEditingQuizId(quizId)}
          onPlayQuiz={handlePlayQuiz}
        />
      )}

      {status && !loading && mode === "editor" && editingQuizId !== null && (
        <QuizEditorPanel
          quizId={editingQuizId}
          onBack={() => setEditingQuizId(null)}
        />
      )}

      {status && !loading && mode === "player" && (
        <PlayPanel
          initialQuizId={quickPlayQuizId}
          onInitialQuizConsumed={() => setQuickPlayQuizId(null)}
          onGoToEditor={() => setMode("editor")}
        />
      )}
    </main>
  );
}