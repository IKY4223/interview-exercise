import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// Увеличивать при каждом изменении schema.sql. Переходов со старых версий нет: старую базу удаляют,
// и она создаётся заново. Если появятся пользователи с важными данными, здесь нужны миграции.
const SCHEMA_VERSION = 1;

const SCHEMA_SQL = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

// Открывает базу, а при первом запуске создаёт в ней все таблицы.
export function openDatabase(filePath: string): DatabaseSync {
  if (filePath !== ":memory:") {
    mkdirSync(path.dirname(filePath), { recursive: true });
  }
  const db = new DatabaseSync(filePath, { enableForeignKeyConstraints: true });
  try {
    prepareSchema(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

function prepareSchema(db: DatabaseSync) {
  const version = readSchemaVersion(db);
  if (version === SCHEMA_VERSION) return;
  if (version !== 0) {
    throw new Error(
      `База создана другой версией программы (версия схемы ${version}, нужна ${SCHEMA_VERSION}). ` +
        "Удалите файл базы: он создастся заново, демо-данные вернутся.",
    );
  }
  // Таблицы и версия создаются одной транзакцией: либо всё, либо ничего.
  inTransaction(db, () => {
    db.exec(SCHEMA_SQL);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}

function readSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version;
}

// Выполняет work внутри транзакции: при ошибке все изменения откатываются.
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
