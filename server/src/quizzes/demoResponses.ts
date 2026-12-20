import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { QuizFormat } from "./formats.ts";

// Ищет в server/demo/*.json сохранённый сырой ответ для темы и формата опросника.
export function loadDemoQuizRawResponse(
  demoDir: string,
  topicUrl: string,
  format: QuizFormat,
): string | null {
  if (!existsSync(demoDir)) return null;

  const files = readdirSync(demoDir).filter((name) => name.endsWith(".json")).sort();
  for (const name of files) {
    try {
      const text = readFileSync(path.join(demoDir, name), "utf8").replace(/^\uFEFF/, "");
      const data = JSON.parse(text) as {
        topic?: { url?: unknown };
        quizzes?: Record<string, unknown>;
      };
      if (data?.topic?.url !== topicUrl) continue;
      const raw = data.quizzes?.[format];
      if (raw === undefined || raw === null) return null;
      return typeof raw === "string" ? raw : JSON.stringify(raw);
    } catch {
      // Битые файлы отлавливаются на старте в readDemoFiles.
    }
  }
  return null;
}