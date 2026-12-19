import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEMO_DIR } from "../src/config.ts";
import { openDatabase } from "../src/db/database.ts";
import { readDemoFiles, saveDemoTopics } from "../src/db/demo.ts";
import type { DemoTopic } from "../src/db/demo.ts";
import { addSession, count } from "./helpers.ts";

function sampleTopic(): DemoTopic {
  return {
    topic: {
      title: "Пример",
      url: "https://example.com/sample",
      views: 10,
      rank: 2,
      avg7d: 5,
      statsDate: "2026-01-01",
      statsUrl: "https://example.com/stats",
    },
    materials: [
      { kind: "text", content: "Первый фрагмент", sourceUrl: "https://example.com/sample" },
      { kind: "image", subjectTitle: "Статья", sourceUrl: "https://example.com/file", imageUrl: "https://example.com/a.png", license: "CC0" },
      { kind: "text", content: "Второй фрагмент", sourceUrl: "https://example.com/sample" },
    ],
  };
}

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "quiz-demo-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("загрузка демо-данных", () => {
  it("добавляет тему с пометкой демо и нумерует фрагменты и картинки отдельно", () => {
    const db = openDatabase(":memory:");
    assert.equal(saveDemoTopics(db, [sampleTopic()]), 1);

    const topic = db.prepare("SELECT title, is_demo FROM topics").get();
    assert.deepEqual({ ...topic }, { title: "Пример", is_demo: 1 });
    const positions = db.prepare("SELECT kind, position FROM materials ORDER BY id").all().map((m) => `${m.kind}${m.position}`);
    assert.deepEqual(positions, ["text1", "image1", "text2"]);
  });

  it("повторная загрузка не дублирует данные и не затирает правки", () => {
    const db = openDatabase(":memory:");
    saveDemoTopics(db, [sampleTopic()]);
    db.prepare("UPDATE materials SET content = 'Исправлено редактором' WHERE kind = 'text' AND position = 1").run();

    assert.equal(saveDemoTopics(db, [sampleTopic()]), 0);
    assert.equal(count(db, "topics"), 1);
    assert.equal(count(db, "materials"), 3);
    const row = db.prepare("SELECT content FROM materials WHERE kind = 'text' AND position = 1").get();
    assert.equal(row?.content, "Исправлено редактором");
  });

  it("ошибка в материале откатывает всю тему и называет её", () => {
    const db = openDatabase(":memory:");
    const broken = sampleTopic();
    broken.materials.push({ kind: "image", subjectTitle: "Без лицензии", sourceUrl: "u", imageUrl: "i" });

    assert.throws(() => saveDemoTopics(db, [broken]), /Демо-тема «Пример».*CHECK/);
    assert.equal(count(db, "topics"), 0);
    assert.equal(count(db, "materials"), 0);
  });

  it("ошибка в файле называет файл", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "ok.json"), JSON.stringify(sampleTopic()));
    writeFileSync(path.join(dir, "broken.json"), "{ это не JSON");
    assert.throws(() => readDemoFiles(dir), /Демо-файл broken\.json/);
  });

  it("файл без обязательных полей отклоняется", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "empty.json"), "{}");
    assert.throws(() => readDemoFiles(dir), /Демо-файл empty\.json: ожидаются поля topic и materials/);
  });

  it("файл с BOM читается", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "bom.json"), "\uFEFF" + JSON.stringify(sampleTopic()));
    assert.equal(readDemoFiles(dir).length, 1);
  });

  it("демо-файлы из репозитория загружаются в базу", () => {
    const db = openDatabase(":memory:");
    const files = readDemoFiles(DEMO_DIR);
    assert.ok(files.length > 0, "в server/demo нет ни одного файла");
    assert.equal(saveDemoTopics(db, files), files.length);
  });
});

describe("сохранение после перезапуска сервера", () => {
  it("данные остаются в файле, повторный запуск ничего не дублирует", () => {
    const file = path.join(tempDir(), "data", "app.db"); // папки data ещё нет: база должна создать её сама

    const first = openDatabase(file);
    saveDemoTopics(first, [sampleTopic()]);
    addSession(first, "browser-1", 2.4);
    first.close();

    const second = openDatabase(file);
    assert.equal(saveDemoTopics(second, [sampleTopic()]), 0);
    assert.equal(count(second, "topics"), 1);
    assert.equal(count(second, "materials"), 3);
    const session = second.prepare("SELECT rating FROM sessions WHERE id = 'browser-1'").get();
    assert.equal(session?.rating, 2.4);
    second.close();
  });
});
