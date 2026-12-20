import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { RATING_START } from "../config.ts";
import { inTransaction } from "../db/database.ts";
import { FORMAT_RULES, QUESTIONS_PER_PLAY } from "../quizzes/formats.ts";
import type { QuizFormat, QuizMechanic } from "../quizzes/formats.ts";
import { getQuizDetail, listQuizzesByTopic } from "../quizzes/repository.ts";
import type { QuestionDto, QuizSummaryDto } from "../quizzes/repository.ts";
import { listTopics } from "../topics/repository.ts";
import type { TopicDto } from "../topics/repository.ts";
import {
  calculateNextRating,
  calculatePoints,
  clampHints,
  difficultyLabel,
  pickNextQuestion,
  ratingToDifficulty,
} from "./adaptation.ts";
import type { DifficultyLevel, RatingStep } from "./adaptation.ts";

export class PlayError extends Error {
  readonly status: 400 | 404 | 409;

  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "PlayError";
    this.status = status;
  }
}

export const SessionIdSchema = z
  .string()
  .trim()
  .min(8, { error: "Некорректный идентификатор сессии." })
  .max(128, { error: "Некорректный идентификатор сессии." })
  .regex(/^[a-zA-Z0-9_-]+$/, { error: "Некорректный идентификатор сессии." });

export const StartAttemptSchema = z.object({
  sessionId: SessionIdSchema,
});

export const SubmitAnswerSchema = z.object({
  sessionId: SessionIdSchema,
  questionId: z.number().int().min(1),
  chosenIndex: z.number().int().min(0),
  hintsUsed: z.number().int().min(0).max(2).optional().default(0),
});

export type SessionDto = {
  id: string;
  rating: number;
  targetDifficulty: DifficultyLevel;
  targetDifficultyLabel: string;
};

export type RatingHistoryDto = {
  id: number;
  answerId: number | null;
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
  isCorrect: boolean | null;
  hintsUsed: number | null;
  quizTitle: string | null;
};

export type AttemptSummaryDto = {
  id: number;
  sessionId: string;
  quizId: number;
  quizTitle: string;
  quizFormat: QuizFormat;
  mechanic: QuizMechanic;
  score: number;
  maxScore: number;
  answeredCount: number;
  targetCount: number;
  createdAt: string;
  finishedAt: string | null;
};

// Вопрос для игрока: БЕЗ correctIndex и explanation, чтобы нельзя было подсмотреть ответ в ответе API.
export type PlayQuestionDto = {
  id: number;
  text: string;
  options: string[];
  difficulty: DifficultyLevel;
  difficultyLabel: string;
  mechanic: QuizMechanic;
  maxPoints: number;
  imageUrl: string | null;
  imageAlt: string | null;
};

export type AnswerFeedbackDto = {
  questionId: number;
  questionText: string;
  options: string[];
  chosenIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  points: number;
  hintsUsed: number;
  explanation: string | null;
  sourceQuote: string | null;
  material: QuestionDto["material"];
};

export type PlayableTopicDto = {
  topic: TopicDto;
  quizzes: QuizSummaryDto[];
};

export type SessionStateDto = {
  session: SessionDto;
  history: RatingHistoryDto[];
  attempts: AttemptSummaryDto[];
};

type AttemptRow = {
  id: number;
  session_id: string;
  quiz_id: number;
  score: number;
  max_score: number;
  created_at: string;
  finished_at: string | null;
  format: QuizFormat;
};

type AnswerRow = {
  id: number;
  attempt_id: number;
  question_id: number;
  chosen_index: number;
  is_correct: number;
  points: number;
  hints_used: number;
};

type RatingHistoryRow = {
  id: number;
  answer_id: number | null;
  rating_before: number;
  rating_after: number;
  is_correct: number | null;
  hints_used: number | null;
  format: QuizFormat | null;
};

function parseSessionId(raw: unknown): string {
  const parsed = SessionIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PlayError(400, parsed.error.issues[0]?.message ?? "Некорректный идентификатор сессии.");
  }
  return parsed.data;
}

export function listPlayableTopics(db: DatabaseSync): PlayableTopicDto[] {
  const topics = listTopics(db);
  const result: PlayableTopicDto[] = [];
  for (const topic of topics) {
    const quizzes = listQuizzesByTopic(db, topic.id).filter(
      (q) => q.status !== "failed" && q.questionCount > 0,
    );
    if (quizzes.length > 0) {
      result.push({ topic, quizzes });
    }
  }
  return result;
}

