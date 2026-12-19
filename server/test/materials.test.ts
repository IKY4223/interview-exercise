import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import {
  listMaterialsByTopic,
  MaterialsLockedError,
  replaceImageMaterials,
  replaceTextMaterials,
} from "../src/materials/repository.ts";
import {
  fetchImageMaterials,
  fetchTextMaterials,
  hasValidAttribution,
  isCandidateImageFile,
  isPublicDomainLicense,
  MaterialFetchError,
  splitIntoFragments,
  stripHtml,
} from "../src/materials/wiki.ts";
import { addImage, addQuestion, addQuiz, addText, addTopic } from "./helpers.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeFakeFetch(handler: (url: string) => Response | Promise<Response>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url);
  }) as typeof fetch;
}

async function withTestServer(
  db: DatabaseSync,
  fetchImpl: typeof fetch,
  run: (baseUrl: string) => Promise<void>,
) {
  const app = createApp(db, { fetchImpl });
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

describe("чистые функции материалов", () => {
  it("очищает HTML и декодирует сущности", () => {
    assert.equal(stripHtml('<a href="x">Иван&nbsp;Петров</a> &amp; <b>К°</b>'), "Иван Петров & К°");
    assert.equal(stripHtml("<script>alert(1)</script>Автор &#39;А&#39;"), "Автор 'А'");
  });

  it("делит текст на фрагменты, отбрасывает заголовки и стоп-разделы", () => {
    const extract = [
      "Марс — четвёртая по удалённости от Солнца планета Солнечной системы, названная в честь бога войны.",
      "Физические характеристики",
      "Коротко.",
      "Диаметр Марса примерно вдвое меньше земного, а один оборот вокруг Солнца занимает почти два земных года.",
      "См. также",
      "Астрономия — наука о Вселенной, которая изучает расположение и строение небесных тел.",
    ].join("\n\n");

    const fragments = splitIntoFragments(extract);
    assert.equal(fragments.length, 2);
    assert.match(fragments[0], /^Марс — четвёртая/);
    assert.match(fragments[1], /^Диаметр Марса/);
  });

  it("режет слишком длинный абзац по границам предложений и учитывает лимит", () => {
    const s1 = "Первое длинное предложение с фактами о планете и её спутниках, которое нужно сохранить целиком.";
    const s2 = "Второе длинное предложение с датами открытия и первыми наблюдениями через телескоп.";
    const s3 = "Третье длинное предложение об атмосфере, состоящей преимущественно из углекислого газа.";

    const parts = splitIntoFragments(`${s1} ${s2} ${s3}`, { maxLength: 130, minLength: 20, maxFragments: 2 });
    assert.equal(parts.length, 2);
    assert.equal(parts[0], s1);
    assert.equal(parts[1], s2);
  });

  it("проверяет лицензии и правило атрибуции для картинок", () => {
    assert.equal(isPublicDomainLicense("Public domain"), true);
    assert.equal(isPublicDomainLicense("PD-old-100"), true);
    assert.equal(isPublicDomainLicense("CC0"), true);
    assert.equal(isPublicDomainLicense("CC BY-SA 4.0"), false);

    // Public domain / CC0: автор и ссылка на лицензию необязательны.
    assert.equal(
      hasValidAttribution({
        sourceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
        imageUrl: "https://upload.wikimedia.org/a.jpg",
        subjectTitle: "Марс",
        license: "Public domain",
      }),
      "ok",
    );

    // CC BY-SA без автора — нельзя.
    assert.equal(
      hasValidAttribution({
        sourceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
        imageUrl: "https://upload.wikimedia.org/a.jpg",
        subjectTitle: "Марс",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
      }),
      "missing_attribution",
    );

    // CC BY-SA без ссылки на лицензию — нельзя.
    assert.equal(
      hasValidAttribution({
        sourceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
        imageUrl: "https://upload.wikimedia.org/a.jpg",
        subjectTitle: "Марс",
        license: "CC BY-SA 4.0",
        author: "Иван Иванов",
      }),
      "missing_attribution",
    );

    // CC BY-SA с полным происхождением — можно.
    assert.equal(
      hasValidAttribution({
        sourceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
        imageUrl: "https://upload.wikimedia.org/a.jpg",
        subjectTitle: "Марс",
        license: "CC BY-SA 4.0",
        author: "Иван Иванов",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
      }),
      "ok",
    );

    // Без лицензии — нельзя.
    assert.equal(
      hasValidAttribution({
        sourceUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
        imageUrl: "https://upload.wikimedia.org/a.jpg",
        subjectTitle: "Марс",
        license: "",
      }),
      "missing_license",
    );
  });

  it("отбирает только растровые файлы и пропускает логотипы/SVG", () => {
    assert.equal(isCandidateImageFile("Файл:Mars_surface.jpg"), true);
    assert.equal(isCandidateImageFile("File:Photo.png"), true);
    assert.equal(isCandidateImageFile("Файл:Icon.svg"), false);
    assert.equal(isCandidateImageFile("File:Commons-logo.png"), false);
    assert.equal(isCandidateImageFile("Файл:Video.ogv"), false);
  });
});

describe("загрузка текста и картинок из MediaWiki API", () => {
  it("загружает и режет текст статьи", async () => {
    const fakeFetch = makeFakeFetch(() =>
      jsonResponse({
        query: {
          pages: [
            {
              title: "Марс",
              canonicalurl: "https://ru.wikipedia.org/wiki/Марс",
              extract:
                "Марс — четвёртая по удалённости от Солнца планета, названная в честь древнеримского бога войны.\n\n" +
                "На планете расположена высочайшая в Солнечной системе гора Олимп, достигающая 21 километра.",
            },
          ],
        },
      }),
    );

    const texts = await fetchTextMaterials("Марс", "https://example.com/fallback", { fetchImpl: fakeFetch });
    assert.equal(texts.length, 2);
    assert.equal(texts[0].sourceUrl, "https://ru.wikipedia.org/wiki/Марс");
  });

  it("при ошибке API текста бросает MaterialFetchError с этапом text_loading", async () => {
    const fakeFetch = makeFakeFetch(() => new Response("Boom", { status: 503 }));
    await assert.rejects(
      () => fetchTextMaterials("Марс", "https://ru.wikipedia.org/wiki/Марс", { fetchImpl: fakeFetch }),
      (e: unknown) => e instanceof MaterialFetchError && e.stage === "text_loading",
    );
  });

  it("берёт картинки только с Commons, ставит pageimage первой и считает отсеянные", async () => {
    const fakeFetch = makeFakeFetch((url) => {
      if (url.includes("ru.wikipedia.org")) {
        return jsonResponse({
          query: {
            pages: [
              {
                title: "Марс",
                pageimage: "Lead.jpg",
                images: [
                  { title: "Файл:Icon.svg" },
                  { title: "Файл:Lead.jpg" },
                  { title: "Файл:Local_only.jpg" },
                  { title: "Файл:Tiny.png" },
                  { title: "Файл:No_author_cc.jpg" },
                  { title: "Файл:Pd_photo.jpg" },
                ],
              },
            ],
          },
        });
      }
      if (url.includes("commons.wikimedia.org")) {
        return jsonResponse({
          query: {
            pages: [
              {
                title: "File:Lead.jpg",
                imageinfo: [
                  {
                    mime: "image/jpeg",
                    width: 1200,
                    height: 800,
                    thumburl: "https://upload.wikimedia.org/lead-800.jpg",
                    url: "https://upload.wikimedia.org/lead.jpg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Lead.jpg",
                    extmetadata: {
                      LicenseShortName: { value: "CC BY-SA 4.0" },
                      LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
                      Artist: { value: '<a href="https://commons.wikimedia.org">NASA / JPL</a>' },
                      ImageDescription: { value: "<b>Поверхность</b> Марса" },
                    },
                  },
                ],
              },
              { title: "File:Local_only.jpg", missing: true },
              {
                title: "File:Tiny.png",
                imageinfo: [
                  {
                    mime: "image/png",
                    width: 100,
                    height: 100,
                    url: "https://upload.wikimedia.org/tiny.png",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Tiny.png",
                    extmetadata: { LicenseShortName: { value: "CC0" } },
                  },
                ],
              },
              {
                title: "File:No_author_cc.jpg",
                imageinfo: [
                  {
                    mime: "image/jpeg",
                    width: 1000,
                    height: 700,
                    url: "https://upload.wikimedia.org/noauthor.jpg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:No_author_cc.jpg",
                    extmetadata: {
                      LicenseShortName: { value: "CC BY 4.0" },
                      LicenseUrl: { value: "https://creativecommons.org/licenses/by/4.0/" },
                    },
                  },
                ],
              },
              {
                title: "File:Pd_photo.jpg",
                imageinfo: [
                  {
                    mime: "image/jpeg",
                    width: 800,
                    height: 600,
                    url: "https://upload.wikimedia.org/pd.jpg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Pd_photo.jpg",
                    extmetadata: { LicenseShortName: { value: "Public domain" } },
                  },
                ],
              },
            ],
          },
        });
      }
      throw new Error(`Неожиданный URL: ${url}`);
    });

    const result = await fetchImageMaterials("Марс", { fetchImpl: fakeFetch });
    assert.equal(result.images.length, 2);
    assert.equal(result.images[0].imageUrl, "https://upload.wikimedia.org/lead-800.jpg");
    assert.equal(result.images[0].author, "NASA / JPL");
    assert.equal(result.images[0].content, "Поверхность Марса");
    assert.equal(result.images[1].license, "Public domain");
    assert.equal(result.images[1].author, null);

    assert.deepEqual(result.skipped, {
      notPhotoOrIcon: 1,
      notOnCommons: 1,
      tooSmall: 1,
      missingLicense: 0,
      missingAttribution: 1,
    });
  });
});

describe("репозиторий материалов", () => {
  it("обновляет тексты независимо от картинок", () => {
    const db = openDatabase(":memory:");
    const topicId = addTopic(db);
    addText(db, topicId, 1);
    addImage(db, topicId, 1);

    const saved = replaceTextMaterials(db, topicId, [
      { kind: "text", content: "Новый фрагмент текста", sourceUrl: "https://ru.wikipedia.org/wiki/T" },
    ]);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].position, 1);
    assert.equal(listMaterialsByTopic(db, topicId).images.length, 1);
  });

  it("блокирует перезапись материалов, на которые ссылаются вопросы", () => {
    const db = openDatabase(":memory:");
    const topicId = addTopic(db);
    const textId = addText(db, topicId, 1);
    const quizId = addQuiz(db, topicId);
    addQuestion(db, quizId, textId);

    assert.throws(
      () =>
        replaceTextMaterials(db, topicId, [
          { kind: "text", content: "Попытка затереть", sourceUrl: "https://ru.wikipedia.org/wiki/T" },
        ]),
      (e: unknown) => e instanceof MaterialsLockedError && e.stage === "text_loading",
    );

    // Картинки пока не используются вопросами — их можно обновить.
    const imgs = replaceImageMaterials(db, topicId, [
      {
        kind: "image",
        content: null,
        subjectTitle: "Тема",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:X.jpg",
        imageUrl: "https://upload.wikimedia.org/x.jpg",
        author: null,
        license: "CC0",
        licenseUrl: null,
      },
    ]);
    assert.equal(imgs.length, 1);
  });
});

