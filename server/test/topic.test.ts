import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import {
  buildWikipediaUrl,
  explainPopularity,
  timesWord,
  fetchPopularTopics,
  formatIsoDate,
  isServicePage,
  shiftUtcDays,
  toCompactDate,
  toPathDate,
  TopicFetchError,
} from "../src/topics/pageviews.ts";
import { listTopics, saveFetchedTopics } from "../src/topics/repository.ts";
import { addQuiz, addText, count } from "./helpers.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeFakeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  }) as typeof fetch;
}

async function withTestServer(
  db: DatabaseSync,
  fetchImpl: typeof fetch,
  run: (baseUrl: string) => Promise<void>,
) {
  const app = createApp(db, {
    fetchImpl,
    now: () => new Date("2026-12-19T12:00:00Z"),
    topicsLimit: 2,
  });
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

describe("утилиты тем и популярности", () => {
  it("форматирует и сдвигает даты по UTC", () => {
    const date = new Date("2026-01-01T01:00:00Z");
    assert.equal(formatIsoDate(date), "2026-01-01");
    assert.equal(formatIsoDate(shiftUtcDays(date, -1)), "2025-12-31");
    assert.equal(toCompactDate("2026-01-05"), "20260105");
    assert.equal(toPathDate("2026-01-05"), "2026/01/05");
  });

  it("фильтрует служебные страницы, но оставляет обычные статьи с двоеточием", () => {
    for (const service of [
      "Заглавная_страница",
      "Main_Page",
      "-",
      "Служебная:Поиск",
      "Special:Search",
      "Википедия:О_проекте",
      "Файл:Example.jpg",
      "Категория:Фильмы",
      "Обсуждение_участника:Ivan",
      "   ",
    ]) {
      assert.equal(isServicePage(service), true, `ожидалось отсеивание: ${service}`);
    }

    for (const real of [
      "Звёздные_войны:_Эпизод_IV",
      "Киберпанк_2077",
      "Король_Лев",
    ]) {
      assert.equal(isServicePage(real), false, `статья не должна отсеиваться: ${real}`);
    }
  });

  it("объясняет популярность и корректно обрабатывает avg7d = 0", () => {
    const zero = explainPopularity({ rank: 1, views: 50000, avg7d: 0, statsDate: "2026-12-18" });
    assert.equal(zero.ratio, null);
    assert.match(zero.reason, /просмотров не было/);
    assert.doesNotMatch(zero.reason, /Infinity|NaN/);

    const spike = explainPopularity({ rank: 2, views: 40000, avg7d: 10000, statsDate: "2026-12-18" });
    assert.equal(spike.ratio, 4);
    assert.match(spike.reason, /4,0 раза выше/);

    const bigSpike = explainPopularity({ rank: 4, views: 14000, avg7d: 1000, statsDate: "2026-12-18" });
    assert.equal(bigSpike.ratio, 14);
    assert.match(bigSpike.reason, /14,0 раз выше/);
    assert.doesNotMatch(bigSpike.reason, /раза/);

    const fractional = explainPopularity({ rank: 5, views: 1500, avg7d: 1000, statsDate: "2026-12-18" });
    assert.equal(fractional.ratio, 1.5);
    assert.match(fractional.reason, /1,5 раза выше/);

    assert.equal(timesWord(1), "раз");
    assert.equal(timesWord(2), "раза");
    assert.equal(timesWord(5), "раз");
    assert.equal(timesWord(11), "раз");
    assert.equal(timesWord(21), "раз");
    assert.equal(timesWord(22), "раза");
    assert.equal(timesWord(2.5), "раза");

    const steady = explainPopularity({ rank: 3, views: 9000, avg7d: 10000, statsDate: "2026-12-18" });
    assert.equal(steady.ratio, 0.9);
    assert.match(steady.reason, /стабильно популярная/);
  });
});

describe("загрузка из Wikimedia Pageviews API", () => {
  it("при 404 за вчера откатывается на позавчера, фильтрует служебные и считает avg_7d по 7 дням", async () => {
    const requestedUrls: string[] = [];
    let sentUserAgent = "";

    const fakeFetch = makeFakeFetch((url, init) => {
      requestedUrls.push(url);
      sentUserAgent = new Headers(init?.headers).get("user-agent") ?? "";

      if (url.includes("/top/") && url.endsWith("/2026/12/18")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/top/") && url.endsWith("/2026/12/17")) {
        return jsonResponse({
          items: [
            {
              articles: [
                { article: "Заглавная_страница", views: 900000, rank: 1 },
                { article: "Служебная:Поиск", views: 500000, rank: 2 },
                { article: "Звёздные_войны:_Эпизод_IV", views: 70000, rank: 3 },
                { article: "Новая_статья", views: 14000, rank: 4 },
                { article: "Третья_статья", views: 5000, rank: 5 },
              ],
            },
          ],
        });
      }
      if (url.includes("/per-article/") && url.includes(encodeURIComponent("Звёздные_войны:_Эпизод_IV"))) {
        // Вернулось только 2 дня из 7: сумма 7000, среднее за 7 дней = 1000.
        return jsonResponse({ items: [{ views: 3000 }, { views: 4000 }] });
      }
      if (url.includes("/per-article/") && url.includes(encodeURIComponent("Новая_статья"))) {
        return new Response("Not Found", { status: 404 });
      }
      throw new Error(`Неожиданный URL: ${url}`);
    });

    const result = await fetchPopularTopics({
      now: new Date("2026-12-19T12:00:00Z"),
      limit: 2,
      fetchImpl: fakeFetch,
    });

    assert.ok(sentUserAgent.length > 0, "должен передаваться заголовок User-Agent");
    assert.equal(result.statsDate, "2026-12-17");
    assert.equal(result.topics.length, 2);

    assert.equal(result.topics[0].title, "Звёздные войны: Эпизод IV");
    assert.equal(result.topics[0].rank, 3);
    assert.equal(result.topics[0].avg7d, 1000);
    assert.match(result.topics[0].statsUrl, /\/20261210\/20261217$/);

    assert.equal(result.topics[1].title, "Новая статья");
    assert.equal(result.topics[1].avg7d, 0);
    assert.equal(requestedUrls.some((u) => u.includes("2026/12/18")), true);
  });

  it("бросает TopicFetchError на 429 без отката на старые дни", async () => {
    let calls = 0;
    const fakeFetch = makeFakeFetch(() => {
      calls++;
      return new Response("Too Many Requests", { status: 429 });
    });

    await assert.rejects(
      () => fetchPopularTopics({ now: new Date("2026-12-19T12:00:00Z"), fetchImpl: fakeFetch }),
      (error: unknown) => error instanceof TopicFetchError && /429/.test(error.message),
    );
    assert.equal(calls, 1);
  });

  it("бросает TopicFetchError, если за все 3 дня статистика 404", async () => {
    let calls = 0;
    const fakeFetch = makeFakeFetch(() => {
      calls++;
      return new Response("Not Found", { status: 404 });
    });

    await assert.rejects(
      () => fetchPopularTopics({ now: new Date("2026-12-19T12:00:00Z"), fetchImpl: fakeFetch }),
      (error: unknown) => error instanceof TopicFetchError && /404/.test(error.message),
    );
    assert.equal(calls, 3);
  });

  it("бросает TopicFetchError при неожиданном JSON", async () => {
    const fakeFetch = makeFakeFetch(() => jsonResponse({ wrong: true }));
    await assert.rejects(
      () => fetchPopularTopics({ now: new Date("2026-12-19T12:00:00Z"), fetchImpl: fakeFetch }),
      TopicFetchError,
    );
  });
});

describe("сохранение тем в базе (UPSERT и защита демо)", () => {
  it("обновляет живую тему без потери связанных материалов и опросников", () => {
    const db = openDatabase(":memory:");
    const url = buildWikipediaUrl("Космос");

    const first = saveFetchedTopics(db, [
      { title: "Космос", url, views: 1000, rank: 5, avg7d: 500, statsDate: "2026-12-17", statsUrl: "https://example.com/s1" },
    ]);
    assert.equal(first.saved, 1);
    const topicId = first.topics[0].id;
    addText(db, topicId);
    addQuiz(db, topicId);

    const second = saveFetchedTopics(db, [
      { title: "Космос", url, views: 2500, rank: 2, avg7d: 600, statsDate: "2026-12-18", statsUrl: "https://example.com/s2" },
    ]);
    assert.equal(second.saved, 1);
    assert.equal(count(db, "topics"), 1);
    assert.equal(count(db, "materials"), 1);
    assert.equal(count(db, "quizzes"), 1);
    assert.equal(second.topics[0].id, topicId);
    assert.equal(second.topics[0].views, 2500);
    assert.equal(second.topics[0].statsDate, "2026-12-18");
  });

  it("не перезаписывает демо-тему при совпадении URL и возвращает её настоящий id", () => {
    const db = openDatabase(":memory:");
    const demoUrl = buildWikipediaUrl("Общая_статья");
    const otherUrl = buildWikipediaUrl("Живая_статья");

    const demoInsert = db
      .prepare(
        `INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url, is_demo)
         VALUES ('Общая статья (демо)', ?, 111, 10, 50, '2026-01-01', 'https://example.com/demo', 1)`,
      )
      .run(demoUrl);
    const demoId = Number(demoInsert.lastInsertRowid);

    const result = saveFetchedTopics(db, [
      // Сначала живая тема (чтобы проверить, что lastInsertRowid не подставится в демо-тему).
      { title: "Живая статья", url: otherUrl, views: 9000, rank: 1, avg7d: 1000, statsDate: "2026-12-18", statsUrl: "https://example.com/live" },
      { title: "Общая статья", url: demoUrl, views: 8000, rank: 2, avg7d: 1000, statsDate: "2026-12-18", statsUrl: "https://example.com/live2" },
    ]);

    assert.equal(result.saved, 1);
    assert.equal(result.skippedDemo, 1);

    const returnedDemo = result.topics.find((t) => t.url === demoUrl);
    assert.ok(returnedDemo);
    assert.equal(returnedDemo.id, demoId);
    assert.equal(returnedDemo.isDemo, true);
    assert.equal(returnedDemo.views, 111);
    assert.equal(returnedDemo.statsDate, "2026-01-01");

    const all = listTopics(db);
    assert.equal(all.length, 2);
    assert.equal(all[0].url, otherUrl);
    assert.equal(all[1].url, demoUrl);
  });
});

describe("API маршруты тем", () => {
  it("отдаёт статус, список тем и обновляет их через POST /api/topics/refresh", async () => {
    const db = openDatabase(":memory:");
    const fakeFetch = makeFakeFetch((url) => {
      if (url.includes("/top/")) {
        return jsonResponse({
          items: [{ articles: [{ article: "Марс", views: 14000, rank: 1 }] }],
        });
      }
      return jsonResponse({ items: [{ views: 7000 }] });
    });

    await withTestServer(db, fakeFetch, async (baseUrl) => {
      const statusRes = await fetch(`${baseUrl}/api/status`);
      assert.equal(statusRes.status, 200);
      assert.equal((await statusRes.json()).ok, true);

      const emptyRes = await fetch(`${baseUrl}/api/topics`);
      assert.equal(emptyRes.status, 200);
      assert.deepEqual((await emptyRes.json()).topics, []);

      const refreshRes = await fetch(`${baseUrl}/api/topics/refresh`, { method: "POST" });
      assert.equal(refreshRes.status, 200);
      const body = await refreshRes.json();
      assert.equal(body.saved, 1);
      assert.equal(body.skippedDemo, 0);
      assert.equal(body.topics[0].title, "Марс");
      assert.equal(body.topics[0].avg7d, 1000);
      assert.match(body.topics[0].popularity.reason, /14,0 раз выше/);
    });
  });

  it("при сбое Wikimedia возвращает 502 с этапом topics_loading и не ломает старые темы", async () => {
    const db = openDatabase(":memory:");
    saveFetchedTopics(db, [
      { title: "Сохранённая тема", url: buildWikipediaUrl("Сохранённая_тема"), views: 500, rank: 1, avg7d: 100, statsDate: "2026-12-10", statsUrl: "https://example.com/s" },
    ]);
    const failingFetch = makeFakeFetch(() => new Response("Error", { status: 500 }));

    await withTestServer(db, failingFetch, async (baseUrl) => {
      const refreshRes = await fetch(`${baseUrl}/api/topics/refresh`, { method: "POST" });
      assert.equal(refreshRes.status, 502);
      const body = await refreshRes.json();
      assert.equal(body.stage, "topics_loading");
      assert.match(body.error, /500/);

      const topicsRes = await fetch(`${baseUrl}/api/topics`);
      const list = (await topicsRes.json()).topics;
      assert.equal(list.length, 1);
      assert.equal(list[0].title, "Сохранённая тема");
    });
  });
});