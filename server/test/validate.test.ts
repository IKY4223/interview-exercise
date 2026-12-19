import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractJsonText,
  extractNumbers,
  hasMatchingNumberInQuote,
  maskAnswerInQuote,
  quoteExistsInFragment,
  validateQuizResponse,
} from "../src/quizzes/validate.ts";
import type { ValidationMaterial } from "../src/quizzes/validate.ts";

const TEXT_MATERIALS: ValidationMaterial[] = [
  {
    id: 10,
    kind: "text",
    position: 1,
    content: "Марс — четвёртая по удалённости от Солнца планета. На Марсе находится вулкан Олимп высотой 21,2 километра.",
    subjectTitle: null,
  },
  {
    id: 11,
    kind: "text",
    position: 2,
    content: "Первый успешный пролёт мимо Марса совершил аппарат «Маринер-4» в 1965 году. Он передал 22 снимка поверхности.",
    subjectTitle: null,
  },
];

const IMAGE_MATERIALS: ValidationMaterial[] = [
  {
    id: 20,
    kind: "image",
    position: 1,
    content: "Вид планеты из космоса",
    subjectTitle: "Марс",
  },
];

describe("вспомогательные функции проверки вопросов", () => {
  it("снимает markdown-обёртку json вокруг ответа модели", () => {
    const fenced = '```json\n{"questions": []}\n```';
    assert.equal(extractJsonText(fenced), '{"questions": []}');
    assert.equal(extractJsonText('{"questions": []}'), '{"questions": []}');
  });

  it("сверяет цитату с учётом пробелов, кавычек и тире", () => {
    assert.equal(
      quoteExistsInFragment(
        'аппарат "Маринер-4" в 1965 году',
        TEXT_MATERIALS[1].content!,
      ),
      true,
    );
    assert.equal(
      quoteExistsInFragment("аппарат «Вояджер-1» в 1977 году", TEXT_MATERIALS[1].content!),
      false,
    );
    assert.equal(quoteExistsInFragment("1965", TEXT_MATERIALS[1].content!), false);
  });

  it("нормализует русские числа и проверяет совпадение в цитате", () => {
    assert.deepEqual(extractNumbers("Высота 1 200 м и 3,5 км"), ["1200", "3.5"]);
    assert.equal(hasMatchingNumberInQuote("21.2 км", "высотой 21,2 километра"), true);
    assert.equal(hasMatchingNumberInQuote("1 965 год", "в 1965 году"), true);
    assert.equal(hasMatchingNumberInQuote("1969 год", "в 1965 году"), false);
    assert.equal(hasMatchingNumberInQuote("очень высокий", "высотой 21,2 километра"), false);
  });

  it("вырезает все вхождения ответа и экранирует спецсимволы", () => {
    assert.equal(
      maskAnswerInQuote("Марс — планета. На Марсе есть горы.", "Марс"),
      "______ — планета. На ______е есть горы.",
    );
    assert.equal(maskAnswerInQuote("Язык C++ появился в 1983 году.", "C++"), "Язык ______ появился в 1983 году.");
    assert.equal(maskAnswerInQuote("Марс — четвёртая планета.", "Венера"), null);
  });
});

