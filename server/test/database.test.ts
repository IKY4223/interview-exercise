import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import { openDatabase } from "../src/db/database.ts";
import {
  addAnswer, addAttempt, addFullChain, addImage, addQuestion, addQuiz,
  addSession, addText, addTopic, count,
} from "./helpers.ts";

describe("создание базы", () => {
  it("создаёт все таблицы и записывает версию схемы", () => {
    const db = openDatabase(":memory:");
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => row.name);
    assert.deepEqual(tables, [
      "answers", "attempts", "materials", "questions", "quizzes", "rating_history", "sessions", "topics",
    ]);
    const version = db.prepare("PRAGMA user_version").get() as { user_version: number };
    assert.equal(version.user_version, 1);
  });

  it("включает проверку внешних ключей", () => {
    const db = openDatabase(":memory:");
    const row = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
    assert.equal(row.foreign_keys, 1);
  });

  it("не открывает базу от другой версии программы", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "quiz-db-"));
    try {
      const file = path.join(dir, "app.db");
      const other = new DatabaseSync(file);
      other.exec("PRAGMA user_version = 99");
      other.close();
      assert.throws(() => openDatabase(file), /другой версией программы/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("внешние ключи и связи", () => {
  it("материал не может ссылаться на несуществующую тему", () => {
    const db = openDatabase(":memory:");
    assert.throws(() => addText(db, 999), /FOREIGN KEY/);
  });

  it("вопрос не может ссылаться на несуществующий опросник или материал", () => {
    const db = openDatabase(":memory:");
    const topicId = addTopic(db);
    const textId = addText(db, topicId);
    const quizId = addQuiz(db, topicId);
    assert.throws(() => addQuestion(db, 999, textId), /FOREIGN KEY/);
    assert.throws(() => addQuestion(db, quizId, 999), /FOREIGN KEY/);
  });

  it("вопрос не может опираться на материал другой темы", () => {
    const db = openDatabase(":memory:");
    const topicA = addTopic(db, "https://example.com/a");
    const topicB = addTopic(db, "https://example.com/b");
    const quizOfA = addQuiz(db, topicA);
    const materialOfB = addText(db, topicB);
    assert.throws(() => addQuestion(db, quizOfA, materialOfB), /другой теме/);

    const materialOfA = addText(db, topicA);
    const questionId = addQuestion(db, quizOfA, materialOfA);
    // Подмена материала при правке тоже отклоняется
    assert.throws(
      () => db.prepare("UPDATE questions SET material_id = ? WHERE id = ?").run(materialOfB, questionId),
      /другой теме/,
    );
  });

  it("материал, на который опирается вопрос, нельзя удалить отдельно", () => {
    const db = openDatabase(":memory:");
    const { textId, imageId } = addFullChain(db);
    assert.throws(() => db.prepare("DELETE FROM materials WHERE id = ?").run(textId), /FOREIGN KEY/);
    db.prepare("DELETE FROM materials WHERE id = ?").run(imageId); // неиспользуемую можно
  });

  it("удаление темы удаляет всё, что с ней связано, но не игровую сессию", () => {
    const db = openDatabase(":memory:");
    const { topicId } = addFullChain(db);
    db.prepare("DELETE FROM topics WHERE id = ?").run(topicId);
    for (const table of ["materials", "quizzes", "questions", "attempts", "answers"]) {
      assert.equal(count(db, table), 0, table);
    }
    assert.equal(count(db, "sessions"), 1);
  });

  it("удаление вопроса убирает ответы, но итог прохождения и история рейтинга остаются", () => {
    const db = openDatabase(":memory:");
    const { questionId } = addFullChain(db);
    db.prepare("DELETE FROM questions WHERE id = ?").run(questionId);
    assert.equal(count(db, "answers"), 0);
    assert.equal(count(db, "attempts"), 1);
    const step = db.prepare("SELECT answer_id FROM rating_history").get() as { answer_id: number | null };
    assert.equal(step.answer_id, null);
  });

  it("сброс сессии удаляет её прохождения и историю рейтинга", () => {
    const db = openDatabase(":memory:");
    const { sessionId } = addFullChain(db);
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    for (const table of ["attempts", "answers", "rating_history"]) {
      assert.equal(count(db, table), 0, table);
    }
  });

  it("проверка целостности не находит нарушений в корректных данных", () => {
    const db = openDatabase(":memory:");
    addFullChain(db);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    const check = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    assert.equal(check.integrity_check, "ok");
  });
});

// Каждый случай должен быть отклонён базой. Тест создаёт свежую базу с цепочкой связанных записей.
type Ids = ReturnType<typeof addFullChain>;
const run = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);

const badData: [string, (db: DatabaseSync, ids: Ids) => unknown][] = [
  ["тема с отрицательными просмотрами", (db) =>
    run(db, "INSERT INTO topics VALUES (NULL, 'Т', 'u1', -1, 1, 1, '2026-01-01', 's', 0)")],
  ["тема с датой не в формате ГГГГ-ММ-ДД", (db) =>
    run(db, "INSERT INTO topics VALUES (NULL, 'Т', 'u2', 1, 1, 1, '01.01.2026', 's', 0)")],
  ["тема с текстом вместо числа просмотров", (db) =>
    run(db, "INSERT INTO topics VALUES (NULL, 'Т', 'u3', 'много', 1, 1, '2026-01-01', 's', 0)")],
  ["тема с пустой ссылкой на статистику", (db) =>
    run(db, "INSERT INTO topics VALUES (NULL, 'Т', 'u4', 1, 1, 1, '2026-01-01', ' ', 0)")],
  ["вторая тема с тем же адресом", (db) => addTopic(db)],

  ["текстовый материал без текста", (db, ids) =>
    run(db, "INSERT INTO materials (topic_id, kind, position, source_url) VALUES (?, 'text', 5, 'u')", ids.topicId)],
  ["текстовый материал из пробелов", (db, ids) =>
    run(db, "INSERT INTO materials (topic_id, kind, position, content, source_url) VALUES (?, 'text', 5, '  ', 'u')", ids.topicId)],
  ["картинка без лицензии", (db, ids) =>
    run(db, `INSERT INTO materials (topic_id, kind, position, subject_title, source_url, image_url)
             VALUES (?, 'image', 5, 'Статья', 'u', 'i')`, ids.topicId)],
  ["картинка без адреса файла", (db, ids) =>
    run(db, `INSERT INTO materials (topic_id, kind, position, subject_title, source_url, license)
             VALUES (?, 'image', 5, 'Статья', 'u', 'CC0')`, ids.topicId)],
  ["картинка с пустой лицензией", (db, ids) =>
    run(db, `INSERT INTO materials (topic_id, kind, position, subject_title, source_url, image_url, license)
             VALUES (?, 'image', 5, 'Статья', 'u', 'i', ' ')`, ids.topicId)],
  ["картинка с пустым названием статьи", (db, ids) =>
    run(db, `INSERT INTO materials (topic_id, kind, position, subject_title, source_url, image_url, license)
             VALUES (?, 'image', 5, '', 'u', 'i', 'CC0')`, ids.topicId)],
  ["картинка с пустым адресом файла", (db, ids) =>
    run(db, `INSERT INTO materials (topic_id, kind, position, subject_title, source_url, image_url, license)
             VALUES (?, 'image', 5, 'Статья', 'u', '  ', 'CC0')`, ids.topicId)],
  ["материал с пустой ссылкой на источник", (db, ids) =>
    run(db, "INSERT INTO materials (topic_id, kind, position, content, source_url) VALUES (?, 'text', 5, 'т', ' ')", ids.topicId)],
  ["текстовый материал с адресом картинки", (db, ids) =>
    run(db, "INSERT INTO materials (topic_id, kind, position, content, source_url, image_url) VALUES (?, 'text', 5, 'т', 'u', 'i')",
      ids.topicId)],
  ["неизвестный вид материала", (db, ids) =>
    run(db, "INSERT INTO materials (topic_id, kind, position, content, source_url) VALUES (?, 'video', 5, 'т', 'u')", ids.topicId)],
  ["два фрагмента с одним номером в теме", (db, ids) => addText(db, ids.topicId, 1)],

  ["неизвестный вид опросника", (db, ids) => addQuiz(db, ids.topicId, "quiz-x")],
  ["второй опросник того же вида в теме", (db, ids) => addQuiz(db, ids.topicId, "warmup")],
  ["ошибка без этапа и сообщения", (db, ids) =>
    run(db, "UPDATE quizzes SET status = 'failed' WHERE id = ?", ids.quizId)],
  ["готовый опросник с записанной ошибкой", (db, ids) =>
    run(db, "UPDATE quizzes SET status = 'ready', error_stage = 'generation', error_message = 'x' WHERE id = ?", ids.quizId)],
  ["готовый опросник с этапом ошибки, но без сообщения", (db, ids) =>
    run(db, "UPDATE quizzes SET status = 'ready', error_stage = 'generation', error_message = NULL WHERE id = ?", ids.quizId)],
  ["готовый опросник с сообщением, но без этапа ошибки", (db, ids) =>
    run(db, "UPDATE quizzes SET status = 'ready', error_stage = NULL, error_message = 'x' WHERE id = ? ", ids.quizId)],
  ["ошибка с пустым сообщением", (db, ids) =>
    run(db, "UPDATE quizzes SET status = 'failed', error_stage = 'generation', error_message = ' ' WHERE id = ?", ids.quizId)],
  ["неизвестный этап ошибки", (db, ids) =>
    run(db, "UPDATE quizzes SET status = 'failed', error_stage = 'media', error_message = 'x' WHERE id = ?", ids.quizId)],

  ["вопрос с пустым текстом", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { text: " " })],
  ["сложность 0", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { difficulty: 0 })],
  ["сложность 4", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { difficulty: 4 })],
  ["номер правильного ответа вне списка", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { correctIndex: 4 })],
  ["отрицательный номер правильного ответа", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { correctIndex: -1 })],
  ["варианты не в виде массива", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { options: '"А"' })],
  ["варианты не в виде JSON", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { options: "А, Б" })],
  ["один вариант ответа", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { options: '["А"]' })],
  ["пять вариантов ответа", (db, ids) => addQuestion(db, ids.quizId, ids.textId, { options: '["А","Б","В","Г","Д"]' })],

  ["рейтинг выше 3", (db) => addSession(db, "s-high", 3.5)],
  ["рейтинг ниже 1", (db) => addSession(db, "s-low", 0.9)],
  ["результат больше максимума", (db, ids) =>
    run(db, "INSERT INTO attempts (session_id, quiz_id, score, max_score) VALUES (?, ?, 5, 3)", ids.sessionId, ids.quizId)],
  ["прохождение несуществующей сессии", (db, ids) => addAttempt(db, "нет-такой", ids.quizId)],
  ["два ответа на один вопрос в прохождении", (db, ids) => addAnswer(db, ids.attemptId, ids.questionId)],
  ["очки за неверный ответ", (db, ids) =>
    run(db, "INSERT INTO answers (attempt_id, question_id, chosen_index, is_correct, points) VALUES (?, ?, 1, 0, 1)",
      ids.attemptId, addQuestion(db, ids.quizId, ids.textId))],
  ["запись истории с рейтингом вне диапазона", (db, ids) =>
    run(db, "INSERT INTO rating_history (session_id, rating_before, rating_after) VALUES (?, 2, 4)", ids.sessionId)],
];

