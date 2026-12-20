import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "../db/database.ts";
import { FORMAT_RULES, QUIZ_FORMATS } from "./formats.ts";
import type { QuizFormat, QuizMechanic } from "./formats.ts";
import type { ValidatedQuestion } from "./validate.ts";

export type QuizStatus = "created" | "editing" | "ready" | "failed";
export type QuizErrorStage = "generation" | "validation" | "saving";

type QuizRow = {
  id: number;
  topic_id: number;
  format: QuizFormat;
  status: QuizStatus;
  error_stage: QuizErrorStage | null;
  error_message: string | null;
  raw_response: string | null;
};

type QuestionWithMaterialRow = {
  id: number;
  quiz_id: number;
  text: string;
  options: string;
  correct_index: number;
  difficulty: number;
  explanation: string | null;
  material_id: number;
  source_quote: string | null;
  reviewed: number;
  material_kind: "text" | "image";
  material_position: number;
  material_content: string | null;
  material_subject_title: string | null;
  material_source_url: string;
  material_image_url: string | null;
  material_author: string | null;
  material_license: string | null;
  material_license_url: string | null;
};

export type QuizSummaryDto = {
  id: number;
  topicId: number;
  format: QuizFormat;
  title: string;
  description: string;
  mechanic: QuizMechanic;
  maxPoints: number;
  status: QuizStatus;
  errorStage: QuizErrorStage | null;
  errorMessage: string | null;
  hasRawResponse: boolean;
  questionCount: number;
  reviewedCount: number;
};

