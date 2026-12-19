import { useEffect, useState } from "react";
import { getStatus } from "./api";
import type { Status } from "./api";
import { TopicsPanel } from "./TopicsPanel";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0); // меняется по кнопке «Проверить снова»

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

  return (
    <main className="page">
      <header className="app-header">
        <h1>Фабрика опросников</h1>
        {loading && <p className="muted">Проверяю сервер…</p>}
        {status && !loading && (
          <p className="status-pill">
            Режим: {status.aiAvailable ? "AI (ключ задан, проверка при генерации)" : "Demo"}
          </p>
        )}
      </header>

      {error && (
        <div className="notice notice-error" role="alert">
          <p>{error}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Проверить снова</button>
        </div>
      )}

      {status && !loading && <TopicsPanel />}
    </main>
  );
}