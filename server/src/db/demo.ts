import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "./database.ts";

export type DemoMaterial = {
  kind: "text" | "image";
  content?: string;
  subjectTitle?: string;
  sourceUrl: string;
  imageUrl?: string;
  author?: string;
  license?: string;
  licenseUrl?: string;
};

export type DemoTopic = {
  topic: {
    title: string;
    url: string;
    views: number;
    rank: number;
    avg7d: number;
    statsDate: string;
    statsUrl: string;
  };
  materials: DemoMaterial[];
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Читает все демо-темы из папки. Ошибка называет файл, в котором она найдена.
export function readDemoFiles(dir: string): DemoTopic[] {
  const names = readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
  return names.map((name) => readDemoFile(path.join(dir, name), name));
}

function readDemoFile(filePath: string, name: string): DemoTopic {
  try {
    // BOM в начале файла добавляют некоторые редакторы Windows, JSON.parse его не принимает.
    const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    const data = JSON.parse(text);
    if (typeof data?.topic?.title !== "string" || !Array.isArray(data.materials)) {
      throw new Error("ожидаются поля topic и materials");
    }
    return data;
  } catch (error) {
    throw new Error(`Демо-файл ${name}: ${errorText(error)}`);
  }
}

// Добавляет демо-темы, которых ещё нет в базе, и возвращает их число.
// Существующие темы не трогаем: правки редактора важнее файла.
export function saveDemoTopics(db: DatabaseSync, demoTopics: DemoTopic[]): number {
  let added = 0;
  for (const demo of demoTopics) {
    try {
      if (inTransaction(db, () => saveTopicWithMaterials(db, demo))) added++;
    } catch (error) {
      throw new Error(`Демо-тема «${demo.topic.title}»: ${errorText(error)}`);
    }
  }
  return added;
}

// Тема и её материалы сохраняются вместе: сбой на любом материале откатит и тему.
function saveTopicWithMaterials(db: DatabaseSync, { topic, materials }: DemoTopic): boolean {
  // DO NOTHING срабатывает только на повторе url, остальные ошибки данных не скрываются.
  const result = db
    .prepare(
      `INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT (url) DO NOTHING`,
    )
    .run(topic.title, topic.url, topic.views, topic.rank, topic.avg7d, topic.statsDate, topic.statsUrl);
  if (result.changes === 0) return false;

  const topicId = Number(result.lastInsertRowid);
  const insertMaterial = db.prepare(
    `INSERT INTO materials
       (topic_id, kind, position, content, subject_title, source_url, image_url, author, license, license_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  materials.forEach((m, index) => {
    // Номер считается отдельно для текстов и картинок: «фрагмент 1, 2, 3», «картинка 1, 2».
    const position = materials.slice(0, index).filter((other) => other.kind === m.kind).length + 1;
    insertMaterial.run(
      topicId,
      m.kind,
      position,
      m.content ?? null,
      m.subjectTitle ?? null,
      m.sourceUrl,
      m.imageUrl ?? null,
      m.author ?? null,
      m.license ?? null,
      m.licenseUrl ?? null,
    );
  });
  return true;
}