export type QuestionDto = {
  id: number;
  quizId: number;
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  sourceQuote: string | null;
  reviewed: boolean;
  material: {
    id: number;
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
};

export type QuizDetailDto = QuizSummaryDto & {
  questions: QuestionDto[];
};

const SELECT_QUIZZES_BY_TOPIC = `
  SELECT
    z.id, z.topic_id, z.format, z.status, z.error_stage, z.error_message, z.raw_response,
    COUNT(q.id) AS question_count,
    COALESCE(SUM(q.reviewed), 0) AS reviewed_count
  FROM quizzes z
  LEFT JOIN questions q ON q.quiz_id = z.id
  WHERE z.topic_id = ?
  GROUP BY z.id
`;

const SELECT_QUIZ_BY_ID = `
  SELECT id, topic_id, format, status, error_stage, error_message, raw_response
  FROM quizzes
  WHERE id = ?
`;

const SELECT_QUESTIONS_WITH_MATERIAL = `
  SELECT
    q.id, q.quiz_id, q.text, q.options, q.correct_index, q.difficulty,
    q.explanation, q.material_id, q.source_quote, q.reviewed,
    m.kind AS material_kind, m.position AS material_position, m.content AS material_content,
    m.subject_title AS material_subject_title, m.source_url AS material_source_url,
    m.image_url AS material_image_url, m.author AS material_author,
    m.license AS material_license, m.license_url AS material_license_url
  FROM questions q
  JOIN materials m ON m.id = q.material_id
  WHERE q.quiz_id = ?
  ORDER BY q.difficulty ASC, q.id ASC
`;

export function listQuizzesByTopic(db: DatabaseSync, topicId: number): QuizSummaryDto[] {
  const rows = db.prepare(SELECT_QUIZZES_BY_TOPIC).all(topicId) as (QuizRow & {
    question_count: number;
    reviewed_count: number;
  })[];

  const order = new Map<QuizFormat, number>(QUIZ_FORMATS.map((f, i) => [f, i]));
  return rows
    .map((row) => toSummaryDto(row, row.question_count, row.reviewed_count))
    .sort((a, b) => (order.get(a.format) ?? 0) - (order.get(b.format) ?? 0));
}

export function getQuizRowById(db: DatabaseSync, quizId: number): QuizRow | null {
  const row = db.prepare(SELECT_QUIZ_BY_ID).get(quizId) as QuizRow | undefined;
  return row ?? null;
}

export function getQuizDetail(db: DatabaseSync, quizId: number): QuizDetailDto | null {
  const row = getQuizRowById(db, quizId);
  if (!row) return null;
  const questions = (db.prepare(SELECT_QUESTIONS_WITH_MATERIAL).all(quizId) as QuestionWithMaterialRow[]).map(
    toQuestionDto,
  );
  const reviewedCount = questions.filter((q) => q.reviewed).length;
  return {
    ...toSummaryDto(row, questions.length, reviewedCount),
    questions,
  };
}

export function ensureQuizRow(db: DatabaseSync, topicId: number, format: QuizFormat): QuizRow {
  db.prepare(
    `INSERT INTO quizzes (topic_id, format, status)
     VALUES (?, ?, 'created')
     ON CONFLICT (topic_id, format) DO NOTHING`,
  ).run(topicId, format);
  return db
    .prepare(
      `SELECT id, topic_id, format, status, error_stage, error_message, raw_response
       FROM quizzes WHERE topic_id = ? AND format = ?`,
    )
    .get(topicId, format) as QuizRow;
}

export function saveQuizRawResponse(db: DatabaseSync, quizId: number, rawResponse: string): void {
  db.prepare("UPDATE quizzes SET raw_response = ? WHERE id = ?").run(rawResponse, quizId);
}

export function markQuizFailed(
  db: DatabaseSync,
  quizId: number,
  stage: QuizErrorStage,
  message: string,
): void {
  const safeMessage = message.trim() || "Неизвестная ошибка";
  db.prepare(
    "UPDATE quizzes SET status = 'failed', error_stage = ?, error_message = ? WHERE id = ?",
  ).run(stage, safeMessage, quizId);
}

export function saveValidatedQuestions(
  db: DatabaseSync,
  quizId: number,
  questions: ValidatedQuestion[],
): void {
  inTransaction(db, () => {
    db.prepare("DELETE FROM questions WHERE quiz_id = ?").run(quizId);
    const insert = db.prepare(
      `INSERT INTO questions
         (quiz_id, text, options, correct_index, difficulty, explanation, material_id, source_quote, reviewed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    );
    for (const q of questions) {
      insert.run(
        quizId,
        q.text,
        JSON.stringify(q.options),
        q.correctIndex,
        q.difficulty,
        q.explanation,
        q.materialId,
        q.sourceQuote,
      );
    }
    db.prepare(
      "UPDATE quizzes SET status = 'created', error_stage = NULL, error_message = NULL WHERE id = ?",
    ).run(quizId);
  });
}

function toSummaryDto(row: QuizRow, questionCount: number, reviewedCount: number): QuizSummaryDto {
  const rule = FORMAT_RULES[row.format];
  return {
    id: row.id,
    topicId: row.topic_id,
    format: row.format,
    title: rule.title,
    description: rule.description,
    mechanic: rule.mechanic,
    maxPoints: rule.maxPoints,
    status: row.status,
    errorStage: row.error_stage,
    errorMessage: row.error_message,
    hasRawResponse: row.raw_response !== null && row.raw_response.length > 0,
    questionCount,
    reviewedCount,
  };
}

function toQuestionDto(row: QuestionWithMaterialRow): QuestionDto {
  return {
    id: row.id,
    quizId: row.quiz_id,
    text: row.text,
    options: JSON.parse(row.options) as string[],
    correctIndex: row.correct_index,
    difficulty: row.difficulty as 1 | 2 | 3,
    explanation: row.explanation,
    sourceQuote: row.source_quote,
    reviewed: row.reviewed === 1,
    material: {
      id: row.material_id,
      kind: row.material_kind,
      position: row.material_position,
      content: row.material_content,
      subjectTitle: row.material_subject_title,
      sourceUrl: row.material_source_url,
      imageUrl: row.material_image_url,
      author: row.material_author,
      license: row.material_license,
      licenseUrl: row.material_license_url,
    },
  };
}