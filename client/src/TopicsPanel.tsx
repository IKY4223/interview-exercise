import { useEffect, useState } from "react";
import { ApiError, getTopics, refreshTopics } from "./api";
import type { RefreshTopicsResponse, Topic } from "./api";

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
const avgFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

const STAGE_LABELS: Record<string, string> = {
  topics_loading: "загрузка популярных тем",
};

type ErrorState = {
  message: string;
  stage?: string;
};

function toErrorState(error: unknown, fallbackStage?: string): ErrorState {
  if (error instanceof ApiError) {
    return { message: error.message, stage: error.stage ?? fallbackStage };
  }
  return {
    message: error instanceof Error ? error.message : String(error),
    stage: fallbackStage,
  };
}

function formatRatio(ratio: number | null): string {
  if (ratio === null) return "новое";
  return `×${ratio.toFixed(1).replace(".", ",")}`;
}

export function TopicsPanel({ onSelectTopic }: { onSelectTopic: (topic: Topic) => void }) {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<ErrorState | null>(null);
  const [refreshError, setRefreshError] = useState<ErrorState | null>(null);
  const [lastRefresh, setLastRefresh] = useState<RefreshTopicsResponse | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    getTopics()
      .then((data) => {
        if (!cancelled) setTopics(data.topics);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(toErrorState(error, "topics_loading"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const result = await refreshTopics();
      setTopics(result.topics);
      setLastRefresh(result);
    } catch (error) {
      setRefreshError(toErrorState(error, "topics_loading"));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="topics-heading">
      <div className="panel-header">
        <div>
          <h2 id="topics-heading">Популярные темы</h2>
          <p className="muted">
            Топ просмотров русской Википедии за последний доступный день (Wikimedia Pageviews API).
          </p>
        </div>
        <button
          className="btn-primary"
          onClick={handleRefresh}
          disabled={loading || refreshing}
        >
          {refreshing ? "Загружаю из Википедии…" : "Обновить популярные темы"}
        </button>
      </div>

      {lastRefresh && !refreshError && (
        <p className="notice notice-info">
          Загружен топ за <strong>{lastRefresh.statsDate}</strong>: обновлено тем —{" "}
          <strong>{lastRefresh.saved}</strong>
          {lastRefresh.skippedDemo > 0 && (
            <> (демо-снимков оставлено без изменений: {lastRefresh.skippedDemo})</>
          )}
          .{" "}
          <a href={lastRefresh.topStatsUrl} target="_blank" rel="noreferrer">
            Открыть исходный топ API
          </a>
        </p>
      )}

      {refreshError && (
        <div className="notice notice-error" role="alert">
          <p>
            {refreshError.stage && (
              <strong>Этап: {STAGE_LABELS[refreshError.stage] ?? refreshError.stage}. </strong>
            )}
            {refreshError.message}
          </p>
          <button onClick={handleRefresh} disabled={refreshing}>
            Повторить
          </button>
        </div>
      )}

      {loading && <p className="muted">Загружаю сохранённые темы…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>
            {loadError.stage && (
              <strong>Этап: {STAGE_LABELS[loadError.stage] ?? loadError.stage}. </strong>
            )}
            {loadError.message}
          </p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && topics.length === 0 && (
        <div className="empty-state">
          <p>В базе пока нет тем.</p>
          <p className="muted">
            Нажмите «Обновить популярные темы», чтобы загрузить статьи из русской Википедии.
          </p>
        </div>
      )}

      {!loading && !loadError && topics.length > 0 && (
        <ul className="topic-list">
          {topics.map((topic) => {
            const hasWikimediaStats = topic.statsUrl.startsWith("https://wikimedia.org/");
            return (
              <li
                key={topic.id}
                className={topic.isDemo ? "topic-card topic-card-demo" : "topic-card"}
              >
                <div className="topic-card-top">
                  <div className="topic-title-row">
                    <span className="rank-badge">№{topic.rank}</span>
                    <a
                      className="topic-title"
                      href={topic.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {topic.title}
                    </a>
                    {topic.isDemo && <span className="demo-badge">Демо-снимок</span>}
                  </div>
                  <span className="ratio-badge">{formatRatio(topic.popularity.ratio)}</span>
                </div>

                <p className="topic-reason">{topic.popularity.reason}</p>

                <dl className="topic-metrics">
                  <div>
                    <dt>Просмотры</dt>
                    <dd>{numberFmt.format(topic.views)}</dd>
                  </div>
                  <div>
                    <dt>Среднее за 7 дн.</dt>
                    <dd>{avgFmt.format(topic.avg7d)}</dd>
                  </div>
                  <div>
                    <dt>Дата статистики</dt>
                    <dd>{topic.statsDate}</dd>
                  </div>
                </dl>

                <div className="topic-card-footer">
                  <div className="topic-links">
                    <a href={topic.url} target="_blank" rel="noreferrer">
                      Статья в Википедии
                    </a>
                    <a href={topic.statsUrl} target="_blank" rel="noreferrer">
                      Статистика за 7 дней
                    </a>
                    {(!topic.isDemo || hasWikimediaStats) && (
                      <a href={topic.topStatsUrl} target="_blank" rel="noreferrer">
                        Топ за {topic.statsDate}
                      </a>
                    )}
                  </div>
                  <button className="btn-secondary" onClick={() => onSelectTopic(topic)}>
                    Открыть материалы
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}