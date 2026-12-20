import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import {
  calculateNextRating,
  calculatePoints,
  pickNextQuestion,
  ratingToDifficulty,
} from "../src/play/adaptation.ts";
import {
  getAttemptDetail,
  getSessionState,
  PlayError,
  resetSession,
  startAttempt,
  submitAnswer,
} from "../src/play/service.ts";
import { updateQuestion } from "../src/quizzes/editor.ts";
import { addImage, addQuestion, addQuiz, addText, addTopic, count } from "./helpers.ts";

function seedAdaptiveQuiz(db: DatabaseSync, format: "warmup" | "photo" = "warmup") {
  const topicId = addTopic(db, `https://example.com/${format}-${Math.random()}`);
  const materialId = format === "photo" ? addImage(db, topicId, 1) : addText(db, topicId, 1);
  const quizId = addQuiz(db, topicId, format);
  const ids: number[] = [];

  // 9 вопросов: по 3 на сложность 1, 2 и 3.
  for (const difficulty of [1, 2, 3]) {
    for (let i = 1; i <= 3; i++) {
      ids.push(
        addQuestion(db, quizId, materialId, {
          text: `Сложность ${difficulty}, вопрос ${i}`,
          options: '["Верно","Нет1","Нет2","Нет3"]',
          correctIndex: 0,
          difficulty,
        }),
      );
    }
  }
  return { topicId, materialId, quizId, ids };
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

describe("чистые правила адаптации и баллов", () => {
  it("меняет рейтинг по правилам +0.4 / +0.2 / -0.4 и зажимает в [1, 3]", () => {
    assert.deepEqual(calculateNextRating(2.0, true, 0), { ratingBefore: 2.0, ratingAfter: 2.4, delta: 0.4 });
    assert.deepEqual(calculateNextRating(2.0, true, 1), { ratingBefore: 2.0, ratingAfter: 2.2, delta: 0.2 });
    assert.deepEqual(calculateNextRating(2.0, false, 0), { ratingBefore: 2.0, ratingAfter: 1.6, delta: -0.4 });
    assert.deepEqual(calculateNextRating(2.8, true, 0), { ratingBefore: 2.8, ratingAfter: 3.0, delta: 0.2 });
    assert.deepEqual(calculateNextRating(1.2, false, 0), { ratingBefore: 1.2, ratingAfter: 1.0, delta: -0.2 });
  });

  it("переводит рейтинг в сложность по порогам 1.7 и 2.3", () => {
    assert.equal(ratingToDifficulty(1.0), 1);
    assert.equal(ratingToDifficulty(1.6), 1);
    assert.equal(ratingToDifficulty(1.7), 2);
    assert.equal(ratingToDifficulty(2.2), 2);
    assert.equal(ratingToDifficulty(2.3), 3);
    assert.equal(ratingToDifficulty(3.0), 3);
  });

  it("считает баллы для choice (1/0) и photo_blur (3/2/1/0)", () => {
    assert.equal(calculatePoints("choice", true, 0), 1);
    assert.equal(calculatePoints("choice", false, 0), 0);
    assert.equal(calculatePoints("photo_blur", true, 0), 3);
    assert.equal(calculatePoints("photo_blur", true, 1), 2);
    assert.equal(calculatePoints("photo_blur", true, 2), 1);
    assert.equal(calculatePoints("photo_blur", true, 5), 1);
    assert.equal(calculatePoints("photo_blur", false, 0), 0);
  });

  it("подбирает ближайший по сложности вопрос", () => {
    const pool = [
      { id: 1, difficulty: 1 },
      { id: 2, difficulty: 2 },
      { id: 3, difficulty: 3 },
    ];
    assert.equal(pickNextQuestion(pool, 1.4)?.difficulty, 1);
    assert.equal(pickNextQuestion(pool, 2.0)?.difficulty, 2);
    assert.equal(pickNextQuestion(pool, 2.6)?.difficulty, 3);
  });
});

describe("игровой цикл, адаптация и сброс сессии", () => {
  it("адаптирует сложность следующего вопроса и не отдаёт correctIndex до ответа", () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "warmup");
    const sessionId = "browser-session-1";

    const started = startAttempt(db, quizId, { sessionId });
    assert.equal(started.session.rating, 2.0);
    assert.equal(started.currentQuestion.difficulty, 2);
    assert.equal("correctIndex" in started.currentQuestion, false);
    assert.equal("explanation" in started.currentQuestion, false);

    // Верный ответ без подсказки: 2.0 -> 2.4 -> следующий вопрос сложный (3).
    const step1 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: started.currentQuestion.id,
      chosenIndex: 0,
    });
    assert.equal(step1.answer.isCorrect, true);
    assert.equal(step1.answer.points, 1);
    assert.equal(step1.session.rating, 2.4);
    assert.equal(step1.nextQuestion?.difficulty, 3);

    // Повторный ответ на тот же вопрос отклоняется.
    assert.throws(
      () => submitAnswer(db, started.attempt.id, { sessionId, questionId: started.currentQuestion.id, chosenIndex: 0 }),
      (e: unknown) => e instanceof PlayError && e.status === 409,
    );

    // Два неверных ответа: 2.4 -> 2.0 -> 1.6 -> следующий вопрос лёгкий (1).
    const step2 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: step1.nextQuestion!.id,
      chosenIndex: 1,
    });
    assert.equal(step2.session.rating, 2.0);

    const step3 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: step2.nextQuestion!.id,
      chosenIndex: 1,
    });
    assert.equal(step3.session.rating, 1.6);
    assert.equal(step3.nextQuestion?.difficulty, 1);

    const state = getSessionState(db, sessionId);
    assert.equal(state.history.length, 3);
    assert.equal(state.session.rating, 1.6);
  });

  it("в photo_blur начисляет 3/2/1 балла по подсказкам и даёт +0.2 за ответ с подсказкой", () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "photo");
    const sessionId = "photo-session-1";

    const started = startAttempt(db, quizId, { sessionId });
    assert.equal(started.attempt.maxScore, 15);
    assert.equal(started.currentQuestion.mechanic, "photo_blur");

    const r1 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: started.currentQuestion.id,
      chosenIndex: 0,
      hintsUsed: 0,
    });
    assert.equal(r1.answer.points, 3);
    assert.equal(r1.session.rating, 2.4);

    const r2 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: r1.nextQuestion!.id,
      chosenIndex: 0,
      hintsUsed: 1,
    });
    assert.equal(r2.answer.points, 2);
    assert.equal(r2.session.rating, 2.6);

    const r3 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: r2.nextQuestion!.id,
      chosenIndex: 0,
      hintsUsed: 2,
    });
    assert.equal(r3.answer.points, 1);
    assert.equal(r3.session.rating, 2.8);
  });

  it("правка вопроса редактором видна в следующем прохождении", () => {
    const db = openDatabase(":memory:");
    const { quizId, ids } = seedAdaptiveQuiz(db, "warmup");
    const targetQ = ids.find((_, idx) => idx === 3)!; // первый вопрос сложности 2
    updateQuestion(db, targetQ, {
      text: "ИСПРАВЛЕННЫЙ РЕДАКТОРОМ ВОПРОС",
      options: ["Новый0", "Новый1", "Новый2", "Новый3"],
      correctIndex: 2,
      difficulty: 2,
      reviewed: true,
    });

    const started = startAttempt(db, quizId, { sessionId: "editor-check-1" });
    assert.equal(started.currentQuestion.text, "ИСПРАВЛЕННЫЙ РЕДАКТОРОМ ВОПРОС");
    assert.deepEqual(started.currentQuestion.options, ["Новый0", "Новый1", "Новый2", "Новый3"]);
  });

  it("сброс сессии чистит историю и попытки и возвращает рейтинг 2.0", () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "warmup");
    const sessionId = "reset-session-1";

    const started = startAttempt(db, quizId, { sessionId });
    submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: started.currentQuestion.id,
      chosenIndex: 0,
    });
    assert.equal(count(db, "attempts"), 1);
    assert.equal(count(db, "rating_history"), 1);

    const reset = resetSession(db, sessionId);
    assert.equal(reset.session.rating, 2.0);
    assert.equal(reset.history.length, 0);
    assert.equal(reset.attempts.length, 0);
    assert.equal(count(db, "attempts"), 0);
    assert.equal(count(db, "answers"), 0);
    assert.equal(count(db, "rating_history"), 0);
  });
});

