-- Схема базы «Фабрики опросников». Версия схемы лежит в PRAGMA user_version (см. database.ts).
-- STRICT: SQLite проверяет типы значений, а не «приводит» их как попало.
-- Внешние ключи включаются при открытии базы.

CREATE TABLE topics (
  id         INTEGER PRIMARY KEY,
  title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
  url        TEXT NOT NULL UNIQUE CHECK (length(trim(url)) > 0),
  views      INTEGER NOT NULL CHECK (views >= 0),   -- просмотры за день статистики
  rank       INTEGER NOT NULL CHECK (rank >= 1),    -- место в топе
  avg_7d     REAL NOT NULL CHECK (avg_7d >= 0),     -- среднее за 7 дней до этого
  stats_date TEXT NOT NULL CHECK (stats_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  stats_url  TEXT NOT NULL CHECK (length(trim(stats_url)) > 0),  -- откуда взяты числа
  is_demo    INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1))
) STRICT;

-- Материал: фрагмент текста или картинка. position нужен, чтобы вопрос мог сослаться на «фрагмент №3».
CREATE TABLE materials (
  id            INTEGER PRIMARY KEY,
  topic_id      INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('text', 'image')),
  position      INTEGER NOT NULL CHECK (position >= 1),
  content       TEXT,    -- text: сам фрагмент, image: подпись
  subject_title TEXT,    -- image: статья, к которой относится картинка (правильный ответ в «Кто на фото»)
  source_url    TEXT NOT NULL CHECK (length(trim(source_url)) > 0),  -- text: страница статьи, image: страница файла на Commons
  image_url     TEXT,
  author        TEXT,
  license       TEXT,
  license_url   TEXT,
  UNIQUE (topic_id, kind, position),
  -- Правило «для лицензий не public domain обязательны автор и ссылка на лицензию» здесь не проверяется:
  -- названия лицензий бывают разными, поэтому правило живёт в коде загрузки материалов (шаг 4).
  CHECK (
    (kind = 'text' AND content IS NOT NULL AND length(trim(content)) > 0 AND image_url IS NULL)
    OR
    (kind = 'image'
      AND image_url IS NOT NULL AND length(trim(image_url)) > 0
      AND subject_title IS NOT NULL AND length(trim(subject_title)) > 0
      AND license IS NOT NULL AND length(trim(license)) > 0)
  )
) STRICT;

CREATE TABLE quizzes (
  id            INTEGER PRIMARY KEY,
  topic_id      INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  format        TEXT NOT NULL CHECK (format IN ('warmup', 'true_false', 'numbers', 'blank', 'photo')),
  status        TEXT NOT NULL CHECK (status IN ('created', 'editing', 'ready', 'failed')),
  error_stage   TEXT CHECK (error_stage IN ('generation', 'validation', 'saving')),
  error_message TEXT,
  raw_response  TEXT,   -- ответ модели как есть: по нему можно повторить проверку и сохранение
  UNIQUE (topic_id, format),
  -- Ошибка записывается только целиком: этап и сообщение вместе. Во всех остальных статусах оба поля пусты.
  CHECK (
    (status = 'failed' AND error_stage IS NOT NULL AND error_message IS NOT NULL AND length(trim(error_message)) > 0)
    OR
    (status <> 'failed' AND error_stage IS NULL AND error_message IS NULL)
  )
) STRICT;

CREATE TABLE questions (
  id            INTEGER PRIMARY KEY,
  quiz_id       INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  text          TEXT NOT NULL CHECK (length(trim(text)) > 0),
  options       TEXT NOT NULL CHECK (   -- JSON-массив; что внутри строки, проверяет код (Zod, шаг 5)
    json_valid(options) AND json_type(options) = 'array' AND json_array_length(options) BETWEEN 2 AND 4
  ),
  correct_index INTEGER NOT NULL CHECK (correct_index >= 0 AND correct_index < json_array_length(options)),
  difficulty    INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 3),
  explanation   TEXT,
  -- Без ON DELETE (то есть NO ACTION). Не менять на RESTRICT: он сработает раньше каскада, и тему нельзя будет удалить.
  material_id   INTEGER NOT NULL REFERENCES materials(id),  -- на чём основан вопрос
  source_quote  TEXT,                                       -- цитата из фрагмента (для картинок пусто)
  reviewed      INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0, 1))
) STRICT;

-- Вопрос может опираться только на материалы своей темы.
CREATE TRIGGER questions_material_topic_insert
BEFORE INSERT ON questions
WHEN EXISTS (
  SELECT 1 FROM materials m JOIN quizzes z ON z.id = NEW.quiz_id
  WHERE m.id = NEW.material_id AND m.topic_id <> z.topic_id
)
BEGIN
  SELECT RAISE(ABORT, 'Материал относится к другой теме, чем опросник');
END;

CREATE TRIGGER questions_material_topic_update
BEFORE UPDATE OF quiz_id, material_id ON questions
WHEN EXISTS (
  SELECT 1 FROM materials m JOIN quizzes z ON z.id = NEW.quiz_id
  WHERE m.id = NEW.material_id AND m.topic_id <> z.topic_id
)
BEGIN
  SELECT RAISE(ABORT, 'Материал относится к другой теме, чем опросник');
END;

-- Игровая сессия: один браузер. Без авторизации ID создаёт сам браузер.
CREATE TABLE sessions (
  id     TEXT PRIMARY KEY,
  rating REAL NOT NULL CHECK (rating BETWEEN 1 AND 3)
) STRICT;

CREATE TABLE attempts (
  id          INTEGER PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  quiz_id     INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  score       INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  max_score   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,   -- пусто, пока прохождение не закончено
  CHECK (max_score >= score)
) STRICT;

-- Если редактор удалит вопрос, его ответы исчезнут, а итог в attempts останется.
CREATE TABLE answers (
  id           INTEGER PRIMARY KEY,
  attempt_id   INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id  INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  chosen_index INTEGER NOT NULL CHECK (chosen_index >= 0),
  is_correct   INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
  points       INTEGER NOT NULL CHECK (points >= 0 AND (is_correct = 1 OR points = 0)),
  hints_used   INTEGER NOT NULL DEFAULT 0 CHECK (hints_used >= 0),
  UNIQUE (attempt_id, question_id)
) STRICT;

-- История рейтинга не зависит от судьбы вопроса: при удалении ответа answer_id становится пустым.
CREATE TABLE rating_history (
  id            INTEGER PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  answer_id     INTEGER REFERENCES answers(id) ON DELETE SET NULL,
  rating_before REAL NOT NULL CHECK (rating_before BETWEEN 1 AND 3),
  rating_after  REAL NOT NULL CHECK (rating_after BETWEEN 1 AND 3)
) STRICT;

CREATE INDEX idx_questions_quiz ON questions (quiz_id);
CREATE INDEX idx_attempts_session ON attempts (session_id);
CREATE INDEX idx_rating_history_session ON rating_history (session_id);
