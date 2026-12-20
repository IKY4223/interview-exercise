import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import { generateWithGemini, GenerationError } from "../src/quizzes/gemini.ts";
import { buildQuizPrompt } from "../src/quizzes/prompts.ts";
import { getQuizDetail, getQuizRowById } from "../src/quizzes/repository.ts";
import { generateAllQuizzesForTopic, retryQuiz } from "../src/quizzes/service.ts";
import type { QuizPipelineOptions } from "../src/quizzes/service.ts";
import type { QuizFormat } from "../src/quizzes/formats.ts";
import { DEMO_DIR } from "../src/config.ts";
import { readDemoFiles, saveDemoTopics } from "../src/db/demo.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function seedTopicWithMaterials(db: DatabaseSync, options: { withImage?: boolean; isDemo?: boolean } = {}) {
  const isDemo = options.isDemo ? 1 : 0;
  const topicId = Number(
    db
      .prepare(
        `INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url, is_demo)
         VALUES ('Марс', 'https://ru.wikipedia.org/wiki/Марс', 1000, 1, 500, '2026-12-18', 'https://wikimedia.org/s', ?)`,
      )
      .run(isDemo).lastInsertRowid,
  );

  db.prepare(
    `INSERT INTO materials (topic_id, kind, position, content, source_url)
     VALUES (?, 'text', 1, 'Марс — четвёртая по удалённости от Солнца планета. На Марсе есть вулкан Олимп высотой 21 км. Аппарат Маринер-4 пролетел мимо Марса в 1965 году. Диаметр Марса около 6779 км. У Марса 2 спутника: Фобос и Деймос.', 'https://ru.wikipedia.org/wiki/Марс')`,
  ).run(topicId);

  if (options.withImage !== false) {
    db.prepare(
      `INSERT INTO materials (topic_id, kind, position, content, subject_title, source_url, image_url, author, license, license_url)
       VALUES (?, 'image', 1, 'Вид планеты', 'Марс', 'https://commons.wikimedia.org/wiki/File:Mars.jpg', 'https://upload.wikimedia.org/mars.jpg', 'NASA', 'Public domain', NULL)`,
    ).run(topicId);
  }
  return topicId;
}

