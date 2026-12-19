// Показывает, что лежит в базе, и проверяет её целостность. Запуск: npm run db:info
import { DB_PATH } from "../src/config.ts";
import { openDatabase } from "../src/db/database.ts";

const TABLES = ["topics", "materials", "quizzes", "questions", "sessions", "attempts", "answers", "rating_history"];

const db = openDatabase(DB_PATH);
console.log(`База: ${DB_PATH}`);
for (const table of TABLES) {
  const row = db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number };
  console.log(`  ${table}: ${row.n}`);
}

const brokenLinks = db.prepare("PRAGMA foreign_key_check").all();
const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
console.log(`Нарушенных внешних ключей: ${brokenLinks.length}`);
console.log(`Проверка целостности файла: ${integrity.integrity_check}`);
db.close();