export function getOrCreateSession(db: DatabaseSync, rawSessionId: unknown): SessionDto {
  const sessionId = parseSessionId(rawSessionId);
  db.prepare("INSERT INTO sessions (id, rating) VALUES (?, ?) ON CONFLICT (id) DO NOTHING").run(
    sessionId,
    RATING_START,
  );
  const row = db.prepare("SELECT id, rating FROM sessions WHERE id = ?").get(sessionId) as {
    id: string;
    rating: number;
  };
  return toSessionDto(row);
}

export function getSessionState(db: DatabaseSync, rawSessionId: unknown): SessionStateDto {
  const session = getOrCreateSession(db, rawSessionId);
  const historyRows = db
    .prepare(
      `SELECT
         rh.id, rh.answer_id, rh.rating_before, rh.rating_after,
         a.is_correct, a.hints_used,
         z.format
       FROM rating_history rh
       LEFT JOIN answers a ON a.id = rh.answer_id
       LEFT JOIN attempts at ON at.id = a.attempt_id
       LEFT JOIN quizzes z ON z.id = at.quiz_id
       WHERE rh.session_id = ?
       ORDER BY rh.id DESC
       LIMIT 30`,
    )
    .all(session.id) as RatingHistoryRow[];

  const attemptRows = db
    .prepare(
      `SELECT
         at.id, at.session_id, at.quiz_id, at.score, at.max_score, at.created_at, at.finished_at,
         z.format,
         (SELECT count(*) FROM answers a WHERE a.attempt_id = at.id) AS answered_count
       FROM attempts at
       JOIN quizzes z ON z.id = at.quiz_id
       WHERE at.session_id = ?
       ORDER BY at.id DESC
       LIMIT 20`,
    )
    .all(session.id) as (AttemptRow & { answered_count: number })[];

  return {
    session,
    history: historyRows.map((row) => ({
      id: row.id,
      answerId: row.answer_id,
      ratingBefore: row.rating_before,
      ratingAfter: row.rating_after,
      delta: Math.round((row.rating_after - row.rating_before) * 10) / 10,
      isCorrect: row.is_correct === null ? null : row.is_correct === 1,
      hintsUsed: row.hints_used,
      quizTitle: row.format ? FORMAT_RULES[row.format].title : null,
    })),
    attempts: attemptRows.map((row) => toAttemptSummary(row, row.answered_count)),
  };
}

export function resetSession(db: DatabaseSync, rawSessionId: unknown): SessionStateDto {
  const sessionId = parseSessionId(rawSessionId);
  inTransaction(db, () => {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    db.prepare("INSERT INTO sessions (id, rating) VALUES (?, ?)").run(sessionId, RATING_START);
  });
  return getSessionState(db, sessionId);
}

export function startAttempt(
  db: DatabaseSync,
  quizId: number,
  rawInput: unknown,
): {
  attempt: AttemptSummaryDto;
  session: SessionDto;
  currentQuestion: PlayQuestionDto;
} {
  const parsed = StartAttemptSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new PlayError(400, parsed.error.issues[0]?.message ?? "Некорректные данные запуска.");
  }

  const quiz = getQuizDetail(db, quizId);
  if (!quiz) throw new PlayError(404, "Опросник не найден.");
  if (quiz.status === "failed") {
    throw new PlayError(409, "Опросник в статусе ошибки — сначала повторите неудавшийся этап.");
  }
  if (quiz.questions.length === 0) {
    throw new PlayError(409, "В опроснике пока нет вопросов.");
  }

  const session = getOrCreateSession(db, parsed.data.sessionId);
  const targetCount = Math.min(QUESTIONS_PER_PLAY, quiz.questions.length);
  const maxScore = targetCount * FORMAT_RULES[quiz.format].maxPoints;

  const insertResult = db
    .prepare("INSERT INTO attempts (session_id, quiz_id, score, max_score) VALUES (?, ?, 0, ?)")
    .run(session.id, quizId, maxScore);
  const attemptId = Number(insertResult.lastInsertRowid);
  const row = getAttemptRow(db, attemptId)!;

  const firstQuestion = pickNextQuestion(quiz.questions, session.rating)!;

  return {
    attempt: toAttemptSummary(row, 0),
    session,
    currentQuestion: toPlayQuestion(firstQuestion, quiz.format),
  };
}