describe("ограничения значений", () => {
  for (const [name, action] of badData) {
    it(`база отклоняет: ${name}`, () => {
      const db = openDatabase(":memory:");
      const ids = addFullChain(db);
      assert.throws(() => action(db, ids), Error);
    });
  }

  it("принимает корректные граничные значения", () => {
    const db = openDatabase(":memory:");
    const { topicId, textId, quizId } = addFullChain(db);
    addQuestion(db, quizId, textId, { options: '["Правда","Миф"]', correctIndex: 1, difficulty: 1 });
    addQuestion(db, quizId, textId, { difficulty: 3 });
    addSession(db, "s-min", 1);
    addSession(db, "s-max", 3);
    addImage(db, topicId, 2);
    assert.equal(count(db, "questions"), 3);
    assert.equal(count(db, "sessions"), 3);
  });

  it("ошибка опросника ставится и снимается вместе с этапом и сообщением", () => {
    const db = openDatabase(":memory:");
    const { quizId } = addFullChain(db);
    run(db, "UPDATE quizzes SET status = 'failed', error_stage = 'validation', error_message = 'Годных вопросов 3 из 5' WHERE id = ?", quizId);
    run(db, "UPDATE quizzes SET status = 'created', error_stage = NULL, error_message = NULL WHERE id = ?", quizId);
    const row = db.prepare("SELECT status FROM quizzes WHERE id = ?").get(quizId) as { status: string };
    assert.equal(row.status, "created");
  });
});
