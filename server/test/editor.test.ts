import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import { deleteQuestion, EditorError, updateQuestion, updateQuizStatus } from "../src/quizzes/editor.ts";
import { getQuizDetail } from "../src/quizzes/repository.ts";
import { addAnswer, addAttempt, addQuestion, addQuiz, addRatingStep, addSession, addText, addTopic, count } from "./helpers.ts";

function seedQuiz(db: DatabaseSync, format = "warmup", questionsCount = 5) {
  const topicId = addTopic(db, `https://example.com/${format}-${Math.random()}`);
  const textId = addText(db, topicId, 1);
  const quizId = addQuiz(db, topicId, format);
  const questionIds: number[] = [];
  for (let i = 0; i < questionsCount; i++) {
    questionIds.push(
      addQuestion(db, quizId, textId, {
        text: `Вопрос №${i + 1}`,
        options: format === "true_false" ? '["Правда","Миф"]' : '["А","Б","В","Г"]',
        correctIndex: 0,
        difficulty: (i % 3) + 1,
      }),
    );
  }
  return { topicId, textId, quizId, questionIds };
}

async function withTestServer(db: DatabaseSync, run: (baseUrl: string) => Promise<void>) {
  const app = createApp(db);
  const server = await new Promise<Server>((resolve, reject) => {
    const s = app.listen(0, "127.0.0.1", (err) => (err ? reject(err) : resolve(s)));
  });
  try {
    const addr = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("редактирование вопросов и статуса готовности", () => {
  it("сохраняет правку вопроса, не ломает связь с источником и переводит опросник в editing", () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);
    const qId = questionIds[0];

    const res = updateQuestion(db, qId, {
      text: "Исправленный вопрос?",
      options: ["Один", "Два", "Три", "Четыре"],
      correctIndex: 2,
      difficulty: 3,
      explanation: "Новое пояснение",
      reviewed: true,
    });

    assert.equal(res.question.text, "Исправленный вопрос?");
    assert.deepEqual(res.question.options, ["Один", "Два", "Три", "Четыре"]);
    assert.equal(res.question.correctIndex, 2);
    assert.equal(res.question.difficulty, 3);
    assert.equal(res.question.explanation, "Новое пояснение");
    assert.equal(res.question.reviewed, true);
    assert.equal(res.question.sourceQuote, "Текст");
    assert.equal(res.question.material.position, 1);

    assert.equal(res.quiz.status, "editing");
    assert.equal(res.quiz.reviewedCount, 1);
  });

  it("переводит ready обратно в editing при изменении вопроса", () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);
    updateQuizStatus(db, quizId, { status: "ready" });
    assert.equal(getQuizDetail(db, quizId)?.status, "ready");

    const updated = updateQuestion(db, questionIds[0], {
      text: "Обновлённый текст",
      options: ["А", "Б", "В", "Г"],
      correctIndex: 1,
      difficulty: 2,
      reviewed: true,
    });
    assert.equal(updated.quiz.status, "editing");
  });

  it("отклоняет некорректные правки", () => {
    const db = openDatabase(":memory:");
    const { questionIds } = seedQuiz(db, "warmup", 1);
    const tf = seedQuiz(db, "true_false", 1);

    assert.throws(
      () => updateQuestion(db, questionIds[0], { text: " ", options: ["А", "Б", "В", "Г"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
    assert.throws(
      () => updateQuestion(db, questionIds[0], { text: "Ок", options: ["А", "А", "В", "Г"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
    assert.throws(
      () => updateQuestion(db, questionIds[0], { text: "Ок", options: ["А", "Б"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
    assert.throws(
      () => updateQuestion(db, tf.questionIds[0], { text: "Ок", options: ["Да", "Нет"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
  });

  it("не даёт перевести в ready опросник с <5 вопросами или со статусом failed", () => {
    const db = openDatabase(":memory:");
    const small = seedQuiz(db, "warmup", 4);
    assert.throws(
      () => updateQuizStatus(db, small.quizId, { status: "ready" }),
      (e: unknown) => e instanceof EditorError && e.status === 409 && /минимум 5/.test(e.message),
    );

    const failed = seedQuiz(db, "numbers", 5);
    db.prepare("UPDATE quizzes SET status = 'failed', error_stage = 'generation', error_message = 'err' WHERE id = ?").run(
      failed.quizId,
    );
    assert.throws(
      () => updateQuizStatus(db, failed.quizId, { status: "ready" }),
      (e: unknown) => e instanceof EditorError && e.status === 409,
    );
  });

  it("удаление вопроса сохраняет прохождения и историю рейтинга и сбрасывает ready при <5 вопросах", () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);
    updateQuizStatus(db, quizId, { status: "ready" });

    const sessionId = addSession(db);
    const attemptId = addAttempt(db, sessionId, quizId);
    const answerId = addAnswer(db, attemptId, questionIds[0]);
    addRatingStep(db, sessionId, answerId);

    const after = deleteQuestion(db, questionIds[0]);
    assert.equal(after.quiz.questionCount, 4);
    assert.equal(after.quiz.status, "editing");
    assert.equal(count(db, "answers"), 0);
    assert.equal(count(db, "attempts"), 1);
    const step = db.prepare("SELECT answer_id FROM rating_history").get() as { answer_id: number | null };
    assert.equal(step.answer_id, null);
  });
});

describe("API маршруты редактора", () => {
  it("работает через PUT /api/questions/:id, PATCH /api/quizzes/:id/status и DELETE /api/questions/:id", async () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);

    await withTestServer(db, async (baseUrl) => {
      const putRes = await fetch(`${baseUrl}/api/questions/${questionIds[0]}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "Отредактированный вопрос",
          options: ["А1", "Б1", "В1", "Г1"],
          correctIndex: 3,
          difficulty: 2,
          explanation: "Пояснение",
          reviewed: true,
        }),
      });
      assert.equal(putRes.status, 200);
      const putBody = await putRes.json();
      assert.equal(putBody.question.text, "Отредактированный вопрос");
      assert.equal(putBody.quiz.status, "editing");

      const statusRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ready" }),
      });
      assert.equal(statusRes.status, 200);
      assert.equal((await statusRes.json()).quiz.status, "ready");

      const delRes = await fetch(`${baseUrl}/api/questions/${questionIds[1]}`, { method: "DELETE" });
      assert.equal(delRes.status, 200);
      const delBody = await delRes.json();
      assert.equal(delBody.quiz.questionCount, 4);
      assert.equal(delBody.quiz.status, "editing");

      assert.equal((await fetch(`${baseUrl}/api/questions/999`, { method: "DELETE" })).status, 404);
      assert.equal((await fetch(`${baseUrl}/api/questions/abc`, { method: "DELETE" })).status, 400);
    });
  });
});