function makeValidPayload(format: QuizFormat): string {
  if (format === "true_false") {
    return JSON.stringify({
      questions: [1, 2, 3, 4, 5].map((n) => ({
        text: `Утверждение №${n} о планете Марс.`,
        options: ["Правда", "Миф"],
        correctIndex: n % 2,
        difficulty: ((n - 1) % 3) + 1,
        materialPosition: 1,
        sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
      })),
    });
  }
  if (format === "numbers") {
    const items = [
      ["Какова высота вулкана Олимп?", ["10 км", "21 км", "30 км", "40 км"], 1, "На Марсе есть вулкан Олимп высотой 21 км."],
      ["В каком году пролетел Маринер-4?", ["1961", "1965", "1969", "1972"], 1, "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
      ["Каков диаметр Марса?", ["3000 км", "5000 км", "6779 км", "9000 км"], 2, "Диаметр Марса около 6779 км."],
      ["Сколько спутников у Марса?", ["1", "2", "3", "4"], 1, "У Марса 2 спутника: Фобос и Деймос."],
      ["Какой номер у Маринера?", ["2", "3", "4", "5"], 2, "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
    ] as const;
    return JSON.stringify({
      questions: items.map(([text, options, correctIndex, sourceQuote], i) => ({
        text,
        options: [...options],
        correctIndex,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
        sourceQuote,
      })),
    });
  }
  if (format === "blank") {
    const items = [
      ["Олимп", "На Марсе есть вулкан Олимп высотой 21 км."],
      ["Маринер-4", "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
      ["Фобос", "У Марса 2 спутника: Фобос и Деймос."],
      ["Деймос", "У Марса 2 спутника: Фобос и Деймос."],
      ["четвёртая", "Марс — четвёртая по удалённости от Солнца планета."],
    ] as const;
    return JSON.stringify({
      questions: items.map(([ans, sourceQuote], i) => ({
        text: "Заполните пропуск",
        options: [ans, "Юпитер", "Сатурн", "Венера"],
        correctIndex: 0,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
        sourceQuote,
      })),
    });
  }
  if (format === "photo") {
    return JSON.stringify({
      questions: [
        "Какая планета видна на снимке?",
        "Какое небесное тело изображено?",
        "Что сфотографировано на этом кадре?",
        "Определите объект по фотографии:",
        "Какой мир скрывается за размытием?",
      ].map((text, i) => ({
        text,
        options: ["Венера", "Марс", "Юпитер", "Сатурн"],
        correctIndex: 1,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
      })),
    });
  }
  return JSON.stringify({
    questions: [1, 2, 3, 4, 5].map((n) => ({
      text: `Общий вопрос №${n} про красную планету?`,
      options: ["А", "Б", "В", "Г"],
      correctIndex: 0,
      difficulty: ((n - 1) % 3) + 1,
      materialPosition: 1,
      sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
    })),
  });
}

async function withTestServer(
  db: DatabaseSync,
  quizPipeline: QuizPipelineOptions,
  run: (baseUrl: string) => Promise<void>,
) {
  const app = createApp(db, { quizPipeline });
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

describe("Gemini REST клиент и промпты", () => {
  it("собирает промпт только с нужным типом материалов", () => {
    const prompt = buildQuizPrompt("photo", "Марс", [
      { kind: "text", position: 1, content: "Секретный текст", subjectTitle: null },
      { kind: "image", position: 1, content: "Снимок", subjectTitle: "Марс" },
    ]);
    assert.match(prompt, /Картинка №1/);
    assert.doesNotMatch(prompt, /Секретный текст/);
  });

  it("передаёт ключ в заголовке x-goog-api-key (не в URL) и возвращает текст ответа", async () => {
    let seenUrl = "";
    let seenKey = "";
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(input);
      seenKey = new Headers(init?.headers).get("x-goog-api-key") ?? "";
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: '{"questions":[]}' }] } }],
      });
    }) as typeof fetch;

    const text = await generateWithGemini("prompt", {
      apiKey: "secret-test-key",
      model: "gemini-3.6-flash",
      fetchImpl: fakeFetch,
    });
    assert.equal(text, '{"questions":[]}');
    assert.equal(seenKey, "secret-test-key");
    assert.doesNotMatch(seenUrl, /secret-test-key/);
  });

  it("возвращает понятные GenerationError на 401, 429 и пустой ответ без утечки ключа", async () => {
    for (const [status, pattern] of [
      [401, /отклонён/],
      [429, /квота/],
    ] as const) {
      const fakeFetch = (async () => new Response("err", { status })) as typeof fetch;
      await assert.rejects(
        () => generateWithGemini("p", { apiKey: "my-secret", fetchImpl: fakeFetch }),
        (e: unknown) =>
          e instanceof GenerationError && pattern.test(e.message) && !e.message.includes("my-secret"),
      );
    }

    const emptyFetch = (async () => jsonResponse({ candidates: [] })) as typeof fetch;
    await assert.rejects(
      () => generateWithGemini("p", { apiKey: "my-secret", fetchImpl: emptyFetch }),
      (e: unknown) => e instanceof GenerationError && /пустой ответ/.test(e.message),
    );
  });
});