describe("API игрового режима", () => {
  it("проходит полный цикл через HTTP: список, старт, ответ, детали, сброс", async () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "warmup");
    const sessionId = "http-session-1";

    await withTestServer(db, async (baseUrl) => {
      const listRes = await fetch(`${baseUrl}/api/play/quizzes`);
      assert.equal(listRes.status, 200);
      assert.equal((await listRes.json()).items.length, 1);

      const startRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/attempts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      assert.equal(startRes.status, 201);
      const started = await startRes.json();

      const ansRes = await fetch(`${baseUrl}/api/attempts/${started.attempt.id}/answers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          questionId: started.currentQuestion.id,
          chosenIndex: 0,
        }),
      });
      assert.equal(ansRes.status, 200);
      const ansBody = await ansRes.json();
      assert.equal(ansBody.session.rating, 2.4);

      const detailRes = await fetch(`${baseUrl}/api/attempts/${started.attempt.id}?sessionId=${sessionId}`);
      assert.equal(detailRes.status, 200);
      const detail = await detailRes.json();
      assert.equal(detail.answers.length, 1);
      assert.equal(getAttemptDetail(db, started.attempt.id, sessionId).answers.length, 1);

      const resetRes = await fetch(`${baseUrl}/api/session/${sessionId}/reset`, { method: "POST" });
      assert.equal(resetRes.status, 200);
      assert.equal((await resetRes.json()).session.rating, 2.0);
    });
  });
});