describe("API маршруты материалов", () => {
  it("загружает текст и картинки отдельно и отдаёт их через GET", async () => {
    const db = openDatabase(":memory:");
    const topicId = addTopic(db, "https://ru.wikipedia.org/wiki/Марс");
    const fakeFetch = makeFakeFetch((url) => {
      if (url.includes("prop=extracts")) {
        return jsonResponse({
          query: {
            pages: [
              {
                title: "Марс",
                canonicalurl: "https://ru.wikipedia.org/wiki/Марс",
                extract: "Марс — четвёртая планета от Солнца, одна из самых изученных планет земной группы.",
              },
            ],
          },
        });
      }
      if (url.includes("prop=pageimages")) {
        return jsonResponse({
          query: { pages: [{ title: "Марс", pageimage: "Mars.jpg", images: [] }] },
        });
      }
      return jsonResponse({
        query: {
          pages: [
            {
              title: "File:Mars.jpg",
              imageinfo: [
                {
                  mime: "image/jpeg",
                  width: 900,
                  height: 900,
                  url: "https://upload.wikimedia.org/mars.jpg",
                  descriptionurl: "https://commons.wikimedia.org/wiki/File:Mars.jpg",
                  extmetadata: { LicenseShortName: { value: "Public domain" } },
                },
              ],
            },
          ],
        },
      });
    });

    await withTestServer(db, fakeFetch, async (baseUrl) => {
      const textRes = await fetch(`${baseUrl}/api/topics/${topicId}/materials/text`, { method: "POST" });
      assert.equal(textRes.status, 200);
      assert.equal((await textRes.json()).texts.length, 1);

      const imgRes = await fetch(`${baseUrl}/api/topics/${topicId}/materials/images`, { method: "POST" });
      assert.equal(imgRes.status, 200);
      assert.equal((await imgRes.json()).images.length, 1);

      const getRes = await fetch(`${baseUrl}/api/topics/${topicId}/materials`);
      assert.equal(getRes.status, 200);
      const body = await getRes.json();
      assert.equal(body.texts.length, 1);
      assert.equal(body.images.length, 1);
    });
  });

  it("возвращает 400, 404, 409 (для демо) и 502 с этапом при сбое загрузки", async () => {
    const db = openDatabase(":memory:");
    const liveId = addTopic(db, "https://ru.wikipedia.org/wiki/Live");
    const demoId = Number(
      db
        .prepare(
          `INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url, is_demo)
           VALUES ('Демо', 'https://example.com/d', 1, 1, 1, '2026-01-01', 'https://example.com/s', 1)`,
        )
        .run().lastInsertRowid,
    );
    const failingFetch = makeFakeFetch(() => new Response("Fail", { status: 500 }));

    await withTestServer(db, failingFetch, async (baseUrl) => {
      assert.equal((await fetch(`${baseUrl}/api/topics/abc/materials`)).status, 400);
      assert.equal((await fetch(`${baseUrl}/api/topics/999/materials`)).status, 404);
      assert.equal((await fetch(`${baseUrl}/api/topics/${demoId}/materials/text`, { method: "POST" })).status, 409);

      const imgFail = await fetch(`${baseUrl}/api/topics/${liveId}/materials/images`, { method: "POST" });
      assert.equal(imgFail.status, 502);
      assert.equal((await imgFail.json()).stage, "image_loading");
    });
  });
});