describe("проверка ответа модели по всем 5 форматам", () => {
  it("отклоняет невалидный JSON и неверную верхнеуровневую форму", () => {
    const badJson = validateQuizResponse("warmup", "не json", TEXT_MATERIALS, 1);
    assert.equal(badJson.ok, false);
    assert.match(badJson.rawError ?? "", /JSON/);

    const badShape = validateQuizResponse("warmup", '{"items":[]}', TEXT_MATERIALS, 1);
    assert.equal(badShape.ok, false);
    assert.match(badShape.rawError ?? "", /questions/);
  });

  it("принимает корректный вопрос warmup, задаёт механику и ставит reviewed = false", () => {
    const raw = JSON.stringify({
      questions: [
        {
          text: "Какая по счёту от Солнца планета Марс?",
          options: ["Вторая", "Третья", "Четвёртая", "Пятая"],
          correctIndex: 2,
          difficulty: 1,
          explanation: "Марс находится сразу после Земли.",
          materialPosition: 1,
          sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
          reviewed: true, // модель пытается подменить статус — должно игнорироваться
          mechanic: "photo_blur", // модель пытается подменить механику — должно игнорироваться
        },
      ],
    });

    const result = validateQuizResponse("warmup", raw, TEXT_MATERIALS, 1);
    assert.equal(result.ok, true);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.accepted[0].mechanic, "choice");
    assert.equal(result.accepted[0].reviewed, false);
    assert.equal(result.accepted[0].materialId, 10);
    assert.equal(result.byDifficulty[1], 1);
  });

  it("отклоняет несуществующий фрагмент, чужую цитату, дубль вариантов и неверный индекс", () => {
    const raw = JSON.stringify({
      questions: [
        {
          text: "Вопрос 1?",
          options: ["А", "Б", "В", "Г"],
          correctIndex: 0,
          difficulty: 1,
          materialPosition: 99,
          sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
        },
        {
          text: "Вопрос 2?",
          options: ["А", "А", "В", "Г"],
          correctIndex: 4,
          difficulty: 2,
          materialPosition: 2,
          sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
        },
      ],
    });

    const result = validateQuizResponse("warmup", raw, TEXT_MATERIALS, 1);
    assert.equal(result.ok, false);
    assert.equal(result.accepted.length, 0);
    assert.equal(result.rejected.length, 2);
    assert.ok(result.rejected[0].reasons.some((r) => /не найден/i.test(r)));
    assert.ok(result.rejected[1].reasons.some((r) => /повторяются/i.test(r)));
    assert.ok(result.rejected[1].reasons.some((r) => /вне списка/i.test(r)));
    assert.ok(result.rejected[1].reasons.some((r) => /Цитата не найдена/i.test(r)));
  });

  it("проверяет формат true_false и требует ровно Правда / Миф", () => {
    const raw = JSON.stringify({
      questions: [
        {
          text: "Утверждение: Марс — четвёртая планета от Солнца.",
          options: ["Правда", "Миф"],
          correctIndex: 0,
          difficulty: 1,
          materialPosition: 1,
          sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
        },
        {
          text: "Утверждение с неверными кнопками.",
          options: ["Верно", "Неверно"],
          correctIndex: 0,
          difficulty: 1,
          materialPosition: 1,
          sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
        },
      ],
    });

    const result = validateQuizResponse("true_false", raw, TEXT_MATERIALS, 1);
    assert.equal(result.accepted.length, 1);
    assert.deepEqual(result.accepted[0].options, ["Правда", "Миф"]);
    assert.equal(result.rejected.length, 1);
    assert.match(result.rejected[0].reasons[0], /Правда.*Миф/);
  });

  it("в numbers требует, чтобы число из ответа было в цитате", () => {
    const raw = JSON.stringify({
      questions: [
        {
          text: "В каком году «Маринер-4» пролетел мимо Марса?",
          options: ["1961", "1965", "1969", "1972"],
          correctIndex: 1,
          difficulty: 2,
          materialPosition: 2,
          sourceQuote: "Первый успешный пролёт мимо Марса совершил аппарат «Маринер-4» в 1965 году.",
        },
        {
          text: "Сколько снимков передал аппарат?",
          options: ["10", "15", "22", "30"],
          correctIndex: 3, // 30 нет в цитате!
          difficulty: 2,
          materialPosition: 2,
          sourceQuote: "Он передал 22 снимка поверхности.",
        },
      ],
    });

    const result = validateQuizResponse("numbers", raw, TEXT_MATERIALS, 1);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.accepted[0].correctIndex, 1);
    assert.equal(result.rejected.length, 1);
    assert.match(result.rejected[0].reasons[0], /Число/);
  });

  it("в blank сервер сам вырезает правильный ответ из цитаты", () => {
    const raw = JSON.stringify({
      questions: [
        {
          text: "Модель пытается подсказать ответ: Олимп!",
          options: ["Эверест", "Олимп", "Эльбрус", "Монблан"],
          correctIndex: 1,
          difficulty: 2,
          materialPosition: 1,
          sourceQuote: "На Марсе находится вулкан Олимп высотой 21,2 километра.",
        },
        {
          text: "Плохой вопрос без ответа в цитате",
          options: ["Эверест", "Венера", "Эльбрус", "Монблан"],
          correctIndex: 1,
          difficulty: 2,
          materialPosition: 1,
          sourceQuote: "На Марсе находится вулкан Олимп высотой 21,2 километра.",
        },
      ],
    });

    const result = validateQuizResponse("blank", raw, TEXT_MATERIALS, 1);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.accepted[0].text, "Заполните пропуск: «На Марсе находится вулкан ______ высотой 21,2 километра.»");
    assert.doesNotMatch(result.accepted[0].text, /Олимп/);
    assert.equal(result.rejected.length, 1);
    assert.match(result.rejected[0].reasons[0], /вырезать пропуск/);
  });

  it("в photo берёт ответ из subjectTitle картинки и не даёт раскрыть его в тексте", () => {
    const raw = JSON.stringify({
      questions: [
        {
          text: "Какая планета изображена на фото?",
          options: ["Венера", "марс", "Юпитер", "Сатурн"],
          correctIndex: 1,
          difficulty: 1,
          materialPosition: 1,
        },
        {
          text: "Что изображено на фото?",
          options: ["Венера", "Юпитер", "Сатурн", "Меркурий"],
          correctIndex: 0, // не совпадает с subjectTitle "Марс"
          difficulty: 1,
          materialPosition: 1,
        },
        {
          text: "Узнайте Марс на этом снимке", // раскрывает ответ
          options: ["Венера", "Марс", "Юпитер", "Сатурн"],
          correctIndex: 1,
          difficulty: 1,
          materialPosition: 1,
        },
      ],
    });

    const result = validateQuizResponse("photo", raw, IMAGE_MATERIALS, 1);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.accepted[0].mechanic, "photo_blur");
    assert.equal(result.accepted[0].options[1], "Марс"); // канонический регистр из метаданных
    assert.equal(result.accepted[0].sourceQuote, null);
    assert.equal(result.rejected.length, 2);
  });

  it("отсеивает дубликаты вопросов и проверяет минимум minAccepted", () => {
    const raw = JSON.stringify({
      questions: [
        {
          text: "Какая планета четвёртая?",
          options: ["А", "Б", "В", "Г"],
          correctIndex: 0,
          difficulty: 1,
          materialPosition: 1,
          sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
        },
        {
          text: "  какая   планета четвёртая? ",
          options: ["Д", "Е", "Ж", "З"],
          correctIndex: 0,
          difficulty: 1,
          materialPosition: 1,
          sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
        },
      ],
    });

    const result = validateQuizResponse("warmup", raw, TEXT_MATERIALS, 2);
    assert.equal(result.ok, false);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.rejected.length, 1);
    assert.match(result.rejected[0].reasons[0], /Дубликат/);
    assert.equal(result.rawError, "Годных вопросов 1 из 2");
  });
});