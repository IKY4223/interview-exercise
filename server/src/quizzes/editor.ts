import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inTransaction } from "../db/database.ts";
import { FORMAT_RULES, MIN_QUESTIONS_PER_QUIZ, TRUE_FALSE_OPTIONS } from "./formats.ts";
import type { QuizFormat } from "./formats.ts";
import { getQuizDetail, getQuizRowById } from "./repository.ts";
import type { QuestionDto, QuizDetailDto } from "./repository.ts";
import { normalizeForSearch } from "./validate.ts";

export class EditorError extends Error {
  readonly status: 400 | 404 | 409;

  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "EditorError";
    this.status = status;
  }
}

export const UpdateQuestionSchema = z.object({
  text: z.string().trim().min(1, { error: "Текст вопроса не может быть пустым." }),
  options: z
    .array(z.string().trim().min(1, { error: "Вариант ответа не может быть пустым." }))
    .min(2, { error: "Нужно минимум 2 варианта ответа." })
    .max(4, { error: "Максимум 4 варианта ответа." }),
  correctIndex: z.number().int({ error: "Индекс правильного ответа должен быть целым числом." }).min(0),
  difficulty: z
    .number()
    .int({ error: "Сложность должна быть целым числом." })
    .min(1, { error: "Сложность должна быть от 1 до 3." })
    .max(3, { error: "Сложность должна быть от 1 до 3." }),
  explanation: z.string().trim().nullable().optional(),
  reviewed: z.boolean().optional(),
});

export const UpdateQuizStatusSchema = z.object({
  status: z.enum(["editing", "ready"], {
    error: "Допустимые статусы: editing или ready.",
  }),
});

type QuestionOwnerRow = {
  id: number;
  quiz_id: number;
  reviewed: number;
  format: QuizFormat;
  quiz_status: string;
};

const SELECT_QUESTION_OWNER = `
  SELECT q.id, q.quiz_id, q.reviewed, z.format, z.status AS quiz_status
  FROM questions q
  JOIN quizzes z ON z.id = q.quiz_id
  WHERE q.id = ?
`;

export function updateQuestion(
  db: DatabaseSync,
  questionId: number,
  rawInput: unknown,
): { question: QuestionDto; quiz: QuizDetailDto } {
  const parsed = UpdateQuestionSchema.safeParse(rawInput);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first && first.path.length > 0 ? `${first.path.join(".")}: ` : "";
    throw new EditorError(400, `${path}${first?.message ?? "Некорректные данные вопроса."}`);
  }

  const owner = db.prepare(SELECT_QUESTION_OWNER).get(questionId) as QuestionOwnerRow | undefined;
  if (!owner) {
    throw new EditorError(404, "Вопрос не найден.");
  }

  const rule = FORMAT_RULES[owner.format];
  const data = parsed.data;

  if (data.options.length !== rule.optionsCount) {
    throw new EditorError(
      400,
      `Для формата «${rule.title}» нужно ровно ${rule.optionsCount} варианта ответа.`,
    );
  }
  if (data.correctIndex >= data.options.length) {
    throw new EditorError(400, "Индекс правильного ответа выходит за границы списка вариантов.");
  }

  const uniqueKeys = new Set(data.options.map((o) => normalizeForSearch(o)));
  if (uniqueKeys.size !== data.options.length) {
    throw new EditorError(400, "Варианты ответа не должны повторяться.");
  }

  let finalOptions = [...data.options];
  if (owner.format === "true_false") {
    const matchesCanonical =
      normalizeForSearch(data.options[0]) === normalizeForSearch(TRUE_FALSE_OPTIONS[0]) &&
      normalizeForSearch(data.options[1]) === normalizeForSearch(TRUE_FALSE_OPTIONS[1]);
    if (!matchesCanonical) {
      throw new EditorError(400, "Для «Правда или миф» нужны варианты «Правда» и «Миф» в этом порядке.");
    }
    finalOptions = [...TRUE_FALSE_OPTIONS];
  }

  const nextExplanation =
    data.explanation === undefined ? null : data.explanation && data.explanation.length > 0 ? data.explanation : null;
  const nextReviewed = data.reviewed === undefined ? owner.reviewed : data.reviewed ? 1 : 0;

  inTransaction(db, () => {
    // Связь с источником (material_id, source_quote) при правке не трогаем.
    db.prepare(
      `UPDATE questions
       SET text = ?, options = ?, correct_index = ?, difficulty = ?, explanation = ?, reviewed = ?
       WHERE id = ?`,
    ).run(
      data.text,
      JSON.stringify(finalOptions),
      data.correctIndex,
      data.difficulty,
      nextExplanation,
      nextReviewed,
      questionId,
    );

    // Любая правка переводит созданный/готовый опросник в editing, чтобы готовность подтверждалась явно.
    if (owner.quiz_status === "created" || owner.quiz_status === "ready") {
      db.prepare("UPDATE quizzes SET status = 'editing' WHERE id = ?").run(owner.quiz_id);
    }
  });

  const quiz = getQuizDetail(db, owner.quiz_id)!;
  const question = quiz.questions.find((q) => q.id === questionId)!;
  return { question, quiz };
}

export function deleteQuestion(
  db: DatabaseSync,
  questionId: number,
): { quiz: QuizDetailDto } {
  const owner = db.prepare(SELECT_QUESTION_OWNER).get(questionId) as QuestionOwnerRow | undefined;
  if (!owner) {
    throw new EditorError(404, "Вопрос не найден.");
  }

  inTransaction(db, () => {
    db.prepare("DELETE FROM questions WHERE id = ?").run(questionId);
    const remaining = db
      .prepare("SELECT count(*) AS n FROM questions WHERE quiz_id = ?")
      .get(owner.quiz_id) as { n: number };

    if (owner.quiz_status === "created" || owner.quiz_status === "ready") {
      if (remaining.n < MIN_QUESTIONS_PER_QUIZ || owner.quiz_status === "created") {
        db.prepare("UPDATE quizzes SET status = 'editing' WHERE id = ?").run(owner.quiz_id);
      }
    }
  });

  const quiz = getQuizDetail(db, owner.quiz_id)!;
  return { quiz };
}

export function updateQuizStatus(
  db: DatabaseSync,
  quizId: number,
  rawInput: unknown,
): { quiz: QuizDetailDto } {
  const parsed = UpdateQuizStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new EditorError(400, parsed.error.issues[0]?.message ?? "Некорректный статус.");
  }

  const row = getQuizRowById(db, quizId);
  if (!row) {
    throw new EditorError(404, "Опросник не найден.");
  }
  if (row.status === "failed") {
    throw new EditorError(
      409,
      "Нельзя менять статус опросника с ошибкой. Сначала повторите неудавшийся этап.",
    );
  }

  if (parsed.data.status === "ready") {
    const countRow = db
      .prepare("SELECT count(*) AS n FROM questions WHERE quiz_id = ?")
      .get(quizId) as { n: number };
    if (countRow.n < MIN_QUESTIONS_PER_QUIZ) {
      throw new EditorError(
        409,
        `Для готовности к публикации нужно минимум ${MIN_QUESTIONS_PER_QUIZ} вопросов (сейчас: ${countRow.n}).`,
      );
    }
  }

  db.prepare("UPDATE quizzes SET status = ?, error_stage = NULL, error_message = NULL WHERE id = ?").run(
    parsed.data.status,
    quizId,
  );

  return { quiz: getQuizDetail(db, quizId)! };
}