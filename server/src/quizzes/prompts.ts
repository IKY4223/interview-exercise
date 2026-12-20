import { FORMAT_RULES, TARGET_QUESTIONS_PER_QUIZ } from "./formats.ts";
import type { QuizFormat } from "./formats.ts";

export type PromptMaterial = {
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
};

export function buildQuizPrompt(
  format: QuizFormat,
  topicTitle: string,
  materials: PromptMaterial[],
): string {
  const rule = FORMAT_RULES[format];
  const materialBlock = formatMaterialsForPrompt(format, materials);
  const formatInstructions = getFormatInstructions(format);

  return [
    `Ты составляешь викторину по теме «${topicTitle}» на русском языке.`,
    `Формат: «${rule.title}» (${rule.description}).`,
    `Сгенерируй ровно ${TARGET_QUESTIONS_PER_QUIZ} вопросов: по 3 на каждую сложность (difficulty: 1 — лёгкий, 2 — средний, 3 — сложный).`,
    "Используй ТОЛЬКО факты из материалов ниже. Ничего не выдумывай.",
    "",
    "Правила формата:",
    formatInstructions,
    "",
    "Ответь СТРОГО валидным JSON без пояснений и без markdown:",
    JSON.stringify(
      {
        questions: [
          format === "photo"
            ? {
                text: "Какой объект изображён на фото?",
                options: ["Вариант 1", "Вариант 2", "Вариант 3", "Вариант 4"],
                correctIndex: 0,
                difficulty: 1,
                explanation: "Короткое пояснение",
                materialPosition: 1,
              }
            : {
                text: "Текст вопроса",
                options:
                  format === "true_false"
                    ? ["Правда", "Миф"]
                    : ["Вариант 1", "Вариант 2", "Вариант 3", "Вариант 4"],
                correctIndex: 0,
                difficulty: 1,
                explanation: "Короткое пояснение",
                materialPosition: 1,
                sourceQuote: "Дословная цитата из указанного фрагмента",
              },
        ],
      },
      null,
      2,
    ),
    "",
    "Материалы:",
    materialBlock,
  ].join("\n");
}

function formatMaterialsForPrompt(format: QuizFormat, materials: PromptMaterial[]): string {
  const kind = FORMAT_RULES[format].materialKind;
  const filtered = materials.filter((m) => m.kind === kind);
  if (kind === "image") {
    return filtered
      .map(
        (m) =>
          `Картинка №${m.position}: объект="${m.subjectTitle ?? ""}"${m.content ? ` | подпись="${m.content}"` : ""}`,
      )
      .join("\n");
  }
  return filtered.map((m) => `Фрагмент №${m.position}: ${m.content ?? ""}`).join("\n\n");
}

function getFormatInstructions(format: QuizFormat): string {
  switch (format) {
    case "warmup":
      return [
        "- 4 разных варианта ответа, ровно 1 правильный (correctIndex от 0 до 3).",
        "- sourceQuote — дословная цитата (от 10 символов) из выбранного фрагмента materialPosition.",
      ].join("\n");
    case "true_false":
      return [
        "- options ВСЕГДА ровно [\"Правда\", \"Миф\"] в этом порядке.",
        "- Чередуй правдивые (correctIndex: 0) и мифологические/искажённые (correctIndex: 1) утверждения.",
        "- sourceQuote — дословная цитата из фрагмента, которая подтверждает или опровергает утверждение.",
      ].join("\n");
    case "numbers":
      return [
        "- 4 разных варианта ответа с числами или датами.",
        "- Правильный ответ (options[correctIndex]) ОБЯЗАТЕЛЬНО содержит число, которое дословно присутствует в sourceQuote.",
      ].join("\n");
    case "blank":
      return [
        "- 4 разных варианта ответа.",
        "- Правильный ответ (options[correctIndex]) должен дословно встречаться в sourceQuote — сервер сам вырежет его и заменит на пропуск.",
      ].join("\n");
    case "photo":
      return [
        "- 4 разных варианта ответа, ровно 1 правильный.",
        "- Правильный ответ (options[correctIndex]) должен ТОЧНО совпадать с полем «объект» выбранной картинки materialPosition.",
        "- Не упоминай название объекта в тексте вопроса (text).",
        "- Формулируй text по-разному для разных вопросов, чтобы вопросы не были одинаковыми.",
      ].join("\n");
  }
}