describe("единый конвейер генерации и повтор этапа", () => {
  it("создаёт все 5 опросников с reviewed = false", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);

    const outcome = await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => makeValidPayload(format),
    });

    assert.equal(outcome.quizzes.length, 5);
    for (const quiz of outcome.quizzes) {
      assert.equal(quiz.status, "created", `${quiz.format}: ${quiz.errorMessage}`);
      assert.equal(quiz.questionCount, 5);
      assert.equal(quiz.reviewedCount, 0);
      assert.equal(quiz.hasRawResponse, true);
    }
  });

  it("если картинок нет, 4 текстовых опросника создаются, а photo падает на этапе generation", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db, { withImage: false });

    const outcome = await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => makeValidPayload(format),
    });

    const photo = outcome.quizzes.find((q) => q.format === "photo")!;
    assert.equal(photo.status, "failed");
    assert.equal(photo.errorStage, "generation");
    assert.match(photo.errorMessage ?? "", /картинки/);

    const textQuizzes = outcome.quizzes.filter((q) => q.format !== "photo");
    assert.ok(textQuizzes.every((q) => q.status === "created"));
  });

  it("повтор после ошибки validation переиспользует raw_response и не вызывает генератор снова", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);
    let calls = 0;

    // Сначала возвращаем только 1 валидный вопрос (мало для минимума 5) — этап validation упадёт.
    await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => {
        calls++;
        if (format === "warmup") {
          return JSON.stringify({
            questions: [
              {
                text: "Единственный вопрос?",
                options: ["А", "Б", "В", "Г"],
                correctIndex: 0,
                difficulty: 1,
                materialPosition: 1,
                sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
              },
            ],
          });
        }
        return makeValidPayload(format);
      },
    });
    assert.equal(calls, 5);

    const warmupRow = db
      .prepare("SELECT id, status, error_stage, raw_response FROM quizzes WHERE topic_id = ? AND format = 'warmup'")
      .get(topicId) as { id: number; status: string; error_stage: string; raw_response: string };
    assert.equal(warmupRow.status, "failed");
    assert.equal(warmupRow.error_stage, "validation");
    assert.ok(warmupRow.raw_response.length > 0);

    // Повтор по умолчанию: генератор не вызывается!
    const retried = await retryQuiz(db, warmupRow.id, {
      generateRaw: async () => {
        calls++;
        return makeValidPayload("warmup");
      },
    });
    assert.equal(calls, 5);
    assert.equal(retried?.result.mode, "retry_saved");

    // А если явно запросить regenerate: true — генератор вызывается и опросник становится created.
    const regenerated = await retryQuiz(db, warmupRow.id, {
      regenerate: true,
      generateRaw: async () => {
        calls++;
        return makeValidPayload("warmup");
      },
    });
    assert.equal(calls, 6);
    assert.equal(regenerated?.quiz.status, "created");
    assert.equal(regenerated?.quiz.errorStage, null);
  });

  it("повтор после ошибки saving не вызывает генератор и досохраняет вопросы из raw_response", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);
    let calls = 0;

    await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => {
        calls++;
        return makeValidPayload(format);
      },
      saveQuestions: () => {
        throw new Error("диск переполнен");
      },
    });

    const row = db
      .prepare("SELECT id FROM quizzes WHERE topic_id = ? AND format = 'warmup'")
      .get(topicId) as { id: number };
    assert.equal(getQuizRowById(db, row.id)?.error_stage, "saving");

    const callsBeforeRetry = calls;
    const retried = await retryQuiz(db, row.id, {
      generateRaw: async () => {
        calls++;
        return makeValidPayload("warmup");
      },
    });
    assert.equal(calls, callsBeforeRetry);
    assert.equal(retried?.quiz.status, "created");
    assert.equal(getQuizDetail(db, row.id)?.questions.length, 5);
  });

  it("в Demo-режиме берёт ответы из файла темы и не требует ключа Gemini", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "quiz-demo-gen-"));
    try {
      const db = openDatabase(":memory:");
      const topicId = seedTopicWithMaterials(db, { isDemo: true });
      writeFileSync(
        path.join(dir, "mars.json"),
        JSON.stringify({
          topic: { url: "https://ru.wikipedia.org/wiki/Марс" },
          quizzes: {
            warmup: JSON.parse(makeValidPayload("warmup")),
          },
        }),
      );

      const outcome = await generateAllQuizzesForTopic(db, topicId, {
        demoDir: dir,
        aiAvailable: false,
      });
      const warmup = outcome.quizzes.find((q) => q.format === "warmup")!;
      assert.equal(warmup.status, "created");
      assert.equal(warmup.questionCount, 5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("API маршруты генерации опросников", () => {
  it("генерирует опросники, отдаёт детали с источником и обрабатывает retry", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);

    await withTestServer(
      db,
      { generateRaw: async ({ format }) => makeValidPayload(format) },
      async (baseUrl) => {
        const genRes = await fetch(`${baseUrl}/api/topics/${topicId}/quizzes/generate`, {
          method: "POST",
        });
        assert.equal(genRes.status, 200);
        const genBody = await genRes.json();
        assert.equal(genBody.quizzes.length, 5);

        const photoQuiz = genBody.quizzes.find((q: { format: string }) => q.format === "photo");
        const detailRes = await fetch(`${baseUrl}/api/quizzes/${photoQuiz.id}`);
        assert.equal(detailRes.status, 200);
        const detail = (await detailRes.json()).quiz;
        assert.equal(detail.questions.length, 5);
        assert.equal(detail.questions[0].material.license, "Public domain");

        const retryRes = await fetch(`${baseUrl}/api/quizzes/${photoQuiz.id}/retry`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ regenerate: true }),
        });
        assert.equal(retryRes.status, 200);
        assert.equal((await retryRes.json()).quiz.status, "created");
      },
    );
  });
});

describe("демо-файлы из репозитория в конвейере генерации", () => {
  it("все демо-файлы создают 5 валидных опросников в Demo-режиме", async () => {
    const db = openDatabase(":memory:");
    const files = readDemoFiles(DEMO_DIR);
    saveDemoTopics(db, files);

    const topics = db.prepare("SELECT id, title FROM topics ORDER BY id").all() as { id: number; title: string }[];
    assert.ok(topics.length > 0);

    for (const topic of topics) {
      const outcome = await generateAllQuizzesForTopic(db, topic.id, {
        demoDir: DEMO_DIR,
        aiAvailable: false,
      });
      assert.equal(outcome.quizzes.length, 5, topic.title);
      for (const quiz of outcome.quizzes) {
        assert.equal(quiz.status, "created", `${topic.title} / ${quiz.format}: ${quiz.errorMessage}`);
        assert.ok(quiz.questionCount >= 5, `${topic.title} / ${quiz.format}: мало вопросов`);
      }
    }
  });
});