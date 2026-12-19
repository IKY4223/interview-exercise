import { useEffect, useState } from "react";
import { getStatus } from "./api";
import type { Status } from "./api";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0); // меняется по кнопке «Проверить снова»

  useEffect(() => {
    setLoading(true);
    setError("");
    getStatus()
      .then(setStatus)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [attempt]);

  return (
    <main className="page">
      <h1>Фабрика опросников</h1>
      {loading && <p>Проверяю сервер…</p>}
      {error && (
        <div className="notice notice-error" role="alert">
          <p>{error}</p>
          <button onClick={() => setAttempt(attempt + 1)}>Проверить снова</button>
        </div>
      )}
      {status && !loading && (
        <p className="notice">
          Сервер отвечает. Режим: {status.aiAvailable ? "AI (ключ задан, его работа проверяется при генерации)" : "Demo"}
        </p>
      )}
    </main>
  );
}
