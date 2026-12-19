import type { DatabaseSync, SQLInputValue } from "node:sqlite";

// Короткие функции для подготовки данных в тестах. Всё, что можно поменять, передаётся в overrides.

function insert(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): number {
  return Number(db.prepare(sql).run(...params).lastInsertRowid);
}

export function count(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number };
  return row.n;
}

export function addTopic(db: DatabaseSync, url = "https://example.com/topic-1"): number {
  return insert(
    db,
    `INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url)
     VALUES ('Тема', ?, 1000, 1, 500, '2026-01-01', 'https://example.com/stats')`,
    url,
  );
}

export function addText(db: DatabaseSync, topicId: number, position = 1): number {
  return insert(
    db,
    `INSERT INTO materials (topic_id, kind, position, content, source_url)
     VALUES (?, 'text', ?, 'Текст фрагмента', 'https://example.com/article')`,
    topicId,
    position,
  );
}

export function addImage(db: DatabaseSync, topicId: number, position = 1): number {
  return insert(
    db,
    `INSERT INTO materials (topic_id, kind, position, subject_title, source_url, image_url, license)
     VALUES (?, 'image', ?, 'Название статьи', 'https://example.com/file', 'https://example.com/a.png', 'CC0')`,
    topicId,
    position,
  );
}

export function addQuiz(db: DatabaseSync, topicId: number, format = "warmup"): number {
  return insert(db, `INSERT INTO quizzes (topic_id, format, status) VALUES (?, ?, 'created')`, topicId, format);
}

type QuestionOverrides = { text?: string; options?: string; correctIndex?: number; difficulty?: number };

export function addQuestion(db: DatabaseSync, quizId: number, materialId: number, o: QuestionOverrides = {}): number {
  return insert(
    db,
    `INSERT INTO questions (quiz_id, text, options, correct_index, difficulty, material_id, source_quote)
     VALUES (?, ?, ?, ?, ?, ?, 'Текст')`,
    quizId,
    o.text ?? "Вопрос?",
    o.options ?? '["А","Б","В","Г"]',
    o.correctIndex ?? 0,
    o.difficulty ?? 2,
    materialId,
  );
}

export function addSession(db: DatabaseSync, id = "session-1", rating = 2): string {
  db.prepare("INSERT INTO sessions (id, rating) VALUES (?, ?)").run(id, rating);
  return id;
}

export function addAttempt(db: DatabaseSync, sessionId: string, quizId: number): number {
  return insert(db, "INSERT INTO attempts (session_id, quiz_id, score, max_score) VALUES (?, ?, 1, 1)", sessionId, quizId);
}

export function addAnswer(db: DatabaseSync, attemptId: number, questionId: number): number {
  return insert(
    db,
    "INSERT INTO answers (attempt_id, question_id, chosen_index, is_correct, points) VALUES (?, ?, 0, 1, 1)",
    attemptId,
    questionId,
  );
}

export function addRatingStep(db: DatabaseSync, sessionId: string, answerId: number): number {
  return insert(
    db,
    "INSERT INTO rating_history (session_id, answer_id, rating_before, rating_after) VALUES (?, ?, 2.0, 2.4)",
    sessionId,
    answerId,
  );
}

// Полная цепочка связанных записей: тема → материалы → опросник → вопрос → прохождение → ответ.
export function addFullChain(db: DatabaseSync) {
  const topicId = addTopic(db);
  const textId = addText(db, topicId);
  const imageId = addImage(db, topicId);
  const quizId = addQuiz(db, topicId);
  const questionId = addQuestion(db, quizId, textId);
  const sessionId = addSession(db);
  const attemptId = addAttempt(db, sessionId, quizId);
  const answerId = addAnswer(db, attemptId, questionId);
  const ratingStepId = addRatingStep(db, sessionId, answerId);
  return { topicId, textId, imageId, quizId, questionId, sessionId, attemptId, answerId, ratingStepId };
}