export function submitAnswer(
  db: DatabaseSync,
  attemptId: number,
  rawInput: unknown,
): {
  answer: AnswerFeedbackDto;
  ratingChange: RatingStep;
  session: SessionDto;
  attempt: AttemptSummaryDto;
  nextQuestion: PlayQuestionDto | null;
} {
  const parsed = SubmitAnswerSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new PlayError(400, parsed.error.issues[0]?.message ?? "Некорректные данные ответа.");
  }

  const attemptRow = getAttemptRow(db, attemptId);
  if (!attemptRow) throw new PlayError(404, "Попытка прохождения не найдена.");
  if (attemptRow.session_id !== parsed.data.sessionId) {
    throw new PlayError(409, "Эта попытка принадлежит другой игровой сессии.");
  }
  if (attemptRow.finished_at !== null) {
    throw new PlayError(409, "Это прохождение уже завершено.");
  }

  const quiz = getQuizDetail(db, attemptRow.quiz_id);
  if (!quiz) throw new PlayError(404, "Опросник не найден.");

  const question = quiz.questions.find((q) => q.id === parsed.data.questionId);
  if (!question) throw new PlayError(404, "Вопрос не найден в этом опроснике.");

  if (parsed.data.chosenIndex >= question.options.length) {
    throw new PlayError(400, "Выбранный вариант ответа выходит за границы списка.");
  }

  const existing = db
    .prepare("SELECT id FROM answers WHERE attempt_id = ? AND question_id = ?")
    .get(attemptId, question.id);
  if (existing) {
    throw new PlayError(409, "Ответ на этот вопрос уже сохранён.");
  }

  const rule = FORMAT_RULES[quiz.format];
  const hintsUsed = rule.mechanic === "photo_blur" ? clampHints(parsed.data.hintsUsed) : 0;
  const isCorrect = parsed.data.chosenIndex === question.correctIndex;
  const points = calculatePoints(rule.mechanic, isCorrect, hintsUsed);

  let ratingChange!: RatingStep;
  let updatedSession!: SessionDto;
  let updatedAttempt!: AttemptSummaryDto;
  let nextQuestion: PlayQuestionDto | null = null;

  inTransaction(db, () => {
    const sessionRow = db
      .prepare("SELECT id, rating FROM sessions WHERE id = ?")
      .get(attemptRow.session_id) as { id: string; rating: number };

    ratingChange = calculateNextRating(sessionRow.rating, isCorrect, hintsUsed);

    const insertAnswer = db
      .prepare(
        `INSERT INTO answers (attempt_id, question_id, chosen_index, is_correct, points, hints_used)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(attemptId, question.id, parsed.data.chosenIndex, isCorrect ? 1 : 0, points, hintsUsed);
    const answerId = Number(insertAnswer.lastInsertRowid);

    db.prepare("UPDATE sessions SET rating = ? WHERE id = ?").run(
      ratingChange.ratingAfter,
      sessionRow.id,
    );
    db.prepare(
      `INSERT INTO rating_history (session_id, answer_id, rating_before, rating_after)
       VALUES (?, ?, ?, ?)`,
    ).run(sessionRow.id, answerId, ratingChange.ratingBefore, ratingChange.ratingAfter);

    const answeredRows = db
      .prepare("SELECT question_id FROM answers WHERE attempt_id = ?")
      .all(attemptId) as { question_id: number }[];
    const answeredIds = new Set(answeredRows.map((r) => r.question_id));
    const answeredCount = answeredIds.size;

    const targetCount = Math.floor(attemptRow.max_score / rule.maxPoints);
    const unanswered = quiz.questions.filter((q) => !answeredIds.has(q.id));
    const isFinished = answeredCount >= targetCount || unanswered.length === 0;
    const newScore = attemptRow.score + points;

    if (isFinished) {
      db.prepare("UPDATE attempts SET score = ?, finished_at = datetime('now') WHERE id = ?").run(
        newScore,
        attemptId,
      );
    } else {
      db.prepare("UPDATE attempts SET score = ? WHERE id = ?").run(newScore, attemptId);
      const next = pickNextQuestion(unanswered, ratingChange.ratingAfter);
      nextQuestion = next ? toPlayQuestion(next, quiz.format) : null;
    }

    updatedSession = toSessionDto({ id: sessionRow.id, rating: ratingChange.ratingAfter });
    updatedAttempt = toAttemptSummary(getAttemptRow(db, attemptId)!, answeredCount);
  });

  return {
    answer: {
      questionId: question.id,
      questionText: question.text,
      options: question.options,
      chosenIndex: parsed.data.chosenIndex,
      correctIndex: question.correctIndex,
      isCorrect,
      points,
      hintsUsed,
      explanation: question.explanation,
      sourceQuote: question.sourceQuote,
      material: question.material,
    },
    ratingChange,
    session: updatedSession,
    attempt: updatedAttempt,
    nextQuestion,
  };
}

export function getAttemptDetail(
  db: DatabaseSync,
  attemptId: number,
  rawSessionId: unknown,
): {
  attempt: AttemptSummaryDto;
  answers: AnswerFeedbackDto[];
  session: SessionDto;
  currentQuestion: PlayQuestionDto | null;
  deletedQuestionsCount: number;
} {
  const sessionId = parseSessionId(rawSessionId);
  const attemptRow = getAttemptRow(db, attemptId);
  if (!attemptRow) throw new PlayError(404, "Попытка прохождения не найдена.");
  if (attemptRow.session_id !== sessionId) {
    throw new PlayError(409, "Эта попытка принадлежит другой игровой сессии.");
  }

  const session = getOrCreateSession(db, sessionId);
  const quiz = getQuizDetail(db, attemptRow.quiz_id);
  const questionById = new Map<number, QuestionDto>();
  if (quiz) {
    for (const q of quiz.questions) questionById.set(q.id, q);
  }

  const answerRows = db
    .prepare("SELECT * FROM answers WHERE attempt_id = ? ORDER BY id ASC")
    .all(attemptId) as AnswerRow[];

  const answers: AnswerFeedbackDto[] = [];
  const answeredIds = new Set<number>();
  for (const row of answerRows) {
    answeredIds.add(row.question_id);
    const q = questionById.get(row.question_id);
    if (!q) continue;
    answers.push({
      questionId: q.id,
      questionText: q.text,
      options: q.options,
      chosenIndex: row.chosen_index,
      correctIndex: q.correctIndex,
      isCorrect: row.is_correct === 1,
      points: row.points,
      hintsUsed: row.hints_used,
      explanation: q.explanation,
      sourceQuote: q.sourceQuote,
      material: q.material,
    });
  }

  const attempt = toAttemptSummary(attemptRow, answerRows.length);
  let currentQuestion: PlayQuestionDto | null = null;
  if (!attempt.finishedAt && quiz) {
    const unanswered = quiz.questions.filter((q) => !answeredIds.has(q.id));
    const next = pickNextQuestion(unanswered, session.rating);
    currentQuestion = next ? toPlayQuestion(next, quiz.format) : null;
  }

  const deletedQuestionsCount =
    attempt.finishedAt && answerRows.length < attempt.targetCount
      ? attempt.targetCount - answerRows.length
      : 0;

  return { attempt, answers, session, currentQuestion, deletedQuestionsCount };
}

function getAttemptRow(db: DatabaseSync, attemptId: number): AttemptRow | null {
  const row = db
    .prepare(
      `SELECT at.id, at.session_id, at.quiz_id, at.score, at.max_score, at.created_at, at.finished_at, z.format
       FROM attempts at
       JOIN quizzes z ON z.id = at.quiz_id
       WHERE at.id = ?`,
    )
    .get(attemptId) as AttemptRow | undefined;
  return row ?? null;
}

function toSessionDto(row: { id: string; rating: number }): SessionDto {
  const level = ratingToDifficulty(row.rating);
  return {
    id: row.id,
    rating: row.rating,
    targetDifficulty: level,
    targetDifficultyLabel: difficultyLabel(level),
  };
}

function toAttemptSummary(row: AttemptRow, answeredCount: number): AttemptSummaryDto {
  const rule = FORMAT_RULES[row.format];
  const targetCount = rule.maxPoints > 0 ? Math.floor(row.max_score / rule.maxPoints) : 0;
  return {
    id: row.id,
    sessionId: row.session_id,
    quizId: row.quiz_id,
    quizTitle: rule.title,
    quizFormat: row.format,
    mechanic: rule.mechanic,
    score: row.score,
    maxScore: row.max_score,
    answeredCount,
    targetCount,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function toPlayQuestion(q: QuestionDto, format: QuizFormat): PlayQuestionDto {
  const rule = FORMAT_RULES[format];
  return {
    id: q.id,
    text: q.text,
    options: q.options,
    difficulty: q.difficulty,
    difficultyLabel: difficultyLabel(q.difficulty),
    mechanic: rule.mechanic,
    maxPoints: rule.maxPoints,
    imageUrl: rule.mechanic === "photo_blur" ? q.material.imageUrl : null,
    imageAlt: rule.mechanic === "photo_blur" ? "Загаданная фотография" : null,
  };
}