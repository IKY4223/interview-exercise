import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "../db/database.ts";
import { buildTopUrl, explainPopularity } from "./pageviews.ts";
import type { FetchedTopic, PopularityInfo } from "./pageviews.ts";

type TopicRow = {
  id: number;
  title: string;
  url: string;
  views: number;
  rank: number;
  avg_7d: number;
  stats_date: string;
  stats_url: string;
  is_demo: number;
};

export type TopicDto = {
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

export type SaveTopicsResult = {
  saved: number;
  skippedDemo: number;
  topics: TopicDto[];
};

const SELECT_TOPIC_BY_URL = `
  SELECT id, title, url, views, rank, avg_7d, stats_date, stats_url, is_demo
  FROM topics
  WHERE url = ?
`;

const SELECT_ALL_TOPICS = `
  SELECT id, title, url, views, rank, avg_7d, stats_date, stats_url, is_demo
  FROM topics
  ORDER BY stats_date DESC, is_demo ASC, rank ASC, id ASC
`;

// Демо-тема — согласованный снимок, поэтому при обновлении живого топа строки с is_demo = 1 не трогаем.
const UPSERT_TOPIC = `
  INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url, is_demo)
  VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  ON CONFLICT (url) DO UPDATE SET
    title = excluded.title,
    views = excluded.views,
    rank = excluded.rank,
    avg_7d = excluded.avg_7d,
    stats_date = excluded.stats_date,
    stats_url = excluded.stats_url
  WHERE is_demo = 0
`;

const SELECT_TOPIC_BY_ID = `
  SELECT id, title, url, views, rank, avg_7d, stats_date, stats_url, is_demo
  FROM topics
  WHERE id = ?
`;

export function getTopicById(db: DatabaseSync, id: number): TopicDto | null {
  const row = db.prepare(SELECT_TOPIC_BY_ID).get(id) as TopicRow | undefined;
  return row ? toTopicDto(row) : null;
}

export function listTopics(db: DatabaseSync): TopicDto[] {
  const rows = db.prepare(SELECT_ALL_TOPICS).all() as TopicRow[];
  return rows.map(toTopicDto);
}

export function saveFetchedTopics(db: DatabaseSync, fetchedTopics: FetchedTopic[]): SaveTopicsResult {
  return inTransaction(db, () => {
    const upsert = db.prepare(UPSERT_TOPIC);
    const findByUrl = db.prepare(SELECT_TOPIC_BY_URL);
    let saved = 0;
    let skippedDemo = 0;
    const topics: TopicDto[] = [];

    for (const topic of fetchedTopics) {
      const result = upsert.run(
        topic.title,
        topic.url,
        topic.views,
        topic.rank,
        topic.avg7d,
        topic.statsDate,
        topic.statsUrl,
      );
      if (result.changes > 0) saved++;
      else skippedDemo++;

      // Не используем lastInsertRowid: при пропуске демо-строки (changes === 0) он указывает не на неё.
      const row = findByUrl.get(topic.url) as TopicRow;
      topics.push(toTopicDto(row));
    }

    return { saved, skippedDemo, topics };
  });
}

function toTopicDto(row: TopicRow): TopicDto {
  const isDemo = row.is_demo === 1;
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    views: row.views,
    rank: row.rank,
    avg7d: row.avg_7d,
    statsDate: row.stats_date,
    statsUrl: row.stats_url,
    topStatsUrl: buildTopUrl(row.stats_date),
    isDemo,
    popularity: explainPopularity({
      rank: row.rank,
      views: row.views,
      avg7d: row.avg_7d,
      statsDate: row.stats_date,
    }),
  };
}