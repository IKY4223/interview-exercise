export type QuizFormat = "warmup" | "true_false" | "numbers" | "blank" | "photo";
export type QuizMechanic = "choice" | "photo_blur";

export type FormatRule = {
  format: QuizFormat;
  title: string;
  description: string;
  mechanic: QuizMechanic;
  materialKind: "text" | "image";
  optionsCount: number;
  maxPoints: number;
};

export const QUIZ_FORMATS: readonly QuizFormat[] = [
  "warmup",
  "true_false",
  "numbers",
  "blank",
  "photo",
];

export const FORMAT_RULES: Record<QuizFormat, FormatRule> = {
  warmup: {
    format: "warmup",
    title: "Разминка",
    description: "Общие вопросы по главным фактам статьи.",
    mechanic: "choice",
    materialKind: "text",
    optionsCount: 4,
    maxPoints: 1,
  },
  true_false: {
    format: "true_false",
    title: "Правда или миф",
    description: "Определите, соответствует ли утверждение источнику.",
    mechanic: "choice",
    materialKind: "text",
    optionsCount: 2,
    maxPoints: 1,
  },
  numbers: {
    format: "numbers",
    title: "Цифры и даты",
    description: "Вопросы о числах, годах и величинах из статьи.",
    mechanic: "choice",
    materialKind: "text",
    optionsCount: 4,
    maxPoints: 1,
  },
  blank: {
    format: "blank",
    title: "Заполни пропуск",
    description: "Восстановите слово или фразу, вырезанную сервером из цитаты.",
    mechanic: "choice",
    materialKind: "text",
    optionsCount: 4,
    maxPoints: 1,
  },
  photo: {
    format: "photo",
    title: "Кто на фото",
    description: "Угадайте объект по размытой фотографии с Wikimedia Commons.",
    mechanic: "photo_blur",
    materialKind: "image",
    optionsCount: 4,
    maxPoints: 3,
  },
};

export const TRUE_FALSE_OPTIONS = ["Правда", "Миф"] as const;

// Запас вопросов для адаптации: 9 (по 3 на сложность), минимум для готовности опросника: 5.
export const TARGET_QUESTIONS_PER_QUIZ = 9;
export const MIN_QUESTIONS_PER_QUIZ = 5;
export const QUESTIONS_PER_PLAY = 5;