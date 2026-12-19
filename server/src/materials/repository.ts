import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "../db/database.ts";
import type { FetchedImageMaterial, FetchedTextMaterial, MaterialStage } from "./wiki.ts";

type MaterialRow = {
  id: number;
  topic_id: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subject_title: string | null;
  source_url: string;
  image_url: string | null;
  author: string | null;
  license: string | null;
  license_url: string | null;
};

export type MaterialDto = {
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

export type TopicMaterialsDto = {
  texts: MaterialDto[];
  images: MaterialDto[];
};

export class MaterialsLockedError extends Error {
  readonly stage: MaterialStage;

  constructor(stage: MaterialStage, message: string) {
    super(message);
    this.name = "MaterialsLockedError";
    this.stage = stage;
  }
}

const SELECT_MATERIALS_BY_TOPIC = `
  SELECT id, topic_id, kind, position, content, subject_title, source_url, image_url, author, license, license_url
  FROM materials
  WHERE topic_id = ?
  ORDER BY kind ASC, position ASC
`;

const COUNT_USED_MATERIALS = `
  SELECT count(*) AS n
  FROM questions q
  JOIN materials m ON m.id = q.material_id
  WHERE m.topic_id = ? AND m.kind = ?
`;

const INSERT_MATERIAL = `
  INSERT INTO materials
    (topic_id, kind, position, content, subject_title, source_url, image_url, author, license, license_url)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

export function listMaterialsByTopic(db: DatabaseSync, topicId: number): TopicMaterialsDto {
  const rows = db.prepare(SELECT_MATERIALS_BY_TOPIC).all(topicId) as MaterialRow[];
  const texts: MaterialDto[] = [];
  const images: MaterialDto[] = [];

  for (const row of rows) {
    const dto = toMaterialDto(row);
    if (dto.kind === "text") texts.push(dto);
    else images.push(dto);
  }
  return { texts, images };
}

export function replaceTextMaterials(
  db: DatabaseSync,
  topicId: number,
  materials: FetchedTextMaterial[],
): MaterialDto[] {
  return replaceByKind(db, topicId, "text", "text_loading", materials, (insert, m, position) => {
    insert.run(topicId, "text", position, m.content, null, m.sourceUrl, null, null, null, null);
  });
}

export function replaceImageMaterials(
  db: DatabaseSync,
  topicId: number,
  materials: FetchedImageMaterial[],
): MaterialDto[] {
  return replaceByKind(db, topicId, "image", "image_loading", materials, (insert, m, position) => {
    insert.run(
      topicId,
      "image",
      position,
      m.content,
      m.subjectTitle,
      m.sourceUrl,
      m.imageUrl,
      m.author,
      m.license,
      m.licenseUrl,
    );
  });
}

function replaceByKind<T>(
  db: DatabaseSync,
  topicId: number,
  kind: "text" | "image",
  stage: MaterialStage,
  items: T[],
  insertOne: (statement: ReturnType<DatabaseSync["prepare"]>, item: T, position: number) => void,
): MaterialDto[] {
  return inTransaction(db, () => {
    const used = db.prepare(COUNT_USED_MATERIALS).get(topicId, kind) as { n: number };
    if (used.n > 0) {
      const label = kind === "text" ? "текстовые фрагменты" : "картинки";
      throw new MaterialsLockedError(
        stage,
        `Нельзя перезагрузить ${label}: на них уже опираются вопросы (${used.n}).`,
      );
    }

    db.prepare("DELETE FROM materials WHERE topic_id = ? AND kind = ?").run(topicId, kind);

    const insert = db.prepare(INSERT_MATERIAL);
    items.forEach((item, index) => {
      insertOne(insert, item, index + 1);
    });

    const updated = listMaterialsByTopic(db, topicId);
    return kind === "text" ? updated.texts : updated.images;
  });
}

function toMaterialDto(row: MaterialRow): MaterialDto {
  return {
    id: row.id,
    topicId: row.topic_id,
    kind: row.kind,
    position: row.position,
    content: row.content,
    subjectTitle: row.subject_title,
    sourceUrl: row.source_url,
    imageUrl: row.image_url,
    author: row.author,
    license: row.license,
    licenseUrl: row.license_url,
  };
}