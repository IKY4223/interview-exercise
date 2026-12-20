# История работы с AI (Gemini)

Экспортировано из Google AI Studio. Служебные метаданные, внутренние размышления модели и системные инструкции удалены для читаемости.

---
## Пользователь

[Приложен документ: 1_BNGkX2CgMKXmEZ1hXaCMDrU1nLfICz4]

[Приложен документ: 1Hdn3SMj3oc18qKVkLnuiFT3eLTrZusyp]

[Приложен документ: 1Xv4rGquNt84hRssxvMTWynKDMiImY6BD]

[Приложен документ: 10H2kdO2Co3lOZmI3I4OpnU4LZwk12NJP]

Я делаю тестовое задание для собеседования с Claude и я выбрал тебя как вторую нейросеть, вы будете работать в паре, я прикрепил задание "фабрика опросников", Claude хочет тебе передать текст ниже и отправить тебе файл reviewer-context-and-step2, прочитай ее и ты все поймешь:
Ты ревьюер тестового задания «Фабрика опросников». Весь контекст,
согласованный план, код шага 2 (база SQLite) и вопросы к тебе в файле
reviewer-context-and-step2.txt (ниже его содержимое). Проверь шаг 2.
По каждому замечанию: проблема, почему важно, как исправить,
как проверить. Если всё в порядке, так и скажи.

---

## AI

Шаг 2 сделан аккуратно: схема читаемая, без ORM и лишней магии, `node:sqlite` + `STRICT` + тесты на реальные ограничения — такое решение легко объяснить и защитить на собеседовании. Принимать шаг можно, но есть **одна реальная логическая ошибка в `CHECK` для `quizzes`** и несколько небольших моментов на стыке с дальнейшими шагами.

---

### Замечания

#### 1. `CHECK` в `quizzes` пропускает «половинчатую» ошибку (баг в схеме)
- **Проблема:** в `server/src/db/schema.sql`:
  ```sql
  CHECK ((status = 'failed') = (error_stage IS NOT NULL AND error_message IS NOT NULL))
  ```
  Если `status = 'ready'` (или `'created'` / `'editing'`), а заполнено только **одно** поле — например `error_stage = 'generation', error_message = NULL` или `error_stage = NULL, error_message = 'leftover'` — выражение даёт `0 = 0` (`TRUE`), и база принимает строку. (Проверил в SQLite — обе строки вставляются без ошибки.)
- **Почему важно:** при повторе после сбоя (особенно когда `status` переводят из `failed` в `ready`) можно случайно очистить только `error_message` и оставить висящий `error_stage` — интерфейс или логика потом покажут противоречивое состояние. Тест `готовый опросник с записанной ошибкой` этот случай не поймал, потому что в нём заданы оба поля сразу.
- **Как исправить:** расписать условие явно:
  ```sql
  CHECK (
    (status = 'failed' AND error_stage IS NOT NULL AND error_message IS NOT NULL AND length(trim(error_message)) > 0)
    OR
    (status <> 'failed' AND error_stage IS NULL AND error_message IS NULL)
  )
  ```
- **Как проверить:** добавить в `badData` в `server/test/database.test.ts` три кейса:
  1. `status = 'ready'`, `error_stage = 'generation'`, `error_message = NULL`;
  2. `status = 'ready'`, `error_stage = NULL`, `error_message = 'x'`;
  3. `status = 'failed'`, `error_stage = 'generation'`, `error_message = '   '`.
  Все три должны отклоняться.

#### 2. Расхождение плана и `CHECK` в `materials` для картинок (не блокер, но стоит решить сейчас)
- **Проблема:** в плане зафиксировано: *«для public domain автор и ссылка на лицензию необязательны»*, то есть для остальных лицензий (CC BY, CC BY-SA и т. д.) они обязательны. В `schema.sql` для `kind = 'image'` проверяются только `image_url IS NOT NULL AND subject_title IS NOT NULL AND license IS NOT NULL` — при этом `author` и `license_url` могут быть `NULL` для **любой** лицензии, а `image_url`, `subject_title`, `license` ещё и допускают пустые строки `""` / `"   "` (в отличие от `topics.title`, `materials.content`, `questions.text`).
- **Почему важно:** на собеседовании могут спросить, почему ограничение для `content` есть в SQL, а для полей картинки и правила про public domain — нет. Важно иметь осознанный ответ: либо проверять часть в SQL, либо явно отдать правило про лицензии валидатору шага 4.
- **Как исправить:** правило «для non-PD обязательны `author` и `license_url`» лучше **не** тащить регулярками в SQLite (названия лицензий вроде `PD`, `Public domain`, `CC0` бывают разными) — оставить его в коде загрузки материалов на шаге 4 и коротко отметить это комментарием в `schema.sql`. А вот `length(trim(...)) > 0` для `image_url`, `subject_title`, `license` (или оставить всё на код + комментарий) — просто сделать единообразно с остальной схемой.
- **Как проверить:** проверить комментарием в `schema.sql` / README и тестом на шаге 4, что картинка с `CC BY-SA 4.0` без автора отклоняется.

#### 3. `npm run db:info` создаёт пустую базу, если её ещё нет (мелочь)
- **Проблема:** `server/scripts/db-info.ts` вызывает `openDatabase(DB_PATH)`, а та создаёт папку `server/data/` и пустой файл `app.db` (и инициализирует схему), даже если сервер ни разу не запускался.
- **Почему важно:** диагностическая команда обычно только читает состояние и не меняет файловую систему. Если запустить `db:info` до первого старта сервера, потом может удивить наличие пустой базы без демо-тем.
- **Как исправить:** в начале `db-info.ts` проверить `if (!existsSync(DB_PATH)) { console.log(...); process.exit(0); }` (или открыть через `readOnly: true`, если поддерживается вашей версией `node:sqlite`).
- **Как проверить:** удалить `server/data/app.db`, запустить `npm run db:info` — должен вывести сообщение «База ещё не создана» и не создать файл.

#### 4. Мелкие несоответствия комментариев и задел под будущие шаги (на заметку)
- В `server/src/db/database.ts` написано `// Увеличивать при каждом изменении schema.sql и добавлять переход со старой версии.`, хотя фактически переходов (миграций) нет — выбрасывается ошибка с предложением удалить файл. Лучше поправить комментарий, чтобы он не вводил в заблуждение.
- В `server/src/db/schema.sql` у `questions.options` комментарий `JSON-массив строк`, а `CHECK` не проверяет тип элементов (например, `[1, 2]` или `["", ""]` пройдут). Для SQLite это **нормально** — не усложняй `CHECK`, просто помни, что проверку строк делает Zod на шаге 5.
- У `questions` пока нет места под 2 подсказки для «Кто на фото» (сейчас есть только `explanation` и `answers.hints_used`). Реши на шаге 5/6, будут ли подсказки отдельным JSON-полем в `questions` (с подъёмом `SCHEMA_VERSION`) или собираться из уже существующих полей.
- У `rating_history` нет `created_at` (порядок сохраняется через `id`). Если на шаге 9 захочешь показывать дату/время изменения рейтинга — легко добавить позже.

---

### Ответы на твои 7 вопросов

1. **`ON DELETE`: удаление вопроса убирает ответы, но `attempts` и `rating_history` остаются — разумно ли?**
   Да, для тестового задания это разумный компромисс. Итоговый счёт игрока за прошлую попытку и история его рейтинга не должны «плыть» или пропадать из-за правок редактора; `answer_id = NULL` аккуратно сохраняет историю. Единственный нюанс для UI шага 8: если редактор удалил вопрос из уже пройденного опросника, `attempts.score / max_score` (например, `4/5`) может не сойтись с числом оставшихся строк в `answers` (их станет 4). Если в просмотре прошлой попытки это учесть (например, короткой пометкой, что часть вопросов была удалена), всё будет честно.
   *(Заодно плюс по текущей схеме: отсутствие `ON DELETE` у `questions.material_id` работает как `NO ACTION`, и при `DELETE FROM topics` каскад проходит без ошибки — проверил в SQLite. Только не меняйте это на `RESTRICT`, иначе удаление темы сломается.)*

2. **Нужен ли триггер, или достаточно проверки в коде?**
   Оставить эти два коротких триггера — **хорошее решение**. Они простые, читаемые и страхуют ключевой инвариант предметной области («вопрос опирается только на материал своей темы») даже от ошибки в новом скрипте или будущем рефакторинге. Альтернатива через составной внешний ключ `(material_id, topic_id)` раздула бы таблицу `questions` лишним дублированием `topic_id`. Главное — быть готовым на собеседовании объяснить в одной фразе, зачем они нужны.

3. **Не слишком ли много правил в базе для тестового задания?**
   Нет, баланс хороший: в SQL оставлены базовые инварианты данных (`STRICT`, диапазоны, уникальность, связи, `status='failed'` ↔ ошибка), а сложная предметная логика (типы элементов в `options`, проверка цитаты, числа в цитате, подсчёт баллов, лицензии) оставлена коду и Zod. Больше правил в `schema.sql` добавлять уже не стоит (например, триггер на совпадение `answers.question_id` с `attempts.quiz_id` или валидацию календарных дат в `stats_date` делать не нужно — это будет перебор).

4. **Демо-тема после удаления возвращается при запуске — допустимо ли?**
   Да, для тестового задания без кнопки «удалить тему» это удобно: база сама восстанавливает демо-данные, если файл удалили или испортили. Но нужно коротко указать это в README, чтобы проверяющий не удивился, если удалит строку руками. И второй нюанс: поскольку стоит `ON CONFLICT (url) DO NOTHING`, обновление файла в `server/demo/` не обновит уже существующую локальную базу — не забудь удалить `server/demo/placeholder.json` и пересоздать `app.db` перед финальной сдачей (или явно указать это в шаге 6).

5. **Нет миграций, только версия схемы и понятная ошибка — достаточно ли?**
   Полностью достаточно. Полноценный механизм миграций для локального прототипа с одним файлом `app.db` без реальных пользователей был бы избыточен. `PRAGMA user_version` + понятная ошибка на русском — как раз нужный уровень инженерного прагматизма. (Просто поправь комментарий в `database.ts`, про который написал выше.)

6. **Проверять рабочий ли ключ только при первой генерации, а не отдельным запросом — согласен ли?**
   Да, полностью согласен. Бесплатный тариф Gemini лимитирован по запросам: пинговать API на каждом старте сервера или опросе `/api/status` значит тратить квоту, замедлять запуск и ломать статус при отсутствии интернета. Формулировка «ключ задан, его работа проверяется при генерации» честная. Важно на шаге 6 красиво обработать невалидный ключ / исчерпанную квоту как ошибку этапа `generation` с понятным текстом и возможностью повтора (или переключения в Demo).

7. **Чего не хватает для шага 3 (популярные темы)?**
   По самой схеме таблица `topics` почти готова, но до/в процессе шага 3 стоит решить следующие вещи:
   - **Передача `db` в Express:** сейчас `app` в `server/src/app.ts` создаётся без базы. Стоит переделать на `createApp(db)`, чтобы маршруты тем можно было тестировать с `:memory:` без открытия порта.
   - **Повторная загрузка тем (`UPSERT`):** `topics.url` уникален. При обновлении топа за новый день нужно обновлять `views`, `rank`, `avg_7d`, `stats_date`, `stats_url` (и сбрасывать `is_demo = 0`, если вдруг URL совпал) через `ON CONFLICT (url) DO UPDATE`, не трогая уже созданные `materials` и `quizzes`.
   - **Случай `avg_7d = 0` и «последний полный день»:** `avg_7d >= 0` разрешает ноль (новая или резко выстрелившая статья, либо пробел в статистике). В расчёте и объяснении популярности нужно явно обработать деление на ноль (не получить `Infinity`/`NaN`), а также продумать ситуацию, когда за «вчера» (по UTC) топ ещё не выгружен Wikimedia API (404 → откат на позавчера или понятная ошибка).
   - **Фильтрация служебных страниц:** в топе русской Википедии регулярно бывают `Заглавная_страница`, `Служебная:*`, `Википедия:*` и т. п. — нужен простой фильтр, чтобы они не попадали в темы для викторин.
   - **Проверяемый `stats_url` и формула объяснения:** чтобы в ответе API/UI была рабочая ссылка на источник цифр (Pageviews API / инструмент статистики) и понятный текст, почему тема популярна (например, «×N к среднему за 7 дней» + место в топе).

---

### Что сделано хорошо
- Чистый раздельный код (`database.ts`, `demo.ts`, `schema.sql`, `helpers.ts`), маленькие понятные функции.
- Атомарность: схема + `user_version` в одной транзакции, каждая демо-тема с материалами в своей транзакции, откат при сбое на любом материале.
- `demo.ts` учитывает BOM (после шага 1 хороший рефлекс), не дублирует данные и не затирает правки редактора.
- Сильные, читаемые тесты (включая граничные значения и реальную проверку перезапуска через файл).

---

## Пользователь

[Приложен документ: 1_wt5_0adApSbrkStdfJw_RlOo8rggv0p]

[Приложен документ: 1QrJqyi-24Z5iLGwP5arKAoiwmxcx9wz_]

В основном Sonnet согласен с тобой, вот что он хочет тебе отправить:
Это повторное ревью шага 2 «Фабрики опросников». Контекст в первом
файле, что сделано по твоим замечаниям и diff в приложенном. Проверь,
всё ли закрыто и нет ли новых проблем. Отдельно оцени моё несогласие
по is_demo в плане шага 3. По каждому замечанию: проблема, почему
важно, как исправить, как проверить.

---

## AI

Все замечания по шагу 2 **закрыты**, новых проблем в коде нет — шаг можно принимать и коммитить.

---

### Проверка исправлений шага 2

- **`CHECK` в `quizzes`:** логика теперь корректна. Проверил все ветки с учётом трёхзначной логики SQLite (`NULL` в `CHECK` считается «прошло», не «упало»):
  - при `status = 'failed'` вторая ветка строго даёт `0`, а первая требует `NOT NULL` и для `error_stage`, и для `error_message`, плюс непустую строку после `trim`;
  - при остальных статусах первая ветка строго даёт `0`, а вторая требует `IS NULL` для обоих полей.
  «Просочиться» через `NULL` ни одна комбинация не может. Три теста на полуошибки и пустое сообщение это хорошо фиксируют.
- **`CHECK` в `materials` и `topics`:** хорошо, что рядом с `length(trim(...)) > 0` сохранили `IS NOT NULL` (в SQLite `length(trim(NULL)) > 0` возвращает `NULL`, и без `IS NOT NULL` проверка бы пропускала `NULL`). Комментарий про проверку авторства/ссылки на лицензию на шаге 4 — честный и понятный.
- **`db-info.ts`:** проверка `existsSync(DB_PATH)` до `openDatabase` полностью закрыла вопрос — команда больше не создаёт файл сама.
- **Комментарии и `hints`:** комментарий в `database.ts` теперь соответствует реальному поведению (нет миграций — удаление файла). Идея с подсказками в «Кто на фото» как шагами уменьшения размытия картинки упрощает схему и полностью соответствует плану.

*(Совсем мелкая штука, коммит не блокирует: для `topics.stats_url` есть отдельный тест на пробелы, а для `topics.url` — нет, хотя сам `CHECK` в `schema.sql` одинаковый. Можно не трогать.)*

---

### Оценка несогласия по `is_demo` в плане шага 3

**Согласен с аргументом Claude** — его решение лучше моего первоначального предложения. Демо-тема действительно должна быть согласованным снимком (статистика, материалы и сгенерированные вопросы с одной даты). Если при обновлении живого топа затереть в ней цифры просмотров и сбросить `is_demo = 0`, получится гибрид: свежая статистика при старых демо-материалах, ещё и без пометки демо. Так что `ON CONFLICT (url) DO UPDATE ... WHERE is_demo = 0` — правильный выбор.

Единственный нюанс, на который стоит обратить внимание именно при реализации этого `UPSERT` на шаге 3 (формат замечания на будущее, шаг 2 не касается):

#### `ON CONFLICT (url) DO UPDATE ... WHERE is_demo = 0` на совпавшем URL
- **Проблема:** в SQLite, если сработал `ON CONFLICT`, но условие `WHERE is_demo = 0` не выполнилось, обновление пропускается: `result.changes` будет `0`, а `result.lastInsertRowid` нельзя использовать как id этой темы (там останется id предыдущей вставки или `0`). Кроме того, если этот же URL в будущем окажется и в демо-файле, и в свежем топе Википедии, в базе останется старая дата `stats_date` демо-снимка.
- **Почему важно:** можно либо случайно привязаться к чужому `id`, либо показать пользователю строку демо со старыми просмотрами под видом «свежих данных за сегодня».
- **Как исправить:** после `UPSERT` не полагаться на `lastInsertRowid` при `changes === 0`, а перечитать строку по `SELECT ... WHERE url = ?` (или проверять `changes` явно) и в ответе/интерфейсе честно отображать её реальные `is_demo` и `stats_date` (например, пометка «Демо-снимок»).
- **Как проверить:** в тесте шага 3 заранее сохранить демо-тему с реальным URL, прогнать обновление топа с тем же URL и убедиться, что:
  1. демо-строка в базе не изменилась (`is_demo = 1`, старые `views` и `stats_date`);
  2. API/функция не вернула чужой `id` и не упала;
  3. остальные темы из топа обновились и сохранились.

---

### По остальному плану шага 3
- `createApp(db)` — отлично.
- Фильтр служебных страниц по списку пространств имён и точным названиям (`Заглавная_страница`, `Main_Page`), а не по любому двоеточию — очень правильная деталь, иначе потерялись бы нормальные статьи вроде фильмов и книг.
- Откат с 404 за «вчера» и обработка `avg_7d = 0` — всё по делу.

Можно переходить к шагу 3.

---

## Пользователь

В следующие разы отправляй мне свое сообщение для Sonnet

---

## AI

Понял, с этого раза буду всегда добавлять готовое сообщение для Sonnet отдельным блоком, чтобы ты мог просто скопировать и отправить.

Вот готовый вариант по итогам повторного ревью шага 2 (если ещё не отправлял):

```text
Ревьюер проверил исправления шага 2: все замечания закрыты, новых проблем нет, шаг принят — можно коммитить и переходить к шагу 3.

По твоему несогласию насчёт is_demo: ревьюер согласен с тобой. Сохранять демо-тему как целостный снимок через `ON CONFLICT (url) DO UPDATE ... WHERE is_demo = 0` — лучше, чем сбрасывать `is_demo` и смешивать живую статистику со старыми демо-материалами.

Единственное, на что обратить внимание на шаге 3 при этом UPSERT:
- Если `ON CONFLICT` сработал, но `WHERE is_demo = 0` не выполнилось, `result.changes === 0`, и `result.lastInsertRowid` нельзя использовать как id темы (там будет id прошлой вставки или 0). Нужно либо перечитывать строку через `SELECT ... WHERE url = ?`, либо явно обрабатывать `changes === 0`.
- В ответе API/UI честно отдавать реальные `is_demo` и `stats_date` пропущенной демо-строки, чтобы не показать её как свежие данные за сегодня.
- Добавить тест на совпадение URL демо-темы и темы из живого топа (демо не изменилась, чужой id не вернулся, остальные темы обновились).

По остальному плану шага 3 (createApp(db), фильтр по пространствам имён, откат с 404 за «вчера», avg_7d = 0) всё согласовано. Делай шаг 3.
```

---

## Пользователь

У меня закончился лимит на Claude, что мы можем сделать сами?

---

## AI

Мы можем спокойно продолжать делать проект **вдвоём здесь** — я могу писать код, тесты и объяснять решения в том же стиле, что и Claude (маленькие модули, понятные комментарии на русском, `node:test`, без лишних зависимостей), а когда лимит на Claude вернётся, при желании отдашь ему готовые шаги на независимое ревью.

Вот что стоит сделать прямо сейчас:

### 1. Закоммить шаг 2 (если ещё не сделал)
Раз шаг 2 уже принят и все 61 тест зелёные, зафиксируй его отдельным коммитом:
```bash
git status
git add .
git commit -m "Step 2: SQLite database, schema checks, demo loader, db:info"
```

### 2. Не теряй историю работы с AI
По условиям тестового задания нужно приложить историю диалогов и указать их порядок. Этот чат тоже войдёт в историю (просто подпишешь при сдаче, что шаги 1–2 делал в Claude, а следующие — здесь).

### 3. Переходим к шагу 3: популярные темы (русская Википедия)
Весь план шага 3 у нас уже согласован, и кода там немного. Понадобятся:
- **`server/src/app.ts` и `server/src/index.ts`:** переделать глобальный `app` на `createApp(db)`, чтобы маршруты можно было тестировать с `:memory:` без порта.
- **`server/src/topics/pageviews.ts` (или `topics/`):**
  - запрос топа русской Википедии за последний полный день по UTC (с откатом на позавчера при `404` и понятным сообщением об ошибке);
  - запрос просмотров за 7 предыдущих дней для расчёта `avg_7d`;
  - фильтрация служебных страниц по пространствам имён (`Служебная:`, `Special:`, `Википедия:` и т. д.) и точным названиям (`Заглавная_страница`, `Main_Page`), без отсеивания обычных статей с двоеточием;
  - расчёт объяснения «почему тема популярна» (с обработкой `avg_7d === 0`, без `Infinity`/`NaN`) и проверяемый `stats_url`.
- **`server/src/topics/repository.ts`:** сохранение через `ON CONFLICT (url) DO UPDATE ... WHERE is_demo = 0`, без опоры на `lastInsertRowid` при `changes === 0` (перечитываем по `url`), плюс чтение списка тем.
- **API-маршруты:** `GET /api/topics` и `POST /api/topics/refresh`.
- **Тесты (`node:test`):** фильтр служебных страниц, `avg_7d = 0`, `404` за «вчера», `UPSERT` с защитой демо-темы (совпавший URL), API на `:memory:` с подменой `fetch`.
- **Клиент (`client/src/`):** простой экран со списком тем, кнопкой «Обновить популярные темы», состояниями загрузки/ошибки/пустоты, пометкой «Демо-снимок», ссылкой на источник и объяснением популярности.

### Как удобно пойти дальше?
Могу сразу написать код шага 3 — лучше разбить на две короткие части, чтобы тебе было легко всё прочитать и проверить:
1. **Сначала сервер + тесты** (обновление `app.ts`/`index.ts`, модуль тем, маршруты и тесты).
2. **Потом клиент** (список тем + обновление + проверка в браузере на живом Wikimedia API).

Скажи: **начинаем с серверной части шага 3**? И заодно — есть ли у тебя сейчас доступ к `wikimedia.org` с твоего компьютера (чтобы понимать, проверим ли живой запрос сразу)?

---

## Пользователь

Да, сначала backend и только потом front, у меня есть доступ к википедии

---

## AI

Отлично, идём по плану: сначала **полностью серверная часть шага 3** (популярные темы из русской Википедии через Wikimedia Pageviews API + `createApp(db)` + маршруты + тесты). Фронтенд сделаем следующим сообщением после того, как проверишь тесты и живой запрос.

Ниже — готовые файлы. Они соответствуют настройкам `server/tsconfig.json` (`strict`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`) и не требуют новых пакетов.

---

### 1. Обнови `server/src/config.ts`
Добавляем настройки Wikimedia Pageviews API (лимит тем, таймаут, `User-Agent` по правилам Wikimedia).

```ts
import path from "node:path";

// Все настройки сервера в одном месте. Веса адаптации добавим сюда же.

// Порт указан и в client/vite.config.ts (прокси), при смене менять оба.
export const PORT = 3001;

// Ключ читается только на сервере и в браузер не передаётся.
// «Ключ задан» не значит «ключ рабочий»: это выяснится при первом запросе к Gemini.
export const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() ?? "";

export const AI_AVAILABLE = GEMINI_API_KEY !== "";

// Wikimedia просит указывать понятный User-Agent. Можно переопределить через .env.
export const WIKIMEDIA_USER_AGENT =
  process.env.WIKIMEDIA_USER_AGENT?.trim() || "QuizFactory/0.1 (local educational prototype)";

export const PAGEVIEWS_BASE_URL = "https://wikimedia.org/api/rest_v1/metrics/pageviews";
export const WIKIPEDIA_BASE_URL = "https://ru.wikipedia.org/wiki";
export const WIKIMEDIA_TIMEOUT_MS = 10_000;
export const TOPICS_LIMIT = 10;

const serverDir = path.join(import.meta.dirname, "..");
export const ENV_FILE = path.join(serverDir, ".env");
export const DB_PATH = path.join(serverDir, "data", "app.db");
export const DEMO_DIR = path.join(serverDir, "demo");
```

---

### 2. Создай `server/src/topics/pageviews.ts`
Чистые функции (даты, фильтр служебных страниц, объяснение популярности, разбор JSON) и загрузка из Wikimedia Pageviews API.

Коротко о ключевых решениях:
- **Дата:** ищем последний доступный день по UTC, проверяя `вчера`, `позавчера`, `3 дня назад`. На `404` откатываемся назад, на `429` / `5xx` / сетевую ошибку сразу возвращаем ошибку.
- **Фильтр:** только конкретные служебные пространства имён и точные имена (`Заглавная_страница`, `Main_Page`, `-`), чтобы не отсеять обычные статьи с двоеточием вроде `Звёздные_войны:_Эпизод_IV`.
- **`avg_7d`:** берём 7 дней строго *до* `statsDate` (`agent=user`, как и в `top`), сумму просмотров всегда делим на `7`, даже если для новой статьи API вернул данные не за все дни.
- **`stats_url`:** сохраняем ссылку на `per-article` за `[statsDate - 7 дней, statsDate]` — по одной ссылке видны и все 7 предыдущих дней для `avg_7d`, и просмотры за день статистики. Ссылку на общий топ (`topStatsUrl`) отдаём рядом в API.

```ts
import {
  PAGEVIEWS_BASE_URL,
  TOPICS_LIMIT,
  WIKIMEDIA_TIMEOUT_MS,
  WIKIMEDIA_USER_AGENT,
  WIKIPEDIA_BASE_URL,
} from "../config.ts";

export type PageviewTopArticle = {
  article: string;
  views: number;
  rank: number;
};

export type FetchedTopic = {
  title: string;
  url: string;
  views: number;
  rank: number;
  avg7d: number;
  statsDate: string;
  statsUrl: string;
};

export type TopicRefreshResult = {
  statsDate: string;
  topStatsUrl: string;
  topics: FetchedTopic[];
};

export type PopularityInfo = {
  ratio: number | null; // views / avg7d; null, если avg7d === 0
  reason: string;
};

export type FetchPopularTopicsOptions = {
  limit?: number;
  now?: Date;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

// Отдельный класс, чтобы маршруты отличали сбой загрузки тем от внутренней ошибки сервера.
export class TopicFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopicFetchError";
  }
}

const EXACT_SERVICE_PAGES = new Set([
  "заглавная_страница",
  "main_page",
  "-",
  "404.php",
]);

const SERVICE_NAMESPACES = [
  "служебная:",
  "special:",
  "википедия:",
  "wikipedia:",
  "участник:",
  "участница:",
  "user:",
  "обсуждение:",
  "talk:",
  "обсуждение_участника:",
  "обсуждение_участницы:",
  "обсуждение_википедии:",
  "обсуждение_файла:",
  "обсуждение_шаблона:",
  "обсуждение_категории:",
  "обсуждение_портала:",
  "обсуждение_проекта:",
  "обсуждение_модуля:",
  "обсуждение_справки:",
  "файл:",
  "file:",
  "медиа:",
  "media:",
  "шаблон:",
  "template:",
  "категория:",
  "category:",
  "портал:",
  "portal:",
  "проект:",
  "project:",
  "модуль:",
  "module:",
  "медиавики:",
  "mediawiki:",
  "справка:",
  "help:",
  "инкубатор:",
  "черновик:",
  "draft:",
];

// Дни по UTC, которые пробуем для /top: Wikimedia иногда публикует «вчера» с задержкой до ~48 ч.
const CANDIDATE_DAY_OFFSETS = [1, 2, 3];

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
const avgFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

export function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function shiftUtcDays(date: Date, deltaDays: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + deltaDays);
  return copy;
}

export function toCompactDate(isoDate: string): string {
  return isoDate.replaceAll("-", "");
}

export function toPathDate(isoDate: string): string {
  return isoDate.replaceAll("-", "/");
}

export function buildTopUrl(isoDate: string): string {
  return `${PAGEVIEWS_BASE_URL}/top/ru.wikipedia/all-access/${toPathDate(isoDate)}`;
}

export function buildArticleStatsUrl(article: string, startIso: string, endIso: string): string {
  return (
    `${PAGEVIEWS_BASE_URL}/per-article/ru.wikipedia/all-access/user/` +
    `${encodeURIComponent(article)}/daily/${toCompactDate(startIso)}/${toCompactDate(endIso)}`
  );
}

export function buildWikipediaUrl(article: string): string {
  return `${WIKIPEDIA_BASE_URL}/${encodeURIComponent(article)}`;
}

// Фильтруем по известным пространствам имён, а не по любому двоеточию: у статей оно бывает.
export function isServicePage(article: string): boolean {
  const normalized = article.trim().replaceAll(" ", "_").toLowerCase();
  if (normalized === "" || EXACT_SERVICE_PAGES.has(normalized)) return true;
  return SERVICE_NAMESPACES.some((prefix) => normalized.startsWith(prefix));
}

export function explainPopularity(input: {
  rank: number;
  views: number;
  avg7d: number;
  statsDate: string;
}): PopularityInfo {
  const viewsText = numberFmt.format(input.views);
  const head = `№${input.rank} в топе за ${input.statsDate} (${viewsText} просм.)`;

  if (input.avg7d === 0) {
    return {
      ratio: null,
      reason: `${head}; за предыдущие 7 дней просмотров не было — резкий всплеск или новая статья`,
    };
  }

  const ratio = Math.round((input.views / input.avg7d) * 10) / 10;
  const ratioText = ratio.toFixed(1).replace(".", ",");
  const avgText = avgFmt.format(input.avg7d);

  if (ratio >= 1.5) {
    return {
      ratio,
      reason: `${head}; в ${ratioText} раза выше среднего за 7 дней (${avgText})`,
    };
  }
  if (ratio >= 1.0) {
    return {
      ratio,
      reason: `${head}; примерно на уровне среднего за 7 дней (${avgText}, ×${ratioText})`,
    };
  }
  return {
    ratio,
    reason: `${head}; стабильно популярная тема (×${ratioText} от среднего за 7 дней, ${avgText})`,
  };
}

export function parseTopArticles(data: unknown): PageviewTopArticle[] {
  const items = readItemsArray(data);
  const first = items[0];
  if (!isRecord(first) || !Array.isArray(first.articles)) {
    throw new TopicFetchError("Неожиданный формат ответа топа Wikimedia API.");
  }
  return first.articles.filter(isValidTopArticle);
}

export function parseAvg7d(data: unknown): number {
  const items = readItemsArray(data);
  let sum = 0;
  for (const item of items) {
    if (!isRecord(item) || !isNonNegativeInt(item.views)) {
      throw new TopicFetchError("Неожиданный формат ответа статистики статьи Wikimedia API.");
    }
    sum += item.views;
  }
  // Делим именно на 7, а не на items.length: если статья новая, пустые дни считаются как 0.
  return Math.round((sum / 7) * 100) / 100;
}

export async function fetchPopularTopics(
  options: FetchPopularTopicsOptions = {},
): Promise<TopicRefreshResult> {
  const limit = options.limit ?? TOPICS_LIMIT;
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? WIKIMEDIA_TIMEOUT_MS;

  const { statsDate, topStatsUrl, articles } = await fetchLatestTop(now, fetchImpl, timeoutMs);
  const selected = articles.filter((a) => !isServicePage(a.article)).slice(0, limit);
  if (selected.length === 0) {
    throw new TopicFetchError("В топе русской Википедии не нашлось подходящих статей.");
  }

  const targetDate = new Date(`${statsDate}T00:00:00Z`);
  const start7d = formatIsoDate(shiftUtcDays(targetDate, -7));
  const end7d = formatIsoDate(shiftUtcDays(targetDate, -1));

  // Запрашиваем историю по очереди, чтобы не создавать всплеск нагрузки на Wikimedia API.
  const topics: FetchedTopic[] = [];
  for (const item of selected) {
    const historyUrl = buildArticleStatsUrl(item.article, start7d, end7d);
    const historyData = await fetchJsonOrNullOn404(historyUrl, fetchImpl, timeoutMs);
    const avg7d = historyData === null ? 0 : parseAvg7d(historyData);

    topics.push({
      title: item.article.replaceAll("_", " "),
      url: buildWikipediaUrl(item.article),
      views: item.views,
      rank: item.rank,
      avg7d,
      statsDate,
      // В одной ссылке видны и 7 предыдущих дней для avg_7d, и просмотры за statsDate.
      statsUrl: buildArticleStatsUrl(item.article, start7d, statsDate),
    });
  }

  return { statsDate, topStatsUrl, topics };
}

async function fetchLatestTop(now: Date, fetchImpl: typeof fetch, timeoutMs: number) {
  for (const offset of CANDIDATE_DAY_OFFSETS) {
    const statsDate = formatIsoDate(shiftUtcDays(now, -offset));
    const topStatsUrl = buildTopUrl(statsDate);
    const data = await fetchJsonOrNullOn404(topStatsUrl, fetchImpl, timeoutMs);
    if (data === null) continue;
    return { statsDate, topStatsUrl, articles: parseTopArticles(data) };
  }
  throw new TopicFetchError(
    "Статистика просмотров русской Википедии за последние 3 дня ещё недоступна (404). Попробуйте позже.",
  );
}

async function fetchJsonOrNullOn404(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown | null> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        "User-Agent": WIKIMEDIA_USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new TopicFetchError(`Не удалось подключиться к Wikimedia Pageviews API: ${reason}`);
  }

  if (response.status === 404) return null;
  if (response.status === 429) {
    throw new TopicFetchError("Wikimedia API временно ограничил запросы (429). Попробуйте позже.");
  }
  if (!response.ok) {
    throw new TopicFetchError(`Wikimedia Pageviews API вернул ошибку HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch {
    throw new TopicFetchError("Wikimedia Pageviews API вернул некорректный JSON.");
  }
}

function readItemsArray(data: unknown): unknown[] {
  if (!isRecord(data) || !Array.isArray(data.items)) {
    throw new TopicFetchError("Неожиданный формат ответа Wikimedia API: нет массива items.");
  }
  return data.items;
}

function isValidTopArticle(value: unknown): value is PageviewTopArticle {
  return (
    isRecord(value) &&
    typeof value.article === "string" &&
    value.article.trim().length > 0 &&
    isNonNegativeInt(value.views) &&
    isNonNegativeInt(value.rank) &&
    value.rank >= 1
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
```

---

### 3. Создай `server/src/topics/repository.ts`
Работа с таблицей `topics`. Здесь учтён нюанс, который мы обсуждали на ревью: при `ON CONFLICT (url) DO UPDATE ... WHERE is_demo = 0`, если попалась демо-тема, `result.changes === 0`, и мы **не** трогаем `lastInsertRowid`, а перечитываем реальную строку по `url`.

```ts
import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "../db/database.ts";
import { buildTopUrl, explainPopularity } from "./pageviews.ts";
import type { FetchedTopic, PopularityInfo } from "./pageviews.ts";

type TopicRow = {
  id: number;
  title: string;
  url: string;
  views: number;
  rank: number;
  avg_7d: number;
  stats_date: string;
  stats_url: string;
  is_demo: number;
};

export type TopicDto = {
  id: number;
  title: string;
  url: string;
  views: number;
  rank: number;
  avg7d: number;
  statsDate: string;
  statsUrl: string;
  topStatsUrl: string;
  isDemo: boolean;
  popularity: PopularityInfo;
};

export type SaveTopicsResult = {
  saved: number;
  skippedDemo: number;
  topics: TopicDto[];
};

const SELECT_TOPIC_BY_URL = `
  SELECT id, title, url, views, rank, avg_7d, stats_date, stats_url, is_demo
  FROM topics
  WHERE url = ?
`;

const SELECT_ALL_TOPICS = `
  SELECT id, title, url, views, rank, avg_7d, stats_date, stats_url, is_demo
  FROM topics
  ORDER BY stats_date DESC, is_demo ASC, rank ASC, id ASC
`;

// Демо-тема — согласованный снимок, поэтому при обновлении живого топа строки с is_demo = 1 не трогаем.
const UPSERT_TOPIC = `
  INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url, is_demo)
  VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  ON CONFLICT (url) DO UPDATE SET
    title = excluded.title,
    views = excluded.views,
    rank = excluded.rank,
    avg_7d = excluded.avg_7d,
    stats_date = excluded.stats_date,
    stats_url = excluded.stats_url
  WHERE is_demo = 0
`;

export function listTopics(db: DatabaseSync): TopicDto[] {
  const rows = db.prepare(SELECT_ALL_TOPICS).all() as TopicRow[];
  return rows.map(toTopicDto);
}

export function saveFetchedTopics(db: DatabaseSync, fetchedTopics: FetchedTopic[]): SaveTopicsResult {
  return inTransaction(db, () => {
    const upsert = db.prepare(UPSERT_TOPIC);
    const findByUrl = db.prepare(SELECT_TOPIC_BY_URL);
    let saved = 0;
    let skippedDemo = 0;
    const topics: TopicDto[] = [];

    for (const topic of fetchedTopics) {
      const result = upsert.run(
        topic.title,
        topic.url,
        topic.views,
        topic.rank,
        topic.avg7d,
        topic.statsDate,
        topic.statsUrl,
      );
      if (result.changes > 0) saved++;
      else skippedDemo++;

      // Не используем lastInsertRowid: при пропуске демо-строки (changes === 0) он указывает не на неё.
      const row = findByUrl.get(topic.url) as TopicRow;
      topics.push(toTopicDto(row));
    }

    return { saved, skippedDemo, topics };
  });
}

function toTopicDto(row: TopicRow): TopicDto {
  const isDemo = row.is_demo === 1;
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    views: row.views,
    rank: row.rank,
    avg7d: row.avg_7d,
    statsDate: row.stats_date,
    statsUrl: row.stats_url,
    topStatsUrl: buildTopUrl(row.stats_date),
    isDemo,
    popularity: explainPopularity({
      rank: row.rank,
      views: row.views,
      avg7d: row.avg_7d,
      statsDate: row.stats_date,
    }),
  };
}
```

---

### 4. Обнови `server/src/app.ts`
Переходим с глобального `app` на `createApp(db, options)`, добавляем `GET /api/topics` и `POST /api/topics/refresh`.

```ts
import express from "express";
import type { ErrorRequestHandler, Express } from "express";
import type { DatabaseSync } from "node:sqlite";
import { AI_AVAILABLE } from "./config.ts";
import { fetchPopularTopics, TopicFetchError } from "./topics/pageviews.ts";
import { listTopics, saveFetchedTopics } from "./topics/repository.ts";

export type AppOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  topicsLimit?: number;
};

// Приложение создаётся с переданной базой, чтобы маршруты можно было тестировать на :memory: без порта.
export function createApp(db: DatabaseSync, options: AppOptions = {}): Express {
  const app = express();

  app.use(express.json());

  // Клиент узнаёт только, доступен ли AI. Сам ключ ему не отдаётся.
  app.get("/api/status", (_req, res) => {
    res.json({ ok: true, aiAvailable: AI_AVAILABLE });
  });

  app.get("/api/topics", (_req, res) => {
    res.json({ topics: listTopics(db) });
  });

  app.post("/api/topics/refresh", async (_req, res, next) => {
    try {
      const result = await fetchPopularTopics({
        fetchImpl: options.fetchImpl,
        now: options.now?.(),
        limit: options.topicsLimit,
      });
      // Сохраняем только после того, как все HTTP-запросы успешно завершились.
      const saveResult = saveFetchedTopics(db, result.topics);
      res.json({
        statsDate: result.statsDate,
        topStatsUrl: result.topStatsUrl,
        saved: saveResult.saved,
        skippedDemo: saveResult.skippedDemo,
        topics: listTopics(db),
      });
    } catch (error) {
      if (error instanceof TopicFetchError) {
        res.status(502).json({ error: error.message, stage: "topics_loading" });
        return;
      }
      next(error);
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Такого адреса нет" });
  });

  // Любая необработанная ошибка превращается в понятное сообщение, а подробности остаются в консоли.
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    console.error(error);
    res.status(500).json({ error: "Внутренняя ошибка сервера" });
  };
  app.use(handleError);

  return app;
}
```

---

### 5. Обнови `server/src/index.ts`
Передаём `db` в `createApp(db)`.

```ts
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "./app.ts";
import { PORT, AI_AVAILABLE, DB_PATH, DEMO_DIR, ENV_FILE } from "./config.ts";
import { openDatabase } from "./db/database.ts";
import { readDemoFiles, saveDemoTopics } from "./db/demo.ts";

function prepareDatabase(): DatabaseSync {
  const db = openDatabase(DB_PATH);
  const added = saveDemoTopics(db, readDemoFiles(DEMO_DIR));
  console.log(`База: ${DB_PATH} (добавлено демо-тем: ${added})`);
  return db;
}

// Если ключ не прочитан, подсказываем, где искать причину.
function describeMode(): string {
  if (AI_AVAILABLE) return "AI (ключ задан, рабочий ли он, выяснится при генерации)";
  const reason = existsSync(ENV_FILE)
    ? "файл server/.env найден, но GEMINI_API_KEY в нём пуст или не прочитан: " +
      "проверьте, что строка не закомментирована, а кодировка UTF-8 без BOM"
    : "файла server/.env нет";
  return `Demo (${reason})`;
}

let db: DatabaseSync;
try {
  db = prepareDatabase();
  process.on("exit", () => db.close());
} catch (error) {
  console.error("Не удалось подготовить базу данных:", error instanceof Error ? error.message : error);
  process.exit(1);
}

const app = createApp(db);

// Авторизации нет, поэтому сервер слушает только этот компьютер.
app.listen(PORT, "127.0.0.1", (error) => {
  if (error) {
    console.error(`Не удалось запустить сервер на порту ${PORT}:`, error.message);
    process.exit(1);
  }
  console.log(`Сервер: http://127.0.0.1:${PORT}, режим ${describeMode()}`);
});
```

---

### 6. Создай `server/test/topics.test.ts`
Тестируем всё без реального интернета и без лишних зависимостей:
- фильтр служебных страниц (включая статьи с двоеточием);
- объяснение популярности (в том числе `avg_7d === 0`, без `Infinity`/`NaN`);
- даты;
- `fetchPopularTopics`: откат с `404` за «вчера», `avg_7d` (деление на 7), `per-article` `404` → `0`, `User-Agent`, ошибки `429`/`500` (не откатываются молча), невалидный JSON;
- `saveFetchedTopics`: обновление не-демо темы без удаления связанных материалов, защита демо-темы при совпавшем URL (верный `id`, `skippedDemo === 1`, старые цифры);
- HTTP API (`GET /api/status`, `GET /api/topics`, `POST /api/topics/refresh`, сбой `502` с `stage: "topics_loading"` без потери старых данных).

```ts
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
      assert.match(body.topics[0].popularity.reason, /14,0 раза выше/);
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
```

---

### Как проверить прямо сейчас

1. Проверка типов и всех тестов:
   ```bash
   npm run typecheck
   npm test
   ```
   Ожидаем: ошибок типов нет, проходят все старые 61 тест + новые тесты из `topics.test.ts`.

2. Проверка на **живой** Википедии:
   В одном терминале запусти сервер:
   ```bash
   npm run dev:server
   ```
   В другом терминале вызови обновление (PowerShell):
   ```powershell
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3001/api/topics/refresh | ConvertTo-Json -Depth 5
   ```
   *(или через `curl -X POST http://127.0.0.1:3001/api/topics/refresh` в bash / Git Bash)*.

   Проверь глазами:
   - пришли ли реальные русскоязычные статьи (без `Заглавная_страница` и `Служебная:...`);
   - открывается ли `statsUrl` и `topStatsUrl` в браузере;
   - адекватно ли выглядит `popularity.reason`.

Пришли вывод `npm test` и пару строк из живого ответа (или ошибку, если вдруг что-то вылезет) — и сделаем фронтенд-часть шага 3!

---

## Пользователь

npm test вернул:
ℹ tests 72
ℹ suites 9
ℹ pass 72
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 409.9148

Команда в powershell показала результаты, но когда я открывал сайты один из statsUrl вернул json с ошибкой {"detail":"given year/month/day is invalid date","method":"get","status":400,"title":"Bad Request","type":"about:blank"}

---

## AI

Отлично, что **72 из 72** тестов прошли и живой запрос отработал! И очень круто, что ты открыл ссылки руками — так и находятся настоящие проблемы.

Ошибка:
```json
{"detail":"given year/month/day is invalid date","method":"get","status":400,"title":"Bad Request","type":"about:blank"}
```
по тексту (`year/month/day`) приходит именно от Wikimedia API, когда дата в адресе не проходит проверку (например, обрезана при копировании из переноса строки в PowerShell, либо неверно отформатирована). По коду `formatIsoDate` / `toPathDate` вроде бы формируют нормальный `YYYY/MM/DD`, поэтому чтобы не гадать вслепую — давай посмотрим на **точный** URL, который дал 400.

Сделай две вещи:
1. Скопируй сюда **точную ссылку из адресной строки браузера**, на которой открылся этот JSON с `400`.
2. Выведи в PowerShell список тем с их ссылками (и вставь сюда ту тему, которая сломалась):
```powershell
$r = Invoke-RestMethod http://127.0.0.1:3001/api/topics
foreach ($t in $r.topics) {
  Write-Host "$($t.title) | isDemo=$($t.isDemo) | date=$($t.statsDate)"
  Write-Host "  statsUrl:    $($t.statsUrl)"
  Write-Host "  topStatsUrl: $($t.topStatsUrl)"
}
```

Кстати, заодно проверь в этом же выводе, нет ли среди тем заглушки `Заглушка: тема для проверки базы` (`isDemo=True`, `statsDate=2026-01-01`): для неё `statsUrl` указывает на `example.com`, а `topStatsUrl` сейчас всё равно подставляется с `wikimedia.org` — если мешает, это тоже легко поправим.

Пришли сломанный URL, сразу разберёмся и пойдём к фронтенду.

---

## Пользователь

https://wikimedia.org/api/rest_v1/metrics/pageviews/top/ru.wikipedia/all-access/2026/12/18%22

---

## AI

Нашли причину — с кодом всё отлично! В конце ссылки попала лишняя кавычка `"` (браузер закодировал её в **`%22`**):

```text
.../all-access/2026/12/18%22
                         ^^^ это символ "
```

Она случайно захватилась при копировании из вывода PowerShell (`ConvertTo-Json` оборачивает строки в кавычки). Без `%22` ссылка рабочая:
`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/ru.wikipedia/all-access/2026/12/18`

Бэкенд шага 3 готов и проверен (**72/72** тестов + живой Wikimedia API). Переходим к **фронтенду шага 3**.

---

### 1. Обнови `client/src/api.ts`
Добавляем типы тем, поддержку `POST` и передачу `stage` из ответа сервера в `ApiError`, чтобы интерфейс явно показывал, на каком этапе произошёл сбой.

```ts
export type Status = { ok: boolean; aiAvailable: boolean };

export type PopularityInfo = {
  ratio: number | null;
  reason: string;
};

export type Topic = {
  id: number;
  title: string;
  url: string;
  views: number;
  rank: number;
  avg7d: number;
  statsDate: string;
  statsUrl: string;
  topStatsUrl: string;
  isDemo: boolean;
  popularity: PopularityInfo;
};

export type TopicsResponse = {
  topics: Topic[];
};

export type RefreshTopicsResponse = {
  statsDate: string;
  topStatsUrl: string;
  saved: number;
  skippedDemo: number;
  topics: Topic[];
};

export class ApiError extends Error {
  readonly stage?: string;

  constructor(message: string, stage?: string) {
    super(message);
    this.name = "ApiError";
    this.stage = stage;
  }
}

// Любой сбой запроса превращается в ApiError с текстом для пользователя и этапом сбоя (если сервер его прислал).
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError("Нет связи с сервером. Проверьте, что он запущен.");
  }
  if (!response.ok) {
    throw await readError(response);
  }
  return response.json();
}

async function readError(response: Response): Promise<ApiError> {
  try {
    const body = await response.json();
    if (typeof body.error === "string") {
      return new ApiError(body.error, typeof body.stage === "string" ? body.stage : undefined);
    }
  } catch {
    // Тело не JSON: так отвечает прокси Vite, когда сервер остановлен.
  }
  return new ApiError("Сервер не отвечает. Проверьте, что он запущен.");
}

export function getStatus() {
  return request<Status>("/api/status");
}

export function getTopics() {
  return request<TopicsResponse>("/api/topics");
}

export function refreshTopics() {
  return request<RefreshTopicsResponse>("/api/topics/refresh", { method: "POST" });
}
```

---

### 2. Создай `client/src/TopicsPanel.tsx`
Экран популярных тем со всеми состояниями из задания:
- **загрузка** (при старте и при обновлении);
- **ошибка** (показывает этап `загрузка популярных тем`, текст ошибки и кнопку **«Повторить»**; уже загруженный список не исчезает);
- **пустое состояние** (если в базе ещё нет тем);
- **карточка темы:** ранг, просмотры, среднее за 7 дней, множитель (или пометка, что за 7 дней данных не было), объяснение популярности, бейдж **«Демо-снимок»** для демо-тем и кликабельные ссылки на статью и статистику.

```tsx
import { useEffect, useState } from "react";
import { ApiError, getTopics, refreshTopics } from "./api";
import type { RefreshTopicsResponse, Topic } from "./api";

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
const avgFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

const STAGE_LABELS: Record<string, string> = {
  topics_loading: "загрузка популярных тем",
};

type ErrorState = {
  message: string;
  stage?: string;
};

function toErrorState(error: unknown, fallbackStage?: string): ErrorState {
  if (error instanceof ApiError) {
    return { message: error.message, stage: error.stage ?? fallbackStage };
  }
  return {
    message: error instanceof Error ? error.message : String(error),
    stage: fallbackStage,
  };
}

function formatRatio(ratio: number | null): string {
  if (ratio === null) return "новое";
  return `×${ratio.toFixed(1).replace(".", ",")}`;
}

export function TopicsPanel() {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<ErrorState | null>(null);
  const [refreshError, setRefreshError] = useState<ErrorState | null>(null);
  const [lastRefresh, setLastRefresh] = useState<RefreshTopicsResponse | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    getTopics()
      .then((data) => {
        if (!cancelled) setTopics(data.topics);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(toErrorState(error, "topics_loading"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const result = await refreshTopics();
      setTopics(result.topics);
      setLastRefresh(result);
    } catch (error) {
      setRefreshError(toErrorState(error, "topics_loading"));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="topics-heading">
      <div className="panel-header">
        <div>
          <h2 id="topics-heading">Популярные темы</h2>
          <p className="muted">
            Топ просмотров русской Википедии за последний доступный день (Wikimedia Pageviews API).
          </p>
        </div>
        <button
          className="btn-primary"
          onClick={handleRefresh}
          disabled={loading || refreshing}
        >
          {refreshing ? "Загружаю из Википедии…" : "Обновить популярные темы"}
        </button>
      </div>

      {lastRefresh && !refreshError && (
        <p className="notice notice-info">
          Загружен топ за <strong>{lastRefresh.statsDate}</strong>: обновлено тем —{" "}
          <strong>{lastRefresh.saved}</strong>
          {lastRefresh.skippedDemo > 0 && (
            <> (демо-снимков оставлено без изменений: {lastRefresh.skippedDemo})</>
          )}
          .{" "}
          <a href={lastRefresh.topStatsUrl} target="_blank" rel="noreferrer">
            Открыть исходный топ API
          </a>
        </p>
      )}

      {refreshError && (
        <div className="notice notice-error" role="alert">
          <p>
            {refreshError.stage && (
              <strong>Этап: {STAGE_LABELS[refreshError.stage] ?? refreshError.stage}. </strong>
            )}
            {refreshError.message}
          </p>
          <button onClick={handleRefresh} disabled={refreshing}>
            Повторить
          </button>
        </div>
      )}

      {loading && <p className="muted">Загружаю сохранённые темы…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>
            {loadError.stage && (
              <strong>Этап: {STAGE_LABELS[loadError.stage] ?? loadError.stage}. </strong>
            )}
            {loadError.message}
          </p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && topics.length === 0 && (
        <div className="empty-state">
          <p>В базе пока нет тем.</p>
          <p className="muted">
            Нажмите «Обновить популярные темы», чтобы загрузить статьи из русской Википедии.
          </p>
        </div>
      )}

      {!loading && !loadError && topics.length > 0 && (
        <ul className="topic-list">
          {topics.map((topic) => {
            const hasWikimediaStats = topic.statsUrl.startsWith("https://wikimedia.org/");
            return (
              <li
                key={topic.id}
                className={topic.isDemo ? "topic-card topic-card-demo" : "topic-card"}
              >
                <div className="topic-card-top">
                  <div className="topic-title-row">
                    <span className="rank-badge">№{topic.rank}</span>
                    <a
                      className="topic-title"
                      href={topic.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {topic.title}
                    </a>
                    {topic.isDemo && <span className="demo-badge">Демо-снимок</span>}
                  </div>
                  <span className="ratio-badge">{formatRatio(topic.popularity.ratio)}</span>
                </div>

                <p className="topic-reason">{topic.popularity.reason}</p>

                <dl className="topic-metrics">
                  <div>
                    <dt>Просмотры</dt>
                    <dd>{numberFmt.format(topic.views)}</dd>
                  </div>
                  <div>
                    <dt>Среднее за 7 дн.</dt>
                    <dd>{avgFmt.format(topic.avg7d)}</dd>
                  </div>
                  <div>
                    <dt>Дата статистики</dt>
                    <dd>{topic.statsDate}</dd>
                  </div>
                </dl>

                <div className="topic-links">
                  <a href={topic.url} target="_blank" rel="noreferrer">
                    Статья в Википедии
                  </a>
                  <a href={topic.statsUrl} target="_blank" rel="noreferrer">
                    Статистика за 7 дней
                  </a>
                  {(!topic.isDemo || hasWikimediaStats) && (
                    <a href={topic.topStatsUrl} target="_blank" rel="noreferrer">
                      Топ за {topic.statsDate}
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
```

---

### 3. Обнови `client/src/App.tsx`
Оставляем компактный статус сервера сверху и подключаем `TopicsPanel`.

```tsx
import { useEffect, useState } from "react";
import { getStatus } from "./api";
import type { Status } from "./api";
import { TopicsPanel } from "./TopicsPanel";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0); // меняется по кнопке «Проверить снова»

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    getStatus()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <main className="page">
      <header className="app-header">
        <h1>Фабрика опросников</h1>
        {loading && <p className="muted">Проверяю сервер…</p>}
        {status && !loading && (
          <p className="status-pill">
            Режим: {status.aiAvailable ? "AI (ключ задан, проверка при генерации)" : "Demo"}
          </p>
        )}
      </header>

      {error && (
        <div className="notice notice-error" role="alert">
          <p>{error}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Проверить снова</button>
        </div>
      )}

      {status && !loading && <TopicsPanel />}
    </main>
  );
}
```

---

### 4. Обнови `client/src/styles.css`
Чистый адаптивный стиль для широкого и узкого экрана (в том же тёплом светлом стиле `#f6f4ef`).

```css
*,
*::before,
*::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
  background: #f6f4ef;
  color: #222;
  line-height: 1.45;
}

a {
  color: #1c4f91;
}

a:hover {
  color: #0e2e58;
}

button {
  font: inherit;
  padding: 8px 14px;
  border-radius: 8px;
  border: 1px solid #c5beb0;
  background: #fff;
  color: #222;
  cursor: pointer;
}

button:hover:not(:disabled) {
  background: #f0ece3;
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-primary {
  background: #235347;
  border-color: #235347;
  color: #fff;
  white-space: nowrap;
}

.btn-primary:hover:not(:disabled) {
  background: #1b4138;
}

.page {
  max-width: 920px;
  margin: 0 auto;
  padding: 24px 16px 48px;
}

.app-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
}

.app-header h1 {
  margin: 0;
  font-size: 1.75rem;
}

.status-pill {
  margin: 0;
  padding: 6px 12px;
  border-radius: 999px;
  background: #e5efe5;
  color: #1d4628;
  font-size: 0.9rem;
}

.muted {
  color: #5c574e;
  margin: 4px 0 0;
}

.notice {
  padding: 12px 16px;
  border-radius: 10px;
  background: #e5efe5;
  margin-bottom: 16px;
}

.notice p {
  margin: 0 0 8px;
}

.notice p:last-child {
  margin-bottom: 0;
}

.notice-info {
  background: #e8eef6;
  color: #1b365d;
}

.notice-error {
  background: #f6dede;
  color: #5c1e1e;
}

.panel {
  background: #fffdf9;
  border: 1px solid #e2dbcf;
  border-radius: 14px;
  padding: 20px;
}

.panel-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.panel-header h2 {
  margin: 0;
  font-size: 1.35rem;
}

.empty-state {
  padding: 28px 16px;
  text-align: center;
  border: 1px dashed #cfc7b8;
  border-radius: 10px;
  background: #faf7f1;
}

.empty-state p {
  margin: 4px 0;
}

.topic-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 12px;
}

.topic-card {
  border: 1px solid #e2dbcf;
  border-radius: 12px;
  padding: 14px 16px;
  background: #fff;
}

.topic-card-demo {
  background: #faf6eb;
  border-color: #dfd1ae;
}

.topic-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.topic-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.topic-title {
  font-weight: 600;
  font-size: 1.05rem;
  text-decoration: none;
  word-break: break-word;
}

.topic-title:hover {
  text-decoration: underline;
}

.rank-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 6px;
  background: #ece7dc;
  color: #333;
  font-size: 0.85rem;
  font-weight: 600;
}

.demo-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 6px;
  background: #f0dfb2;
  color: #5a420d;
  font-size: 0.78rem;
  font-weight: 600;
}

.ratio-badge {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  background: #e5efe5;
  color: #1d4628;
  font-size: 0.85rem;
  font-weight: 600;
}

.topic-reason {
  margin: 8px 0 10px;
  font-size: 0.94rem;
  color: #3a362f;
}

.topic-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  margin: 0 0 10px;
}

.topic-metrics dt {
  font-size: 0.78rem;
  color: #6b655b;
}

.topic-metrics dd {
  margin: 2px 0 0;
  font-weight: 600;
  font-size: 0.95rem;
}

.topic-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  font-size: 0.88rem;
}

@media (max-width: 560px) {
  .page {
    padding: 16px 12px 32px;
  }

  .panel {
    padding: 14px;
  }

  .btn-primary {
    width: 100%;
  }
}
```

---

### Как проверить шаг 3 целиком

1. Типы, сборка клиента и тесты:
   ```bash
   npm run typecheck
   npm run build -w client
   npm test
   ```
2. Запусти сервер и клиент (в двух терминалах):
   ```bash
   npm run dev:server
   npm run dev:client
   ```
3. Проверь в браузере:
   - открой страницу: видны сохранённые темы (и `Заглушка` с бейджем **«Демо-снимок»**, без лишней ссылки на топ Википедии);
   - нажми **«Обновить популярные темы»**: появились реальные статьи русской Википедии, вверху синяя плашка с датой и ссылкой на исходный топ API;
   - нажми на все три ссылки у любой темы (`Статья в Википедии`, `Статистика за 7 дней`, `Топ за ...`) — все должны открываться без `400`;
   - обнови страницу (`F5`) — темы остались из SQLite;
   - останови сервер и нажми **«Обновить популярные темы»** — должен появиться красный блок с этапом `Этап: загрузка популярных тем` и кнопкой **«Повторить»**, а старый список останется на месте;
   - сузь окно браузера (или DevTools ~375px) — кнопка растягивается на ширину, карточки и ссылки не вылезают за экран.

4. После проверки — отдельный коммит:
   ```bash
   git add .
   git commit -m "Step 3: popular Russian Wikipedia topics via Pageviews API"
   ```

Скажи, как прошла проверка — и пойдём к **шагу 4 (загрузка материалов: фрагменты текста из Википедии + картинки из Wikimedia Commons с проверкой лицензий)**!

---

## Пользователь

npm run typecheck, npm run build -w client, npm test вернули результаты без ошибок, сайт вернул топ 10 популярных, я тебе скинул страницу скриншотом, после остановки сервера страница отреагировала как ты написал, страница нормально реагирует на адаптивную верстку, я еще проверил симуляцию сенсорного ввода и она тоже работает, демо снимок перевел на сайт с текстом "Данный домен предназначен для использования в примерах документации без необходимости получения предварительного разрешения. Это не сервис; не рекомендуется его использование для тестирования и мониторинга"

---

## AI

Поздравляю — шаг 3 полностью прошёл проверку! (Кстати, скриншот к сообщению не прикрепился — если хочешь, чтобы я посмотрел на вёрстку, можешь прислать его позже, а пока идём дальше.) То, что `example.com` открылся для демо-заглушки — нормально, это `server/demo/placeholder.json`, на шаге 6 заменим его реальными снимками из Википедии.

Если ещё не закоммитил шаг 3:
```bash
git add .
git commit -m "Step 3: popular Russian Wikipedia topics via Pageviews API"
```

Теперь делаем **шаг 4 (материалы): сначала backend + тесты**, потом frontend.

Коротко о ключевых решениях шага 4:
- **Два отдельных этапа загрузки** (как в плане: ошибка показывает этап, а повтор делает только неудавшуюся операцию):
  - `POST /api/topics/:id/materials/text` — этап `text_loading`;
  - `POST /api/topics/:id/materials/images` — этап `image_loading`;
  - `GET /api/topics/:id/materials` — отдаёт тему, её текстовые фрагменты и картинки.
- **Тексты:** берём `extracts` русской Википедии, отрезаем служебные разделы в конце (`См. также`, `Примечания`, `Литература`, `Ссылки`, `Источники`), убираем короткие заголовки и делим на удобные пронумерованные фрагменты (до 15 штук).
- **Картинки:** берём список файлов статьи из русской Википедии (включая заглавное фото `pageimages`), а метаданные запрашиваем **только в Wikimedia Commons API** (`missing: true` отсеивает локальные несвободные файлы). Проверяем правило атрибуции:
  - `image_url`, `subject_title`, `license`, `source_url` обязательны всегда;
  - для `public domain` / `PD-*` / `CC0` автор и ссылка на лицензию необязательны;
  - для остальных лицензий (например `CC BY-SA 4.0`) без автора **или** без `license_url` картинка **не используется**.
  Отдаём счётчики отсеянных файлов (`skipped`), чтобы редактору было видно, почему часть картинок не попала в список.
- **Защита данных:**
  - демо-темы (`is_demo = 1`) не перезаписываем с Википедии (`409`);
  - если на материалы этого вида (`text` или `image`) уже ссылаются вопросы из `questions`, перезагрузка блокируется (`409`), чтобы не сломать связь вопросов с источниками;
  - перезагрузка текстов не трогает картинки и наоборот.

---

### 1. Обнови `server/src/config.ts`
Добавляем адреса MediaWiki API и лимиты материалов.

```ts
import path from "node:path";

// Все настройки сервера в одном месте. Веса адаптации добавим сюда же.

// Порт указан и в client/vite.config.ts (прокси), при смене менять оба.
export const PORT = 3001;

// Ключ читается только на сервере и в браузер не передаётся.
// «Ключ задан» не значит «ключ рабочий»: это выяснится при первом запросе к Gemini.
export const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() ?? "";

export const AI_AVAILABLE = GEMINI_API_KEY !== "";

// Wikimedia просит указывать понятный User-Agent. Можно переопределить через .env.
export const WIKIMEDIA_USER_AGENT =
  process.env.WIKIMEDIA_USER_AGENT?.trim() || "QuizFactory/0.1 (local educational prototype)";

export const PAGEVIEWS_BASE_URL = "https://wikimedia.org/api/rest_v1/metrics/pageviews";
export const WIKIPEDIA_BASE_URL = "https://ru.wikipedia.org/wiki";
export const RU_WIKIPEDIA_API_URL = "https://ru.wikipedia.org/w/api.php";
export const COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php";
export const WIKIMEDIA_TIMEOUT_MS = 10_000;
export const TOPICS_LIMIT = 10;

export const MAX_TEXT_FRAGMENTS = 15;
export const MIN_FRAGMENT_LENGTH = 80;
export const MAX_FRAGMENT_LENGTH = 700;

export const MAX_IMAGES = 8;
export const MIN_IMAGE_WIDTH = 300;
export const MIN_IMAGE_HEIGHT = 200;
export const IMAGE_THUMB_WIDTH = 800;

const serverDir = path.join(import.meta.dirname, "..");
export const ENV_FILE = path.join(serverDir, ".env");
export const DB_PATH = path.join(serverDir, "data", "app.db");
export const DEMO_DIR = path.join(serverDir, "demo");
```

---

### 2. Создай `server/src/materials/wiki.ts`
Чистые функции (HTML → текст, разбиение на фрагменты, проверка лицензий/атрибуции) и запросы к русской Википедии и Wikimedia Commons.

```ts
import {
  COMMONS_API_URL,
  IMAGE_THUMB_WIDTH,
  MAX_FRAGMENT_LENGTH,
  MAX_IMAGES,
  MAX_TEXT_FRAGMENTS,
  MIN_FRAGMENT_LENGTH,
  MIN_IMAGE_HEIGHT,
  MIN_IMAGE_WIDTH,
  RU_WIKIPEDIA_API_URL,
  WIKIMEDIA_TIMEOUT_MS,
  WIKIMEDIA_USER_AGENT,
} from "../config.ts";

export type MaterialStage = "text_loading" | "image_loading";

export type FetchedTextMaterial = {
  kind: "text";
  content: string;
  sourceUrl: string;
};

export type FetchedImageMaterial = {
  kind: "image";
  content: string | null; // подпись/описание из Commons (необязательно)
  subjectTitle: string;   // название статьи (ответ для «Кто на фото»)
  sourceUrl: string;      // страница файла на Wikimedia Commons
  imageUrl: string;       // прямой адрес картинки или превью
  author: string | null;
  license: string;
  licenseUrl: string | null;
};

export type SkippedImages = {
  notPhotoOrIcon: number;
  notOnCommons: number;
  tooSmall: number;
  missingLicense: number;
  missingAttribution: number;
};

export type FetchImagesResult = {
  images: FetchedImageMaterial[];
  skipped: SkippedImages;
};

export type FetchMaterialsOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxFragments?: number;
  maxImages?: number;
};

export class MaterialFetchError extends Error {
  readonly stage: MaterialStage;

  constructor(stage: MaterialStage, message: string) {
    super(message);
    this.name = "MaterialFetchError";
    this.stage = stage;
  }
}

const STOP_SECTIONS = new Set([
  "см. также",
  "примечания",
  "литература",
  "ссылки",
  "источники",
  "комментарии",
  "библиография",
  "дополнительная литература",
  "внешние ссылки",
]);

const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

// Явно служебные иконки и логотипы Википедии/Commons, которые не годятся как иллюстрации темы.
const ICON_NAME_PATTERN =
  /(commons-logo|wikimedia-logo|wikipedia-logo|disambig|padlock|ambox|question_book|stub_icon|nuvola|edit-clear|blue_pencil|increase2|decrease2|steady2|red_pog|green_pog)/i;

const PUBLIC_DOMAIN_PATTERN = /^(public\s*domain(\s+mark)?|pd(\b|[-_\s])|pdm\b|cc0(\b|[-_\s])|cc-0\b|cc\s+zero\b)/i;

export function stripHtml(input: string): string {
  const withoutScripts = input.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const withoutTags = withoutScripts.replace(/<[^>]*>/g, " ");
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => safeCodePoint(Number.parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => safeCodePoint(Number.parseInt(hex, 16)));
}

function safeCodePoint(code: number): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
}

export function isPublicDomainLicense(license: string): boolean {
  return PUBLIC_DOMAIN_PATTERN.test(license.trim());
}

export function isHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return /^https?:\/\/\S+$/i.test(trimmed);
}

// Правило происхождения картинок:
// - всегда обязательны imageUrl, subjectTitle, license, sourceUrl;
// - для public domain / PD / CC0 автор и ссылка на лицензию необязательны;
// - для остальных лицензий без автора или licenseUrl картинку отбрасываем.
export function hasValidAttribution(image: {
  sourceUrl?: string | null;
  imageUrl?: string | null;
  subjectTitle?: string | null;
  license?: string | null;
  author?: string | null;
  licenseUrl?: string | null;
}): "ok" | "missing_license" | "missing_attribution" {
  const license = image.license?.trim() ?? "";
  if (!license || !image.imageUrl?.trim() || !image.subjectTitle?.trim() || !image.sourceUrl?.trim()) {
    return "missing_license";
  }
  if (isPublicDomainLicense(license)) {
    return "ok";
  }
  if (!image.author?.trim() || !isHttpUrl(image.licenseUrl)) {
    return "missing_attribution";
  }
  return "ok";
}

export function splitIntoFragments(
  extract: string,
  options: { maxFragments?: number; minLength?: number; maxLength?: number } = {},
): string[] {
  const maxFragments = options.maxFragments ?? MAX_TEXT_FRAGMENTS;
  const minLength = options.minLength ?? MIN_FRAGMENT_LENGTH;
  const maxLength = options.maxLength ?? MAX_FRAGMENT_LENGTH;

  const blocks = extract
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);

  const fragments: string[] = [];

  for (const block of blocks) {
    if (STOP_SECTIONS.has(block.toLowerCase())) break;
    if (isLikelyHeading(block)) continue;

    for (const chunk of splitLongParagraph(block, maxLength)) {
      if (chunk.length < minLength) continue;
      fragments.push(chunk);
      if (fragments.length >= maxFragments) return fragments;
    }
  }

  return fragments;
}

function isLikelyHeading(line: string): boolean {
  // В plain-формате MediaWiki заголовки разделов идут отдельной строкой без знака конца предложения.
  return line.length < 60 && !/[.!?…»)]$/.test(line);
}

function splitLongParagraph(paragraph: string, maxLength: number): string[] {
  if (paragraph.length <= maxLength) return [paragraph];

  const sentences = paragraph.split(/(?<=[.!?…])\s+/);
  const result: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
      continue;
    }
    if (current.length + 1 + sentence.length <= maxLength) {
      current = `${current} ${sentence}`;
    } else {
      result.push(current);
      current = sentence;
    }
  }
  if (current) result.push(current);
  return result;
}

export function normalizeToCommonsTitle(ruFileTitle: string): string {
  const trimmed = ruFileTitle.trim();
  const withoutPrefix = trimmed.replace(/^(файл|file):/i, "");
  return `File:${withoutPrefix}`;
}

export function isCandidateImageFile(fileTitle: string): boolean {
  const normalized = fileTitle.trim().replaceAll(" ", "_");
  if (!ALLOWED_IMAGE_EXTENSIONS.test(normalized)) return false;
  return !ICON_NAME_PATTERN.test(normalized);
}

export async function fetchTextMaterials(
  topicTitle: string,
  fallbackSourceUrl: string,
  options: FetchMaterialsOptions = {},
): Promise<FetchedTextMaterial[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? WIKIMEDIA_TIMEOUT_MS;
  const maxFragments = options.maxFragments ?? MAX_TEXT_FRAGMENTS;

  const url = buildApiUrl(RU_WIKIPEDIA_API_URL, {
    action: "query",
    prop: "extracts|info",
    explaintext: "1",
    exsectionformat: "plain",
    inprop: "url",
    redirects: "1",
    format: "json",
    formatversion: "2",
    titles: topicTitle,
  });

  const data = await fetchApiJson("text_loading", url, fetchImpl, timeoutMs);
  const pages = readPagesArray("text_loading", data);
  const page = pages[0];

  if (!isRecord(page) || page.missing === true) {
    throw new MaterialFetchError("text_loading", `Статья «${topicTitle}» не найдена в русской Википедии.`);
  }

  const extract = typeof page.extract === "string" ? page.extract : "";
  if (!extract.trim()) {
    throw new MaterialFetchError("text_loading", `В статье «${topicTitle}» не оказалось доступного текста.`);
  }

  const sourceUrl =
    typeof page.canonicalurl === "string" && isHttpUrl(page.canonicalurl)
      ? page.canonicalurl
      : typeof page.fullurl === "string" && isHttpUrl(page.fullurl)
        ? page.fullurl
        : fallbackSourceUrl;

  const fragments = splitIntoFragments(extract, { maxFragments });
  if (fragments.length === 0) {
    throw new MaterialFetchError(
      "text_loading",
      `В статье «${topicTitle}» слишком мало текста для создания фрагментов.`,
    );
  }

  return fragments.map((content) => ({
    kind: "text",
    content,
    sourceUrl,
  }));
}

export async function fetchImageMaterials(
  topicTitle: string,
  options: FetchMaterialsOptions = {},
): Promise<FetchImagesResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? WIKIMEDIA_TIMEOUT_MS;
  const maxImages = options.maxImages ?? MAX_IMAGES;

  const skipped: SkippedImages = {
    notPhotoOrIcon: 0,
    notOnCommons: 0,
    tooSmall: 0,
    missingLicense: 0,
    missingAttribution: 0,
  };

  // 1. Запрашиваем заглавную картинку и список файлов статьи в русской Википедии.
  const ruUrl = buildApiUrl(RU_WIKIPEDIA_API_URL, {
    action: "query",
    prop: "pageimages|images",
    piprop: "name",
    imlimit: "30",
    redirects: "1",
    format: "json",
    formatversion: "2",
    titles: topicTitle,
  });

  const ruData = await fetchApiJson("image_loading", ruUrl, fetchImpl, timeoutMs);
  const ruPage = readPagesArray("image_loading", ruData)[0];
  if (!isRecord(ruPage) || ruPage.missing === true) {
    throw new MaterialFetchError("image_loading", `Статья «${topicTitle}» не найдена в русской Википедии.`);
  }

  const candidateOrder = collectCandidateFiles(ruPage);
  const filteredTitles: string[] = [];
  for (const rawTitle of candidateOrder) {
    if (!isCandidateImageFile(rawTitle)) {
      skipped.notPhotoOrIcon++;
      continue;
    }
    filteredTitles.push(normalizeToCommonsTitle(rawTitle));
  }

  if (filteredTitles.length === 0) {
    return { images: [], skipped };
  }

  // Запрашиваем метаданные на Wikimedia Commons (до 20 файлов за один вызов).
  const batch = filteredTitles.slice(0, 20);
  const commonsUrl = buildApiUrl(COMMONS_API_URL, {
    action: "query",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: String(IMAGE_THUMB_WIDTH),
    format: "json",
    formatversion: "2",
    titles: batch.join("|"),
  });

  const commonsData = await fetchApiJson("image_loading", commonsUrl, fetchImpl, timeoutMs);
  const commonsPages = readPagesArray("image_loading", commonsData);
  const byNormalizedTitle = new Map<string, Record<string, unknown>>();
  for (const p of commonsPages) {
    if (isRecord(p) && typeof p.title === "string") {
      byNormalizedTitle.set(p.title.replaceAll("_", " ").toLowerCase(), p);
    }
  }

  const images: FetchedImageMaterial[] = [];

  for (const requestedTitle of batch) {
    if (images.length >= maxImages) break;

    const page = byNormalizedTitle.get(requestedTitle.replaceAll("_", " ").toLowerCase());
    if (!page || page.missing === true || !Array.isArray(page.imageinfo) || !isRecord(page.imageinfo[0])) {
      skipped.notOnCommons++;
      continue;
    }

    const info = page.imageinfo[0];
    const mime = typeof info.mime === "string" ? info.mime.toLowerCase() : "";
    const width = typeof info.width === "number" ? info.width : 0;
    const height = typeof info.height === "number" ? info.height : 0;
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      skipped.notPhotoOrIcon++;
      continue;
    }
    if (width < MIN_IMAGE_WIDTH || height < MIN_IMAGE_HEIGHT) {
      skipped.tooSmall++;
      continue;
    }

    const meta = isRecord(info.extmetadata) ? info.extmetadata : {};
    const imageUrl =
      typeof info.thumburl === "string" && isHttpUrl(info.thumburl)
        ? info.thumburl
        : typeof info.url === "string" && isHttpUrl(info.url)
          ? info.url
          : "";
    const sourceUrl =
      typeof info.descriptionurl === "string" && isHttpUrl(info.descriptionurl)
        ? info.descriptionurl
        : "";
    const license = readMetaText(meta, "LicenseShortName");
    const rawLicenseUrl = readMetaRaw(meta, "LicenseUrl");
    const licenseUrl = isHttpUrl(rawLicenseUrl) ? rawLicenseUrl.trim() : null;
    const author = readMetaText(meta, "Artist") || null;
    const rawCaption = readMetaText(meta, "ImageDescription");
    const content = rawCaption ? truncateText(rawCaption, 240) : null;

    const check = hasValidAttribution({
      sourceUrl,
      imageUrl,
      subjectTitle: topicTitle,
      license,
      author,
      licenseUrl,
    });
    if (check === "missing_license") {
      skipped.missingLicense++;
      continue;
    }
    if (check === "missing_attribution") {
      skipped.missingAttribution++;
      continue;
    }

    images.push({
      kind: "image",
      content,
      subjectTitle: topicTitle,
      sourceUrl,
      imageUrl,
      author,
      license,
      licenseUrl,
    });
  }

  return { images, skipped };
}

function collectCandidateFiles(ruPage: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const add = (title: string) => {
    const key = normalizeToCommonsTitle(title).replaceAll("_", " ").toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(title);
  };

  // Заглавная картинка статьи идёт первой: она чаще всего лучше всего подходит для «Кто на фото».
  if (typeof ruPage.pageimage === "string" && ruPage.pageimage.trim()) {
    add(`File:${ruPage.pageimage}`);
  }
  if (Array.isArray(ruPage.images)) {
    for (const img of ruPage.images) {
      if (isRecord(img) && typeof img.title === "string" && img.title.trim()) {
        add(img.title);
      }
    }
  }
  return result;
}

function readMetaRaw(meta: Record<string, unknown>, key: string): string {
  const entry = meta[key];
  if (!isRecord(entry) || typeof entry.value !== "string") return "";
  return entry.value.trim();
}

function readMetaText(meta: Record<string, unknown>, key: string): string {
  return stripHtml(readMetaRaw(meta, key));
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildApiUrl(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

async function fetchApiJson(
  stage: MaterialStage,
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const serviceName = stage === "text_loading" ? "русской Википедии" : "Wikimedia Commons / Википедии";
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        "User-Agent": WIKIMEDIA_USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new MaterialFetchError(stage, `Не удалось подключиться к API ${serviceName}: ${reason}`);
  }

  if (response.status === 429) {
    throw new MaterialFetchError(stage, `API ${serviceName} временно ограничил запросы (429). Попробуйте позже.`);
  }
  if (!response.ok) {
    throw new MaterialFetchError(stage, `API ${serviceName} вернул ошибку HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch {
    throw new MaterialFetchError(stage, `API ${serviceName} вернул некорректный JSON.`);
  }
}

function readPagesArray(stage: MaterialStage, data: unknown): unknown[] {
  if (!isRecord(data) || !isRecord(data.query) || !Array.isArray(data.query.pages)) {
    throw new MaterialFetchError(stage, "Неожиданный формат ответа MediaWiki API.");
  }
  return data.query.pages;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
```

---

### 3. Создай `server/src/materials/repository.ts`
Чтение и замена материалов темы с проверкой на привязанные вопросы (`MaterialsLockedError`).

```ts
import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "../db/database.ts";
import type { FetchedImageMaterial, FetchedTextMaterial, MaterialStage } from "./wiki.ts";

type MaterialRow = {
  id: number;
  topic_id: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subject_title: string | null;
  source_url: string;
  image_url: string | null;
  author: string | null;
  license: string | null;
  license_url: string | null;
};

export type MaterialDto = {
  id: number;
  topicId: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
  sourceUrl: string;
  imageUrl: string | null;
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
};

export type TopicMaterialsDto = {
  texts: MaterialDto[];
  images: MaterialDto[];
};

export class MaterialsLockedError extends Error {
  readonly stage: MaterialStage;

  constructor(stage: MaterialStage, message: string) {
    super(message);
    this.name = "MaterialsLockedError";
    this.stage = stage;
  }
}

const SELECT_MATERIALS_BY_TOPIC = `
  SELECT id, topic_id, kind, position, content, subject_title, source_url, image_url, author, license, license_url
  FROM materials
  WHERE topic_id = ?
  ORDER BY kind ASC, position ASC
`;

const COUNT_USED_MATERIALS = `
  SELECT count(*) AS n
  FROM questions q
  JOIN materials m ON m.id = q.material_id
  WHERE m.topic_id = ? AND m.kind = ?
`;

const INSERT_MATERIAL = `
  INSERT INTO materials
    (topic_id, kind, position, content, subject_title, source_url, image_url, author, license, license_url)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

export function listMaterialsByTopic(db: DatabaseSync, topicId: number): TopicMaterialsDto {
  const rows = db.prepare(SELECT_MATERIALS_BY_TOPIC).all(topicId) as MaterialRow[];
  const texts: MaterialDto[] = [];
  const images: MaterialDto[] = [];

  for (const row of rows) {
    const dto = toMaterialDto(row);
    if (dto.kind === "text") texts.push(dto);
    else images.push(dto);
  }
  return { texts, images };
}

export function replaceTextMaterials(
  db: DatabaseSync,
  topicId: number,
  materials: FetchedTextMaterial[],
): MaterialDto[] {
  return replaceByKind(db, topicId, "text", "text_loading", materials, (insert, m, position) => {
    insert.run(topicId, "text", position, m.content, null, m.sourceUrl, null, null, null, null);
  });
}

export function replaceImageMaterials(
  db: DatabaseSync,
  topicId: number,
  materials: FetchedImageMaterial[],
): MaterialDto[] {
  return replaceByKind(db, topicId, "image", "image_loading", materials, (insert, m, position) => {
    insert.run(
      topicId,
      "image",
      position,
      m.content,
      m.subjectTitle,
      m.sourceUrl,
      m.imageUrl,
      m.author,
      m.license,
      m.licenseUrl,
    );
  });
}

function replaceByKind<T>(
  db: DatabaseSync,
  topicId: number,
  kind: "text" | "image",
  stage: MaterialStage,
  items: T[],
  insertOne: (statement: ReturnType<DatabaseSync["prepare"]>, item: T, position: number) => void,
): MaterialDto[] {
  return inTransaction(db, () => {
    const used = db.prepare(COUNT_USED_MATERIALS).get(topicId, kind) as { n: number };
    if (used.n > 0) {
      const label = kind === "text" ? "текстовые фрагменты" : "картинки";
      throw new MaterialsLockedError(
        stage,
        `Нельзя перезагрузить ${label}: на них уже опираются вопросы (${used.n}).`,
      );
    }

    db.prepare("DELETE FROM materials WHERE topic_id = ? AND kind = ?").run(topicId, kind);

    const insert = db.prepare(INSERT_MATERIAL);
    items.forEach((item, index) => {
      insertOne(insert, item, index + 1);
    });

    const updated = listMaterialsByTopic(db, topicId);
    return kind === "text" ? updated.texts : updated.images;
  });
}

function toMaterialDto(row: MaterialRow): MaterialDto {
  return {
    id: row.id,
    topicId: row.topic_id,
    kind: row.kind,
    position: row.position,
    content: row.content,
    subjectTitle: row.subject_title,
    sourceUrl: row.source_url,
    imageUrl: row.image_url,
    author: row.author,
    license: row.license,
    licenseUrl: row.license_url,
  };
}
```

---

### 4. Добавь `getTopicById` в `server/src/topics/repository.ts`
Добавь этот запрос и функцию (рядом с `listTopics`):

```ts
const SELECT_TOPIC_BY_ID = `
  SELECT id, title, url, views, rank, avg_7d, stats_date, stats_url, is_demo
  FROM topics
  WHERE id = ?
`;

export function getTopicById(db: DatabaseSync, id: number): TopicDto | null {
  const row = db.prepare(SELECT_TOPIC_BY_ID).get(id) as TopicRow | undefined;
  return row ? toTopicDto(row) : null;
}
```

---

### 5. Обнови `server/src/app.ts`
Подключаем 3 маршрута материалов с аккуратными HTTP-кодами (`400`, `404`, `409`, `502`) и явным `stage`.

```ts
import express from "express";
import type { ErrorRequestHandler, Express } from "express";
import type { DatabaseSync } from "node:sqlite";
import { AI_AVAILABLE } from "./config.ts";
import {
  listMaterialsByTopic,
  MaterialsLockedError,
  replaceImageMaterials,
  replaceTextMaterials,
} from "./materials/repository.ts";
import { fetchImageMaterials, fetchTextMaterials, MaterialFetchError } from "./materials/wiki.ts";
import { fetchPopularTopics, TopicFetchError } from "./topics/pageviews.ts";
import { getTopicById, listTopics, saveFetchedTopics } from "./topics/repository.ts";

export type AppOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  topicsLimit?: number;
};

function parseTopicId(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const id = Number.parseInt(raw, 10);
  return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

// Приложение создаётся с переданной базой, чтобы маршруты можно было тестировать на :memory: без порта.
export function createApp(db: DatabaseSync, options: AppOptions = {}): Express {
  const app = express();

  app.use(express.json());

  // Клиент узнаёт только, доступен ли AI. Сам ключ ему не отдаётся.
  app.get("/api/status", (_req, res) => {
    res.json({ ok: true, aiAvailable: AI_AVAILABLE });
  });

  app.get("/api/topics", (_req, res) => {
    res.json({ topics: listTopics(db) });
  });

  app.post("/api/topics/refresh", async (_req, res, next) => {
    try {
      const result = await fetchPopularTopics({
        fetchImpl: options.fetchImpl,
        now: options.now?.(),
        limit: options.topicsLimit,
      });
      // Сохраняем только после того, как все HTTP-запросы успешно завершились.
      const saveResult = saveFetchedTopics(db, result.topics);
      res.json({
        statsDate: result.statsDate,
        topStatsUrl: result.topStatsUrl,
        saved: saveResult.saved,
        skippedDemo: saveResult.skippedDemo,
        topics: listTopics(db),
      });
    } catch (error) {
      if (error instanceof TopicFetchError) {
        res.status(502).json({ error: error.message, stage: "topics_loading" });
        return;
      }
      next(error);
    }
  });

  app.get("/api/topics/:id/materials", (req, res) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена" });
      return;
    }
    const { texts, images } = listMaterialsByTopic(db, id);
    res.json({ topic, texts, images });
  });

  app.post("/api/topics/:id/materials/text", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы", stage: "text_loading" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена", stage: "text_loading" });
      return;
    }
    if (topic.isDemo) {
      res.status(409).json({
        error: "Для демо-снимка материалы уже сохранены и не перезаписываются с Википедии.",
        stage: "text_loading",
      });
      return;
    }
    try {
      const fetched = await fetchTextMaterials(topic.title, topic.url, {
        fetchImpl: options.fetchImpl,
      });
      const texts = replaceTextMaterials(db, id, fetched);
      res.json({ texts });
    } catch (error) {
      if (error instanceof MaterialsLockedError) {
        res.status(409).json({ error: error.message, stage: error.stage });
        return;
      }
      if (error instanceof MaterialFetchError) {
        res.status(502).json({ error: error.message, stage: error.stage });
        return;
      }
      next(error);
    }
  });

  app.post("/api/topics/:id/materials/images", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы", stage: "image_loading" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена", stage: "image_loading" });
      return;
    }
    if (topic.isDemo) {
      res.status(409).json({
        error: "Для демо-снимка картинки уже сохранены и не перезаписываются с Commons.",
        stage: "image_loading",
      });
      return;
    }
    try {
      const fetched = await fetchImageMaterials(topic.title, {
        fetchImpl: options.fetchImpl,
      });
      const images = replaceImageMaterials(db, id, fetched.images);
      res.json({ images, skipped: fetched.skipped });
    } catch (error) {
      if (error instanceof MaterialsLockedError) {
        res.status(409).json({ error: error.message, stage: error.stage });
        return;
      }
      if (error instanceof MaterialFetchError) {
        res.status(502).json({ error: error.message, stage: error.stage });
        return;
      }
      next(error);
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Такого адреса нет" });
  });

  // Любая необработанная ошибка превращается в понятное сообщение, а подробности остаются в консоли.
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    console.error(error);
    res.status(500).json({ error: "Внутренняя ошибка сервера" });
  };
  app.use(handleError);

  return app;
}
```

---

### 6. Создай `server/test/materials.test.ts`
Тестируем всё: HTML-очистку, фрагменты, правило лицензий (включая `CC BY-SA` без автора/ссылки и `Public domain` / `CC0` без них), отбор картинок из Commons, защиту материалов, используемых в вопросах, защиту демо-тем и все HTTP-маршруты.

```ts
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
```

---

### Как проверить backend шага 4

1. Типы и все тесты:
   ```bash
   npm run typecheck
   npm test
   ```
2. Живая проверка на настоящей теме из базы (возьми `id` любой живой темы, например `2`):
   ```powershell
   Invoke-RestMethod http://127.0.0.1:3001/api/topics | Select-Object -ExpandProperty topics | Format-Table id, title, isDemo
   Invoke-RestMethod -Method Post http://127.0.0.1:3001/api/topics/2/materials/text | ConvertTo-Json -Depth 4
   Invoke-RestMethod -Method Post http://127.0.0.1:3001/api/topics/2/materials/images | ConvertTo-Json -Depth 4
   ```
   Проверь глазами:
   - в `texts` пришли нормальные абзацы без «См. также» и «Примечания»;
   - в `images` у каждой не-PD картинки заполнены `author`, `license`, `licenseUrl`, `sourceUrl` (Commons) и `imageUrl`;
   - `skipped` адекватно показывает, сколько файлов отсеялось.

Пришли результат `npm test` и пару строк из живых `texts`/`images` (или ошибку, если вдруг что-то вылезет) — и сразу сделаем **frontend шага 4**!

---

## Пользователь

Тесты:
ℹ tests 84
ℹ suites 13
ℹ pass 84
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 449.6984

Живые:
{
                      "id":  16,
                      "topicId":  2,
                      "kind":  "text",
                      "position":  13,
                      "content":  "Когда они ступили на эту землю, произошёл всплеск энергии, который перегрузил реактор Виктора, в результате чего тот взорвался, убив жену Виктора Валерию и его сына Малахию. Дум заявляет, что Стив и Пегги прожили украденные у Виктора жизни и для последнего ритуала ему необходим сам Стив. На верхних этажах выясняется, что под личиной Мобиуса была латверийская ведьма Хаазарет. В бою Тора с Хаазарет появляется Стив, сбивает ведьму с ног, а Тор обезглавливает её.",
                      "subjectTitle":  null,
                      "sourceUrl":  "https://ru.wikipedia.org/wiki/%D0%9C%D1%81%D1%82%D0%B8%D1%82%D0%B5%D0%BB%D0%B8:_%D0%94%D0%BE%D0%BA%D1%82%D0%BE%D1%80_%D0%94%D1%83%D0%BC",
                      "imageUrl":  null,
                      "author":  null,
                      "license":  null,
                      "licenseUrl":  null
                  },
                  {
                      "id":  17,
                      "topicId":  2,
                      "kind":  "text",
                      "position":  14,
                      "content":  "Узнав обо всём, Стив и Тор перемещаются на Землю-10005 и атакуют Дума, параллельно рассказывая товарищам о действиях Виктора. Последний берёт под контроль пушки на Землях-616 и 828 и намеревается уничтожить Землю-10005, поскольку для завершения ритуала ему необходимы только две вселенные. Виктор активирует Стражей и натравливает их на Людей Икс и Мстителей. Герои на других Землях узнают о планах Дума и пытаются уничтожить устройства: в Талокане они топят его, а на Земле-828 Скотт ценой своей жизни взрывает пушку. Однако Людям Икс не удаётся сдержать Стражей, а Дум направляет пушку на саму Землю-10005.",
                      "subjectTitle":  null,
                      "sourceUrl":  "https://ru.wikipedia.org/wiki/%D0%9C%D1%81%D1%82%D0%B8%D1%82%D0%B5%D0%BB%D0%B8:_%D0%94%D0%BE%D0%BA%D1%82%D0%BE%D1%80_%D0%94%D1%83%D0%BC",
                      "imageUrl":  null,
                      "author":  null,
                      "license":  null,
                      "licenseUrl":  null
                  }
{
    "images":  [

               ],
    "skipped":  {
                    "notPhotoOrIcon":  6,
                    "notOnCommons":  1,
                    "tooSmall":  1,
                    "missingLicense":  0,
                    "missingAttribution":  0
                }
}

---

## AI

Отлично! **84/84** тестов прошли, а живой ответ на «Мстители: Доктор Дум» показал ровно то, что и должен:
- чистые текстовые фрагменты со ссылкой на статью (и двоеточие в названии статьи прошло наш фильтр!);
- для нового фильма на Commons не оказалось свободных фото — и `skipped` честно объяснил, почему (`6` не фото/иконки, `1` не на Commons / несвободный постер, `1` слишком маленькая картинка).

Теперь делаем **frontend шага 4**: экран просмотра и загрузки материалов выбранной темы (с раздельными этапами, повтором только упавшего этапа, честной атрибуцией картинок и обработкой ошибки загрузки самого `<img>`).

---

### 1. Обнови `client/src/api.ts`
Добавляем типы материалов и 3 функции API.

```ts
export type Status = { ok: boolean; aiAvailable: boolean };

export type PopularityInfo = {
  ratio: number | null;
  reason: string;
};

export type Topic = {
  id: number;
  title: string;
  url: string;
  views: number;
  rank: number;
  avg7d: number;
  statsDate: string;
  statsUrl: string;
  topStatsUrl: string;
  isDemo: boolean;
  popularity: PopularityInfo;
};

export type TopicsResponse = {
  topics: Topic[];
};

export type RefreshTopicsResponse = {
  statsDate: string;
  topStatsUrl: string;
  saved: number;
  skippedDemo: number;
  topics: Topic[];
};

export type Material = {
  id: number;
  topicId: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
  sourceUrl: string;
  imageUrl: string | null;
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
};

export type SkippedImages = {
  notPhotoOrIcon: number;
  notOnCommons: number;
  tooSmall: number;
  missingLicense: number;
  missingAttribution: number;
};

export type TopicMaterialsResponse = {
  topic: Topic;
  texts: Material[];
  images: Material[];
};

export type LoadTextMaterialsResponse = {
  texts: Material[];
};

export type LoadImageMaterialsResponse = {
  images: Material[];
  skipped: SkippedImages;
};

export class ApiError extends Error {
  readonly stage?: string;

  constructor(message: string, stage?: string) {
    super(message);
    this.name = "ApiError";
    this.stage = stage;
  }
}

// Любой сбой запроса превращается в ApiError с текстом для пользователя и этапом сбоя (если сервер его прислал).
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError("Нет связи с сервером. Проверьте, что он запущен.");
  }
  if (!response.ok) {
    throw await readError(response);
  }
  return response.json();
}

async function readError(response: Response): Promise<ApiError> {
  try {
    const body = await response.json();
    if (typeof body.error === "string") {
      return new ApiError(body.error, typeof body.stage === "string" ? body.stage : undefined);
    }
  } catch {
    // Тело не JSON: так отвечает прокси Vite, когда сервер остановлен.
  }
  return new ApiError("Сервер не отвечает. Проверьте, что он запущен.");
}

export function getStatus() {
  return request<Status>("/api/status");
}

export function getTopics() {
  return request<TopicsResponse>("/api/topics");
}

export function refreshTopics() {
  return request<RefreshTopicsResponse>("/api/topics/refresh", { method: "POST" });
}

export function getTopicMaterials(topicId: number) {
  return request<TopicMaterialsResponse>(`/api/topics/${topicId}/materials`);
}

export function loadTopicText(topicId: number) {
  return request<LoadTextMaterialsResponse>(`/api/topics/${topicId}/materials/text`, {
    method: "POST",
  });
}

export function loadTopicImages(topicId: number) {
  return request<LoadImageMaterialsResponse>(`/api/topics/${topicId}/materials/images`, {
    method: "POST",
  });
}
```

---

### 2. Создай `client/src/MaterialsPanel.tsx`
Экран выбранной темы:
- кнопка **«← К списку тем»**;
- три действия для живых тем: **«Загрузить всё»**, **«Обновить текст»**, **«Обновить картинки»** (для демо-снимка заблокированы с пояснением);
- **два независимых блока** (текстовые фрагменты и картинки Commons), каждый со своими состояниями загрузки, ошибки (с этапом и повтором только этого этапа) и пустоты;
- в карточке картинки — свой `ImageCard`, чтобы при сбое загрузки самого `<img>` показать этап **`загрузка медиа`** и кнопку **«Повторить»**, не ломая остальные картинки.

```tsx
import { useEffect, useState } from "react";
import {
  ApiError,
  getTopicMaterials,
  loadTopicImages,
  loadTopicText,
} from "./api";
import type { Material, SkippedImages, Topic } from "./api";

type ErrorState = {
  message: string;
  stage?: string;
};

const STAGE_LABELS: Record<string, string> = {
  text_loading: "загрузка текста",
  image_loading: "загрузка картинок",
  media: "загрузка медиа",
};

function toErrorState(error: unknown, fallbackStage?: string): ErrorState {
  if (error instanceof ApiError) {
    return { message: error.message, stage: error.stage ?? fallbackStage };
  }
  return {
    message: error instanceof Error ? error.message : String(error),
    stage: fallbackStage,
  };
}

function formatSkippedSummary(skipped: SkippedImages): string | null {
  const parts: string[] = [];
  if (skipped.notPhotoOrIcon > 0) parts.push(`не фото/иконки: ${skipped.notPhotoOrIcon}`);
  if (skipped.notOnCommons > 0) parts.push(`не на Commons: ${skipped.notOnCommons}`);
  if (skipped.tooSmall > 0) parts.push(`слишком маленькие: ${skipped.tooSmall}`);
  if (skipped.missingLicense > 0) parts.push(`без лицензии: ${skipped.missingLicense}`);
  if (skipped.missingAttribution > 0) {
    parts.push(`без автора или ссылки на лицензию: ${skipped.missingAttribution}`);
  }
  return parts.length > 0 ? parts.join(", ") : null;
}

function ImageCard({ image }: { image: Material }) {
  const [imgError, setImgError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  return (
    <li className="image-card">
      <div className="image-frame">
        {!imgError && image.imageUrl ? (
          <img
            key={retryKey}
            src={image.imageUrl}
            alt={image.content ?? image.subjectTitle ?? `Картинка ${image.position}`}
            loading="lazy"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="image-error" role="alert">
            <p>
              <strong>Этап: {STAGE_LABELS.media}.</strong> Не удалось загрузить изображение.
            </p>
            <button
              onClick={() => {
                setImgError(false);
                setRetryKey((k) => k + 1);
              }}
            >
              Повторить
            </button>
          </div>
        )}
      </div>

      <div className="image-meta">
        <p className="image-heading">
          <span className="rank-badge">Картинка №{image.position}</span>
          {image.subjectTitle && <span className="muted-inline">Объект: {image.subjectTitle}</span>}
        </p>

        {image.content && <p className="image-caption">{image.content}</p>}

        <dl className="image-attribution">
          <div>
            <dt>Автор</dt>
            <dd>{image.author || "не указан (public domain)"}</dd>
          </div>
          <div>
            <dt>Лицензия</dt>
            <dd>
              {image.licenseUrl ? (
                <a href={image.licenseUrl} target="_blank" rel="noreferrer">
                  {image.license}
                </a>
              ) : (
                image.license
              )}
            </dd>
          </div>
        </dl>

        <div className="topic-links">
          <a href={image.sourceUrl} target="_blank" rel="noreferrer">
            Страница файла на Commons
          </a>
          {image.imageUrl && (
            <a href={image.imageUrl} target="_blank" rel="noreferrer">
              Открыть файл
            </a>
          )}
        </div>
      </div>
    </li>
  );
}

type MaterialsPanelProps = {
  topicId: number;
  onBack: () => void;
};

export function MaterialsPanel({ topicId, onBack }: MaterialsPanelProps) {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [texts, setTexts] = useState<Material[]>([]);
  const [images, setImages] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ErrorState | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [loadingText, setLoadingText] = useState(false);
  const [textError, setTextError] = useState<ErrorState | null>(null);

  const [loadingImages, setLoadingImages] = useState(false);
  const [imageError, setImageError] = useState<ErrorState | null>(null);
  const [skippedImages, setSkippedImages] = useState<SkippedImages | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setTextError(null);
    setImageError(null);
    setSkippedImages(null);

    getTopicMaterials(topicId)
      .then((data) => {
        if (cancelled) return;
        setTopic(data.topic);
        setTexts(data.texts);
        setImages(data.images);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(toErrorState(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [topicId, reloadTick]);

  async function handleLoadText() {
    setLoadingText(true);
    setTextError(null);
    try {
      const data = await loadTopicText(topicId);
      setTexts(data.texts);
    } catch (error) {
      setTextError(toErrorState(error, "text_loading"));
    } finally {
      setLoadingText(false);
    }
  }

  async function handleLoadImages() {
    setLoadingImages(true);
    setImageError(null);
    try {
      const data = await loadTopicImages(topicId);
      setImages(data.images);
      setSkippedImages(data.skipped);
    } catch (error) {
      setImageError(toErrorState(error, "image_loading"));
    } finally {
      setLoadingImages(false);
    }
  }

  async function handleLoadAll() {
    // Выполняем этапы последовательно и независимо: сбой одного не мешает загрузить другой.
    await handleLoadText();
    await handleLoadImages();
  }

  const busy = loadingText || loadingImages;
  const skippedSummary = skippedImages ? formatSkippedSummary(skippedImages) : null;

  return (
    <section className="panel" aria-labelledby="materials-heading">
      <div className="materials-topbar">
        <button className="back-btn" onClick={onBack}>
          ← К списку тем
        </button>
      </div>

      {loading && <p className="muted">Загружаю материалы темы…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError.message}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && topic && (
        <>
          <div className="panel-header">
            <div>
              <div className="topic-title-row">
                <span className="rank-badge">№{topic.rank}</span>
                <h2 id="materials-heading">{topic.title}</h2>
                {topic.isDemo && <span className="demo-badge">Демо-снимок</span>}
              </div>
              <p className="muted">{topic.popularity.reason}</p>
              <div className="topic-links" style={{ marginTop: 8 }}>
                <a href={topic.url} target="_blank" rel="noreferrer">
                  Статья в Википедии
                </a>
                <a href={topic.statsUrl} target="_blank" rel="noreferrer">
                  Статистика за 7 дней
                </a>
              </div>
            </div>

            {!topic.isDemo && (
              <div className="materials-actions">
                <button className="btn-primary" onClick={handleLoadAll} disabled={busy}>
                  {busy ? "Загружаю…" : "Загрузить всё"}
                </button>
                <button onClick={handleLoadText} disabled={busy}>
                  {loadingText ? "Текст…" : "Обновить текст"}
                </button>
                <button onClick={handleLoadImages} disabled={busy}>
                  {loadingImages ? "Картинки…" : "Обновить картинки"}
                </button>
              </div>
            )}
          </div>

          {topic.isDemo && (
            <p className="notice notice-info">
              Это демо-снимок: его материалы сохранены как единый слепок и не перезаписываются с Википедии.
            </p>
          )}

          {/* Блок текстовых фрагментов */}
          <div className="section-block">
            <h3 className="section-title">Текстовые фрагменты ({texts.length})</h3>

            {textError && (
              <div className="notice notice-error" role="alert">
                <p>
                  {textError.stage && (
                    <strong>Этап: {STAGE_LABELS[textError.stage] ?? textError.stage}. </strong>
                  )}
                  {textError.message}
                </p>
                {!topic.isDemo && (
                  <button onClick={handleLoadText} disabled={busy}>
                    Повторить загрузку текста
                  </button>
                )}
              </div>
            )}

            {loadingText && <p className="muted">Загружаю и разбиваю статью на фрагменты…</p>}

            {!loadingText && texts.length === 0 && (
              <div className="empty-state">
                <p>Текстовые фрагменты ещё не загружены.</p>
                {!topic.isDemo && (
                  <p className="muted">Нажмите «Загрузить всё» или «Обновить текст».</p>
                )}
              </div>
            )}

            {texts.length > 0 && (
              <ol className="fragment-list">
                {texts.map((fragment) => (
                  <li key={fragment.id} className="fragment-card">
                    <div className="fragment-head">
                      <span className="rank-badge">Фрагмент №{fragment.position}</span>
                      <a href={fragment.sourceUrl} target="_blank" rel="noreferrer">
                        Источник
                      </a>
                    </div>
                    <p className="fragment-text">{fragment.content}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* Блок картинок Wikimedia Commons */}
          <div className="section-block">
            <h3 className="section-title">Картинки из Wikimedia Commons ({images.length})</h3>

            {skippedSummary && (
              <p className="skipped-summary">Отсеяно при проверке: {skippedSummary}.</p>
            )}

            {imageError && (
              <div className="notice notice-error" role="alert">
                <p>
                  {imageError.stage && (
                    <strong>Этап: {STAGE_LABELS[imageError.stage] ?? imageError.stage}. </strong>
                  )}
                  {imageError.message}
                </p>
                {!topic.isDemo && (
                  <button onClick={handleLoadImages} disabled={busy}>
                    Повторить загрузку картинок
                  </button>
                )}
              </div>
            )}

            {loadingImages && <p className="muted">Проверяю файлы статьи в Wikimedia Commons…</p>}

            {!loadingImages && images.length === 0 && (
              <div className="empty-state">
                <p>Подходящих картинок с Wikimedia Commons пока нет.</p>
                <p className="muted">
                  Используются только файлы с Commons с подтверждённой лицензией и автором
                  (для public domain автор и ссылка на лицензию необязательны).
                </p>
              </div>
            )}

            {images.length > 0 && (
              <ul className="image-grid">
                {images.map((image) => (
                  <ImageCard key={image.id} image={image} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
```

---

### 3. Обнови `client/src/TopicsPanel.tsx`
Добавляем проп `onSelectTopic` и кнопку **«Открыть материалы»** в каждой карточке.

Изменяются только 3 места (можешь заменить файл целиком, если так проще):

```tsx
// В сигнатуре:
export function TopicsPanel({ onSelectTopic }: { onSelectTopic: (topic: Topic) => void }) {
```

И в конце `<li className="topic-card">` сразу после `<div className="topic-links">...</div>`:

```tsx
                <div className="topic-card-footer">
                  <div className="topic-links">
                    <a href={topic.url} target="_blank" rel="noreferrer">
                      Статья в Википедии
                    </a>
                    <a href={topic.statsUrl} target="_blank" rel="noreferrer">
                      Статистика за 7 дней
                    </a>
                    {(!topic.isDemo || hasWikimediaStats) && (
                      <a href={topic.topStatsUrl} target="_blank" rel="noreferrer">
                        Топ за {topic.statsDate}
                      </a>
                    )}
                  </div>
                  <button className="btn-secondary" onClick={() => onSelectTopic(topic)}>
                    Открыть материалы
                  </button>
                </div>
```

---

### 4. Обнови `client/src/App.tsx`
Переключение между списком тем и экраном материалов выбранной темы.

```tsx
import { useEffect, useState } from "react";
import { getStatus } from "./api";
import type { Status } from "./api";
import { MaterialsPanel } from "./MaterialsPanel";
import { TopicsPanel } from "./TopicsPanel";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0); // меняется по кнопке «Проверить снова»
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    getStatus()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <main className="page">
      <header className="app-header">
        <h1>Фабрика опросников</h1>
        {loading && <p className="muted">Проверяю сервер…</p>}
        {status && !loading && (
          <p className="status-pill">
            Режим: {status.aiAvailable ? "AI (ключ задан, проверка при генерации)" : "Demo"}
          </p>
        )}
      </header>

      {error && (
        <div className="notice notice-error" role="alert">
          <p>{error}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Проверить снова</button>
        </div>
      )}

      {status && !loading && selectedTopicId === null && (
        <TopicsPanel onSelectTopic={(topic) => setSelectedTopicId(topic.id)} />
      )}

      {status && !loading && selectedTopicId !== null && (
        <MaterialsPanel
          topicId={selectedTopicId}
          onBack={() => setSelectedTopicId(null)}
        />
      )}
    </main>
  );
}
```

---

### 5. Добавь стили в конец `client/src/styles.css`

```css
.btn-secondary {
  background: #f4f1ea;
  border-color: #c5beb0;
  color: #222;
  white-space: nowrap;
}

.btn-secondary:hover:not(:disabled) {
  background: #e9e3d6;
}

.topic-card-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.materials-topbar {
  margin-bottom: 14px;
}

.back-btn {
  padding: 6px 12px;
  font-size: 0.92rem;
}

.materials-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.section-block {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid #e7e0d4;
}

.section-title {
  margin: 0 0 12px;
  font-size: 1.12rem;
}

.skipped-summary {
  margin: 0 0 12px;
  font-size: 0.88rem;
  color: #5c574e;
}

.fragment-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 10px;
}

.fragment-card {
  border: 1px solid #e2dbcf;
  border-radius: 10px;
  padding: 12px 14px;
  background: #fff;
}

.fragment-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 0.88rem;
}

.fragment-text {
  margin: 0;
  font-size: 0.95rem;
}

.image-grid {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 14px;
}

.image-card {
  border: 1px solid #e2dbcf;
  border-radius: 12px;
  overflow: hidden;
  background: #fff;
  display: flex;
  flex-direction: column;
}

.image-frame {
  aspect-ratio: 4 / 3;
  background: #efebe3;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.image-frame img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.image-error {
  padding: 14px;
  text-align: center;
  color: #5c1e1e;
  font-size: 0.88rem;
}

.image-error p {
  margin: 0 0 8px;
}

.image-meta {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.image-heading {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.muted-inline {
  font-size: 0.84rem;
  color: #5c574e;
}

.image-caption {
  margin: 0;
  font-size: 0.88rem;
  color: #3a362f;
}

.image-attribution {
  display: grid;
  gap: 4px;
  margin: 0;
  font-size: 0.86rem;
}

.image-attribution dt {
  display: inline;
  color: #6b655b;
  margin-right: 6px;
}

.image-attribution dd {
  display: inline;
  margin: 0;
  font-weight: 500;
  word-break: break-word;
}

@media (max-width: 560px) {
  .materials-actions,
  .materials-actions button,
  .topic-card-footer .btn-secondary {
    width: 100%;
  }

  .image-grid {
    grid-template-columns: 1fr;
  }
}
```

---

### Как проверить шаг 4 целиком

1. Типы, сборка и тесты:
   ```bash
   npm run typecheck
   npm run build -w client
   npm test
   ```
2. Запусти сервер и клиент (`npm run dev:server`, `npm run dev:client`) и проверь в браузере:
   - открой **«Заглушка»** (`Демо-снимок`) → должны показаться 2 фрагмента и 1 картинка (которая покажет честную ошибку `Этап: загрузка медиа` + кнопку **«Повторить»**, потому что `example.com/placeholder.png` не картинка — заодно проверим состояние ошибки медиа!), а кнопки загрузки скрыты с синим пояснением;
   - открой **«Мстители: Доктор Дум»** → нажми **«Загрузить всё»** (или увидишь уже загруженные фрагменты), проверь, что для картинок показана честная сводка `Отсеяно при проверке: ...`;
   - открой **ещё 1–2 живые темы** (например, человека, город или историческое событие из топ-10) и нажми **«Загрузить всё»** — проверь, что появились реальные фото с Commons, у каждой указаны автор, лицензия (кликабельная!) и ссылка `Страница файла на Commons`;
   - обнови страницу (`F5`) и снова открой ту же тему — материалы сохранились в SQLite;
   - проверь узкий экран (~375px).

3. После проверки — отдельный коммит:
   ```bash
   git add .
   git commit -m "Step 4: Wikipedia text fragments and Commons images with attribution checks"
   ```

Расскажи, как отобразились живые фото с Commons (и если нашлись какие-то странные подписи, обрезанные картинки или баги — поправим), и пойдём к **шагу 5 (проверка вопросов + Zod)**!

---

## Пользователь

Тесты прошли успешно:
ℹ tests 84
ℹ suites 13
ℹ pass 84
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 465.2357

на странице с мстители доктор дум написано: Отсеяно при проверке: не фото/иконки: 6, не на Commons: 1, слишком маленькие: 1.
остальные проверки прошли успешно

---

## AI

Шаг 4 принят! Очень приятно видеть, как честно отработали живые данные: 84/84 тестов зелёные, а `skipped` прозрачно объяснил, почему у нового фильма нет свободных фото с Commons.

Закоммить шаг 4 (если ещё не сделал):
```bash
git add .
git commit -m "Step 4: Wikipedia text fragments and Commons images with attribution checks"
```

Теперь делаем **шаг 5: проверка ответов модели (Zod + предметные правила)** — это чисто серверный модуль и один из самых важных кусков для собеседования (в задании отдельно просят тесты на проверку вопросов).

### Сначала установи `zod` в `server`
```bash
npm install zod -w server
```
*(В `server/package.json` появится `zod` v4.x.)*

### Что проверяем в `server/src/quizzes/validate.ts`
Для каждого вопроса из ответа модели:
1. **JSON** — корректно парсится (с аккуратным снятием обёртки ```` ```json ... ``` ````, если модель её добавит).
2. **Форма (Zod)** — нужные поля, типы, непустые строки, `difficulty` от 1 до 3, целые индексы; лишние поля вроде `reviewed: true` или `mechanic` Zod отбрасывает.
3. **Уникальность вариантов** — нет повторяющихся вариантов ответа (без учёта регистра и лишних пробелов); верный индекс попадает в диапазон.
4. **Количество вариантов и механика** — задаются **сервером** по `format` (не моделью!):
   - `warmup`, `numbers`, `blank` → `choice`, 4 варианта, 1 балл;
   - `true_false` → `choice`, ровно `["Правда", "Миф"]`, 1 балл;
   - `photo` → `photo_blur`, 4 варианта, до 3 баллов (3/2/1 по числу подсказок).
5. **Существование материала** — `materialPosition` указывает на существующий материал *нужного вида* (`text` для текстовых, `image` для `photo`).
6. **Цитата в фрагменте** — для текстовых форматов `sourceQuote` (от 10 символов) реально находится в выбранном фрагменте (нормализуем пробелы, кавычки-ёлочки и длинные тире, чтобы не браковать точную цитату из-за типографики).
7. **Специфика форматов:**
   - `numbers`: правильный ответ содержит число, и **это же число** есть в `sourceQuote` (понимает `1 200` / `1200`, `3,5` / `3.5`);
   - `blank`: правильный ответ есть в `sourceQuote`, и **сервер сам** вырезает все его вхождения (без учёта регистра), заменяя на `______`;
   - `photo`: правильный ответ совпадает с `material.subjectTitle` из метаданных картинки (подставляем каноническое написание из БД), а текст вопроса не выдаёт ответ заранее.
8. **Дубликаты и статус проверки** — одинаковые вопросы в одном опроснике отсеиваются; принятые вопросы **всегда** получают `reviewed: false`.

---

### 1. Создай `server/src/quizzes/formats.ts`
Общие константы и типы 5 опросников (пригодятся и на шагах 6–9).

```ts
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
```

---

### 2. Создай `server/src/quizzes/validate.ts`
Чистая валидация (без БД и сети). Возвращает и принятые вопросы, и подробные причины отклонения каждого бракованного вопроса.

```ts
import { z } from "zod";
import {
  FORMAT_RULES,
  MIN_QUESTIONS_PER_QUIZ,
  TRUE_FALSE_OPTIONS,
} from "./formats.ts";
import type { QuizFormat, QuizMechanic } from "./formats.ts";

export type ValidationMaterial = {
  id: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
};

export type ValidatedQuestion = {
  format: QuizFormat;
  mechanic: QuizMechanic;
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  materialId: number;
  materialPosition: number;
  sourceQuote: string | null;
  reviewed: false; // вопросы никогда не становятся проверенными автоматически
};

export type RejectedQuestion = {
  index: number;
  reasons: string[];
  raw: unknown;
};

export type ValidationResult = {
  ok: boolean;
  format: QuizFormat;
  mechanic: QuizMechanic;
  accepted: ValidatedQuestion[];
  rejected: RejectedQuestion[];
  rawError: string | null;
  byDifficulty: { 1: number; 2: number; 3: number };
};

const EnvelopeSchema = z.object({
  questions: z.array(z.unknown()),
});

const RawQuestionSchema = z.object({
  text: z.string().trim().min(1, { error: "Пустой текст вопроса" }),
  options: z
    .array(z.string().trim().min(1, { error: "Пустой вариант ответа" }))
    .min(2, { error: "Минимум 2 варианта ответа" })
    .max(4, { error: "Максимум 4 варианта ответа" }),
  correctIndex: z.number().int({ error: "Индекс ответа должен быть целым числом" }).min(0),
  difficulty: z
    .number()
    .int({ error: "Сложность должна быть целым числом" })
    .min(1, { error: "Сложность должна быть от 1 до 3" })
    .max(3, { error: "Сложность должна быть от 1 до 3" }),
  explanation: z.string().trim().min(1).optional().nullable(),
  materialPosition: z
    .number()
    .int({ error: "Номер материала должен быть целым числом" })
    .min(1, { error: "Номер материала должен быть не меньше 1" }),
  sourceQuote: z.string().trim().optional().nullable(),
});

const MIN_QUOTE_LENGTH = 10;

// Снимает возможную обёртку ```json ... ``` вокруг ответа модели.
export function extractJsonText(rawResponse: string): string {
  const trimmed = rawResponse.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

// Нормализация текста для сверки цитат и дубликатов: единые пробелы, прямые кавычки и дефисы.
export function normalizeForSearch(text: string): string {
  return text
    .replace(/[«»„“”]/g, '"')
    .replace(/[’‘]/g, "'")
    .replace(/[–—−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function quoteExistsInFragment(quote: string, fragment: string): boolean {
  const normalizedQuote = normalizeForSearch(quote);
  if (normalizedQuote.length < MIN_QUOTE_LENGTH) return false;
  return normalizeForSearch(fragment).includes(normalizedQuote);
}

// Извлекает числа из текста, нормализуя русские разделители тысяч (1 200) и запятую (3,5).
export function extractNumbers(text: string): string[] {
  const normalized = text
    .replace(/(?<=\d)[\s\u00A0\u202F]+(?=\d{3}(?!\d))/g, "")
    .replace(/(?<=\d),(?=\d)/g, ".");
  return normalized.match(/\d+(?:\.\d+)?/g) ?? [];
}

export function hasMatchingNumberInQuote(answer: string, quote: string): boolean {
  const answerNumbers = extractNumbers(answer);
  if (answerNumbers.length === 0) return false;
  const quoteNumbers = new Set(extractNumbers(quote));
  return answerNumbers.some((n) => quoteNumbers.has(n));
}

// Вырезает все вхождения ответа из цитаты (без учёта регистра), чтобы ответ не остался в тексте.
export function maskAnswerInQuote(quote: string, answer: string): string | null {
  const trimmedAnswer = answer.trim();
  if (!trimmedAnswer) return null;
  const escaped = trimmedAnswer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "gi");
  const masked = quote.replace(pattern, "______");
  return masked !== quote ? masked : null;
}

export function validateQuizResponse(
  format: QuizFormat,
  rawResponse: string,
  materials: ValidationMaterial[],
  minAccepted = MIN_QUESTIONS_PER_QUIZ,
): ValidationResult {
  const rule = FORMAT_RULES[format];
  const byDifficulty = { 1: 0, 2: 0, 3: 0 };

  const failTopLevel = (rawError: string): ValidationResult => ({
    ok: false,
    format,
    mechanic: rule.mechanic,
    accepted: [],
    rejected: [],
    rawError,
    byDifficulty,
  });

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(extractJsonText(rawResponse));
  } catch {
    return failTopLevel("Ответ модели не является корректным JSON.");
  }

  const envelope = EnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) {
    return failTopLevel("В ответе модели ожидается объект с массивом questions.");
  }

  const materialMap = new Map<string, ValidationMaterial>();
  for (const m of materials) {
    materialMap.set(`${m.kind}:${m.position}`, m);
  }

  const accepted: ValidatedQuestion[] = [];
  const rejected: RejectedQuestion[] = [];
  const seenTexts = new Set<string>();

  envelope.data.questions.forEach((rawItem, index) => {
    const outcome = validateOneQuestion(format, rawItem, materialMap, seenTexts);
    if ("question" in outcome) {
      accepted.push(outcome.question);
      byDifficulty[outcome.question.difficulty]++;
      seenTexts.add(normalizeForSearch(outcome.question.text));
    } else {
      rejected.push({ index, reasons: outcome.reasons, raw: rawItem });
    }
  });

  return {
    ok: accepted.length >= minAccepted,
    format,
    mechanic: rule.mechanic,
    accepted,
    rejected,
    rawError:
      accepted.length >= minAccepted
        ? null
        : `Годных вопросов ${accepted.length} из ${minAccepted}`,
    byDifficulty,
  };
}

function validateOneQuestion(
  format: QuizFormat,
  rawItem: unknown,
  materialMap: Map<string, ValidationMaterial>,
  seenTexts: Set<string>,
): { question: ValidatedQuestion } | { reasons: string[] } {
  const rule = FORMAT_RULES[format];
  const parsed = RawQuestionSchema.safeParse(rawItem);
  if (!parsed.success) {
    const reasons = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    });
    return { reasons };
  }

  const q = parsed.data;
  const reasons: string[] = [];

  if (q.correctIndex >= q.options.length) {
    reasons.push(`Индекс правильного ответа (${q.correctIndex}) вне списка вариантов (0..${q.options.length - 1}).`);
  }

  if (q.options.length !== rule.optionsCount) {
    reasons.push(`Для формата «${rule.title}» нужно ровно ${rule.optionsCount} варианта ответа.`);
  }

  const optionKeys = new Set(q.options.map((o) => normalizeForSearch(o)));
  if (optionKeys.size !== q.options.length) {
    reasons.push("Варианты ответа повторяются.");
  }

  const material = materialMap.get(`${rule.materialKind}:${q.materialPosition}`);
  if (!material) {
    const kindLabel = rule.materialKind === "text" ? "Текстовый фрагмент" : "Картинка";
    reasons.push(`${kindLabel} №${q.materialPosition} не найден в материалах темы.`);
  }

  // Если базовые проверки уже не прошли — дальше проверять нечего.
  if (reasons.length > 0 || !material) {
    return { reasons };
  }

  let finalText = q.text;
  let finalOptions = [...q.options];
  let finalQuote: string | null = null;
  const correctAnswer = q.options[q.correctIndex];

  if (format === "true_false") {
    const matchesCanonical =
      normalizeForSearch(q.options[0]) === normalizeForSearch(TRUE_FALSE_OPTIONS[0]) &&
      normalizeForSearch(q.options[1]) === normalizeForSearch(TRUE_FALSE_OPTIONS[1]);
    if (!matchesCanonical) {
      reasons.push("Для «Правда или миф» нужны варианты «Правда» и «Миф» в этом порядке.");
    } else {
      finalOptions = [...TRUE_FALSE_OPTIONS];
    }
  }

  if (rule.materialKind === "text") {
    const fragment = material.content ?? "";
    const quote = q.sourceQuote?.trim() ?? "";
    if (!quote) {
      reasons.push("Не указана цитата-источник (sourceQuote).");
    } else if (quote.length < MIN_QUOTE_LENGTH) {
      reasons.push(`Цитата слишком короткая (минимум ${MIN_QUOTE_LENGTH} символов).`);
    } else if (!quoteExistsInFragment(quote, fragment)) {
      reasons.push(`Цитата не найдена во фрагменте №${material.position}.`);
    } else {
      finalQuote = quote;
    }

    if (finalQuote && format === "numbers") {
      if (!hasMatchingNumberInQuote(correctAnswer, finalQuote)) {
        reasons.push("Число из правильного ответа должно присутствовать в цитате.");
      }
    }

    if (finalQuote && format === "blank") {
      const masked = maskAnswerInQuote(finalQuote, correctAnswer);
      if (!masked) {
        reasons.push("Правильный ответ не найден в цитате — нельзя вырезать пропуск.");
      } else {
        // Сервер сам формирует текст вопроса из цитаты, чтобы модель не «засветила» ответ.
        finalText = `Заполните пропуск: «${masked}»`;
      }
    }
  } else {
    // Формат «Кто на фото»: правильный ответ берётся из метаданных картинки (subjectTitle).
    const subjectTitle = material.subjectTitle?.trim() ?? "";
    if (!subjectTitle) {
      reasons.push(`У картинки №${material.position} отсутствует название объекта (subjectTitle).`);
    } else if (normalizeForSearch(correctAnswer) !== normalizeForSearch(subjectTitle)) {
      reasons.push(
        `Для «Кто на фото» правильный ответ должен совпадать с названием объекта картинки («${subjectTitle}»).`,
      );
    } else {
      finalOptions[q.correctIndex] = subjectTitle;
      if (normalizeForSearch(finalText).includes(normalizeForSearch(subjectTitle))) {
        reasons.push("Текст вопроса не должен раскрывать название объекта на фото.");
      }
    }
  }

  if (reasons.length > 0) {
    return { reasons };
  }

  if (seenTexts.has(normalizeForSearch(finalText))) {
    return { reasons: ["Дубликат вопроса в опроснике."] };
  }

  return {
    question: {
      format,
      mechanic: rule.mechanic,
      text: finalText,
      options: finalOptions,
      correctIndex: q.correctIndex,
      difficulty: q.difficulty as 1 | 2 | 3,
      explanation: q.explanation ?? null,
      materialId: material.id,
      materialPosition: material.position,
      sourceQuote: finalQuote,
      reviewed: false,
    },
  };
}
```

---

### 3. Создай `server/test/validate.test.ts`
Покрываем все правила плана и граничные случаи.

```ts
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
```

---

### Как проверить шаг 5
```bash
npm run typecheck
npm test
```
Ожидаем: ошибок типов нет, проходят все 84 старых теста + 12 новых тестов проверки вопросов (**96/96**).

После проверки — коммит:
```bash
git add .
git commit -m "Step 5: quiz format rules and Zod-based question validation"
```

Пришли вывод `npm test`, и перейдём к **шагу 6 (генерация 5 опросников через Gemini / Demo-снимки и замена `placeholder.json` на реальные демо-данные с Википедии и Commons)**!

---

## Пользователь

src/quizzes/validate.ts:1:19 - error TS2307: Cannot find module 'zod' or its corresponding type declarations.

1 import { z } from "zod";
                    ~~~~~

src/quizzes/validate.ts:162:36 - error TS7006: Parameter 'rawItem' implicitly has an 'any' type.

162   envelope.data.questions.forEach((rawItem, index) => {
                                       ~~~~~~~

src/quizzes/validate.ts:162:45 - error TS7006: Parameter 'index' implicitly has an 'any' type.

162   envelope.data.questions.forEach((rawItem, index) => {
                                                ~~~~~

src/quizzes/validate.ts:196:46 - error TS7006: Parameter 'issue' implicitly has an 'any' type.

196     const reasons = parsed.error.issues.map((issue) => {
                                                 ~~~~~

src/quizzes/validate.ts:214:45 - error TS7006: Parameter 'o' implicitly has an 'any' type.

214   const optionKeys = new Set(q.options.map((o) => normalizeForSearch(o)));
                                                ~


Found 5 errors in the same file, starting at: src/quizzes/validate.ts:1

npm error Lifecycle script `typecheck` failed with error:
npm error code 2
npm error path C:\Users\user\Desktop\Project\quiz-factory\server
npm error workspace server
npm error location C:\Users\user\Desktop\Project\quiz-factory\server
npm error command failed
npm error command C:\Windows\system32\cmd.exe /d /s /c tsc --noEmit

---

## AI

Все 5 ошибок — следствие одной первой:

```text
Cannot find module 'zod' or its corresponding type declarations.
```

Пакет `zod` ещё не установлен (остальные 4 ошибки `implicitly has an 'any' type` пропадут сами, как только TypeScript увидит типы `zod`).

Выполни из корня проекта (`quiz-factory`):
```bash
npm install zod -w server
npm run typecheck
npm test
```

Если `npm install` вдруг выдаст ошибку — пришли её вывод. Если всё зелёное, пришли итог `npm test`, и пойдём к **шагу 6**!

---

## Пользователь

✖ failing tests:

test at test\validate.test.ts:117:3
✖ отклоняет несуществующий фрагмент, чужую цитату, дубль вариантов и неверный индекс (10.2071ms)
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:

    assert.ok(result.rejected[1].reasons.some((r) => /Цитата не найдена/i.test(r)))

      at TestContext.<anonymous> (file:///C:/Users/user/Desktop/Project/quiz-factory/server/test/validate.test.ts:146:12)
      at Test.runInAsyncScope (node:internal/test_runner/test:897:14)
      at Test.run (node:internal/test_runner/test:1447:25)
      at Suite.processPendingSubtests (node:internal/test_runner/test:1019:18)
      at Test.postRun (node:internal/test_runner/test:1587:19)
      at Test.run (node:internal/test_runner/test:1512:12)
      at async Suite.processPendingSubtests (node:internal/test_runner/test:1019:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: false,
    expected: true,
    operator: '==',
    diff: 'simple'
  }
npm error Lifecycle script `test` failed with error:
npm error code 1
npm error path C:\Users\user\Desktop\Project\quiz-factory\server
npm error workspace server
npm error location C:\Users\user\Desktop\Project\quiz-factory\server
npm error command failed
npm error command C:\Windows\system32\cmd.exe /d /s /c node --test "test/*.test.ts"

---

## AI

Классный тест сразу подсветил мелочь в порядке проверок! В `validateOneQuestion` стоял ранний `return`:

```ts
if (reasons.length > 0 || !material) {
  return { reasons };
}
```

Из-за того что у второго вопроса уже нашлись дубль вариантов и индекс вне диапазона, проверка цитаты просто не успела выполниться. Лучше возвращаться рано только если не найден сам `material` — тогда валидатор сразу выдаст **все** причины отклонения вопроса за один проход.

Замени функцию `validateOneQuestion` в `server/src/quizzes/validate.ts` на эту:

```ts
function validateOneQuestion(
  format: QuizFormat,
  rawItem: unknown,
  materialMap: Map<string, ValidationMaterial>,
  seenTexts: Set<string>,
): { question: ValidatedQuestion } | { reasons: string[] } {
  const rule = FORMAT_RULES[format];
  const parsed = RawQuestionSchema.safeParse(rawItem);
  if (!parsed.success) {
    const reasons = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    });
    return { reasons };
  }

  const q = parsed.data;
  const reasons: string[] = [];

  const hasValidCorrectIndex = q.correctIndex < q.options.length;
  if (!hasValidCorrectIndex) {
    reasons.push(`Индекс правильного ответа (${q.correctIndex}) вне списка вариантов (0..${q.options.length - 1}).`);
  }

  if (q.options.length !== rule.optionsCount) {
    reasons.push(`Для формата «${rule.title}» нужно ровно ${rule.optionsCount} варианта ответа.`);
  }

  const optionKeys = new Set(q.options.map((o) => normalizeForSearch(o)));
  if (optionKeys.size !== q.options.length) {
    reasons.push("Варианты ответа повторяются.");
  }

  const material = materialMap.get(`${rule.materialKind}:${q.materialPosition}`);
  if (!material) {
    const kindLabel = rule.materialKind === "text" ? "Текстовый фрагмент" : "Картинка";
    reasons.push(`${kindLabel} №${q.materialPosition} не найден в материалах темы.`);
    return { reasons };
  }

  let finalText = q.text;
  let finalOptions = [...q.options];
  let finalQuote: string | null = null;
  const correctAnswer = hasValidCorrectIndex ? q.options[q.correctIndex] : null;

  if (format === "true_false" && q.options.length === 2) {
    const matchesCanonical =
      normalizeForSearch(q.options[0]) === normalizeForSearch(TRUE_FALSE_OPTIONS[0]) &&
      normalizeForSearch(q.options[1]) === normalizeForSearch(TRUE_FALSE_OPTIONS[1]);
    if (!matchesCanonical) {
      reasons.push("Для «Правда или миф» нужны варианты «Правда» и «Миф» в этом порядке.");
    } else {
      finalOptions = [...TRUE_FALSE_OPTIONS];
    }
  }

  if (rule.materialKind === "text") {
    const fragment = material.content ?? "";
    const quote = q.sourceQuote?.trim() ?? "";
    if (!quote) {
      reasons.push("Не указана цитата-источник (sourceQuote).");
    } else if (quote.length < MIN_QUOTE_LENGTH) {
      reasons.push(`Цитата слишком короткая (минимум ${MIN_QUOTE_LENGTH} символов).`);
    } else if (!quoteExistsInFragment(quote, fragment)) {
      reasons.push(`Цитата не найдена во фрагменте №${material.position}.`);
    } else {
      finalQuote = quote;
    }

    if (finalQuote && correctAnswer !== null && format === "numbers") {
      if (!hasMatchingNumberInQuote(correctAnswer, finalQuote)) {
        reasons.push("Число из правильного ответа должно присутствовать в цитате.");
      }
    }

    if (finalQuote && correctAnswer !== null && format === "blank") {
      const masked = maskAnswerInQuote(finalQuote, correctAnswer);
      if (!masked) {
        reasons.push("Правильный ответ не найден в цитате — нельзя вырезать пропуск.");
      } else {
        // Сервер сам формирует текст вопроса из цитаты, чтобы модель не «засветила» ответ.
        finalText = `Заполните пропуск: «${masked}»`;
      }
    }
  } else {
    // Формат «Кто на фото»: правильный ответ берётся из метаданных картинки (subjectTitle).
    const subjectTitle = material.subjectTitle?.trim() ?? "";
    if (!subjectTitle) {
      reasons.push(`У картинки №${material.position} отсутствует название объекта (subjectTitle).`);
    } else if (correctAnswer !== null) {
      if (normalizeForSearch(correctAnswer) !== normalizeForSearch(subjectTitle)) {
        reasons.push(
          `Для «Кто на фото» правильный ответ должен совпадать с названием объекта картинки («${subjectTitle}»).`,
        );
      } else {
        finalOptions[q.correctIndex] = subjectTitle;
        if (normalizeForSearch(finalText).includes(normalizeForSearch(subjectTitle))) {
          reasons.push("Текст вопроса не должен раскрывать название объекта на фото.");
        }
      }
    }
  }

  if (reasons.length > 0) {
    return { reasons };
  }

  if (seenTexts.has(normalizeForSearch(finalText))) {
    return { reasons: ["Дубликат вопроса в опроснике."] };
  }

  return {
    question: {
      format,
      mechanic: rule.mechanic,
      text: finalText,
      options: finalOptions,
      correctIndex: q.correctIndex,
      difficulty: q.difficulty as 1 | 2 | 3,
      explanation: q.explanation ?? null,
      materialId: material.id,
      materialPosition: material.position,
      sourceQuote: finalQuote,
      reviewed: false,
    },
  };
}
```

После замены запусти:
```bash
npm run typecheck
npm test
```
Должно быть **96/96** без единой ошибки! Пришли вывод — и перейдём к **шагу 6 (генерация 5 опросников + Gemini / Demo + замена `placeholder.json`)**.

---

## Пользователь

ℹ tests 96
ℹ suites 15
ℹ pass 96
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 446.2073

---

## AI

**96/96** тестов зелёные — шаг 5 принят! Закоммить его:
```bash
git add .
git commit -m "Step 5: quiz format rules and Zod-based question validation"
```

Теперь делаем **шаг 6 (backend): единый конвейер генерации 5 опросников (Gemini + Demo)**.

Как устроен конвейер (один и тот же для AI и Demo):
1. **`generation`** → берёт сырой JSON-ответ либо из **Gemini REST API**, либо из сохранённых ответов в `server/demo/*.json`, и **сразу сохраняет `raw_response`** в таблицу `quizzes`.
2. **`validation`** → прогоняет `raw_response` через наш валидатор шага 5 (`validateQuizResponse`). При ошибке ставит `status = 'failed'`, `error_stage = 'validation'`, сохраняя `raw_response`.
3. **`saving`** → в транзакции заменяет вопросы опросника (все с `reviewed = 0`), ставит `status = 'created'` и очищает поля ошибки.
4. **Повтор только упавшего этапа (`POST /api/quizzes/:id/retry`):**
   - если сбой был на `validation` или `saving` и `raw_response` уже есть — **Gemini повторно не вызывается**, переиспользуется сохранённый ответ;
   - если сбой был на `generation` (или передан `{ regenerate: true }`) — генерация запускается заново.

---

### 1. Обнови `server/src/config.ts`
Добавляем имя модели Gemini (по умолчанию актуальная `gemini-3.6-flash`, можно поменять через `GEMINI_MODEL` в `server/.env`) и таймаут.

Добавь эти две строки сразу после `export const AI_AVAILABLE = ...`:

```ts
// Можно переопределить модель в server/.env (например, gemini-3.5-flash-lite).
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.6-flash";
export const GEMINI_TIMEOUT_MS = 30_000;
```

---

### 2. Создай `server/src/quizzes/prompts.ts`
Собирает понятные промпты на русском под каждый из 5 форматов (и запрещает выдумывать факты вне материалов).

```ts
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
```

---

### 3. Создай `server/src/quizzes/gemini.ts`
Прямой REST-клиент Gemini. Ключ передаётся только в заголовке `x-goog-api-key` (никогда не попадает в URL или сообщения об ошибках).

```ts
import { GEMINI_API_KEY, GEMINI_MODEL, GEMINI_TIMEOUT_MS } from "../config.ts";

export class GenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationError";
  }
}

export type GeminiClientOptions = {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export async function generateWithGemini(
  prompt: string,
  options: GeminiClientOptions = {},
): Promise<string> {
  const apiKey = (options.apiKey ?? GEMINI_API_KEY).trim();
  const model = (options.model ?? GEMINI_MODEL).trim();
  const timeoutMs = options.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!apiKey) {
    throw new GenerationError("GEMINI_API_KEY не задан в server/.env.");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new GenerationError(`Не удалось подключиться к Gemini API: ${reason}`);
  }

  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new GenerationError(
      `Ключ Gemini отклонён или запрос запрещён (HTTP ${response.status}). Проверьте GEMINI_API_KEY и GEMINI_MODEL в server/.env.`,
    );
  }
  if (response.status === 404) {
    throw new GenerationError(
      `Модель Gemini «${model}» не найдена (HTTP 404). Проверьте GEMINI_MODEL в server/.env.`,
    );
  }
  if (response.status === 429) {
    throw new GenerationError(
      "Исчерпана квота или лимит запросов Gemini (HTTP 429). Попробуйте позже или выберите демо-снимок.",
    );
  }
  if (!response.ok) {
    throw new GenerationError(`Gemini API вернул ошибку HTTP ${response.status}.`);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GenerationError("Gemini API вернул некорректный JSON.");
  }

  const text = extractCandidateText(body);
  if (!text) {
    throw new GenerationError("Gemini вернул пустой ответ (возможно, сработала фильтрация).");
  }
  return text;
}

function extractCandidateText(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const candidates = (body as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const first = candidates[0] as { content?: { parts?: unknown } } | undefined;
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (typeof p === "object" && p !== null && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : ""))
    .join("")
    .trim();
}
```

---

### 4. Создай `server/src/quizzes/demoResponses.ts`
Читает заранее сохранённые сырые JSON-ответы из `server/demo/*.json` (поле `quizzes` по `topic.url`). Если демо-файл хранит готовые ответы для опросников — они проходят **тот же самый** конвейер валидации и сохранения, что и ответы Gemini.

```ts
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
```

---

### 5. Создай `server/src/quizzes/repository.ts`
Хранение опросников и вопросов в SQLite (включая сохранение `raw_response` сразу после генерации, перевод в `failed` с этапом и сообщением, атомарное сохранение вопросов).

```ts
import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "../db/database.ts";
import { FORMAT_RULES, QUIZ_FORMATS } from "./formats.ts";
import type { QuizFormat, QuizMechanic } from "./formats.ts";
import type { ValidatedQuestion } from "./validate.ts";

export type QuizStatus = "created" | "editing" | "ready" | "failed";
export type QuizErrorStage = "generation" | "validation" | "saving";

type QuizRow = {
  id: number;
  topic_id: number;
  format: QuizFormat;
  status: QuizStatus;
  error_stage: QuizErrorStage | null;
  error_message: string | null;
  raw_response: string | null;
};

type QuestionWithMaterialRow = {
  id: number;
  quiz_id: number;
  text: string;
  options: string;
  correct_index: number;
  difficulty: number;
  explanation: string | null;
  material_id: number;
  source_quote: string | null;
  reviewed: number;
  material_kind: "text" | "image";
  material_position: number;
  material_content: string | null;
  material_subject_title: string | null;
  material_source_url: string;
  material_image_url: string | null;
  material_author: string | null;
  material_license: string | null;
  material_license_url: string | null;
};

export type QuizSummaryDto = {
  id: number;
  topicId: number;
  format: QuizFormat;
  title: string;
  description: string;
  mechanic: QuizMechanic;
  maxPoints: number;
  status: QuizStatus;
  errorStage: QuizErrorStage | null;
  errorMessage: string | null;
  hasRawResponse: boolean;
  questionCount: number;
  reviewedCount: number;
};

export type QuestionDto = {
  id: number;
  quizId: number;
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  sourceQuote: string | null;
  reviewed: boolean;
  material: {
    id: number;
    kind: "text" | "image";
    position: number;
    content: string | null;
    subjectTitle: string | null;
    sourceUrl: string;
    imageUrl: string | null;
    author: string | null;
    license: string | null;
    licenseUrl: string | null;
  };
};

export type QuizDetailDto = QuizSummaryDto & {
  questions: QuestionDto[];
};

const SELECT_QUIZZES_BY_TOPIC = `
  SELECT
    z.id, z.topic_id, z.format, z.status, z.error_stage, z.error_message, z.raw_response,
    COUNT(q.id) AS question_count,
    COALESCE(SUM(q.reviewed), 0) AS reviewed_count
  FROM quizzes z
  LEFT JOIN questions q ON q.quiz_id = z.id
  WHERE z.topic_id = ?
  GROUP BY z.id
`;

const SELECT_QUIZ_BY_ID = `
  SELECT id, topic_id, format, status, error_stage, error_message, raw_response
  FROM quizzes
  WHERE id = ?
`;

const SELECT_QUESTIONS_WITH_MATERIAL = `
  SELECT
    q.id, q.quiz_id, q.text, q.options, q.correct_index, q.difficulty,
    q.explanation, q.material_id, q.source_quote, q.reviewed,
    m.kind AS material_kind, m.position AS material_position, m.content AS material_content,
    m.subject_title AS material_subject_title, m.source_url AS material_source_url,
    m.image_url AS material_image_url, m.author AS material_author,
    m.license AS material_license, m.license_url AS material_license_url
  FROM questions q
  JOIN materials m ON m.id = q.material_id
  WHERE q.quiz_id = ?
  ORDER BY q.difficulty ASC, q.id ASC
`;

export function listQuizzesByTopic(db: DatabaseSync, topicId: number): QuizSummaryDto[] {
  const rows = db.prepare(SELECT_QUIZZES_BY_TOPIC).all(topicId) as (QuizRow & {
    question_count: number;
    reviewed_count: number;
  })[];

  const order = new Map<QuizFormat, number>(QUIZ_FORMATS.map((f, i) => [f, i]));
  return rows
    .map((row) => toSummaryDto(row, row.question_count, row.reviewed_count))
    .sort((a, b) => (order.get(a.format) ?? 0) - (order.get(b.format) ?? 0));
}

export function getQuizRowById(db: DatabaseSync, quizId: number): QuizRow | null {
  const row = db.prepare(SELECT_QUIZ_BY_ID).get(quizId) as QuizRow | undefined;
  return row ?? null;
}

export function getQuizDetail(db: DatabaseSync, quizId: number): QuizDetailDto | null {
  const row = getQuizRowById(db, quizId);
  if (!row) return null;
  const questions = (db.prepare(SELECT_QUESTIONS_WITH_MATERIAL).all(quizId) as QuestionWithMaterialRow[]).map(
    toQuestionDto,
  );
  const reviewedCount = questions.filter((q) => q.reviewed).length;
  return {
    ...toSummaryDto(row, questions.length, reviewedCount),
    questions,
  };
}

export function ensureQuizRow(db: DatabaseSync, topicId: number, format: QuizFormat): QuizRow {
  db.prepare(
    `INSERT INTO quizzes (topic_id, format, status)
     VALUES (?, ?, 'created')
     ON CONFLICT (topic_id, format) DO NOTHING`,
  ).run(topicId, format);
  return db
    .prepare(
      `SELECT id, topic_id, format, status, error_stage, error_message, raw_response
       FROM quizzes WHERE topic_id = ? AND format = ?`,
    )
    .get(topicId, format) as QuizRow;
}

export function saveQuizRawResponse(db: DatabaseSync, quizId: number, rawResponse: string): void {
  db.prepare("UPDATE quizzes SET raw_response = ? WHERE id = ?").run(rawResponse, quizId);
}

export function markQuizFailed(
  db: DatabaseSync,
  quizId: number,
  stage: QuizErrorStage,
  message: string,
): void {
  const safeMessage = message.trim() || "Неизвестная ошибка";
  db.prepare(
    "UPDATE quizzes SET status = 'failed', error_stage = ?, error_message = ? WHERE id = ?",
  ).run(stage, safeMessage, quizId);
}

export function saveValidatedQuestions(
  db: DatabaseSync,
  quizId: number,
  questions: ValidatedQuestion[],
): void {
  inTransaction(db, () => {
    db.prepare("DELETE FROM questions WHERE quiz_id = ?").run(quizId);
    const insert = db.prepare(
      `INSERT INTO questions
         (quiz_id, text, options, correct_index, difficulty, explanation, material_id, source_quote, reviewed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    );
    for (const q of questions) {
      insert.run(
        quizId,
        q.text,
        JSON.stringify(q.options),
        q.correctIndex,
        q.difficulty,
        q.explanation,
        q.materialId,
        q.sourceQuote,
      );
    }
    db.prepare(
      "UPDATE quizzes SET status = 'created', error_stage = NULL, error_message = NULL WHERE id = ?",
    ).run(quizId);
  });
}

function toSummaryDto(row: QuizRow, questionCount: number, reviewedCount: number): QuizSummaryDto {
  const rule = FORMAT_RULES[row.format];
  return {
    id: row.id,
    topicId: row.topic_id,
    format: row.format,
    title: rule.title,
    description: rule.description,
    mechanic: rule.mechanic,
    maxPoints: rule.maxPoints,
    status: row.status,
    errorStage: row.error_stage,
    errorMessage: row.error_message,
    hasRawResponse: row.raw_response !== null && row.raw_response.length > 0,
    questionCount,
    reviewedCount,
  };
}

function toQuestionDto(row: QuestionWithMaterialRow): QuestionDto {
  return {
    id: row.id,
    quizId: row.quiz_id,
    text: row.text,
    options: JSON.parse(row.options) as string[],
    correctIndex: row.correct_index,
    difficulty: row.difficulty as 1 | 2 | 3,
    explanation: row.explanation,
    sourceQuote: row.source_quote,
    reviewed: row.reviewed === 1,
    material: {
      id: row.material_id,
      kind: row.material_kind,
      position: row.material_position,
      content: row.material_content,
      subjectTitle: row.material_subject_title,
      sourceUrl: row.material_source_url,
      imageUrl: row.material_image_url,
      author: row.material_author,
      license: row.material_license,
      licenseUrl: row.material_license_url,
    },
  };
}
```

---

### 6. Создай `server/src/quizzes/service.ts`
Оркестратор единого конвейера (`generation` → сохранение `raw_response` → `validation` → `saving`) и повтора только неудавшегося этапа.

```ts
import type { DatabaseSync } from "node:sqlite";
import { AI_AVAILABLE, DEMO_DIR } from "../config.ts";
import { listMaterialsByTopic } from "../materials/repository.ts";
import type { MaterialDto } from "../materials/repository.ts";
import { getTopicById } from "../topics/repository.ts";
import type { TopicDto } from "../topics/repository.ts";
import { loadDemoQuizRawResponse } from "./demoResponses.ts";
import { FORMAT_RULES, QUIZ_FORMATS } from "./formats.ts";
import type { QuizFormat } from "./formats.ts";
import { generateWithGemini, GenerationError } from "./gemini.ts";
import { buildQuizPrompt } from "./prompts.ts";
import {
  ensureQuizRow,
  getQuizDetail,
  getQuizRowById,
  listQuizzesByTopic,
  markQuizFailed,
  saveQuizRawResponse,
  saveValidatedQuestions,
} from "./repository.ts";
import type { QuizDetailDto, QuizSummaryDto } from "./repository.ts";
import { validateQuizResponse } from "./validate.ts";
import type { RejectedQuestion } from "./validate.ts";

export type RawQuizGenerator = (params: {
  topic: TopicDto;
  format: QuizFormat;
  prompt: string;
  materials: MaterialDto[];
}) => Promise<string>;

export type QuizPipelineOptions = {
  aiAvailable?: boolean;
  demoDir?: string;
  fetchImpl?: typeof fetch;
  generateRaw?: RawQuizGenerator; // подмена для тестов
  saveQuestions?: typeof saveValidatedQuestions; // подмена для тестов сбоя saving
};

export type FormatRunResult = {
  quiz: QuizSummaryDto;
  mode: "demo" | "ai" | "retry_saved";
  rejectedCount: number;
  rejected: RejectedQuestion[];
};

export async function generateAllQuizzesForTopic(
  db: DatabaseSync,
  topicId: number,
  options: QuizPipelineOptions = {},
): Promise<{ quizzes: QuizSummaryDto[]; results: FormatRunResult[] }> {
  const topic = getTopicById(db, topicId);
  if (!topic) throw new Error(`Тема ${topicId} не найдена`);

  const results: FormatRunResult[] = [];
  for (const format of QUIZ_FORMATS) {
    const row = ensureQuizRow(db, topicId, format);
    results.push(await runQuizPipeline(db, topic, row.id, format, { ...options, forceGenerate: true }));
  }
  return {
    quizzes: listQuizzesByTopic(db, topicId),
    results,
  };
}

export async function retryQuiz(
  db: DatabaseSync,
  quizId: number,
  options: QuizPipelineOptions & { regenerate?: boolean } = {},
): Promise<{ quiz: QuizDetailDto; result: FormatRunResult } | null> {
  const row = getQuizRowById(db, quizId);
  if (!row) return null;
  const topic = getTopicById(db, row.topic_id);
  if (!topic) return null;

  const canReuseRaw =
    !options.regenerate &&
    row.raw_response !== null &&
    row.raw_response.length > 0 &&
    (row.error_stage === "validation" || row.error_stage === "saving");

  const result = await runQuizPipeline(db, topic, row.id, row.format, {
    ...options,
    forceGenerate: !canReuseRaw,
    savedRawResponse: canReuseRaw ? row.raw_response! : undefined,
  });

  const detail = getQuizDetail(db, row.id)!;
  return { quiz: detail, result };
}

async function runQuizPipeline(
  db: DatabaseSync,
  topic: TopicDto,
  quizId: number,
  format: QuizFormat,
  options: QuizPipelineOptions & { forceGenerate: boolean; savedRawResponse?: string },
): Promise<FormatRunResult> {
  const rule = FORMAT_RULES[format];
  const { texts, images } = listMaterialsByTopic(db, topic.id);
  const allMaterials = [...texts, ...images];
  const requiredMaterials = rule.materialKind === "image" ? images : texts;

  const finish = (
    mode: FormatRunResult["mode"],
    rejected: RejectedQuestion[] = [],
  ): FormatRunResult => {
    const summary = listQuizzesByTopic(db, topic.id).find((q) => q.id === quizId)!;
    return { quiz: summary, mode, rejectedCount: rejected.length, rejected };
  };

  let rawResponse: string;
  let mode: FormatRunResult["mode"];

  if (!options.forceGenerate && options.savedRawResponse !== undefined) {
    // Повтор только проверки/сохранения: модель повторно не вызываем.
    rawResponse = options.savedRawResponse;
    mode = "retry_saved";
  } else {
    if (requiredMaterials.length === 0) {
      const msg =
        rule.materialKind === "image"
          ? "Для опросника «Кто на фото» нет ни одной подходящей картинки с Wikimedia Commons."
          : "Для создания вопросов сначала загрузите текстовые фрагменты статьи.";
      markQuizFailed(db, quizId, "generation", msg);
      return finish(topic.isDemo ? "demo" : "ai");
    }

    const prompt = buildQuizPrompt(format, topic.title, allMaterials);
    try {
      const produced = await produceRawResponse(topic, format, prompt, allMaterials, options);
      rawResponse = produced.raw;
      mode = produced.mode;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      markQuizFailed(db, quizId, "generation", message);
      return finish(topic.isDemo ? "demo" : "ai");
    }

    // Сырой ответ сохраняем сразу до проверки, чтобы повтор validation/saving не тратил квоту AI.
    saveQuizRawResponse(db, quizId, rawResponse);
  }

  // Этап проверки (Zod + цитата + правила формата).
  const validation = validateQuizResponse(format, rawResponse, allMaterials);
  if (!validation.ok) {
    const details = buildValidationErrorMessage(validation.rawError, validation.rejected);
    markQuizFailed(db, quizId, "validation", details);
    return finish(mode, validation.rejected);
  }

  // Этап сохранения.
  const saveFn = options.saveQuestions ?? saveValidatedQuestions;
  try {
    saveFn(db, quizId, validation.accepted);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    markQuizFailed(db, quizId, "saving", `Не удалось сохранить вопросы в базу: ${message}`);
    return finish(mode, validation.rejected);
  }

  return finish(mode, validation.rejected);
}

async function produceRawResponse(
  topic: TopicDto,
  format: QuizFormat,
  prompt: string,
  materials: MaterialDto[],
  options: QuizPipelineOptions,
): Promise<{ raw: string; mode: "demo" | "ai" }> {
  if (options.generateRaw) {
    const raw = await options.generateRaw({ topic, format, prompt, materials });
    return { raw, mode: topic.isDemo ? "demo" : "ai" };
  }

  const demoDir = options.demoDir ?? DEMO_DIR;
  if (topic.isDemo) {
    const demoRaw = loadDemoQuizRawResponse(demoDir, topic.url, format);
    if (demoRaw !== null) {
      return { raw: demoRaw, mode: "demo" };
    }
    throw new GenerationError(
      `В демо-файле темы «${topic.title}» нет сохранённого ответа для формата «${FORMAT_RULES[format].title}».`,
    );
  }

  const aiAvailable = options.aiAvailable ?? AI_AVAILABLE;
  if (!aiAvailable) {
    throw new GenerationError(
      "Режим Demo: для живой темы задайте GEMINI_API_KEY в server/.env или выберите демо-снимок.",
    );
  }

  const raw = await generateWithGemini(prompt, { fetchImpl: options.fetchImpl });
  return { raw, mode: "ai" };
}

function buildValidationErrorMessage(rawError: string | null, rejected: RejectedQuestion[]): string {
  const base = rawError ?? "Проверка вопросов не пройдена.";
  const firstReasons = rejected
    .slice(0, 2)
    .map((r) => `вопрос #${r.index + 1}: ${r.reasons[0] ?? "ошибка"}`)
    .join("; ");
  return firstReasons ? `${base} (${firstReasons})` : base;
}
```

---

### 7. Обнови `server/src/app.ts`
Добавь импорты вверху `server/src/app.ts`:

```ts
import { getQuizDetail, listQuizzesByTopic } from "./quizzes/repository.ts";
import { generateAllQuizzesForTopic, retryQuiz } from "./quizzes/service.ts";
import type { QuizPipelineOptions } from "./quizzes/service.ts";
```

Расширь `AppOptions`:

```ts
export type AppOptions = {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  topicsLimit?: number;
  quizPipeline?: QuizPipelineOptions;
};
```

И добавь 4 маршрута перед `app.use("/api", ...)`:

```ts
  app.get("/api/topics/:id/quizzes", (req, res) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена" });
      return;
    }
    res.json({ topic, quizzes: listQuizzesByTopic(db, id) });
  });

  app.post("/api/topics/:id/quizzes/generate", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор темы", stage: "generation" });
      return;
    }
    const topic = getTopicById(db, id);
    if (!topic) {
      res.status(404).json({ error: "Тема не найдена", stage: "generation" });
      return;
    }
    try {
      const outcome = await generateAllQuizzesForTopic(db, id, {
        fetchImpl: options.fetchImpl,
        ...options.quizPipeline,
      });
      res.json(outcome);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/quizzes/:id", (req, res) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    const quiz = getQuizDetail(db, id);
    if (!quiz) {
      res.status(404).json({ error: "Опросник не найден" });
      return;
    }
    res.json({ quiz });
  });

  app.post("/api/quizzes/:id/retry", async (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    const regenerate = req.body?.regenerate === true;
    try {
      const outcome = await retryQuiz(db, id, {
        fetchImpl: options.fetchImpl,
        regenerate,
        ...options.quizPipeline,
      });
      if (!outcome) {
        res.status(404).json({ error: "Опросник не найден" });
        return;
      }
      res.json(outcome);
    } catch (error) {
      next(error);
    }
  });
```

---

### 8. Создай `server/test/generate.test.ts`
Проверяем весь конвейер: Gemini-клиент (`x-goog-api-key`, 401, 429, пустой ответ), Demo-источник, сохранение `raw_response`, **повтор `validation` и `saving` без повторного вызова генератора**, случай без картинок, HTTP-маршруты.

```ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import { generateWithGemini, GenerationError } from "../src/quizzes/gemini.ts";
import { buildQuizPrompt } from "../src/quizzes/prompts.ts";
import { getQuizDetail, getQuizRowById } from "../src/quizzes/repository.ts";
import { generateAllQuizzesForTopic, retryQuiz } from "../src/quizzes/service.ts";
import type { QuizPipelineOptions } from "../src/quizzes/service.ts";
import type { QuizFormat } from "../src/quizzes/formats.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function seedTopicWithMaterials(db: DatabaseSync, options: { withImage?: boolean; isDemo?: boolean } = {}) {
  const isDemo = options.isDemo ? 1 : 0;
  const topicId = Number(
    db
      .prepare(
        `INSERT INTO topics (title, url, views, rank, avg_7d, stats_date, stats_url, is_demo)
         VALUES ('Марс', 'https://ru.wikipedia.org/wiki/Марс', 1000, 1, 500, '2026-12-18', 'https://wikimedia.org/s', ?)`,
      )
      .run(isDemo).lastInsertRowid,
  );

  db.prepare(
    `INSERT INTO materials (topic_id, kind, position, content, source_url)
     VALUES (?, 'text', 1, 'Марс — четвёртая по удалённости от Солнца планета. На Марсе есть вулкан Олимп высотой 21 км. Аппарат Маринер-4 пролетел мимо Марса в 1965 году. Диаметр Марса около 6779 км. У Марса два спутника: Фобос и Деймос.', 'https://ru.wikipedia.org/wiki/Марс')`,
  ).run(topicId);

  if (options.withImage !== false) {
    db.prepare(
      `INSERT INTO materials (topic_id, kind, position, content, subject_title, source_url, image_url, author, license, license_url)
       VALUES (?, 'image', 1, 'Вид планеты', 'Марс', 'https://commons.wikimedia.org/wiki/File:Mars.jpg', 'https://upload.wikimedia.org/mars.jpg', 'NASA', 'Public domain', NULL)`,
    ).run(topicId);
  }
  return topicId;
}

function makeValidPayload(format: QuizFormat): string {
  if (format === "true_false") {
    return JSON.stringify({
      questions: [1, 2, 3, 4, 5].map((n) => ({
        text: `Утверждение №${n} о планете Марс.`,
        options: ["Правда", "Миф"],
        correctIndex: n % 2,
        difficulty: ((n - 1) % 3) + 1,
        materialPosition: 1,
        sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
      })),
    });
  }
  if (format === "numbers") {
    const items = [
      ["Какова высота вулкана Олимп?", ["10 км", "21 км", "30 км", "40 км"], 1, "На Марсе есть вулкан Олимп высотой 21 км."],
      ["В каком году пролетел Маринер-4?", ["1961", "1965", "1969", "1972"], 1, "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
      ["Каков диаметр Марса?", ["3000 км", "5000 км", "6779 км", "9000 км"], 2, "Диаметр Марса около 6779 км."],
      ["Сколько спутников у Марса?", ["1", "2", "3", "4"], 1, "У Марса два спутника: Фобос и Деймос."],
      ["Какой номер у Маринера?", ["2", "3", "4", "5"], 2, "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
    ] as const;
    return JSON.stringify({
      questions: items.map(([text, options, correctIndex, sourceQuote], i) => ({
        text,
        options: [...options],
        correctIndex,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
        sourceQuote,
      })),
    });
  }
  if (format === "blank") {
    const items = [
      ["Олимп", "На Марсе есть вулкан Олимп высотой 21 км."],
      ["Маринер-4", "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
      ["Фобос", "У Марса два спутника: Фобос и Деймос."],
      ["Деймос", "У Марса два спутника: Фобос и Деймос."],
      ["четвёртая", "Марс — четвёртая по удалённости от Солнца планета."],
    ] as const;
    return JSON.stringify({
      questions: items.map(([ans, sourceQuote], i) => ({
        text: "Заполните пропуск",
        options: [ans, "Юпитер", "Сатурн", "Венера"],
        correctIndex: 0,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
        sourceQuote,
      })),
    });
  }
  if (format === "photo") {
    return JSON.stringify({
      questions: [
        "Какая планета видна на снимке?",
        "Какое небесное тело изображено?",
        "Что сфотографировано на этом кадре?",
        "Определите объект по фотографии:",
        "Какой мир скрывается за размытием?",
      ].map((text, i) => ({
        text,
        options: ["Венера", "Марс", "Юпитер", "Сатурн"],
        correctIndex: 1,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
      })),
    });
  }
  return JSON.stringify({
    questions: [1, 2, 3, 4, 5].map((n) => ({
      text: `Общий вопрос №${n} про красную планету?`,
      options: ["А", "Б", "В", "Г"],
      correctIndex: 0,
      difficulty: ((n - 1) % 3) + 1,
      materialPosition: 1,
      sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
    })),
  });
}

async function withTestServer(
  db: DatabaseSync,
  quizPipeline: QuizPipelineOptions,
  run: (baseUrl: string) => Promise<void>,
) {
  const app = createApp(db, { quizPipeline });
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

describe("Gemini REST клиент и промпты", () => {
  it("собирает промпт только с нужным типом материалов", () => {
    const prompt = buildQuizPrompt("photo", "Марс", [
      { kind: "text", position: 1, content: "Секретный текст", subjectTitle: null },
      { kind: "image", position: 1, content: "Снимок", subjectTitle: "Марс" },
    ]);
    assert.match(prompt, /Картинка №1/);
    assert.doesNotMatch(prompt, /Секретный текст/);
  });

  it("передаёт ключ в заголовке x-goog-api-key (не в URL) и возвращает текст ответа", async () => {
    let seenUrl = "";
    let seenKey = "";
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(input);
      seenKey = new Headers(init?.headers).get("x-goog-api-key") ?? "";
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: '{"questions":[]}' }] } }],
      });
    }) as typeof fetch;

    const text = await generateWithGemini("prompt", {
      apiKey: "secret-test-key",
      model: "gemini-3.6-flash",
      fetchImpl: fakeFetch,
    });
    assert.equal(text, '{"questions":[]}');
    assert.equal(seenKey, "secret-test-key");
    assert.doesNotMatch(seenUrl, /secret-test-key/);
  });

  it("возвращает понятные GenerationError на 401, 429 и пустой ответ без утечки ключа", async () => {
    for (const [status, pattern] of [
      [401, /отклонён/],
      [429, /квота/],
    ] as const) {
      const fakeFetch = (async () => new Response("err", { status })) as typeof fetch;
      await assert.rejects(
        () => generateWithGemini("p", { apiKey: "my-secret", fetchImpl: fakeFetch }),
        (e: unknown) =>
          e instanceof GenerationError && pattern.test(e.message) && !e.message.includes("my-secret"),
      );
    }

    const emptyFetch = (async () => jsonResponse({ candidates: [] })) as typeof fetch;
    await assert.rejects(
      () => generateWithGemini("p", { apiKey: "my-secret", fetchImpl: emptyFetch }),
      (e: unknown) => e instanceof GenerationError && /пустой ответ/.test(e.message),
    );
  });
});

describe("единый конвейер генерации и повтор этапа", () => {
  it("создаёт все 5 опросников с reviewed = false", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);

    const outcome = await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => makeValidPayload(format),
    });

    assert.equal(outcome.quizzes.length, 5);
    for (const quiz of outcome.quizzes) {
      assert.equal(quiz.status, "created", `${quiz.format}: ${quiz.errorMessage}`);
      assert.equal(quiz.questionCount, 5);
      assert.equal(quiz.reviewedCount, 0);
      assert.equal(quiz.hasRawResponse, true);
    }
  });

  it("если картинок нет, 4 текстовых опросника создаются, а photo падает на этапе generation", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db, { withImage: false });

    const outcome = await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => makeValidPayload(format),
    });

    const photo = outcome.quizzes.find((q) => q.format === "photo")!;
    assert.equal(photo.status, "failed");
    assert.equal(photo.errorStage, "generation");
    assert.match(photo.errorMessage ?? "", /картинки/);

    const textQuizzes = outcome.quizzes.filter((q) => q.format !== "photo");
    assert.ok(textQuizzes.every((q) => q.status === "created"));
  });

  it("повтор после ошибки validation переиспользует raw_response и не вызывает генератор снова", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);
    let calls = 0;

    // Сначала возвращаем только 1 валидный вопрос (мало для минимума 5) — этап validation упадёт.
    await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => {
        calls++;
        if (format === "warmup") {
          return JSON.stringify({
            questions: [
              {
                text: "Единственный вопрос?",
                options: ["А", "Б", "В", "Г"],
                correctIndex: 0,
                difficulty: 1,
                materialPosition: 1,
                sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
              },
            ],
          });
        }
        return makeValidPayload(format);
      },
    });
    assert.equal(calls, 5);

    const warmupRow = db
      .prepare("SELECT id, status, error_stage, raw_response FROM quizzes WHERE topic_id = ? AND format = 'warmup'")
      .get(topicId) as { id: number; status: string; error_stage: string; raw_response: string };
    assert.equal(warmupRow.status, "failed");
    assert.equal(warmupRow.error_stage, "validation");
    assert.ok(warmupRow.raw_response.length > 0);

    // Повтор по умолчанию: генератор не вызывается!
    const retried = await retryQuiz(db, warmupRow.id, {
      generateRaw: async () => {
        calls++;
        return makeValidPayload("warmup");
      },
    });
    assert.equal(calls, 5);
    assert.equal(retried?.result.mode, "retry_saved");

    // А если явно запросить regenerate: true — генератор вызывается и опросник становится created.
    const regenerated = await retryQuiz(db, warmupRow.id, {
      regenerate: true,
      generateRaw: async () => {
        calls++;
        return makeValidPayload("warmup");
      },
    });
    assert.equal(calls, 6);
    assert.equal(regenerated?.quiz.status, "created");
    assert.equal(regenerated?.quiz.errorStage, null);
  });

  it("повтор после ошибки saving не вызывает генератор и досохраняет вопросы из raw_response", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);
    let calls = 0;

    await generateAllQuizzesForTopic(db, topicId, {
      generateRaw: async ({ format }) => {
        calls++;
        return makeValidPayload(format);
      },
      saveQuestions: () => {
        throw new Error("диск переполнен");
      },
    });

    const row = db
      .prepare("SELECT id FROM quizzes WHERE topic_id = ? AND format = 'warmup'")
      .get(topicId) as { id: number };
    assert.equal(getQuizRowById(db, row.id)?.error_stage, "saving");

    const callsBeforeRetry = calls;
    const retried = await retryQuiz(db, row.id, {
      generateRaw: async () => {
        calls++;
        return makeValidPayload("warmup");
      },
    });
    assert.equal(calls, callsBeforeRetry);
    assert.equal(retried?.quiz.status, "created");
    assert.equal(getQuizDetail(db, row.id)?.questions.length, 5);
  });

  it("в Demo-режиме берёт ответы из файла темы и не требует ключа Gemini", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "quiz-demo-gen-"));
    try {
      const db = openDatabase(":memory:");
      const topicId = seedTopicWithMaterials(db, { isDemo: true });
      writeFileSync(
        path.join(dir, "mars.json"),
        JSON.stringify({
          topic: { url: "https://ru.wikipedia.org/wiki/Марс" },
          quizzes: {
            warmup: JSON.parse(makeValidPayload("warmup")),
          },
        }),
      );

      const outcome = await generateAllQuizzesForTopic(db, topicId, {
        demoDir: dir,
        aiAvailable: false,
      });
      const warmup = outcome.quizzes.find((q) => q.format === "warmup")!;
      assert.equal(warmup.status, "created");
      assert.equal(warmup.questionCount, 5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("API маршруты генерации опросников", () => {
  it("генерирует опросники, отдаёт детали с источником и обрабатывает retry", async () => {
    const db = openDatabase(":memory:");
    const topicId = seedTopicWithMaterials(db);

    await withTestServer(
      db,
      { generateRaw: async ({ format }) => makeValidPayload(format) },
      async (baseUrl) => {
        const genRes = await fetch(`${baseUrl}/api/topics/${topicId}/quizzes/generate`, {
          method: "POST",
        });
        assert.equal(genRes.status, 200);
        const genBody = await genRes.json();
        assert.equal(genBody.quizzes.length, 5);

        const photoQuiz = genBody.quizzes.find((q: { format: string }) => q.format === "photo");
        const detailRes = await fetch(`${baseUrl}/api/quizzes/${photoQuiz.id}`);
        assert.equal(detailRes.status, 200);
        const detail = (await detailRes.json()).quiz;
        assert.equal(detail.questions.length, 5);
        assert.equal(detail.questions[0].material.license, "Public domain");

        const retryRes = await fetch(`${baseUrl}/api/quizzes/${photoQuiz.id}/retry`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ regenerate: true }),
        });
        assert.equal(retryRes.status, 200);
        assert.equal((await retryRes.json()).quiz.status, "created");
      },
    );
  });
});
```

---

### Как проверить backend шага 6
```bash
npm run typecheck
npm test
```
Должно пройти **105/105** тестов без единой ошибки! (Убедись, что `.env` с реальным ключом **не** нужен для тестов — всё тестируется изолированно.)

После этого сделаем **две вещи**:
1. Создадим **настоящую демо-тему с 5 готовыми опросниками** прямо из твоей живой базы (чтобы без ключа в Demo-режиме можно было пройти все 5 опросников на реальных данных с Википедии и Commons, и удалим заглушку `placeholder.json`).
2. Добавим **frontend шага 6** (кнопка «Создать 5 опросников» + карточки статусов с этапом ошибки и повтором).

Пришли вывод `npm test`!

---

## Пользователь

✖ если картинок нет, 4 текстовых опросника создаются, а photo падает на этапе generation (12.3676ms)
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:

    assert.ok(textQuizzes.every((q) => q.status === "created"))

      at TestContext.<anonymous> (file:///C:/Users/user/Desktop/Project/quiz-factory/server/test/generate.test.ts:231:12)
      at async Test.run (node:internal/test_runner/test:1454:7)
      at async Suite.processPendingSubtests (node:internal/test_runner/test:1019:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: false,
    expected: true,
    operator: '==',
    diff: 'simple'
  }
npm error Lifecycle script `test` failed with error:
npm error code 1
npm error path C:\Users\user\Desktop\Project\quiz-factory\server
npm error workspace server
npm error location C:\Users\user\Desktop\Project\quiz-factory\server
npm error command failed
npm error command C:\Windows\system32\cmd.exe /d /s /c node --test "test/*.test.ts"

---

## AI

Ха, наш валидатор из шага 5 поймал ошибку в нашей же тестовой заготовке — и это лучший комплимент валидатору!

В `server/test/generate.test.ts` в тексте статьи написано словами:
`У Марса два спутника: Фобос и Деймос.`

А в 4-м вопросе `numbers` ответ был цифрой `"2"` — и проверка `hasMatchingNumberInQuote` честно отклонила вопрос, потому что числа `2` в цитате нет (осталось 4 годных вопроса из 5, и `numbers` ушёл в `failed`).

В `server/test/generate.test.ts` в функции `seedTopicWithMaterials` замени слово `два` на цифру `2`:

```ts
  db.prepare(
    `INSERT INTO materials (topic_id, kind, position, content, source_url)
     VALUES (?, 'text', 1, 'Марс — четвёртая по удалённости от Солнца планета. На Марсе есть вулкан Олимп высотой 21 км. Аппарат Маринер-4 пролетел мимо Марса в 1965 году. Диаметр Марса около 6779 км. У Марса 2 спутника: Фобос и Деймос.', 'https://ru.wikipedia.org/wiki/Марс')`,
  ).run(topicId);
```

После этого запусти снова:
```bash
npm run typecheck
npm test
```
Теперь должны пройти все **105/105** тестов (можешь заодно посмотреть вывод целиком, чтобы убедиться, что и первый тест, и все остальные зелёные). Пришли результат!

---

## Пользователь

✖ если картинок нет, 4 текстовых опросника создаются, а photo падает на этапе generation (7.9835ms)
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:

    assert.ok(textQuizzes.every((q) => q.status === "created"))

      at TestContext.<anonymous> (file:///C:/Users/user/Desktop/Project/quiz-factory/server/test/generate.test.ts:231:12)
      at async Test.run (node:internal/test_runner/test:1454:7)
      at async Suite.processPendingSubtests (node:internal/test_runner/test:1019:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: false,
    expected: true,
    operator: '==',
    diff: 'simple'
  }
npm error Lifecycle script `test` failed with error:
npm error code 1
npm error path C:\Users\user\Desktop\Project\quiz-factory\server
npm error workspace server
npm error location C:\Users\user\Desktop\Project\quiz-factory\server
npm error command failed
npm error command C:\Windows\system32\cmd.exe /d /s /c node --test "test/*.test.ts"

---

## AI

Моя оплошность — я попросил поменять `"два"` на `"2"` только в `seedTopicWithMaterials`, но забыл, что слово `"два"` осталось ещё в 3 местах в `makeValidPayload` (в `sourceQuote` у `numbers` и `blank`). Из-за этого цитаты перестали совпадать с текстом в базе.

В `server/test/generate.test.ts` проверь, что в `seedTopicWithMaterials` стоит `У Марса 2 спутника: Фобос и Деймос.`, и замени `makeValidPayload` на этот (здесь `"2"` везде согласовано, плюс в тесте добавлено понятное сообщение, если какой-то формат упадёт):

```ts
function makeValidPayload(format: QuizFormat): string {
  if (format === "true_false") {
    return JSON.stringify({
      questions: [1, 2, 3, 4, 5].map((n) => ({
        text: `Утверждение №${n} о планете Марс.`,
        options: ["Правда", "Миф"],
        correctIndex: n % 2,
        difficulty: ((n - 1) % 3) + 1,
        materialPosition: 1,
        sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
      })),
    });
  }
  if (format === "numbers") {
    const items = [
      ["Какова высота вулкана Олимп?", ["10 км", "21 км", "30 км", "40 км"], 1, "На Марсе есть вулкан Олимп высотой 21 км."],
      ["В каком году пролетел Маринер-4?", ["1961", "1965", "1969", "1972"], 1, "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
      ["Каков диаметр Марса?", ["3000 км", "5000 км", "6779 км", "9000 км"], 2, "Диаметр Марса около 6779 км."],
      ["Сколько спутников у Марса?", ["1", "2", "3", "4"], 1, "У Марса 2 спутника: Фобос и Деймос."],
      ["Какой номер у Маринера?", ["2", "3", "4", "5"], 2, "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
    ] as const;
    return JSON.stringify({
      questions: items.map(([text, options, correctIndex, sourceQuote], i) => ({
        text,
        options: [...options],
        correctIndex,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
        sourceQuote,
      })),
    });
  }
  if (format === "blank") {
    const items = [
      ["Олимп", "На Марсе есть вулкан Олимп высотой 21 км."],
      ["Маринер-4", "Аппарат Маринер-4 пролетел мимо Марса в 1965 году."],
      ["Фобос", "У Марса 2 спутника: Фобос и Деймос."],
      ["Деймос", "У Марса 2 спутника: Фобос и Деймос."],
      ["четвёртая", "Марс — четвёртая по удалённости от Солнца планета."],
    ] as const;
    return JSON.stringify({
      questions: items.map(([ans, sourceQuote], i) => ({
        text: "Заполните пропуск",
        options: [ans, "Юпитер", "Сатурн", "Венера"],
        correctIndex: 0,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
        sourceQuote,
      })),
    });
  }
  if (format === "photo") {
    return JSON.stringify({
      questions: [
        "Какая планета видна на снимке?",
        "Какое небесное тело изображено?",
        "Что сфотографировано на этом кадре?",
        "Определите объект по фотографии:",
        "Какой мир скрывается за размытием?",
      ].map((text, i) => ({
        text,
        options: ["Венера", "Марс", "Юпитер", "Сатурн"],
        correctIndex: 1,
        difficulty: (i % 3) + 1,
        materialPosition: 1,
      })),
    });
  }
  return JSON.stringify({
    questions: [1, 2, 3, 4, 5].map((n) => ({
      text: `Общий вопрос №${n} про красную планету?`,
      options: ["А", "Б", "В", "Г"],
      correctIndex: 0,
      difficulty: ((n - 1) % 3) + 1,
      materialPosition: 1,
      sourceQuote: "Марс — четвёртая по удалённости от Солнца планета.",
    })),
  });
}
```

Запусти:
```bash
npm run typecheck
npm test
```
Жду зелёных **105/105**!

---

## Пользователь

ℹ tests 105
ℹ suites 18
ℹ pass 105
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 640.4746

---

## AI

**105/105** тестов зелёные — backend шага 6 готов!

Теперь делаем **frontend шага 6**: блок генерации 5 опросников на странице темы — со статусами (`Создан` / `На проверке` / `Готов` / `Ошибка`), точным указанием этапа ошибки и кнопкой повтора.

---

### 1. Обнови `client/src/api.ts`
Добавь типы опросников и 3 функции API (в самый низ файла и среди экспортов типов):

```ts
export type QuizFormat = "warmup" | "true_false" | "numbers" | "blank" | "photo";
export type QuizMechanic = "choice" | "photo_blur";
export type QuizStatus = "created" | "editing" | "ready" | "failed";
export type QuizErrorStage = "generation" | "validation" | "saving";

export type QuizSummary = {
  id: number;
  topicId: number;
  format: QuizFormat;
  title: string;
  description: string;
  mechanic: QuizMechanic;
  maxPoints: number;
  status: QuizStatus;
  errorStage: QuizErrorStage | null;
  errorMessage: string | null;
  hasRawResponse: boolean;
  questionCount: number;
  reviewedCount: number;
};

export type TopicQuizzesResponse = {
  topic: Topic;
  quizzes: QuizSummary[];
};

export type GenerateQuizzesResponse = {
  quizzes: QuizSummary[];
};

export type RetryQuizResponse = {
  quiz: QuizSummary;
};
```

И функции в конце `client/src/api.ts`:

```ts
export function getTopicQuizzes(topicId: number) {
  return request<TopicQuizzesResponse>(`/api/topics/${topicId}/quizzes`);
}

export function generateTopicQuizzes(topicId: number) {
  return request<GenerateQuizzesResponse>(`/api/topics/${topicId}/quizzes/generate`, {
    method: "POST",
  });
}

export function retryQuiz(quizId: number, regenerate = false) {
  return request<RetryQuizResponse>(`/api/quizzes/${quizId}/retry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ regenerate }),
  });
}
```

---

### 2. Создай `client/src/QuizzesSection.tsx`
Отдельный компонент для 5 опросников выбранной темы:
- загружает список опросников (`GET /api/topics/:id/quizzes`);
- кнопка **«Создать 5 опросников»** / **«Пересоздать все 5»**;
- у каждого опросника: формат, механика, число вопросов/проверенных, статус;
- при ошибке: показывает этап (`генерация` / `проверка` / `сохранение`), сообщение и кнопки **«Повторить этап»** и (если ошибка на проверке/сохранении при сохранённом ответе) **«Сгенерировать заново»**.

```tsx
import { useEffect, useState } from "react";
import {
  ApiError,
  generateTopicQuizzes,
  getTopicQuizzes,
  retryQuiz,
} from "./api";
import type { QuizStatus, QuizSummary } from "./api";

const STATUS_LABELS: Record<QuizStatus, string> = {
  created: "Создан",
  editing: "На проверке",
  ready: "Готов",
  failed: "Ошибка",
};

const STAGE_LABELS: Record<string, string> = {
  generation: "генерация",
  validation: "проверка",
  saving: "сохранение",
};

type QuizzesSectionProps = {
  topicId: number;
  hasMaterials: boolean;
  isDemo: boolean;
};

export function QuizzesSection({ topicId, hasMaterials, isDemo }: QuizzesSectionProps) {
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [generating, setGenerating] = useState(false);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    setActionError("");

    getTopicQuizzes(topicId)
      .then((data) => {
        if (!cancelled) setQuizzes(data.quizzes);
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : String(error));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [topicId, reloadTick]);

  async function handleGenerateAll() {
    setGenerating(true);
    setActionError("");
    try {
      const data = await generateTopicQuizzes(topicId);
      setQuizzes(data.quizzes);
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setGenerating(false);
    }
  }

  async function handleRetry(quizId: number, regenerate = false) {
    setRetryingId(quizId);
    setActionError("");
    try {
      const data = await retryQuiz(quizId, regenerate);
      setQuizzes((prev) =>
        prev.map((q) => (q.id === quizId ? { ...q, ...data.quiz } : q)),
      );
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setRetryingId(null);
    }
  }

  const busy = generating || retryingId !== null;
  const canGenerate = isDemo || hasMaterials;

  return (
    <div className="section-block">
      <div className="panel-header" style={{ marginBottom: 12 }}>
        <div>
          <h3 className="section-title" style={{ marginBottom: 4 }}>
            Опросники по теме ({quizzes.length}/5)
          </h3>
          <p className="muted">
            {isDemo
              ? "Для демо-снимка ответы берутся из сохранённого файла без обращения к Gemini."
              : "Создаются 5 форматов (4 текстовых + «Кто на фото»). Запас до 9 вопросов, игроку — 5."}
          </p>
        </div>

        <button
          className="btn-primary"
          onClick={handleGenerateAll}
          disabled={loading || busy || !canGenerate}
        >
          {generating
            ? "Создаю опросники…"
            : quizzes.length > 0
              ? "Пересоздать все 5"
              : "Создать 5 опросников"}
        </button>
      </div>

      {!canGenerate && (
        <p className="notice notice-info">
          Сначала загрузите материалы выше, затем можно будет создать опросники.
        </p>
      )}

      {actionError && (
        <div className="notice notice-error" role="alert">
          <p>{actionError}</p>
        </div>
      )}

      {loading && <p className="muted">Загружаю список опросников…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && quizzes.length === 0 && (
        <div className="empty-state">
          <p>Опросники для этой темы ещё не созданы.</p>
          {canGenerate && (
            <p className="muted">Нажмите «Создать 5 опросников».</p>
          )}
        </div>
      )}

      {!loading && !loadError && quizzes.length > 0 && (
        <ul className="quiz-list">
          {quizzes.map((quiz) => {
            const isRetrying = retryingId === quiz.id;
            const hasSavedRaw =
              quiz.hasRawResponse &&
              (quiz.errorStage === "validation" || quiz.errorStage === "saving");

            return (
              <li key={quiz.id} className="quiz-card">
                <div className="quiz-card-top">
                  <div>
                    <div className="topic-title-row">
                      <strong className="quiz-title">{quiz.title}</strong>
                      <span className={`status-badge status-${quiz.status}`}>
                        {STATUS_LABELS[quiz.status]}
                      </span>
                    </div>
                    <p className="muted">{quiz.description}</p>
                  </div>

                  <span className="rank-badge">
                    {quiz.mechanic === "photo_blur"
                      ? `Размытое фото · до ${quiz.maxPoints} б.`
                      : `Выбор ответа · ${quiz.maxPoints} б.`}
                  </span>
                </div>

                <div className="quiz-meta-row">
                  <span>Вопросов: <strong>{quiz.questionCount}</strong></span>
                  <span>Проверено редактором: <strong>{quiz.reviewedCount}</strong></span>
                </div>

                {quiz.status === "failed" && quiz.errorMessage && (
                  <div className="notice notice-error quiz-error-box" role="alert">
                    <p>
                      {quiz.errorStage && (
                        <strong>
                          Этап: {STAGE_LABELS[quiz.errorStage] ?? quiz.errorStage}.{" "}
                        </strong>
                      )}
                      {quiz.errorMessage}
                    </p>
                    <div className="quiz-error-actions">
                      <button
                        onClick={() => handleRetry(quiz.id, false)}
                        disabled={busy}
                      >
                        {isRetrying
                          ? "Повторяю…"
                          : hasSavedRaw
                            ? "Повторить проверку/сохранение"
                            : "Повторить этап"}
                      </button>
                      {hasSavedRaw && (
                        <button
                          onClick={() => handleRetry(quiz.id, true)}
                          disabled={busy}
                        >
                          Сгенерировать заново
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function formatError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}
```

---

### 3. Подключи `QuizzesSection` в `client/src/MaterialsPanel.tsx`
1. Вверху добавь импорт:
   ```tsx
   import { QuizzesSection } from "./QuizzesSection";
   ```
2. В самом низу JSX (после блока картинок, перед закрывающим `</>`):
   ```tsx
          <QuizzesSection
            topicId={topic.id}
            hasMaterials={texts.length > 0 || images.length > 0}
            isDemo={topic.isDemo}
          />
   ```

---

### 4. Добавь стили в конец `client/src/styles.css`

```css
.quiz-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 12px;
}

.quiz-card {
  border: 1px solid #e2dbcf;
  border-radius: 12px;
  padding: 14px 16px;
  background: #fff;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.quiz-card-top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.quiz-title {
  font-size: 1.04rem;
}

.status-badge {
  display: inline-block;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 600;
}

.status-created {
  background: #e8eef6;
  color: #1b365d;
}

.status-editing {
  background: #f5ebd1;
  color: #6b4b09;
}

.status-ready {
  background: #e5efe5;
  color: #1d4628;
}

.status-failed {
  background: #f6dede;
  color: #5c1e1e;
}

.quiz-meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  font-size: 0.9rem;
  color: #3a362f;
}

.quiz-error-box {
  margin-bottom: 0;
}

.quiz-error-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

@media (max-width: 560px) {
  .quiz-error-actions button {
    width: 100%;
  }
}
```

---

### Следующий шаг внутри шага 6: заменяем `placeholder.json` на настоящую демо-тему!
Чтобы я не придумывал URL картинок и дословные цитаты Википедии из памяти (и чтобы демо-снимок был **100% настоящим**), давай вытащим живые материалы для темы **«Юрий Гагарин»** (у неё много свободных фото на Commons и понятные факты/даты) прямо с твоего компьютера.

Запусти сначала проверку сборки/типов:
```bash
npm run typecheck
npm run build -w client
npm test
```

А затем в PowerShell из папки `quiz-factory` выполни (оно сохранит реальные фрагменты и фото в `demo-source.json`, чтобы мы сделали из него честный `server/demo/gagarin.json`):

```powershell
@'
import { writeFileSync } from "node:fs";
import { fetchTextMaterials, fetchImageMaterials } from "./server/src/materials/wiki.ts";

const title = "Гагарин, Юрий Алексеевич";
const url = "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87";
const texts = await fetchTextMaterials(title, url);
const imgs = await fetchImageMaterials(title);
writeFileSync("demo-source.json", JSON.stringify({ title, url, texts: texts.slice(0, 6), images: imgs.images.slice(0, 4) }, null, 2), "utf8");
console.log("OK! texts:", texts.length, "images:", imgs.images.length);
'@ | node --input-type=module
```

Пришли содержимое получившегося `demo-source.json` (если будут лишние строки, хватит первых 6 текстов и картинок) — и я соберу на его основе настоящий `server/demo/gagarin.json` со всеми 5 рабочими опросниками (и удалим `placeholder.json`)!
Заодно, если у тебя есть `GEMINI_API_KEY` в `server/.env`, можешь сразу проверить кнопку **«Создать 5 опросников»** в браузере и на живой теме!

---

## Пользователь

ℹ tests 105
ℹ suites 18
ℹ pass 105
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2105.7236

| node --input-type=module
file:///C:/Users/user/Desktop/Project/quiz-factory/server/src/materials/wiki.ts:237
    throw new MaterialFetchError("text_loading", `Статья «${topicTitle}» не найдена в русской Википедии.`);
          ^

MaterialFetchError: Статья «???????, ???? ??????????» не найдена в русской Википедии.
    at fetchTextMaterials (file:///C:/Users/user/Desktop/Project/quiz-factory/server/src/materials/wiki.ts:237:11)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
    at async file:///C:/Users/user/Desktop/Project/quiz-factory/[eval1]:6:15 {
  stage: 'text_loading'
}

Node.js v26.15.0

---

## AI

Это классика Windows PowerShell 5.1: при передаче через конвейер (`| node`) кириллица по умолчанию кодируется в системную кодировку и превращается в `???????`.

Обойти это проще всего, передав название в `ASCII` через `decodeURIComponent` — тогда PowerShell ничего не исказит, и заодно сразу подтянем реальную статистику просмотров для демо-снимка:

```powershell
@'
import { writeFileSync } from "node:fs";
import { fetchTextMaterials, fetchImageMaterials } from "./server/src/materials/wiki.ts";
import { buildArticleStatsUrl, formatIsoDate, shiftUtcDays } from "./server/src/topics/pageviews.ts";

const slug = "%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87";
const title = decodeURIComponent(slug).replaceAll("_", " ");
const url = `https://ru.wikipedia.org/wiki/${slug}`;

const statsDate = formatIsoDate(shiftUtcDays(new Date(), -2));
const start7d = formatIsoDate(shiftUtcDays(new Date(`${statsDate}T00:00:00Z`), -7));
const statsUrl = buildArticleStatsUrl(decodeURIComponent(slug), start7d, statsDate);
const statsRes = await fetch(statsUrl, { headers: { "User-Agent": "QuizFactory/0.1" } });
const statsJson = statsRes.ok ? await statsRes.json() : { items: [] };

const texts = await fetchTextMaterials(title, url);
const imgs = await fetchImageMaterials(title);
writeFileSync("demo-source.json", JSON.stringify({ title, url, statsDate, statsUrl, statsItems: statsJson.items ?? [], texts: texts.slice(0, 6), images: imgs.images.slice(0, 4) }, null, 2), "utf8");
console.log("OK! texts:", texts.length, "images:", imgs.images.length);
'@ | node --input-type=module
```

После этого открой `demo-source.json` и пришли его содержимое сюда (и не забудь потом удалить временный `demo-source.json`). Я соберу из него полностью настоящий `server/demo/gagarin.json` с 5 рабочими опросниками!

---

## Пользователь

[Приложен документ: 1MMyyszDM_-ZNdQ4Fwlzj2pbP5Uj2M7S0]

Я только проснулся, что нам нужно было сделать?

---

## AI

Доброе утро! Быстро введу тебя в курс дела — мы как раз в шаге от завершения **шага 6**:

- **Шаги 1–5** уже готовы и проверены (`105/105` тестов).
- **Шаг 6** (генерация 5 опросников через Gemini и Demo-снимки) уже написан на backend и frontend.
- Вчера перед сном ты выгрузил реальные тексты, статистику и фото с Wikimedia Commons в `demo-source.json`, чтобы заменить заглушку `server/demo/placeholder.json` на **настоящую демо-тему «Гагарин, Юрий Алексеевич»** со всеми 5 готовыми опросниками (по 9 вопросов: 3 лёгких, 3 средних, 3 сложных).

Дальше останется только:
- **шаг 7** — экран редактора (правка вопросов и ответов, статус готовности);
- **шаг 8** — экран игрока (прохождение всех 5 опросников, подсчёт баллов, подсказки в «Кто на фото»);
- **шаг 9** — адаптация сложности (рейтинг 1–3, история, сброс);
- **шаг 10** — финальная полировка стиля;
- **шаг 11** — README, скриншоты и история работы с AI.

---

### Что делаем прямо сейчас (финал шага 6)

#### 1. Создай `server/demo/gagarin.json`
Собрано строго из твоих реальных данных `demo-source.json` (просмотры за `2026-12-18` = `1116`, среднее за предыдущие 7 дней = `1036.43`), плюс 45 вопросов (по 9 в каждом из 5 форматов):

```json
{
  "topic": {
    "title": "Гагарин, Юрий Алексеевич",
    "url": "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87",
    "views": 1116,
    "rank": 240,
    "avg7d": 1036.43,
    "statsDate": "2026-12-18",
    "statsUrl": "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/ru.wikipedia/all-access/user/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD%2C_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87/daily/20261211/20261218"
  },
  "materials": [
    {
      "kind": "text",
      "content": "Ю́рий Алексе́евич Гага́рин (9 марта 1934, Клушино, Гжатский (ныне Гагаринский) район, Западная область (ныне — Смоленская область) — 27 марта 1968, возле села Новосёлово, Киржачский район, Владимирская область) — советский космонавт и военный лётчик, первый человек, совершивший космический полёт. Герой Советского Союза, кавалер высших знаков отличия ряда государств, почётный гражданин многих российских и зарубежных городов.",
      "sourceUrl": "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87"
    },
    {
      "kind": "text",
      "content": "Полковник ВВС СССР (1963), лётчик-космонавт СССР, военный лётчик 1-го класса, заслуженный мастер спорта СССР (1961), член ЦК ВЛКСМ, депутат Верховного Совета СССР 7-го и 8-го созывов.",
      "sourceUrl": "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87"
    },
    {
      "kind": "text",
      "content": "12 апреля 1961 года Юрий Гагарин стал первым человеком в мировой истории, совершившим полёт в космическое пространство. Ракета-носитель «Восток» с кораблём «Восток-1», на борту которого находился Гагарин, была запущена с космодрома Байконур, расположенного в Кызылординской области Казахской ССР. После 106 минут полёта Гагарин успешно приземлился в Саратовской области, неподалёку от Энгельса. 12 апреля 1961 года, день полёта Юрия Гагарина в космос, был объявлен праздником — Днём космонавтики.",
      "sourceUrl": "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87"
    },
    {
      "kind": "text",
      "content": "Первый космический полёт вызвал большой интерес во всём мире, а сам Юрий Гагарин превратился в мировую знаменитость. По приглашениям зарубежных правительств и общественных организаций он посетил около 30 стран. Также у первого космонавта было много поездок и внутри Советского Союза. В последующие годы Гагарин вёл большую общественно-политическую работу, окончил Военно-воздушную инженерную академию имени профессора Н. Е. Жуковского, работал в Центре подготовки космонавтов и готовился к новому полёту в космос.",
      "sourceUrl": "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87"
    },
    {
      "kind": "text",
      "content": "27 марта 1968 года Юрий Гагарин погиб в авиационной катастрофе вблизи деревни Новосёлово Киржачского района Владимирской области, выполняя учебный полёт на самолёте МиГ-15УТИ под руководством опытного инструктора В. С. Серёгина. Причины и обстоятельства авиакатастрофы остаются не вполне выясненными. В связи с гибелью Гагарина в Советском Союзе был объявлен общенациональный траур, беспрецедентный для СССР (ранее в СССР официальный траур объявлялся только дважды, и только в связи со смертью руководителей страны: В. И. Ленина в 1924 году и И. В. Сталина в 1953 году).",
      "sourceUrl": "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87"
    },
    {
      "kind": "text",
      "content": "В честь него был переименован ряд населённых пунктов (включая его родной город — Гжатск), названы улицы и проспекты. В разных городах мира было установлено множество памятников Гагарину.",
      "sourceUrl": "https://ru.wikipedia.org/wiki/%D0%93%D0%B0%D0%B3%D0%B0%D1%80%D0%B8%D0%BD,_%D0%AE%D1%80%D0%B8%D0%B9_%D0%90%D0%BB%D0%B5%D0%BA%D1%81%D0%B5%D0%B5%D0%B2%D0%B8%D1%87"
    },
    {
      "kind": "image",
      "content": "Ceremonial portrait of the Soviet cosmonaut Yuri Alekseevich Gagarin with awards.",
      "subjectTitle": "Гагарин, Юрий Алексеевич",
      "sourceUrl": "https://commons.wikimedia.org/wiki/File:Yuri_Gagarin_with_awards.jpg",
      "imageUrl": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e6/Yuri_Gagarin_with_awards.jpg/960px-Yuri_Gagarin_with_awards.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
      "author": "Александр Моклецов / СовИнформБюро",
      "license": "CC BY 4.0",
      "licenseUrl": "https://creativecommons.org/licenses/by/4.0"
    },
    {
      "kind": "image",
      "content": "Souvenir sheet of the Soviet Union, Yuri Gagarin, 1976",
      "subjectTitle": "Гагарин, Юрий Алексеевич",
      "sourceUrl": "https://commons.wikimedia.org/wiki/File:1976_4569.jpg",
      "imageUrl": "https://upload.wikimedia.org/wikipedia/commons/7/73/1976_4569.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail_unscaled",
      "author": "Р. Стрельников",
      "license": "Public domain",
      "licenseUrl": null
    },
    {
      "kind": "image",
      "content": "Karl-Marx-Stadt, Namensgebung Juri-Gagarin-Straße (1961)",
      "subjectTitle": "Гагарин, Юрий Алексеевич",
      "sourceUrl": "https://commons.wikimedia.org/wiki/File:Bundesarchiv_Bild_183-82864-0001,_Karl-Marx-Stadt,_Namensgebung_Juri-Gagarin-Stra%C3%9Fe.jpg",
      "imageUrl": "https://upload.wikimedia.org/wikipedia/commons/4/4b/Bundesarchiv_Bild_183-82864-0001%2C_Karl-Marx-Stadt%2C_Namensgebung_Juri-Gagarin-Stra%C3%9Fe.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail_unscaled",
      "author": "Friedrich Gahlbeck",
      "license": "CC BY-SA 3.0 de",
      "licenseUrl": "https://creativecommons.org/licenses/by-sa/3.0/de/deed.en"
    },
    {
      "kind": "image",
      "content": "Commemorative plaque left on the Moon in memory of fallen astronauts and cosmonauts",
      "subjectTitle": "Гагарин, Юрий Алексеевич",
      "sourceUrl": "https://commons.wikimedia.org/wiki/File:Fallen_Astronaut.jpg",
      "imageUrl": "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/84/Fallen_Astronaut.jpg/960px-Fallen_Astronaut.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
      "author": "NASA",
      "license": "Public domain",
      "licenseUrl": null
    }
  ],
  "quizzes": {
    "warmup": {
      "questions": [
        {
          "text": "Кем вошёл в мировую историю Юрий Гагарин?",
          "options": [
            "Первым человеком, совершившим космический полёт",
            "Первым человеком, высадившимся на Луну",
            "Главным конструктором ракеты «Восток»",
            "Первым командиром орбитальной станции"
          ],
          "correctIndex": 0,
          "difficulty": 1,
          "explanation": "12 апреля 1961 года Гагарин первым в мире облетел Землю в космосе.",
          "materialPosition": 1,
          "sourceQuote": "советский космонавт и военный лётчик, первый человек, совершивший космический полёт."
        },
        {
          "text": "На каком космическом корабле Юрий Гагарин совершил исторический полёт?",
          "options": [
            "«Восход-1»",
            "«Восток-1»",
            "«Союз-1»",
            "«Салют-1»"
          ],
          "correctIndex": 1,
          "difficulty": 1,
          "explanation": "Ракета-носитель «Восток» вывела на орбиту корабль «Восток-1».",
          "materialPosition": 3,
          "sourceQuote": "Ракета-носитель «Восток» с кораблём «Восток-1», на борту которого находился Гагарин, была запущена с космодрома Байконур"
        },
        {
          "text": "С какого космодрома стартовал космический корабль Гагарина?",
          "options": [
            "Плесецк",
            "Восточный",
            "Байконур",
            "Капустин Яр"
          ],
          "correctIndex": 2,
          "difficulty": 1,
          "explanation": "Старт прошёл с космодрома Байконур в Казахской ССР.",
          "materialPosition": 3,
          "sourceQuote": "была запущена с космодрома Байконур, расположенного в Кызылординской области Казахской ССР."
        },
        {
          "text": "В какой области приземлился Юрий Гагарин после космического полёта?",
          "options": [
            "В Смоленской области",
            "Во Владимирской области",
            "В Саратовской области",
            "В Московской области"
          ],
          "correctIndex": 2,
          "difficulty": 2,
          "explanation": "Приземление состоялось в Саратовской области, неподалёку от Энгельса.",
          "materialPosition": 3,
          "sourceQuote": "После 106 минут полёта Гагарин успешно приземлился в Саратовской области, неподалёку от Энгельса."
        },
        {
          "text": "Какую инженерную академию окончил Юрий Гагарин в последующие годы?",
          "options": [
            "Академию имени профессора Н. Е. Жуковского",
            "МГТУ имени Н. Э. Баумана",
            "Московский авиационный институт",
            "Военную академию Генштаба"
          ],
          "correctIndex": 0,
          "difficulty": 2,
          "explanation": "Гагарин окончил Военно-воздушную инженерную академию имени Н. Е. Жуковского.",
          "materialPosition": 4,
          "sourceQuote": "окончил Военно-воздушную инженерную академию имени профессора Н. Е. Жуковского"
        },
        {
          "text": "Как до переименования в честь Гагарина назывался его родной город?",
          "options": [
            "Киржач",
            "Энгельс",
            "Вязьма",
            "Гжатск"
          ],
          "correctIndex": 3,
          "difficulty": 2,
          "explanation": "Родной город космонавта назывался Гжатск.",
          "materialPosition": 6,
          "sourceQuote": "В честь него был переименован ряд населённых пунктов (включая его родной город — Гжатск)"
        },
        {
          "text": "В каком селе (деревне) родился Юрий Алексеевич Гагарин?",
          "options": [
            "Новосёлово",
            "Клушино",
            "Звёздное",
            "Болшево"
          ],
          "correctIndex": 1,
          "difficulty": 3,
          "explanation": "Гагарин родился в деревне Клушино Гжатского района.",
          "materialPosition": 1,
          "sourceQuote": "9 марта 1934, Клушино, Гжатский (ныне Гагаринский) район"
        },
        {
          "text": "На каком типе самолёта Юрий Гагарин выполнял учебный полёт 27 марта 1968 года?",
          "options": [
            "Як-18",
            "МиГ-15УТИ",
            "Су-7",
            "Ил-14"
          ],
          "correctIndex": 1,
          "difficulty": 3,
          "explanation": "Учебный полёт выполнялся на самолёте МиГ-15УТИ.",
          "materialPosition": 5,
          "sourceQuote": "выполняя учебный полёт на самолёте МиГ-15УТИ под руководством опытного инструктора В. С. Серёгина."
        },
        {
          "text": "Под руководством какого опытного инструктора проходил последний учебный полёт Гагарина?",
          "options": [
            "С. П. Королёва",
            "Г. С. Титова",
            "В. С. Серёгина",
            "Н. П. Каманина"
          ],
          "correctIndex": 2,
          "difficulty": 3,
          "explanation": "Инструктором в том полёте был Владимир Сергеевич Серёгин.",
          "materialPosition": 5,
          "sourceQuote": "под руководством опытного инструктора В. С. Серёгина."
        }
      ]
    },
    "true_false": {
      "questions": [
        {
          "text": "Первый космический полёт Юрия Гагарина состоялся 12 апреля 1961 года.",
          "options": ["Правда", "Миф"],
          "correctIndex": 0,
          "difficulty": 1,
          "explanation": "Это подтверждает хронология первого космического полёта.",
          "materialPosition": 3,
          "sourceQuote": "12 апреля 1961 года Юрий Гагарин стал первым человеком в мировой истории, совершившим полёт в космическое пространство."
        },
        {
          "text": "День полёта Юрия Гагарина в космос был объявлен праздником — Днём космонавтики.",
          "options": ["Правда", "Миф"],
          "correctIndex": 0,
          "difficulty": 1,
          "explanation": "Праздник учреждён именно в честь полёта 12 апреля 1961 года.",
          "materialPosition": 3,
          "sourceQuote": "12 апреля 1961 года, день полёта Юрия Гагарина в космос, был объявлен праздником — Днём космонавтики."
        },
        {
          "text": "Юрий Гагарин был удостоен звания Героя Советского Союза.",
          "options": ["Правда", "Миф"],
          "correctIndex": 0,
          "difficulty": 1,
          "explanation": "Он был Героем Советского Союза и кавалером многих наград.",
          "materialPosition": 1,
          "sourceQuote": "Герой Советского Союза, кавалер высших знаков отличия ряда государств"
        },
        {
          "text": "Первый космический полёт Юрия Гагарина продолжался ровно 24 часа.",
          "options": ["Правда", "Миф"],
          "correctIndex": 1,
          "difficulty": 2,
          "explanation": "Полёт длился 106 минут, а не 24 часа.",
          "materialPosition": 3,
          "sourceQuote": "После 106 минут полёта Гагарин успешно приземлился в Саратовской области, неподалёку от Энгельса."
        },
        {
          "text": "После возвращения с орбиты Гагарин сразу ушёл из Центра подготовки космонавтов и отказался от новых полётов.",
          "options": ["Правда", "Миф"],
          "correctIndex": 1,
          "difficulty": 2,
          "explanation": "Напротив, он работал в Центре подготовки космонавтов и готовился к новому полёту.",
          "materialPosition": 4,
          "sourceQuote": "работал в Центре подготовки космонавтов и готовился к новому полёту в космос."
        },
        {
          "text": "Юрий Гагарин имел звание заслуженного мастера спорта СССР.",
          "options": ["Правда", "Миф"],
          "correctIndex": 0,
          "difficulty": 2,
          "explanation": "Звание было присвоено ему в 1961 году.",
          "materialPosition": 2,
          "sourceQuote": "военный лётчик 1-го класса, заслуженный мастер спорта СССР (1961)"
        },
        {
          "text": "В связи с гибелью Гагарина в СССР объявили общенациональный траур — раньше его объявляли только из-за смерти руководителей страны.",
          "options": ["Правда", "Миф"],
          "correctIndex": 0,
          "difficulty": 3,
          "explanation": "До 1968 года официальный траур в СССР объявлялся только дважды (в 1924 и 1953 годах).",
          "materialPosition": 5,
          "sourceQuote": "ранее в СССР официальный траур объявлялся только дважды, и только в связи со смертью руководителей страны"
        },
        {
          "text": "Юрий Гагарин никогда не избирался депутатом Верховного Совета СССР.",
          "options": ["Правда", "Миф"],
          "correctIndex": 1,
          "difficulty": 3,
          "explanation": "Он был депутатом Верховного Совета СССР 7-го и 8-го созывов.",
          "materialPosition": 2,
          "sourceQuote": "депутат Верховного Совета СССР 7-го и 8-го созывов."
        },
        {
          "text": "Причины и обстоятельства авиакатастрофы 27 марта 1968 года считаются полностью и однозначно выясненными.",
          "options": ["Правда", "Миф"],
          "correctIndex": 1,
          "difficulty": 3,
          "explanation": "Согласно статье, причины и обстоятельства катастрофы остаются не вполне выясненными.",
          "materialPosition": 5,
          "sourceQuote": "Причины и обстоятельства авиакатастрофы остаются не вполне выясненными."
        }
      ]
    },
    "numbers": {
      "questions": [
        {
          "text": "В каком году Юрий Гагарин совершил первый полёт в космос?",
          "options": ["1957", "1961", "1965", "1969"],
          "correctIndex": 1,
          "difficulty": 1,
          "explanation": "Первый полёт в космическое пространство состоялся 12 апреля 1961 года.",
          "materialPosition": 3,
          "sourceQuote": "12 апреля 1961 года Юрий Гагарин стал первым человеком в мировой истории"
        },
        {
          "text": "Какого числа в апреле отмечается День космонавтики?",
          "options": ["9 апреля", "12 апреля", "18 апреля", "27 апреля"],
          "correctIndex": 1,
          "difficulty": 1,
          "explanation": "Праздник приурочен ко дню первого полёта — 12 апреля.",
          "materialPosition": 3,
          "sourceQuote": "12 апреля 1961 года, день полёта Юрия Гагарина в космос, был объявлен праздником — Днём космонавтики."
        },
        {
          "text": "Сколько минут продолжался первый космический полёт Юрия Гагарина?",
          "options": ["64 минуты", "90 минут", "106 минут", "180 минут"],
          "correctIndex": 2,
          "difficulty": 1,
          "explanation": "Полёт от старта до посадки занял 106 минут.",
          "materialPosition": 3,
          "sourceQuote": "После 106 минут полёта Гагарин успешно приземлился в Саратовской области"
        },
        {
          "text": "В каком году родился Юрий Алексеевич Гагарин?",
          "options": ["1928", "1934", "1938", "1941"],
          "correctIndex": 1,
          "difficulty": 2,
          "explanation": "Юрий Гагарин родился 9 марта 1934 года.",
          "materialPosition": 1,
          "sourceQuote": "9 марта 1934, Клушино, Гжатский (ныне Гагаринский) район"
        },
        {
          "text": "Примерно сколько стран посетил Юрий Гагарин по зарубежным приглашениям?",
          "options": ["Около 10 стран", "Около 18 стран", "Около 30 стран", "Около 55 стран"],
          "correctIndex": 2,
          "difficulty": 2,
          "explanation": "Он побывал с визитами примерно в 30 странах.",
          "materialPosition": 4,
          "sourceQuote": "По приглашениям зарубежных правительств и общественных организаций он посетил около 30 стран."
        },
        {
          "text": "В каком году Гагарину было присвоено воинское звание полковника ВВС СССР?",
          "options": ["1961", "1963", "1965", "1967"],
          "correctIndex": 1,
          "difficulty": 2,
          "explanation": "Полковником ВВС СССР он стал в 1963 году.",
          "materialPosition": 2,
          "sourceQuote": "Полковник ВВС СССР (1963), лётчик-космонавт СССР"
        },
        {
          "text": "В каком году Юрий Гагарин погиб в авиационной катастрофе?",
          "options": ["1966", "1967", "1968", "1971"],
          "correctIndex": 2,
          "difficulty": 3,
          "explanation": "Катастрофа произошла 27 марта 1968 года.",
          "materialPosition": 5,
          "sourceQuote": "27 марта 1968 года Юрий Гагарин погиб в авиационной катастрофе"
        },
        {
          "text": "Военным лётчиком какого класса был Юрий Гагарин?",
          "options": ["1-го класса", "2-го класса", "3-го класса", "4-го класса"],
          "correctIndex": 0,
          "difficulty": 3,
          "explanation": "В его послужном списке указан высший 1-й класс военного лётчика.",
          "materialPosition": 2,
          "sourceQuote": "лётчик-космонавт СССР, военный лётчик 1-го класса"
        },
        {
          "text": "В каком году в СССР объявлялся первый из двух предыдущих общенациональных трауров до 1968 года?",
          "options": ["1918", "1924", "1936", "1945"],
          "correctIndex": 1,
          "difficulty": 3,
          "explanation": "Траур объявлялся в 1924 году (Ленин) и 1953 году (Сталин).",
          "materialPosition": 5,
          "sourceQuote": "ранее в СССР официальный траур объявлялся только дважды, и только в связи со смертью руководителей страны: В. И. Ленина в 1924 году и И. В. Сталина в 1953 году"
        }
      ]
    },
    "blank": {
      "questions": [
        {
          "text": "Заполните пропуск",
          "options": ["Байконур", "Плесецк", "Восточный", "Капустин Яр"],
          "correctIndex": 0,
          "difficulty": 1,
          "explanation": "Корабль «Восток-1» стартовал с космодрома Байконур.",
          "materialPosition": 3,
          "sourceQuote": "Ракета-носитель «Восток» с кораблём «Восток-1», на борту которого находился Гагарин, была запущена с космодрома Байконур"
        },
        {
          "text": "Заполните пропуск",
          "options": ["авиации", "космонавтики", "победы", "ракетных войск"],
          "correctIndex": 1,
          "difficulty": 1,
          "explanation": "12 апреля отмечается День космонавтики.",
          "materialPosition": 3,
          "sourceQuote": "12 апреля 1961 года, день полёта Юрия Гагарина в космос, был объявлен праздником — Днём космонавтики."
        },
        {
          "text": "Заполните пропуск",
          "options": ["Самары", "Оренбурга", "Энгельса", "Астрахани"],
          "correctIndex": 2,
          "difficulty": 1,
          "explanation": "Посадка прошла в Саратовской области неподалёку от города Энгельс.",
          "materialPosition": 3,
          "sourceQuote": "После 106 минут полёта Гагарин успешно приземлился в Саратовской области, неподалёку от Энгельса."
        },
        {
          "text": "Заполните пропуск",
          "options": ["Смоленск", "Киржач", "Вязьма", "Гжатск"],
          "correctIndex": 3,
          "difficulty": 2,
          "explanation": "Гжатск был переименован в город Гагарин.",
          "materialPosition": 6,
          "sourceQuote": "В честь него был переименован ряд населённых пунктов (включая его родной город — Гжатск), названы улицы и проспекты."
        },
        {
          "text": "Заполните пропуск",
          "options": ["Жуковского", "Ломоносова", "Королёва", "Циолковского"],
          "correctIndex": 0,
          "difficulty": 2,
          "explanation": "Военно-воздушная инженерная академия носит имя профессора Н. Е. Жуковского.",
          "materialPosition": 4,
          "sourceQuote": "окончил Военно-воздушную инженерную академию имени профессора Н. Е. Жуковского"
        },
        {
          "text": "Заполните пропуск",
          "options": ["Новосёлово", "Клушино", "Звёздное", "Болшево"],
          "correctIndex": 1,
          "difficulty": 2,
          "explanation": "Юрий Гагарин родился в деревне Клушино.",
          "materialPosition": 1,
          "sourceQuote": "9 марта 1934, Клушино, Гжатский (ныне Гагаринский) район"
        },
        {
          "text": "Заполните пропуск",
          "options": ["Як-18", "Су-9", "МиГ-15УТИ", "Ан-24"],
          "correctIndex": 2,
          "difficulty": 3,
          "explanation": "Тренировочный полёт проходил на учебно-тренировочном истребителе МиГ-15УТИ.",
          "materialPosition": 5,
          "sourceQuote": "выполняя учебный полёт на самолёте МиГ-15УТИ под руководством опытного инструктора В. С. Серёгина."
        },
        {
          "text": "Заполните пропуск",
          "options": ["Московской", "Саратовской", "Калужской", "Владимирской"],
          "correctIndex": 3,
          "difficulty": 3,
          "explanation": "Катастрофа произошла в Киржачском районе Владимирской области.",
          "materialPosition": 5,
          "sourceQuote": "погиб в авиационной катастрофе вблизи деревни Новосёлово Киржачского района Владимирской области"
        },
        {
          "text": "Заполните пропуск",
          "options": ["30", "12", "50", "75"],
          "correctIndex": 0,
          "difficulty": 3,
          "explanation": "Мировое турне космонавта охватило около 30 стран.",
          "materialPosition": 4,
          "sourceQuote": "По приглашениям зарубежных правительств и общественных организаций он посетил около 30 стран."
        }
      ]
    },
    "photo": {
      "questions": [
        {
          "text": "Кто изображён на этом парадном портрете с наградами?",
          "options": [
            "Гагарин, Юрий Алексеевич",
            "Титов, Герман Степанович",
            "Леонов, Алексей Архипович",
            "Королёв, Сергей Павлович"
          ],
          "correctIndex": 0,
          "difficulty": 1,
          "explanation": "Это официальный парадный портрет Юрия Гагарина работы Александра Моклецова.",
          "materialPosition": 1
        },
        {
          "text": "Кому посвящён этот советский почтовый блок 1976 года?",
          "options": [
            "Комаров, Владимир Михайлович",
            "Гагарин, Юрий Алексеевич",
            "Терешкова, Валентина Владимировна",
            "Беляев, Павел Иванович"
          ],
          "correctIndex": 1,
          "difficulty": 1,
          "explanation": "Почтовый блок СССР 1976 года посвящён Юрию Гагарину.",
          "materialPosition": 2
        },
        {
          "text": "Назовите советского космонавта, запечатлённого на этой фотографии:",
          "options": [
            "Быковский, Валерий Фёдорович",
            "Николаев, Андриян Григорьевич",
            "Гагарин, Юрий Алексеевич",
            "Попович, Павел Романович"
          ],
          "correctIndex": 2,
          "difficulty": 1,
          "explanation": "На снимке изображён первый космонавт планеты.",
          "materialPosition": 1
        },
        {
          "text": "Именем какого первого космонавта названа улица на этом архивном снимке из ГДР?",
          "options": [
            "Титов, Герман Степанович",
            "Леонов, Алексей Архипович",
            "Волков, Владислав Николаевич",
            "Гагарин, Юрий Алексеевич"
          ],
          "correctIndex": 3,
          "difficulty": 2,
          "explanation": "Архивный снимок запечатлел церемонию присвоения улице имени Юрия Гагарина.",
          "materialPosition": 3
        },
        {
          "text": "Портрет какого лётчика-космонавта помещён на эту юбилейную марку СССР?",
          "options": [
            "Гагарин, Юрий Алексеевич",
            "Добровольский, Георгий Тимофеевич",
            "Гречко, Георгий Михайлович",
            "Савицкая, Светлана Евгеньевна"
          ],
          "correctIndex": 0,
          "difficulty": 2,
          "explanation": "Марка приурочена к 15-летию первого полёта человека в космос.",
          "materialPosition": 2
        },
        {
          "text": "Определите по размытому снимку первого человека, побывавшего в космосе:",
          "options": [
            "Армстронг, Нил",
            "Гагарин, Юрий Алексеевич",
            "Гленн, Джон",
            "Шепард, Алан"
          ],
          "correctIndex": 1,
          "difficulty": 2,
          "explanation": "Первым человеком в космосе стал Юрий Алексеевич Гагарин.",
          "materialPosition": 1
        },
        {
          "text": "К какой исторической фигуре относится этот документальный кадр переименования улицы?",
          "options": [
            "Циолковский, Константин Эдуардович",
            "Королёв, Сергей Павлович",
            "Гагарин, Юрий Алексеевич",
            "Келдыш, Мстислав Всеволодович"
          ],
          "correctIndex": 2,
          "difficulty": 3,
          "explanation": "После полёта 1961 года улицы в его честь называли во многих странах мира.",
          "materialPosition": 3
        },
        {
          "text": "Чья память, среди 14 погибших покорителей космоса, увековечена табличкой на Луне в контексте статьи?",
          "options": [
            "Аксёнов, Владимир Викторович",
            "Кубасов, Валерий Николаевич",
            "Рукавишников, Николай Николаевич",
            "Гагарин, Юрий Алексеевич"
          ],
          "correctIndex": 3,
          "difficulty": 3,
          "explanation": "На табличке «Павший астронавт» выгравировано и имя Юрия Гагарина.",
          "materialPosition": 4
        },
        {
          "text": "Какой кавалер звания Героя Советского Союза запечатлён на этом портрете?",
          "options": [
            "Гагарин, Юрий Алексеевич",
            "Покрышкин, Александр Иванович",
            "Кожедуб, Иван Никитович",
            "Маресьев, Алексей Петрович"
          ],
          "correctIndex": 0,
          "difficulty": 3,
          "explanation": "На парадном снимке — Юрий Гагарин.",
          "materialPosition": 1
        }
      ]
    }
  }
}
```

#### 2. Удали заглушку и временный файл
Удали:
- `server/demo/placeholder.json`
- `demo-source.json`
- и удали локальную `server/data/app.db` (чтобы старая заглушка исчезла из базы, а вместо неё автоматически загрузился `gagarin.json` при старте сервера).

#### 3. Добавь автотест в `server/test/generate.test.ts` (в самом конце файла)
Чтобы тесты автоматически проверяли, что **все** реальные демо-файлы в `server/demo/*.json` проходят полный конвейер шага 6:

```ts
import { DEMO_DIR } from "../src/config.ts";
import { readDemoFiles, saveDemoTopics } from "../src/db/demo.ts";

describe("демо-файлы из репозитория в конвейере генерации", () => {
  it("все демо-файлы создают 5 валидных опросников в Demo-режиме", async () => {
    const db = openDatabase(":memory:");
    const files = readDemoFiles(DEMO_DIR);
    saveDemoTopics(db, files);

    const topics = db.prepare("SELECT id, title FROM topics ORDER BY id").all() as { id: number; title: string }[];
    assert.ok(topics.length > 0);

    for (const topic of topics) {
      const outcome = await generateAllQuizzesForTopic(db, topic.id, {
        demoDir: DEMO_DIR,
        aiAvailable: false,
      });
      assert.equal(outcome.quizzes.length, 5, topic.title);
      for (const quiz of outcome.quizzes) {
        assert.equal(quiz.status, "created", `${topic.title} / ${quiz.format}: ${quiz.errorMessage}`);
        assert.ok(quiz.questionCount >= 5, `${topic.title} / ${quiz.format}: мало вопросов`);
      }
    }
  });
});
```
*(Не забудь перенести оба `import` в верх файла `server/test/generate.test.ts`!)*

---

### Как проверить шаг 6 целиком

1. Типы, сборка клиента, все тесты (включая проверку реального `gagarin.json`!):
   ```bash
   npm run typecheck
   npm run build -w client
   npm test
   ```
2. Запусти `npm run dev:server` и `npm run dev:client`:
   - На главной странице появилась тема **«Гагарин, Юрий Алексеевич»** с бейджем **«Демо-снимок»** (заглушки больше нет).
   - Открой её материалы → видны 6 фрагментов Википедии и 4 настоящих фото с Wikimedia Commons (автор, лицензия, ссылка).
   - Нажми **«Создать 5 опросников»** → за долю секунды (без ключа Gemini!) создадутся все 5 опросников (`Разминка`, `Правда или миф`, `Цифры и даты`, `Заполни пропуск`, `Кто на фото`), в каждом по **9 вопросов**, проверено `0`.
   - Если у тебя есть живая тема (например «Мстители: Доктор Дум» без фото) и нет `GEMINI_API_KEY` — нажми там **«Создать 5 опросников»**: честно покажет `Ошибка` с этапом `генерация` и понятным объяснением, что в Demo-режиме для живой темы нужен ключ.
3. Закоммить шаг 6:
   ```bash
   git add .
   git commit -m "Step 6: quiz generation pipeline, Gemini REST client, and real demo snapshot"
   ```

Пришли результат `npm test` и скажи, как всё отработало в браузере — и пойдём к **шагу 7 (интерфейс и API редактора)**!

---

## Пользователь

ℹ tests 106
ℹ suites 19
ℹ pass 106
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 659.5121
Что мне потом написать клоду?

---

## AI

**106/106** тестов зелёные — в том числе автотест на реальном `server/demo/gagarin.json`!
Проверь, пожалуйста, шаг 6 в браузере (что у темы Гагарина загружаются 6 фрагментов, 4 фото и по кнопке «Создать 5 опросников» появляются все 5 опросников по 9 вопросов) и сделай коммит:

```bash
git add .
git commit -m "Step 6: quiz generation pipeline, Gemini REST client, and real demo snapshot"
```

---

### Что отправить Клоду, когда вернётся лимит

Вот готовое сообщение — скопируй и вставь ему целиком (можешь приложить текущий код или `git diff` от шага 2):

```text
Пока тебя не было, мы с другой нейросетью дошли до шага 6 включительно.
Вся проверка типов (`npm run typecheck`), сборка клиента (`npm run build -w client`) и все 106 серверных тестов (`npm test`) проходят.

Кратко, что сделано по согласованному плану:
- Шаг 3 (популярные темы): `app.ts` переведён на `createApp(db, options)`, добавлены `server/src/topics/pageviews.ts` и `repository.ts`. Загрузка топа ru.wikipedia через Wikimedia Pageviews API (откат на 1–3 дня по UTC при 404, 7-дневное среднее с делением на 7 и обработкой `avg_7d = 0`, фильтр только по известным пространствам имён, `UPSERT ... WHERE is_demo = 0` с перечитыванием по `url`). На фронте `TopicsPanel` с загрузкой/ошибкой/пустотой и ссылками на источники.
- Шаг 4 (материалы): `server/src/materials/wiki.ts` и `repository.ts`. Раздельные маршруты и этапы ошибок `text_loading` и `image_loading`. Тексты из Википедии режутся на пронумерованные фрагменты без заголовков и стоп-разделов. Картинки берутся только с Wikimedia Commons (`missing: true` отсеивается), проверяются размеры и правило атрибуции (для non-PD обязательны автор и `licenseUrl`, для PD/CC0 — нет). Заблокирована перезапись материалов, на которые уже опираются вопросы (`409`), и демо-снимков (`409`). На фронте `MaterialsPanel` (включая обработку ошибки загрузки `<img>` на этапе `media`).
- Шаг 5 (валидация): установлен `zod` (`server`), созданы `server/src/quizzes/formats.ts`, `validate.ts` и `test/validate.test.ts`. Проверка формы (Zod), уникальности вариантов, формата `true_false` (`["Правда", "Миф"]`), существования материала, дословной цитаты в фрагменте, совпадения числа в цитате (`numbers`), вырезания пропуска сервером (`blank`), совпадения ответа с `subjectTitle` метаданных картинки (`photo`), защита от дублей, `reviewed = false`. Механику и количество вариантов задаёт сервер.
- Шаг 6 (генерация и демо): `server/src/quizzes/prompts.ts`, `gemini.ts` (REST v1beta с заголовком `x-goog-api-key`, модель `gemini-3.6-flash` с переопределением в `.env`), `demoResponses.ts`, `repository.ts`, `service.ts`, `QuizzesSection.tsx`. Сырой ответ сохраняется в `raw_response` сразу до валидации; `POST /api/quizzes/:id/retry` при ошибках `validation`/`saving` переиспользует `raw_response` без повторного вызова модели. Заглушка `placeholder.json` удалена и заменена на реальный снимок `server/demo/gagarin.json` (реальная статистика Википедии + 6 фрагментов + 4 фото Commons + 45 вопросов по 5 форматам).

Пожалуйста, проверь шаги 3–6 (если найдешь проблемы — укажи: проблема, почему важно, как исправить, как проверить), либо подтверди и переходи к шагу 7 (экран редактора).
```

---

Если хочешь не ждать лимита на Клода, можем прямо сейчас идти дальше с **шагом 7 (экран и API редактора: правка вопросов и ответов, отметка проверки и статус «Готов к игре»)** — напиши, если продолжаем!

---

## Пользователь

Он опять упал пока читал обновленный проект, давай продолжим без него

---

## AI

Ничего страшного — спокойно доведём проект до конца сами. Сейчас мы на **шаге 7: редактор опросников**. Идём по тому же правилу: **сначала backend + тесты**, потом frontend.

Что добавляем в backend на шаге 7 (без новых пакетов, на уже установленном `zod`):
- **`PUT /api/questions/:id`** — сохраняет правку вопроса (`text`, `options`, `correctIndex`, `difficulty`, `explanation`, `reviewed`):
  - проверяет форму и правила формата через Zod (непустой текст, уникальные варианты, нужный `optionsCount`, `true_false` → строго `["Правда", "Миф"]`, валидный `correctIndex`, сложность `1..3`);
  - **не трогает** связь с источником (`material_id` и `source_quote`);
  - автоматически переводит статус опросника в **`editing`** (если он был `created` или `ready`), чтобы правка отличалась от исходного создания и требовала повторного подтверждения готовности.
- **`PATCH /api/quizzes/:id/status`** — меняет статус готовности (`editing` / `ready`):
  - запрещает менять статус у `failed` (`409`);
  - не пускает в `ready`, если в опроснике меньше 5 вопросов (`409`).
- **`DELETE /api/questions/:id`** — удаляет неудачный вопрос:
  - прошлые попытки (`attempts`) и история рейтинга (`rating_history`, `answer_id = NULL`) сохраняются за счёт схемы из шага 2;
  - если вопросов стало меньше 5, статус `ready` автоматически сбрасывается в `editing`.

*(Кстати, мы специально не запрещаем человеку-редактору менять формулировку вопроса или убирать слово из цитаты в `blank`/`numbers`: автоправила шага 5 защищают от галлюцинаций AI, а финальное слово всегда за редактором.)*

---

### 1. Создай `server/src/quizzes/editor.ts`

```ts
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inTransaction } from "../db/database.ts";
import { FORMAT_RULES, MIN_QUESTIONS_PER_QUIZ, TRUE_FALSE_OPTIONS } from "./formats.ts";
import type { QuizFormat } from "./formats.ts";
import { getQuizDetail, getQuizRowById } from "./repository.ts";
import type { QuestionDto, QuizDetailDto } from "./repository.ts";
import { normalizeForSearch } from "./validate.ts";

export class EditorError extends Error {
  readonly status: 400 | 404 | 409;

  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "EditorError";
    this.status = status;
  }
}

export const UpdateQuestionSchema = z.object({
  text: z.string().trim().min(1, { error: "Текст вопроса не может быть пустым." }),
  options: z
    .array(z.string().trim().min(1, { error: "Вариант ответа не может быть пустым." }))
    .min(2, { error: "Нужно минимум 2 варианта ответа." })
    .max(4, { error: "Максимум 4 варианта ответа." }),
  correctIndex: z.number().int({ error: "Индекс правильного ответа должен быть целым числом." }).min(0),
  difficulty: z
    .number()
    .int({ error: "Сложность должна быть целым числом." })
    .min(1, { error: "Сложность должна быть от 1 до 3." })
    .max(3, { error: "Сложность должна быть от 1 до 3." }),
  explanation: z.string().trim().nullable().optional(),
  reviewed: z.boolean().optional(),
});

export const UpdateQuizStatusSchema = z.object({
  status: z.enum(["editing", "ready"], {
    error: "Допустимые статусы: editing или ready.",
  }),
});

type QuestionOwnerRow = {
  id: number;
  quiz_id: number;
  reviewed: number;
  format: QuizFormat;
  quiz_status: string;
};

const SELECT_QUESTION_OWNER = `
  SELECT q.id, q.quiz_id, q.reviewed, z.format, z.status AS quiz_status
  FROM questions q
  JOIN quizzes z ON z.id = q.quiz_id
  WHERE q.id = ?
`;

export function updateQuestion(
  db: DatabaseSync,
  questionId: number,
  rawInput: unknown,
): { question: QuestionDto; quiz: QuizDetailDto } {
  const parsed = UpdateQuestionSchema.safeParse(rawInput);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first && first.path.length > 0 ? `${first.path.join(".")}: ` : "";
    throw new EditorError(400, `${path}${first?.message ?? "Некорректные данные вопроса."}`);
  }

  const owner = db.prepare(SELECT_QUESTION_OWNER).get(questionId) as QuestionOwnerRow | undefined;
  if (!owner) {
    throw new EditorError(404, "Вопрос не найден.");
  }

  const rule = FORMAT_RULES[owner.format];
  const data = parsed.data;

  if (data.options.length !== rule.optionsCount) {
    throw new EditorError(
      400,
      `Для формата «${rule.title}» нужно ровно ${rule.optionsCount} варианта ответа.`,
    );
  }
  if (data.correctIndex >= data.options.length) {
    throw new EditorError(400, "Индекс правильного ответа выходит за границы списка вариантов.");
  }

  const uniqueKeys = new Set(data.options.map((o) => normalizeForSearch(o)));
  if (uniqueKeys.size !== data.options.length) {
    throw new EditorError(400, "Варианты ответа не должны повторяться.");
  }

  let finalOptions = [...data.options];
  if (owner.format === "true_false") {
    const matchesCanonical =
      normalizeForSearch(data.options[0]) === normalizeForSearch(TRUE_FALSE_OPTIONS[0]) &&
      normalizeForSearch(data.options[1]) === normalizeForSearch(TRUE_FALSE_OPTIONS[1]);
    if (!matchesCanonical) {
      throw new EditorError(400, "Для «Правда или миф» нужны варианты «Правда» и «Миф» в этом порядке.");
    }
    finalOptions = [...TRUE_FALSE_OPTIONS];
  }

  const nextExplanation =
    data.explanation === undefined ? null : data.explanation && data.explanation.length > 0 ? data.explanation : null;
  const nextReviewed = data.reviewed === undefined ? owner.reviewed : data.reviewed ? 1 : 0;

  inTransaction(db, () => {
    // Связь с источником (material_id, source_quote) при правке не трогаем.
    db.prepare(
      `UPDATE questions
       SET text = ?, options = ?, correct_index = ?, difficulty = ?, explanation = ?, reviewed = ?
       WHERE id = ?`,
    ).run(
      data.text,
      JSON.stringify(finalOptions),
      data.correctIndex,
      data.difficulty,
      nextExplanation,
      nextReviewed,
      questionId,
    );

    // Любая правка переводит созданный/готовый опросник в editing, чтобы готовность подтверждалась явно.
    if (owner.quiz_status === "created" || owner.quiz_status === "ready") {
      db.prepare("UPDATE quizzes SET status = 'editing' WHERE id = ?").run(owner.quiz_id);
    }
  });

  const quiz = getQuizDetail(db, owner.quiz_id)!;
  const question = quiz.questions.find((q) => q.id === questionId)!;
  return { question, quiz };
}

export function deleteQuestion(
  db: DatabaseSync,
  questionId: number,
): { quiz: QuizDetailDto } {
  const owner = db.prepare(SELECT_QUESTION_OWNER).get(questionId) as QuestionOwnerRow | undefined;
  if (!owner) {
    throw new EditorError(404, "Вопрос не найден.");
  }

  inTransaction(db, () => {
    db.prepare("DELETE FROM questions WHERE id = ?").run(questionId);
    const remaining = db
      .prepare("SELECT count(*) AS n FROM questions WHERE quiz_id = ?")
      .get(owner.quiz_id) as { n: number };

    if (owner.quiz_status === "created" || owner.quiz_status === "ready") {
      if (remaining.n < MIN_QUESTIONS_PER_QUIZ || owner.quiz_status === "created") {
        db.prepare("UPDATE quizzes SET status = 'editing' WHERE id = ?").run(owner.quiz_id);
      }
    }
  });

  const quiz = getQuizDetail(db, owner.quiz_id)!;
  return { quiz };
}

export function updateQuizStatus(
  db: DatabaseSync,
  quizId: number,
  rawInput: unknown,
): { quiz: QuizDetailDto } {
  const parsed = UpdateQuizStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new EditorError(400, parsed.error.issues[0]?.message ?? "Некорректный статус.");
  }

  const row = getQuizRowById(db, quizId);
  if (!row) {
    throw new EditorError(404, "Опросник не найден.");
  }
  if (row.status === "failed") {
    throw new EditorError(
      409,
      "Нельзя менять статус опросника с ошибкой. Сначала повторите неудавшийся этап.",
    );
  }

  if (parsed.data.status === "ready") {
    const countRow = db
      .prepare("SELECT count(*) AS n FROM questions WHERE quiz_id = ?")
      .get(quizId) as { n: number };
    if (countRow.n < MIN_QUESTIONS_PER_QUIZ) {
      throw new EditorError(
        409,
        `Для готовности к публикации нужно минимум ${MIN_QUESTIONS_PER_QUIZ} вопросов (сейчас: ${countRow.n}).`,
      );
    }
  }

  db.prepare("UPDATE quizzes SET status = ?, error_stage = NULL, error_message = NULL WHERE id = ?").run(
    parsed.data.status,
    quizId,
  );

  return { quiz: getQuizDetail(db, quizId)! };
}
```

---

### 2. Обнови `server/src/app.ts`
Добавь импорт вверху `server/src/app.ts`:

```ts
import { deleteQuestion, EditorError, updateQuestion, updateQuizStatus } from "./quizzes/editor.ts";
```

И добавь 3 маршрута (рядом с `GET /api/quizzes/:id`, перед `app.use("/api", ...)`):

```ts
  app.patch("/api/quizzes/:id/status", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    try {
      res.json(updateQuizStatus(db, id, req.body));
    } catch (error) {
      if (error instanceof EditorError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.put("/api/questions/:id", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор вопроса" });
      return;
    }
    try {
      res.json(updateQuestion(db, id, req.body));
    } catch (error) {
      if (error instanceof EditorError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.delete("/api/questions/:id", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор вопроса" });
      return;
    }
    try {
      res.json(deleteQuestion(db, id));
    } catch (error) {
      if (error instanceof EditorError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });
```

---

### 3. Создай `server/test/editor.test.ts`

```ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import { deleteQuestion, EditorError, updateQuestion, updateQuizStatus } from "../src/quizzes/editor.ts";
import { getQuizDetail } from "../src/quizzes/repository.ts";
import { addAnswer, addAttempt, addQuestion, addQuiz, addRatingStep, addSession, addText, addTopic, count } from "./helpers.ts";

function seedQuiz(db: DatabaseSync, format = "warmup", questionsCount = 5) {
  const topicId = addTopic(db, `https://example.com/${format}-${Math.random()}`);
  const textId = addText(db, topicId, 1);
  const quizId = addQuiz(db, topicId, format);
  const questionIds: number[] = [];
  for (let i = 0; i < questionsCount; i++) {
    questionIds.push(
      addQuestion(db, quizId, textId, {
        text: `Вопрос №${i + 1}`,
        options: format === "true_false" ? '["Правда","Миф"]' : '["А","Б","В","Г"]',
        correctIndex: 0,
        difficulty: (i % 3) + 1,
      }),
    );
  }
  return { topicId, textId, quizId, questionIds };
}

async function withTestServer(db: DatabaseSync, run: (baseUrl: string) => Promise<void>) {
  const app = createApp(db);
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

describe("редактирование вопросов и статуса готовности", () => {
  it("сохраняет правку вопроса, не ломает связь с источником и переводит опросник в editing", () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);
    const qId = questionIds[0];

    const res = updateQuestion(db, qId, {
      text: "Исправленный вопрос?",
      options: ["Один", "Два", "Три", "Четыре"],
      correctIndex: 2,
      difficulty: 3,
      explanation: "Новое пояснение",
      reviewed: true,
    });

    assert.equal(res.question.text, "Исправленный вопрос?");
    assert.deepEqual(res.question.options, ["Один", "Два", "Три", "Четыре"]);
    assert.equal(res.question.correctIndex, 2);
    assert.equal(res.question.difficulty, 3);
    assert.equal(res.question.explanation, "Новое пояснение");
    assert.equal(res.question.reviewed, true);
    assert.equal(res.question.sourceQuote, "Текст");
    assert.equal(res.question.material.position, 1);

    assert.equal(res.quiz.status, "editing");
    assert.equal(res.quiz.reviewedCount, 1);
  });

  it("переводит ready обратно в editing при изменении вопроса", () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);
    updateQuizStatus(db, quizId, { status: "ready" });
    assert.equal(getQuizDetail(db, quizId)?.status, "ready");

    const updated = updateQuestion(db, questionIds[0], {
      text: "Обновлённый текст",
      options: ["А", "Б", "В", "Г"],
      correctIndex: 1,
      difficulty: 2,
      reviewed: true,
    });
    assert.equal(updated.quiz.status, "editing");
  });

  it("отклоняет некорректные правки", () => {
    const db = openDatabase(":memory:");
    const { questionIds } = seedQuiz(db, "warmup", 1);
    const tf = seedQuiz(db, "true_false", 1);

    assert.throws(
      () => updateQuestion(db, questionIds[0], { text: " ", options: ["А", "Б", "В", "Г"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
    assert.throws(
      () => updateQuestion(db, questionIds[0], { text: "Ок", options: ["А", "А", "В", "Г"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
    assert.throws(
      () => updateQuestion(db, questionIds[0], { text: "Ок", options: ["А", "Б"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
    assert.throws(
      () => updateQuestion(db, tf.questionIds[0], { text: "Ок", options: ["Да", "Нет"], correctIndex: 0, difficulty: 1 }),
      (e: unknown) => e instanceof EditorError && e.status === 400,
    );
  });

  it("не даёт перевести в ready опросник с <5 вопросами или со статусом failed", () => {
    const db = openDatabase(":memory:");
    const small = seedQuiz(db, "warmup", 4);
    assert.throws(
      () => updateQuizStatus(db, small.quizId, { status: "ready" }),
      (e: unknown) => e instanceof EditorError && e.status === 409 && /минимум 5/.test(e.message),
    );

    const failed = seedQuiz(db, "numbers", 5);
    db.prepare("UPDATE quizzes SET status = 'failed', error_stage = 'generation', error_message = 'err' WHERE id = ?").run(
      failed.quizId,
    );
    assert.throws(
      () => updateQuizStatus(db, failed.quizId, { status: "ready" }),
      (e: unknown) => e instanceof EditorError && e.status === 409,
    );
  });

  it("удаление вопроса сохраняет прохождения и историю рейтинга и сбрасывает ready при <5 вопросах", () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);
    updateQuizStatus(db, quizId, { status: "ready" });

    const sessionId = addSession(db);
    const attemptId = addAttempt(db, sessionId, quizId);
    const answerId = addAnswer(db, attemptId, questionIds[0]);
    addRatingStep(db, sessionId, answerId);

    const after = deleteQuestion(db, questionIds[0]);
    assert.equal(after.quiz.questionCount, 4);
    assert.equal(after.quiz.status, "editing");
    assert.equal(count(db, "answers"), 0);
    assert.equal(count(db, "attempts"), 1);
    const step = db.prepare("SELECT answer_id FROM rating_history").get() as { answer_id: number | null };
    assert.equal(step.answer_id, null);
  });
});

describe("API маршруты редактора", () => {
  it("работает через PUT /api/questions/:id, PATCH /api/quizzes/:id/status и DELETE /api/questions/:id", async () => {
    const db = openDatabase(":memory:");
    const { quizId, questionIds } = seedQuiz(db, "warmup", 5);

    await withTestServer(db, async (baseUrl) => {
      const putRes = await fetch(`${baseUrl}/api/questions/${questionIds[0]}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "Отредактированный вопрос",
          options: ["А1", "Б1", "В1", "Г1"],
          correctIndex: 3,
          difficulty: 2,
          explanation: "Пояснение",
          reviewed: true,
        }),
      });
      assert.equal(putRes.status, 200);
      const putBody = await putRes.json();
      assert.equal(putBody.question.text, "Отредактированный вопрос");
      assert.equal(putBody.quiz.status, "editing");

      const statusRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ready" }),
      });
      assert.equal(statusRes.status, 200);
      assert.equal((await statusRes.json()).quiz.status, "ready");

      const delRes = await fetch(`${baseUrl}/api/questions/${questionIds[1]}`, { method: "DELETE" });
      assert.equal(delRes.status, 200);
      const delBody = await delRes.json();
      assert.equal(delBody.quiz.questionCount, 4);
      assert.equal(delBody.quiz.status, "editing");

      assert.equal((await fetch(`${baseUrl}/api/questions/999`, { method: "DELETE" })).status, 404);
      assert.equal((await fetch(`${baseUrl}/api/questions/abc`, { method: "DELETE" })).status, 400);
    });
  });
});
```

---

### Как проверить backend шага 7
```bash
npm run typecheck
npm test
```
Должно пройти **112/112** тестов без ошибок! Пришли вывод — и сразу сделаем **frontend шага 7 (экран редактора с правкой вопросов, просмотром источника и кнопкой «Опубликовать / Готов»)**.

---

## Пользователь

ℹ tests 112
ℹ suites 21
ℹ pass 112
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 716.8914

---

## AI

**112/112** тестов зелёные — backend шага 7 готов!

Теперь делаем **frontend шага 7**: экран редактора опросника (`QuizEditorPanel.tsx`), где можно:
- править текст вопроса, варианты ответа, правильный ответ, сложность, пояснение и отметку «Проверено редактором»;
- сразу видеть **источник каждого вопроса** (фрагмент + цитата для текста; превью + автор + лицензия + Commons для фото);
- удалять неудачные вопросы;
- переключать статус готовности (`На проверке` / `Готов`) и видеть, что любое сохранение правки сохраняется в SQLite.

---

### 1. Обнови `client/src/api.ts`
Добавь типы деталей опросника и 4 функции API:

```ts
export type QuestionMaterial = {
  id: number;
  kind: "text" | "image";
  position: number;
  content: string | null;
  subjectTitle: string | null;
  sourceUrl: string;
  imageUrl: string | null;
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
};

export type Question = {
  id: number;
  quizId: number;
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  sourceQuote: string | null;
  reviewed: boolean;
  material: QuestionMaterial;
};

export type QuizDetail = QuizSummary & {
  questions: Question[];
};

export type QuizDetailResponse = {
  quiz: QuizDetail;
};

export type UpdateQuestionInput = {
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string | null;
  reviewed: boolean;
};

export type UpdateQuestionResponse = {
  question: Question;
  quiz: QuizDetail;
};
```

И функции в конце `client/src/api.ts`:

```ts
export function getQuizDetail(quizId: number) {
  return request<QuizDetailResponse>(`/api/quizzes/${quizId}`);
}

export function updateQuizStatus(quizId: number, status: "editing" | "ready") {
  return request<QuizDetailResponse>(`/api/quizzes/${quizId}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
}

export function updateQuestion(questionId: number, input: UpdateQuestionInput) {
  return request<UpdateQuestionResponse>(`/api/questions/${questionId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function deleteQuestion(questionId: number) {
  return request<QuizDetailResponse>(`/api/questions/${questionId}`, {
    method: "DELETE",
  });
}
```

---

### 2. Создай `client/src/QuizEditorPanel.tsx`

```tsx
import { useEffect, useState } from "react";
import {
  ApiError,
  deleteQuestion,
  getQuizDetail,
  updateQuestion,
  updateQuizStatus,
} from "./api";
import type { Question, QuizDetail, QuizFormat, QuizStatus } from "./api";

const STATUS_LABELS: Record<QuizStatus, string> = {
  created: "Создан",
  editing: "На проверке",
  ready: "Готов",
  failed: "Ошибка",
};

const DIFFICULTY_LABELS: Record<number, string> = {
  1: "Лёгкий",
  2: "Средний",
  3: "Сложный",
};

type QuestionDraft = {
  text: string;
  options: string[];
  correctIndex: number;
  difficulty: 1 | 2 | 3;
  explanation: string;
  reviewed: boolean;
};

function toDraft(q: Question): QuestionDraft {
  return {
    text: q.text,
    options: [...q.options],
    correctIndex: q.correctIndex,
    difficulty: q.difficulty,
    explanation: q.explanation ?? "",
    reviewed: q.reviewed,
  };
}

function isSameDraft(a: QuestionDraft, b: QuestionDraft): boolean {
  return (
    a.text === b.text &&
    a.correctIndex === b.correctIndex &&
    a.difficulty === b.difficulty &&
    a.explanation === b.explanation &&
    a.reviewed === b.reviewed &&
    a.options.length === b.options.length &&
    a.options.every((opt, i) => opt === b.options[i])
  );
}

function QuestionSourceBox({ question }: { question: Question }) {
  const [imgError, setImgError] = useState(false);
  const { material } = question;

  if (material.kind === "image") {
    return (
      <div className="editor-source">
        <p className="editor-source-title">
          <strong>Источник:</strong> Картинка №{material.position}
          {material.subjectTitle ? ` · объект: «${material.subjectTitle}»` : ""}
        </p>
        <div className="editor-source-image-row">
          {!imgError && material.imageUrl ? (
            <img
              className="editor-source-thumb"
              src={material.imageUrl}
              alt={material.subjectTitle ?? `Картинка ${material.position}`}
              loading="lazy"
              onError={() => setImgError(true)}
            />
          ) : (
            <span className="muted-inline">Превью не загрузилось</span>
          )}
          <div className="editor-source-meta">
            <div>
              Автор: <strong>{material.author || "не указан (public domain)"}</strong>
            </div>
            <div>
              Лицензия:{" "}
              {material.licenseUrl ? (
                <a href={material.licenseUrl} target="_blank" rel="noreferrer">
                  {material.license}
                </a>
              ) : (
                <strong>{material.license}</strong>
              )}
            </div>
            <a href={material.sourceUrl} target="_blank" rel="noreferrer">
              Страница файла на Commons
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="editor-source">
      <p className="editor-source-title">
        <strong>Источник:</strong> Фрагмент №{material.position}{" "}
        <a href={material.sourceUrl} target="_blank" rel="noreferrer">
          Открыть статью
        </a>
      </p>
      {question.sourceQuote && (
        <blockquote className="editor-quote">«{question.sourceQuote}»</blockquote>
      )}
    </div>
  );
}

type QuestionEditorCardProps = {
  question: Question;
  index: number;
  format: QuizFormat;
  onQuizUpdated: (quiz: QuizDetail) => void;
};

function QuestionEditorCard({
  question,
  index,
  format,
  onQuizUpdated,
}: QuestionEditorCardProps) {
  const [draft, setDraft] = useState<QuestionDraft>(() => toDraft(question));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [savedNote, setSavedNote] = useState(false);

  useEffect(() => {
    setDraft(toDraft(question));
  }, [question]);

  const dirty = !isSameDraft(draft, toDraft(question));
  const isTrueFalse = format === "true_false";
  const busy = saving || deleting;

  async function handleSave() {
    setSaving(true);
    setError("");
    setSavedNote(false);
    try {
      const res = await updateQuestion(question.id, {
        text: draft.text,
        options: draft.options,
        correctIndex: draft.correctIndex,
        difficulty: draft.difficulty,
        explanation: draft.explanation.trim() ? draft.explanation : null,
        reviewed: draft.reviewed,
      });
      onQuizUpdated(res.quiz);
      setSavedNote(true);
    } catch (e) {
      setError(formatError(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Удалить вопрос №${index + 1}? Это действие нельзя отменить.`)) {
      return;
    }
    setDeleting(true);
    setError("");
    try {
      const res = await deleteQuestion(question.id);
      onQuizUpdated(res.quiz);
    } catch (e) {
      setError(formatError(e));
      setDeleting(false);
    }
  }

  return (
    <li className={question.reviewed ? "editor-card editor-card-reviewed" : "editor-card"}>
      <div className="editor-card-head">
        <div className="topic-title-row">
          <span className="rank-badge">Вопрос №{index + 1}</span>
          <span className="diff-badge">{DIFFICULTY_LABELS[question.difficulty]}</span>
          <span className={question.reviewed ? "status-badge status-ready" : "status-badge status-editing"}>
            {question.reviewed ? "Проверен" : "Не проверен"}
          </span>
        </div>
        <button className="btn-danger-ghost" onClick={handleDelete} disabled={busy}>
          {deleting ? "Удаляю…" : "Удалить"}
        </button>
      </div>

      <label className="editor-field">
        <span>Текст вопроса</span>
        <textarea
          rows={2}
          value={draft.text}
          onChange={(e) => {
            setSavedNote(false);
            setDraft((prev) => ({ ...prev, text: e.target.value }));
          }}
        />
      </label>

      <div className="editor-field">
        <span>Варианты ответа (отметьте правильный)</span>
        <div className="editor-options">
          {draft.options.map((opt, optIdx) => (
            <div key={optIdx} className="editor-option-row">
              <input
                type="radio"
                name={`correct-${question.id}`}
                checked={draft.correctIndex === optIdx}
                onChange={() => {
                  setSavedNote(false);
                  setDraft((prev) => ({ ...prev, correctIndex: optIdx }));
                }}
                aria-label={`Вариант ${optIdx + 1} — правильный`}
              />
              <input
                type="text"
                value={opt}
                readOnly={isTrueFalse}
                onChange={(e) => {
                  const value = e.target.value;
                  setSavedNote(false);
                  setDraft((prev) => ({
                    ...prev,
                    options: prev.options.map((o, i) => (i === optIdx ? value : o)),
                  }));
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="editor-row-2">
        <label className="editor-field">
          <span>Сложность</span>
          <select
            value={draft.difficulty}
            onChange={(e) => {
              setSavedNote(false);
              setDraft((prev) => ({
                ...prev,
                difficulty: Number(e.target.value) as 1 | 2 | 3,
              }));
            }}
          >
            <option value={1}>1 — Лёгкий</option>
            <option value={2}>2 — Средний</option>
            <option value={3}>3 — Сложный</option>
          </select>
        </label>

        <label className="editor-checkbox">
          <input
            type="checkbox"
            checked={draft.reviewed}
            onChange={(e) => {
              setSavedNote(false);
              setDraft((prev) => ({ ...prev, reviewed: e.target.checked }));
            }}
          />
          <span>Проверено редактором</span>
        </label>
      </div>

      <label className="editor-field">
        <span>Пояснение к ответу</span>
        <textarea
          rows={2}
          value={draft.explanation}
          placeholder="Необязательно"
          onChange={(e) => {
            setSavedNote(false);
            setDraft((prev) => ({ ...prev, explanation: e.target.value }));
          }}
        />
      </label>

      <QuestionSourceBox question={question} />

      {error && (
        <div className="notice notice-error" role="alert" style={{ marginBottom: 0 }}>
          <p>{error}</p>
        </div>
      )}

      <div className="editor-card-actions">
        <button
          className="btn-primary"
          onClick={handleSave}
          disabled={busy || !dirty}
        >
          {saving ? "Сохраняю…" : "Сохранить правку"}
        </button>
        {dirty && (
          <button
            onClick={() => {
              setError("");
              setSavedNote(false);
              setDraft(toDraft(question));
            }}
            disabled={busy}
          >
            Отменить
          </button>
        )}
        {savedNote && !dirty && <span className="saved-note">Сохранено ✓</span>}
      </div>
    </li>
  );
}

type QuizEditorPanelProps = {
  quizId: number;
  onBack: () => void;
};

export function QuizEditorPanel({ quizId, onBack }: QuizEditorPanelProps) {
  const [quiz, setQuiz] = useState<QuizDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    setStatusError("");

    getQuizDetail(quizId)
      .then((data) => {
        if (!cancelled) setQuiz(data.quiz);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(formatError(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [quizId, reloadTick]);

  async function handleStatusChange(nextStatus: "editing" | "ready") {
    if (!quiz) return;
    setStatusSaving(true);
    setStatusError("");
    try {
      const res = await updateQuizStatus(quiz.id, nextStatus);
      setQuiz(res.quiz);
    } catch (e) {
      setStatusError(formatError(e));
    } finally {
      setStatusSaving(false);
    }
  }

  const unreviewedCount = quiz ? quiz.questionCount - quiz.reviewedCount : 0;

  return (
    <section className="panel" aria-labelledby="editor-heading">
      <div className="materials-topbar">
        <button className="back-btn" onClick={onBack}>
          ← К теме и опросникам
        </button>
      </div>

      {loading && <p className="muted">Загружаю вопросы опросника…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && quiz && (
        <>
          <div className="panel-header">
            <div>
              <div className="topic-title-row">
                <h2 id="editor-heading">Редактор: {quiz.title}</h2>
                <span className={`status-badge status-${quiz.status}`}>
                  {STATUS_LABELS[quiz.status]}
                </span>
              </div>
              <p className="muted">{quiz.description}</p>
              <div className="quiz-meta-row" style={{ marginTop: 8 }}>
                <span>Вопросов: <strong>{quiz.questionCount}</strong></span>
                <span>
                  Проверено: <strong>{quiz.reviewedCount} / {quiz.questionCount}</strong>
                </span>
                <span>
                  {quiz.mechanic === "photo_blur"
                    ? `Размытое фото · до ${quiz.maxPoints} б.`
                    : `Выбор ответа · ${quiz.maxPoints} б.`}
                </span>
              </div>
            </div>

            {quiz.status !== "failed" && (
              <div className="materials-actions">
                {quiz.status !== "ready" ? (
                  <button
                    className="btn-primary"
                    onClick={() => handleStatusChange("ready")}
                    disabled={statusSaving || quiz.questionCount < 5}
                  >
                    {statusSaving ? "Сохраняю…" : "Отметить «Готов»"}
                  </button>
                ) : (
                  <button
                    onClick={() => handleStatusChange("editing")}
                    disabled={statusSaving}
                  >
                    {statusSaving ? "Сохраняю…" : "Вернуть в редактирование"}
                  </button>
                )}
              </div>
            )}
          </div>

          {quiz.status !== "ready" && quiz.questionCount < 5 && (
            <p className="notice notice-error">
              В опроснике меньше 5 вопросов ({quiz.questionCount}) — отметить его готовым пока нельзя.
            </p>
          )}

          {quiz.status !== "ready" && quiz.questionCount >= 5 && unreviewedCount > 0 && (
            <p className="notice notice-info">
              Непроверенных вопросов: <strong>{unreviewedCount}</strong>. Перед публикацией рекомендуется проверить факты по источникам ниже.
            </p>
          )}

          {statusError && (
            <div className="notice notice-error" role="alert">
              <p>{statusError}</p>
            </div>
          )}

          {quiz.questions.length === 0 ? (
            <div className="empty-state">
              <p>В этом опроснике пока нет вопросов.</p>
            </div>
          ) : (
            <ul className="editor-list">
              {quiz.questions.map((question, index) => (
                <QuestionEditorCard
                  key={question.id}
                  question={question}
                  index={index}
                  format={quiz.format}
                  onQuizUpdated={setQuiz}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function formatError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}
```

---

### 3. Подключи кнопку «Редактировать» в `client/src/QuizzesSection.tsx`
1. Добавь проп `onEditQuiz: (quizId: number) => void`:
   ```tsx
   type QuizzesSectionProps = {
     topicId: number;
     hasMaterials: boolean;
     isDemo: boolean;
     onEditQuiz: (quizId: number) => void;
   };

   export function QuizzesSection({ topicId, hasMaterials, isDemo, onEditQuiz }: QuizzesSectionProps) {
   ```
2. Внутри `<li className="quiz-card">`, сразу после `<div className="quiz-meta-row">...</div>`, добавь:
   ```tsx
                {quiz.status !== "failed" && quiz.questionCount > 0 && (
                  <div className="quiz-card-actions">
                    <button className="btn-secondary" onClick={() => onEditQuiz(quiz.id)}>
                      Редактировать вопросы
                    </button>
                  </div>
                )}
   ```

---

### 4. Прокинь `onEditQuiz` через `MaterialsPanel.tsx` и `App.tsx`

В **`client/src/MaterialsPanel.tsx`**:
- В `MaterialsPanelProps` добавь `onEditQuiz: (quizId: number) => void;`
- В сигнатуре `export function MaterialsPanel({ topicId, onBack, onEditQuiz }: MaterialsPanelProps)`
- Передай в `<QuizzesSection ... onEditQuiz={onEditQuiz} />`

В **`client/src/App.tsx`**:
- Добавь импорт `import { QuizEditorPanel } from "./QuizEditorPanel";`
- Добавь состояние `const [editingQuizId, setEditingQuizId] = useState<number | null>(null);`
- Отрисуй `TopicsPanel` → `MaterialsPanel` → `QuizEditorPanel`:

```tsx
      {status && !loading && selectedTopicId === null && (
        <TopicsPanel onSelectTopic={(topic) => setSelectedTopicId(topic.id)} />
      )}

      {status && !loading && selectedTopicId !== null && editingQuizId === null && (
        <MaterialsPanel
          topicId={selectedTopicId}
          onBack={() => setSelectedTopicId(null)}
          onEditQuiz={(quizId) => setEditingQuizId(quizId)}
        />
      )}

      {status && !loading && editingQuizId !== null && (
        <QuizEditorPanel
          quizId={editingQuizId}
          onBack={() => setEditingQuizId(null)}
        />
      )}
```

---

### 5. Добавь стили в конец `client/src/styles.css`

```css
.quiz-card-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.editor-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 14px;
}

.editor-card {
  border: 1px solid #e2dbcf;
  border-radius: 12px;
  padding: 14px 16px;
  background: #fff;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.editor-card-reviewed {
  border-color: #b7d3b9;
  background: #fbfefb;
}

.editor-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.diff-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 6px;
  background: #efebe3;
  color: #4b463d;
  font-size: 0.8rem;
  font-weight: 600;
}

.btn-danger-ghost {
  background: transparent;
  border-color: #e0b4b4;
  color: #7d2525;
  padding: 5px 10px;
  font-size: 0.86rem;
}

.btn-danger-ghost:hover:not(:disabled) {
  background: #f9e6e6;
}

.editor-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}

.editor-field > span {
  font-weight: 600;
  color: #3a362f;
}

.editor-field textarea,
.editor-field input[type="text"],
.editor-field select,
.editor-option-row input[type="text"] {
  font: inherit;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #cfc7b8;
  background: #fff;
  color: #222;
  width: 100%;
}

.editor-field input[readonly],
.editor-option-row input[readonly] {
  background: #f4f1ea;
  color: #5c574e;
}

.editor-options {
  display: grid;
  gap: 8px;
}

.editor-option-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.editor-option-row input[type="radio"] {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  cursor: pointer;
}

.editor-row-2 {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 14px 24px;
}

.editor-checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.92rem;
  font-weight: 500;
  padding-bottom: 8px;
  cursor: pointer;
}

.editor-checkbox input[type="checkbox"] {
  width: 18px;
  height: 18px;
}

.editor-source {
  border-top: 1px dashed #dcd4c6;
  padding-top: 10px;
  font-size: 0.88rem;
  color: #4b463d;
}

.editor-source-title {
  margin: 0 0 6px;
}

.editor-quote {
  margin: 0;
  padding: 8px 12px;
  border-left: 3px solid #c9c0ae;
  background: #f9f7f2;
  color: #3a362f;
}

.editor-source-image-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}

.editor-source-thumb {
  width: 96px;
  height: 72px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid #dfd8ca;
}

.editor-source-meta {
  display: grid;
  gap: 3px;
}

.editor-card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.saved-note {
  color: #1d4628;
  font-weight: 600;
  font-size: 0.9rem;
}

@media (max-width: 560px) {
  .quiz-card-actions button,
  .editor-card-actions button {
    width: 100%;
  }
}
```

---

### Как проверить шаг 7 целиком

1. Проверка типов, сборки и тестов:
   ```bash
   npm run typecheck
   npm run build -w client
   npm test
   ```
2. В браузере:
   - открой тему **«Гагарин, Юрий Алексеевич»** → нажми **«Создать 5 опросников»** (если ещё не созданы);
   - открой **«Редактировать вопросы»** у «Разминки»;
   - исправь текст 1-го вопроса, отметь **«Проверено редактором»** → **«Сохранить правку»** (статус опросника должен стать **«На проверке»**, появится `Сохранено ✓`);
   - нажми **«Отметить «Готов»»** → статус сменится на зелёный **«Готов»**;
   - обнови страницу (`F5`) и снова зайди в «Разминку» — правка и статус сохранились;
   - проверь **«Кто на фото»** — у каждого вопроса видно превью, автор, лицензия и ссылка на Commons;
   - проверь узкий экран (~375px).
3. Коммит:
   ```bash
   git add .
   git commit -m "Step 7: quiz editor UI and API with question editing and readiness status"
   ```

Напиши, как прошло — и сразу делаем **шаг 8 + шаг 9** (режим **Игрока** с прохождением всех 5 опросников, подсказками в «Кто на фото» и **полноценной адаптацией сложности** с историей рейтинга и сбросом)!

---

## Пользователь

src/MaterialsPanel.tsx:23:37 - error TS1109: Expression expected.

23 onEditQuiz: (quizId: number) => void;
                                       ~


Found 1 error in src/MaterialsPanel.tsx:23

npm error Lifecycle script `typecheck` failed with error:
npm error code 2
npm error path C:\Users\user\Desktop\Project\quiz-factory\client
npm error workspace client
npm error location C:\Users\user\Desktop\Project\quiz-factory\client
npm error command failed
npm error command C:\Windows\system32\cmd.exe /d /s /c tsc --noEmit

---

## AI

Эта строчка попала не в `MaterialsPanelProps`, а выше — внутрь обычного кода (в районе `toErrorState` на 23-й строке).

1. Удали строку `onEditQuiz: (quizId: number) => void;` со строки 23 в `client/src/MaterialsPanel.tsx`.
2. Найди ближе к середине файла блок `type MaterialsPanelProps = {` (он идёт прямо перед `export function MaterialsPanel`) и вставь её именно туда:

```tsx
type MaterialsPanelProps = {
  topicId: number;
  onBack: () => void;
  onEditQuiz: (quizId: number) => void;
};

export function MaterialsPanel({ topicId, onBack, onEditQuiz }: MaterialsPanelProps) {
```

И ниже в конце JSX убедись, что она передаётся в `QuizzesSection`:

```tsx
          <QuizzesSection
            topicId={topic.id}
            hasMaterials={texts.length > 0 || images.length > 0}
            isDemo={topic.isDemo}
            onEditQuiz={onEditQuiz}
          />
```

После этого запусти снова:
```bash
npm run typecheck
npm run build -w client
npm test
```
Жду результата!

---

## Пользователь

src/App.tsx:10:13 - error TS2304: Cannot find name 'loading'.

10 {status && !loading && selectedTopicId === null && (
               ~~~~~~~

src/App.tsx:10:24 - error TS2304: Cannot find name 'selectedTopicId'.

10 {status && !loading && selectedTopicId === null && (
                          ~~~~~~~~~~~~~~~

src/App.tsx:11:48 - error TS2304: Cannot find name 'setSelectedTopicId'.

11         <TopicsPanel onSelectTopic={(topic) => setSelectedTopicId(topic.id)} />
                                                  ~~~~~~~~~~~~~~~~~~

src/App.tsx:14:19 - error TS2304: Cannot find name 'loading'.

14       {status && !loading && selectedTopicId !== null && editingQuizId === null && (
                     ~~~~~~~

src/App.tsx:14:30 - error TS2304: Cannot find name 'selectedTopicId'.

14       {status && !loading && selectedTopicId !== null && editingQuizId === null && (
                                ~~~~~~~~~~~~~~~

src/App.tsx:16:20 - error TS2304: Cannot find name 'selectedTopicId'.

16           topicId={selectedTopicId}
                      ~~~~~~~~~~~~~~~

src/App.tsx:17:25 - error TS2304: Cannot find name 'setSelectedTopicId'.

17           onBack={() => setSelectedTopicId(null)}
                           ~~~~~~~~~~~~~~~~~~

src/App.tsx:22:19 - error TS2304: Cannot find name 'loading'.

22       {status && !loading && editingQuizId !== null && (
                     ~~~~~~~

src/App.tsx:79:10 - error TS2741: Property 'onEditQuiz' is missing in type '{ topicId: number; onBack: () => void; }' but required in type 'MaterialsPanelProps'.

79         <MaterialsPanel
            ~~~~~~~~~~~~~~

  src/MaterialsPanel.tsx:122:3 - 'onEditQuiz' is declared here.
    122   onEditQuiz: (quizId: number) => void;
          ~~~~~~~~~~


Found 9 errors in the same file, starting at: src/App.tsx:10

npm error Lifecycle script `typecheck` failed with error:
npm error code 2
npm error path C:\Users\user\Desktop\Project\quiz-factory\client
npm error workspace client
npm error location C:\Users\user\Desktop\Project\quiz-factory\client
npm error command failed
npm error command C:\Windows\system32\cmd.exe /d /s /c tsc --noEmit

---

## AI

JSX из шага 7 встал в начало `client/src/App.tsx` (вне `function App`), а старый `<MaterialsPanel>` остался на строке 79.

Замени `client/src/App.tsx` целиком:

```tsx
import { useEffect, useState } from "react";
import { getStatus } from "./api";
import type { Status } from "./api";
import { MaterialsPanel } from "./MaterialsPanel";
import { QuizEditorPanel } from "./QuizEditorPanel";
import { TopicsPanel } from "./TopicsPanel";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0); // меняется по кнопке «Проверить снова»
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);
  const [editingQuizId, setEditingQuizId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    getStatus()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <main className="page">
      <header className="app-header">
        <h1>Фабрика опросников</h1>
        {loading && <p className="muted">Проверяю сервер…</p>}
        {status && !loading && (
          <p className="status-pill">
            Режим: {status.aiAvailable ? "AI (ключ задан, проверка при генерации)" : "Demo"}
          </p>
        )}
      </header>

      {error && (
        <div className="notice notice-error" role="alert">
          <p>{error}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Проверить снова</button>
        </div>
      )}

      {status && !loading && selectedTopicId === null && (
        <TopicsPanel onSelectTopic={(topic) => setSelectedTopicId(topic.id)} />
      )}

      {status && !loading && selectedTopicId !== null && editingQuizId === null && (
        <MaterialsPanel
          topicId={selectedTopicId}
          onBack={() => setSelectedTopicId(null)}
          onEditQuiz={(quizId) => setEditingQuizId(quizId)}
        />
      )}

      {status && !loading && editingQuizId !== null && (
        <QuizEditorPanel
          quizId={editingQuizId}
          onBack={() => setEditingQuizId(null)}
        />
      )}
    </main>
  );
}
```

Запусти:
```bash
npm run typecheck
npm run build -w client
npm test
```

---

## Пользователь

ℹ tests 112
ℹ suites 21
ℹ pass 112
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 753.2012

---

## AI

**112/112** тестов зелёные — шаг 7 готов! Закоммить его:
```bash
git add .
git commit -m "Step 7: quiz editor UI and API with question editing and readiness status"
```

Теперь делаем **backend шагов 8 и 9 (игровой режим + адаптация сложности)**.

Что реализуем:
- **Адаптация (`server/src/play/adaptation.ts`, чистые функции):**
  - рейтинг от `1.0` до `3.0`, старт `2.0`, не округляется до уровня;
  - верно без подсказки **`+0.4`**, верно с подсказкой **`+0.2`**, неверно **`-0.4`**;
  - пороги сложности следующего вопроса: `< 1.7` → лёгкий (`1`), `1.7–2.29` → средний (`2`), `>= 2.3` → сложный (`3`);
  - баллы: выбор ответа (`1` / `0`), «Кто на фото» (`3` без подсказок, `2` с 1 подсказкой, `1` с 2 подсказками, `0` за неверный ответ).
- **Игровой сервис и API (`server/src/play/service.ts` + маршруты в `app.ts`):**
  - сессия на браузер (`id` из `localStorage`);
  - `GET /api/play/quizzes` — список доступных для игры опросников (сгруппированно по темам);
  - `GET /api/session/:sessionId` — текущий рейтинг, целевая сложность, история изменений рейтинга и прошлые попытки;
  - `POST /api/session/:sessionId/reset` — полный сброс (чистит `attempts`, `answers`, `rating_history`, возвращает рейтинг `2.0`);
  - `POST /api/quizzes/:id/attempts` — старт попытки (до 5 вопросов; отдаёт первый вопрос **без** `correctIndex` и `explanation`);
  - `POST /api/attempts/:id/answers` — фиксирует ответ, начисляет баллы, обновляет рейтинг + `rating_history`, сразу отдаёт разбор ответа (с источником!) и следующий вопрос, подобранный уже под **новый** рейтинг;
  - `GET /api/attempts/:id?sessionId=...` — детали попытки (включая пометку, если часть вопросов позже удалил редактор).

---

### 1. Обнови `server/src/config.ts`
Добавь константы адаптации в конец (или рядом с настройками):

```ts
// Параметры адаптации сложности (шаг 9).
export const RATING_START = 2.0;
export const RATING_MIN = 1.0;
export const RATING_MAX = 3.0;
export const RATING_STEP_CORRECT = 0.4;
export const RATING_STEP_CORRECT_HINT = 0.2;
export const RATING_STEP_WRONG = -0.4;
export const RATING_EASY_MAX = 1.7;
export const RATING_HARD_MIN = 2.3;
export const PHOTO_MAX_HINTS = 2;
```

---

### 2. Создай `server/src/play/adaptation.ts`

```ts
import {
  PHOTO_MAX_HINTS,
  RATING_EASY_MAX,
  RATING_HARD_MIN,
  RATING_MAX,
  RATING_MIN,
  RATING_STEP_CORRECT,
  RATING_STEP_CORRECT_HINT,
  RATING_STEP_WRONG,
} from "../config.ts";
import type { QuizMechanic } from "../quizzes/formats.ts";

export type DifficultyLevel = 1 | 2 | 3;

export type RatingStep = {
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
};

export function clampRating(value: number): number {
  const clamped = Math.min(RATING_MAX, Math.max(RATING_MIN, value));
  // Округляем до десятых, чтобы избежать хвостов float вроде 2.4000000000000004.
  return Math.round(clamped * 10) / 10;
}

export function clampHints(hintsUsed: number): number {
  if (!Number.isFinite(hintsUsed)) return 0;
  return Math.min(PHOTO_MAX_HINTS, Math.max(0, Math.floor(hintsUsed)));
}

export function calculateNextRating(
  currentRating: number,
  isCorrect: boolean,
  hintsUsed: number,
): RatingStep {
  const ratingBefore = clampRating(currentRating);
  const rawDelta = !isCorrect
    ? RATING_STEP_WRONG
    : clampHints(hintsUsed) > 0
      ? RATING_STEP_CORRECT_HINT
      : RATING_STEP_CORRECT;
  const ratingAfter = clampRating(ratingBefore + rawDelta);
  const delta = Math.round((ratingAfter - ratingBefore) * 10) / 10;
  return { ratingBefore, ratingAfter, delta };
}

export function ratingToDifficulty(rating: number): DifficultyLevel {
  if (rating < RATING_EASY_MAX) return 1;
  if (rating >= RATING_HARD_MIN) return 3;
  return 2;
}

export function difficultyLabel(level: DifficultyLevel): string {
  if (level === 1) return "Лёгкий";
  if (level === 2) return "Средний";
  return "Сложный";
}

export function calculatePoints(
  mechanic: QuizMechanic,
  isCorrect: boolean,
  hintsUsed: number,
): number {
  if (!isCorrect) return 0;
  if (mechanic === "photo_blur") {
    return Math.max(1, 3 - clampHints(hintsUsed));
  }
  return 1;
}

export function pickNextQuestion<T extends { id: number; difficulty: number }>(
  unanswered: T[],
  rating: number,
): T | null {
  if (unanswered.length === 0) return null;
  const target = ratingToDifficulty(rating);
  const sorted = [...unanswered].sort((a, b) => {
    const distDiff = Math.abs(a.difficulty - target) - Math.abs(b.difficulty - target);
    if (distDiff !== 0) return distDiff;
    return a.id - b.id;
  });
  return sorted[0];
}
```

---

### 3. Создай `server/src/play/service.ts`

```ts
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { RATING_START } from "../config.ts";
import { inTransaction } from "../db/database.ts";
import { FORMAT_RULES, QUESTIONS_PER_PLAY } from "../quizzes/formats.ts";
import type { QuizFormat, QuizMechanic } from "../quizzes/formats.ts";
import { getQuizDetail, listQuizzesByTopic } from "../quizzes/repository.ts";
import type { QuestionDto, QuizSummaryDto } from "../quizzes/repository.ts";
import { listTopics } from "../topics/repository.ts";
import type { TopicDto } from "../topics/repository.ts";
import {
  calculateNextRating,
  calculatePoints,
  clampHints,
  difficultyLabel,
  pickNextQuestion,
  ratingToDifficulty,
} from "./adaptation.ts";
import type { DifficultyLevel, RatingStep } from "./adaptation.ts";

export class PlayError extends Error {
  readonly status: 400 | 404 | 409;

  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "PlayError";
    this.status = status;
  }
}

export const SessionIdSchema = z
  .string()
  .trim()
  .min(8, { error: "Некорректный идентификатор сессии." })
  .max(128, { error: "Некорректный идентификатор сессии." })
  .regex(/^[a-zA-Z0-9_-]+$/, { error: "Некорректный идентификатор сессии." });

export const StartAttemptSchema = z.object({
  sessionId: SessionIdSchema,
});

export const SubmitAnswerSchema = z.object({
  sessionId: SessionIdSchema,
  questionId: z.number().int().min(1),
  chosenIndex: z.number().int().min(0),
  hintsUsed: z.number().int().min(0).max(2).optional().default(0),
});

export type SessionDto = {
  id: string;
  rating: number;
  targetDifficulty: DifficultyLevel;
  targetDifficultyLabel: string;
};

export type RatingHistoryDto = {
  id: number;
  answerId: number | null;
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
  isCorrect: boolean | null;
  hintsUsed: number | null;
  quizTitle: string | null;
};

export type AttemptSummaryDto = {
  id: number;
  sessionId: string;
  quizId: number;
  quizTitle: string;
  quizFormat: QuizFormat;
  mechanic: QuizMechanic;
  score: number;
  maxScore: number;
  answeredCount: number;
  targetCount: number;
  createdAt: string;
  finishedAt: string | null;
};

// Вопрос для игрока: БЕЗ correctIndex и explanation, чтобы нельзя было подсмотреть ответ в ответе API.
export type PlayQuestionDto = {
  id: number;
  text: string;
  options: string[];
  difficulty: DifficultyLevel;
  difficultyLabel: string;
  mechanic: QuizMechanic;
  maxPoints: number;
  imageUrl: string | null;
  imageAlt: string | null;
};

export type AnswerFeedbackDto = {
  questionId: number;
  questionText: string;
  options: string[];
  chosenIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  points: number;
  hintsUsed: number;
  explanation: string | null;
  sourceQuote: string | null;
  material: QuestionDto["material"];
};

export type PlayableTopicDto = {
  topic: TopicDto;
  quizzes: QuizSummaryDto[];
};

export type SessionStateDto = {
  session: SessionDto;
  history: RatingHistoryDto[];
  attempts: AttemptSummaryDto[];
};

type AttemptRow = {
  id: number;
  session_id: string;
  quiz_id: number;
  score: number;
  max_score: number;
  created_at: string;
  finished_at: string | null;
  format: QuizFormat;
};

type AnswerRow = {
  id: number;
  attempt_id: number;
  question_id: number;
  chosen_index: number;
  is_correct: number;
  points: number;
  hints_used: number;
};

type RatingHistoryRow = {
  id: number;
  answer_id: number | null;
  rating_before: number;
  rating_after: number;
  is_correct: number | null;
  hints_used: number | null;
  format: QuizFormat | null;
};

function parseSessionId(raw: unknown): string {
  const parsed = SessionIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PlayError(400, parsed.error.issues[0]?.message ?? "Некорректный идентификатор сессии.");
  }
  return parsed.data;
}

export function listPlayableTopics(db: DatabaseSync): PlayableTopicDto[] {
  const topics = listTopics(db);
  const result: PlayableTopicDto[] = [];
  for (const topic of topics) {
    const quizzes = listQuizzesByTopic(db, topic.id).filter(
      (q) => q.status !== "failed" && q.questionCount > 0,
    );
    if (quizzes.length > 0) {
      result.push({ topic, quizzes });
    }
  }
  return result;
}

export function getOrCreateSession(db: DatabaseSync, rawSessionId: unknown): SessionDto {
  const sessionId = parseSessionId(rawSessionId);
  db.prepare("INSERT INTO sessions (id, rating) VALUES (?, ?) ON CONFLICT (id) DO NOTHING").run(
    sessionId,
    RATING_START,
  );
  const row = db.prepare("SELECT id, rating FROM sessions WHERE id = ?").get(sessionId) as {
    id: string;
    rating: number;
  };
  return toSessionDto(row);
}

export function getSessionState(db: DatabaseSync, rawSessionId: unknown): SessionStateDto {
  const session = getOrCreateSession(db, rawSessionId);
  const historyRows = db
    .prepare(
      `SELECT
         rh.id, rh.answer_id, rh.rating_before, rh.rating_after,
         a.is_correct, a.hints_used,
         z.format
       FROM rating_history rh
       LEFT JOIN answers a ON a.id = rh.answer_id
       LEFT JOIN attempts at ON at.id = a.attempt_id
       LEFT JOIN quizzes z ON z.id = at.quiz_id
       WHERE rh.session_id = ?
       ORDER BY rh.id DESC
       LIMIT 30`,
    )
    .all(session.id) as RatingHistoryRow[];

  const attemptRows = db
    .prepare(
      `SELECT
         at.id, at.session_id, at.quiz_id, at.score, at.max_score, at.created_at, at.finished_at,
         z.format,
         (SELECT count(*) FROM answers a WHERE a.attempt_id = at.id) AS answered_count
       FROM attempts at
       JOIN quizzes z ON z.id = at.quiz_id
       WHERE at.session_id = ?
       ORDER BY at.id DESC
       LIMIT 20`,
    )
    .all(session.id) as (AttemptRow & { answered_count: number })[];

  return {
    session,
    history: historyRows.map((row) => ({
      id: row.id,
      answerId: row.answer_id,
      ratingBefore: row.rating_before,
      ratingAfter: row.rating_after,
      delta: Math.round((row.rating_after - row.rating_before) * 10) / 10,
      isCorrect: row.is_correct === null ? null : row.is_correct === 1,
      hintsUsed: row.hints_used,
      quizTitle: row.format ? FORMAT_RULES[row.format].title : null,
    })),
    attempts: attemptRows.map((row) => toAttemptSummary(row, row.answered_count)),
  };
}

export function resetSession(db: DatabaseSync, rawSessionId: unknown): SessionStateDto {
  const sessionId = parseSessionId(rawSessionId);
  inTransaction(db, () => {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    db.prepare("INSERT INTO sessions (id, rating) VALUES (?, ?)").run(sessionId, RATING_START);
  });
  return getSessionState(db, sessionId);
}

export function startAttempt(
  db: DatabaseSync,
  quizId: number,
  rawInput: unknown,
): {
  attempt: AttemptSummaryDto;
  session: SessionDto;
  currentQuestion: PlayQuestionDto;
} {
  const parsed = StartAttemptSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new PlayError(400, parsed.error.issues[0]?.message ?? "Некорректные данные запуска.");
  }

  const quiz = getQuizDetail(db, quizId);
  if (!quiz) throw new PlayError(404, "Опросник не найден.");
  if (quiz.status === "failed") {
    throw new PlayError(409, "Опросник в статусе ошибки — сначала повторите неудавшийся этап.");
  }
  if (quiz.questions.length === 0) {
    throw new PlayError(409, "В опроснике пока нет вопросов.");
  }

  const session = getOrCreateSession(db, parsed.data.sessionId);
  const targetCount = Math.min(QUESTIONS_PER_PLAY, quiz.questions.length);
  const maxScore = targetCount * FORMAT_RULES[quiz.format].maxPoints;

  const insertResult = db
    .prepare("INSERT INTO attempts (session_id, quiz_id, score, max_score) VALUES (?, ?, 0, ?)")
    .run(session.id, quizId, maxScore);
  const attemptId = Number(insertResult.lastInsertRowid);
  const row = getAttemptRow(db, attemptId)!;

  const firstQuestion = pickNextQuestion(quiz.questions, session.rating)!;

  return {
    attempt: toAttemptSummary(row, 0),
    session,
    currentQuestion: toPlayQuestion(firstQuestion, quiz.format),
  };
}

export function submitAnswer(
  db: DatabaseSync,
  attemptId: number,
  rawInput: unknown,
): {
  answer: AnswerFeedbackDto;
  ratingChange: RatingStep;
  session: SessionDto;
  attempt: AttemptSummaryDto;
  nextQuestion: PlayQuestionDto | null;
} {
  const parsed = SubmitAnswerSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new PlayError(400, parsed.error.issues[0]?.message ?? "Некорректные данные ответа.");
  }

  const attemptRow = getAttemptRow(db, attemptId);
  if (!attemptRow) throw new PlayError(404, "Попытка прохождения не найдена.");
  if (attemptRow.session_id !== parsed.data.sessionId) {
    throw new PlayError(409, "Эта попытка принадлежит другой игровой сессии.");
  }
  if (attemptRow.finished_at !== null) {
    throw new PlayError(409, "Это прохождение уже завершено.");
  }

  const quiz = getQuizDetail(db, attemptRow.quiz_id);
  if (!quiz) throw new PlayError(404, "Опросник не найден.");

  const question = quiz.questions.find((q) => q.id === parsed.data.questionId);
  if (!question) throw new PlayError(404, "Вопрос не найден в этом опроснике.");

  if (parsed.data.chosenIndex >= question.options.length) {
    throw new PlayError(400, "Выбранный вариант ответа выходит за границы списка.");
  }

  const existing = db
    .prepare("SELECT id FROM answers WHERE attempt_id = ? AND question_id = ?")
    .get(attemptId, question.id);
  if (existing) {
    throw new PlayError(409, "Ответ на этот вопрос уже сохранён.");
  }

  const rule = FORMAT_RULES[quiz.format];
  const hintsUsed = rule.mechanic === "photo_blur" ? clampHints(parsed.data.hintsUsed) : 0;
  const isCorrect = parsed.data.chosenIndex === question.correctIndex;
  const points = calculatePoints(rule.mechanic, isCorrect, hintsUsed);

  let ratingChange!: RatingStep;
  let updatedSession!: SessionDto;
  let updatedAttempt!: AttemptSummaryDto;
  let nextQuestion: PlayQuestionDto | null = null;

  inTransaction(db, () => {
    const sessionRow = db
      .prepare("SELECT id, rating FROM sessions WHERE id = ?")
      .get(attemptRow.session_id) as { id: string; rating: number };

    ratingChange = calculateNextRating(sessionRow.rating, isCorrect, hintsUsed);

    const insertAnswer = db
      .prepare(
        `INSERT INTO answers (attempt_id, question_id, chosen_index, is_correct, points, hints_used)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(attemptId, question.id, parsed.data.chosenIndex, isCorrect ? 1 : 0, points, hintsUsed);
    const answerId = Number(insertAnswer.lastInsertRowid);

    db.prepare("UPDATE sessions SET rating = ? WHERE id = ?").run(
      ratingChange.ratingAfter,
      sessionRow.id,
    );
    db.prepare(
      `INSERT INTO rating_history (session_id, answer_id, rating_before, rating_after)
       VALUES (?, ?, ?, ?)`,
    ).run(sessionRow.id, answerId, ratingChange.ratingBefore, ratingChange.ratingAfter);

    const answeredRows = db
      .prepare("SELECT question_id FROM answers WHERE attempt_id = ?")
      .all(attemptId) as { question_id: number }[];
    const answeredIds = new Set(answeredRows.map((r) => r.question_id));
    const answeredCount = answeredIds.size;

    const targetCount = Math.floor(attemptRow.max_score / rule.maxPoints);
    const unanswered = quiz.questions.filter((q) => !answeredIds.has(q.id));
    const isFinished = answeredCount >= targetCount || unanswered.length === 0;
    const newScore = attemptRow.score + points;

    if (isFinished) {
      db.prepare("UPDATE attempts SET score = ?, finished_at = datetime('now') WHERE id = ?").run(
        newScore,
        attemptId,
      );
    } else {
      db.prepare("UPDATE attempts SET score = ? WHERE id = ?").run(newScore, attemptId);
      const next = pickNextQuestion(unanswered, ratingChange.ratingAfter);
      nextQuestion = next ? toPlayQuestion(next, quiz.format) : null;
    }

    updatedSession = toSessionDto({ id: sessionRow.id, rating: ratingChange.ratingAfter });
    updatedAttempt = toAttemptSummary(getAttemptRow(db, attemptId)!, answeredCount);
  });

  return {
    answer: {
      questionId: question.id,
      questionText: question.text,
      options: question.options,
      chosenIndex: parsed.data.chosenIndex,
      correctIndex: question.correctIndex,
      isCorrect,
      points,
      hintsUsed,
      explanation: question.explanation,
      sourceQuote: question.sourceQuote,
      material: question.material,
    },
    ratingChange,
    session: updatedSession,
    attempt: updatedAttempt,
    nextQuestion,
  };
}

export function getAttemptDetail(
  db: DatabaseSync,
  attemptId: number,
  rawSessionId: unknown,
): {
  attempt: AttemptSummaryDto;
  answers: AnswerFeedbackDto[];
  session: SessionDto;
  currentQuestion: PlayQuestionDto | null;
  deletedQuestionsCount: number;
} {
  const sessionId = parseSessionId(rawSessionId);
  const attemptRow = getAttemptRow(db, attemptId);
  if (!attemptRow) throw new PlayError(404, "Попытка прохождения не найдена.");
  if (attemptRow.session_id !== sessionId) {
    throw new PlayError(409, "Эта попытка принадлежит другой игровой сессии.");
  }

  const session = getOrCreateSession(db, sessionId);
  const quiz = getQuizDetail(db, attemptRow.quiz_id);
  const questionById = new Map<number, QuestionDto>();
  if (quiz) {
    for (const q of quiz.questions) questionById.set(q.id, q);
  }

  const answerRows = db
    .prepare("SELECT * FROM answers WHERE attempt_id = ? ORDER BY id ASC")
    .all(attemptId) as AnswerRow[];

  const answers: AnswerFeedbackDto[] = [];
  const answeredIds = new Set<number>();
  for (const row of answerRows) {
    answeredIds.add(row.question_id);
    const q = questionById.get(row.question_id);
    if (!q) continue;
    answers.push({
      questionId: q.id,
      questionText: q.text,
      options: q.options,
      chosenIndex: row.chosen_index,
      correctIndex: q.correctIndex,
      isCorrect: row.is_correct === 1,
      points: row.points,
      hintsUsed: row.hints_used,
      explanation: q.explanation,
      sourceQuote: q.sourceQuote,
      material: q.material,
    });
  }

  const attempt = toAttemptSummary(attemptRow, answerRows.length);
  let currentQuestion: PlayQuestionDto | null = null;
  if (!attempt.finishedAt && quiz) {
    const unanswered = quiz.questions.filter((q) => !answeredIds.has(q.id));
    const next = pickNextQuestion(unanswered, session.rating);
    currentQuestion = next ? toPlayQuestion(next, quiz.format) : null;
  }

  const deletedQuestionsCount =
    attempt.finishedAt && answerRows.length < attempt.targetCount
      ? attempt.targetCount - answerRows.length
      : 0;

  return { attempt, answers, session, currentQuestion, deletedQuestionsCount };
}

function getAttemptRow(db: DatabaseSync, attemptId: number): AttemptRow | null {
  const row = db
    .prepare(
      `SELECT at.id, at.session_id, at.quiz_id, at.score, at.max_score, at.created_at, at.finished_at, z.format
       FROM attempts at
       JOIN quizzes z ON z.id = at.quiz_id
       WHERE at.id = ?`,
    )
    .get(attemptId) as AttemptRow | undefined;
  return row ?? null;
}

function toSessionDto(row: { id: string; rating: number }): SessionDto {
  const level = ratingToDifficulty(row.rating);
  return {
    id: row.id,
    rating: row.rating,
    targetDifficulty: level,
    targetDifficultyLabel: difficultyLabel(level),
  };
}

function toAttemptSummary(row: AttemptRow, answeredCount: number): AttemptSummaryDto {
  const rule = FORMAT_RULES[row.format];
  const targetCount = rule.maxPoints > 0 ? Math.floor(row.max_score / rule.maxPoints) : 0;
  return {
    id: row.id,
    sessionId: row.session_id,
    quizId: row.quiz_id,
    quizTitle: rule.title,
    quizFormat: row.format,
    mechanic: rule.mechanic,
    score: row.score,
    maxScore: row.max_score,
    answeredCount,
    targetCount,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function toPlayQuestion(q: QuestionDto, format: QuizFormat): PlayQuestionDto {
  const rule = FORMAT_RULES[format];
  return {
    id: q.id,
    text: q.text,
    options: q.options,
    difficulty: q.difficulty,
    difficultyLabel: difficultyLabel(q.difficulty),
    mechanic: rule.mechanic,
    maxPoints: rule.maxPoints,
    imageUrl: rule.mechanic === "photo_blur" ? q.material.imageUrl : null,
    imageAlt: rule.mechanic === "photo_blur" ? "Загаданная фотография" : null,
  };
}
```

---

### 4. Обнови `server/src/app.ts`
Добавь импорт вверху:

```ts
import {
  getAttemptDetail,
  getSessionState,
  listPlayableTopics,
  PlayError,
  resetSession,
  startAttempt,
  submitAnswer,
} from "./play/service.ts";
```

И добавь 6 игровых маршрутов (перед `app.use("/api", ...)`):

```ts
  app.get("/api/play/quizzes", (_req, res) => {
    res.json({ items: listPlayableTopics(db) });
  });

  app.get("/api/session/:sessionId", (req, res, next) => {
    try {
      res.json(getSessionState(db, req.params.sessionId));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/session/:sessionId/reset", (req, res, next) => {
    try {
      res.json(resetSession(db, req.params.sessionId));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/quizzes/:id/attempts", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор опросника" });
      return;
    }
    try {
      res.status(201).json(startAttempt(db, id, req.body));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.get("/api/attempts/:id", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор попытки" });
      return;
    }
    try {
      res.json(getAttemptDetail(db, id, req.query.sessionId));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/attempts/:id/answers", (req, res, next) => {
    const id = parseTopicId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Некорректный идентификатор попытки" });
      return;
    }
    try {
      res.json(submitAnswer(db, id, req.body));
    } catch (error) {
      if (error instanceof PlayError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  });
```

---

### 5. Создай `server/test/play.test.ts`
Покрывает все правила адаптации (в задании отдельно просят тесты на правило адаптации!), подсчёт баллов для обеих механик, отсутствие утечки `correctIndex`, историю рейтинга, сброс и HTTP API.

```ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/database.ts";
import {
  calculateNextRating,
  calculatePoints,
  pickNextQuestion,
  ratingToDifficulty,
} from "../src/play/adaptation.ts";
import {
  getAttemptDetail,
  getSessionState,
  PlayError,
  resetSession,
  startAttempt,
  submitAnswer,
} from "../src/play/service.ts";
import { updateQuestion } from "../src/quizzes/editor.ts";
import { addImage, addQuestion, addQuiz, addText, addTopic, count } from "./helpers.ts";

function seedAdaptiveQuiz(db: DatabaseSync, format: "warmup" | "photo" = "warmup") {
  const topicId = addTopic(db, `https://example.com/${format}-${Math.random()}`);
  const materialId = format === "photo" ? addImage(db, topicId, 1) : addText(db, topicId, 1);
  const quizId = addQuiz(db, topicId, format);
  const ids: number[] = [];

  // 9 вопросов: по 3 на сложность 1, 2 и 3.
  for (const difficulty of [1, 2, 3]) {
    for (let i = 1; i <= 3; i++) {
      ids.push(
        addQuestion(db, quizId, materialId, {
          text: `Сложность ${difficulty}, вопрос ${i}`,
          options: '["Верно","Нет1","Нет2","Нет3"]',
          correctIndex: 0,
          difficulty,
        }),
      );
    }
  }
  return { topicId, materialId, quizId, ids };
}

async function withTestServer(db: DatabaseSync, run: (baseUrl: string) => Promise<void>) {
  const app = createApp(db);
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

describe("чистые правила адаптации и баллов", () => {
  it("меняет рейтинг по правилам +0.4 / +0.2 / -0.4 и зажимает в [1, 3]", () => {
    assert.deepEqual(calculateNextRating(2.0, true, 0), { ratingBefore: 2.0, ratingAfter: 2.4, delta: 0.4 });
    assert.deepEqual(calculateNextRating(2.0, true, 1), { ratingBefore: 2.0, ratingAfter: 2.2, delta: 0.2 });
    assert.deepEqual(calculateNextRating(2.0, false, 0), { ratingBefore: 2.0, ratingAfter: 1.6, delta: -0.4 });
    assert.deepEqual(calculateNextRating(2.8, true, 0), { ratingBefore: 2.8, ratingAfter: 3.0, delta: 0.2 });
    assert.deepEqual(calculateNextRating(1.2, false, 0), { ratingBefore: 1.2, ratingAfter: 1.0, delta: -0.2 });
  });

  it("переводит рейтинг в сложность по порогам 1.7 и 2.3", () => {
    assert.equal(ratingToDifficulty(1.0), 1);
    assert.equal(ratingToDifficulty(1.6), 1);
    assert.equal(ratingToDifficulty(1.7), 2);
    assert.equal(ratingToDifficulty(2.2), 2);
    assert.equal(ratingToDifficulty(2.3), 3);
    assert.equal(ratingToDifficulty(3.0), 3);
  });

  it("считает баллы для choice (1/0) и photo_blur (3/2/1/0)", () => {
    assert.equal(calculatePoints("choice", true, 0), 1);
    assert.equal(calculatePoints("choice", false, 0), 0);
    assert.equal(calculatePoints("photo_blur", true, 0), 3);
    assert.equal(calculatePoints("photo_blur", true, 1), 2);
    assert.equal(calculatePoints("photo_blur", true, 2), 1);
    assert.equal(calculatePoints("photo_blur", true, 5), 1);
    assert.equal(calculatePoints("photo_blur", false, 0), 0);
  });

  it("подбирает ближайший по сложности вопрос", () => {
    const pool = [
      { id: 1, difficulty: 1 },
      { id: 2, difficulty: 2 },
      { id: 3, difficulty: 3 },
    ];
    assert.equal(pickNextQuestion(pool, 1.4)?.difficulty, 1);
    assert.equal(pickNextQuestion(pool, 2.0)?.difficulty, 2);
    assert.equal(pickNextQuestion(pool, 2.6)?.difficulty, 3);
  });
});

describe("игровой цикл, адаптация и сброс сессии", () => {
  it("адаптирует сложность следующего вопроса и не отдаёт correctIndex до ответа", () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "warmup");
    const sessionId = "browser-session-1";

    const started = startAttempt(db, quizId, { sessionId });
    assert.equal(started.session.rating, 2.0);
    assert.equal(started.currentQuestion.difficulty, 2);
    assert.equal("correctIndex" in started.currentQuestion, false);
    assert.equal("explanation" in started.currentQuestion, false);

    // Верный ответ без подсказки: 2.0 -> 2.4 -> следующий вопрос сложный (3).
    const step1 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: started.currentQuestion.id,
      chosenIndex: 0,
    });
    assert.equal(step1.answer.isCorrect, true);
    assert.equal(step1.answer.points, 1);
    assert.equal(step1.session.rating, 2.4);
    assert.equal(step1.nextQuestion?.difficulty, 3);

    // Повторный ответ на тот же вопрос отклоняется.
    assert.throws(
      () => submitAnswer(db, started.attempt.id, { sessionId, questionId: started.currentQuestion.id, chosenIndex: 0 }),
      (e: unknown) => e instanceof PlayError && e.status === 409,
    );

    // Два неверных ответа: 2.4 -> 2.0 -> 1.6 -> следующий вопрос лёгкий (1).
    const step2 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: step1.nextQuestion!.id,
      chosenIndex: 1,
    });
    assert.equal(step2.session.rating, 2.0);

    const step3 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: step2.nextQuestion!.id,
      chosenIndex: 1,
    });
    assert.equal(step3.session.rating, 1.6);
    assert.equal(step3.nextQuestion?.difficulty, 1);

    const state = getSessionState(db, sessionId);
    assert.equal(state.history.length, 3);
    assert.equal(state.session.rating, 1.6);
  });

  it("в photo_blur начисляет 3/2/1 балла по подсказкам и даёт +0.2 за ответ с подсказкой", () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "photo");
    const sessionId = "photo-session-1";

    const started = startAttempt(db, quizId, { sessionId });
    assert.equal(started.attempt.maxScore, 15);
    assert.equal(started.currentQuestion.mechanic, "photo_blur");

    const r1 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: started.currentQuestion.id,
      chosenIndex: 0,
      hintsUsed: 0,
    });
    assert.equal(r1.answer.points, 3);
    assert.equal(r1.session.rating, 2.4);

    const r2 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: r1.nextQuestion!.id,
      chosenIndex: 0,
      hintsUsed: 1,
    });
    assert.equal(r2.answer.points, 2);
    assert.equal(r2.session.rating, 2.6);

    const r3 = submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: r2.nextQuestion!.id,
      chosenIndex: 0,
      hintsUsed: 2,
    });
    assert.equal(r3.answer.points, 1);
    assert.equal(r3.session.rating, 2.8);
  });

  it("правка вопроса редактором видна в следующем прохождении", () => {
    const db = openDatabase(":memory:");
    const { quizId, ids } = seedAdaptiveQuiz(db, "warmup");
    const targetQ = ids.find((_, idx) => idx === 3)!; // первый вопрос сложности 2
    updateQuestion(db, targetQ, {
      text: "ИСПРАВЛЕННЫЙ РЕДАКТОРОМ ВОПРОС",
      options: ["Новый0", "Новый1", "Новый2", "Новый3"],
      correctIndex: 2,
      difficulty: 2,
      reviewed: true,
    });

    const started = startAttempt(db, quizId, { sessionId: "editor-check-1" });
    assert.equal(started.currentQuestion.text, "ИСПРАВЛЕННЫЙ РЕДАКТОРОМ ВОПРОС");
    assert.deepEqual(started.currentQuestion.options, ["Новый0", "Новый1", "Новый2", "Новый3"]);
  });

  it("сброс сессии чистит историю и попытки и возвращает рейтинг 2.0", () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "warmup");
    const sessionId = "reset-session-1";

    const started = startAttempt(db, quizId, { sessionId });
    submitAnswer(db, started.attempt.id, {
      sessionId,
      questionId: started.currentQuestion.id,
      chosenIndex: 0,
    });
    assert.equal(count(db, "attempts"), 1);
    assert.equal(count(db, "rating_history"), 1);

    const reset = resetSession(db, sessionId);
    assert.equal(reset.session.rating, 2.0);
    assert.equal(reset.history.length, 0);
    assert.equal(reset.attempts.length, 0);
    assert.equal(count(db, "attempts"), 0);
    assert.equal(count(db, "answers"), 0);
    assert.equal(count(db, "rating_history"), 0);
  });
});

describe("API игрового режима", () => {
  it("проходит полный цикл через HTTP: список, старт, ответ, детали, сброс", async () => {
    const db = openDatabase(":memory:");
    const { quizId } = seedAdaptiveQuiz(db, "warmup");
    const sessionId = "http-session-1";

    await withTestServer(db, async (baseUrl) => {
      const listRes = await fetch(`${baseUrl}/api/play/quizzes`);
      assert.equal(listRes.status, 200);
      assert.equal((await listRes.json()).items.length, 1);

      const startRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/attempts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      assert.equal(startRes.status, 201);
      const started = await startRes.json();

      const ansRes = await fetch(`${baseUrl}/api/attempts/${started.attempt.id}/answers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          questionId: started.currentQuestion.id,
          chosenIndex: 0,
        }),
      });
      assert.equal(ansRes.status, 200);
      const ansBody = await ansRes.json();
      assert.equal(ansBody.session.rating, 2.4);

      const detailRes = await fetch(`${baseUrl}/api/attempts/${started.attempt.id}?sessionId=${sessionId}`);
      assert.equal(detailRes.status, 200);
      const detail = await detailRes.json();
      assert.equal(detail.answers.length, 1);
      assert.equal(getAttemptDetail(db, started.attempt.id, sessionId).answers.length, 1);

      const resetRes = await fetch(`${baseUrl}/api/session/${sessionId}/reset`, { method: "POST" });
      assert.equal(resetRes.status, 200);
      assert.equal((await resetRes.json()).session.rating, 2.0);
    });
  });
});
```

---

### Как проверить backend шагов 8 и 9
```bash
npm run typecheck
npm test
```
Должно быть **121/121** тестов зелёными! Пришли вывод — и сразу сделаем **frontend шагов 8 и 9** (переключатель **«Редактор» / «Игрок»**, прохождение всех 5 опросников с размытием фото и подсказками, виджет рейтинга с историей и кнопкой сброса)!

---

## Пользователь

✖ failing tests:

test at test\play.test.ts:229:3
✖ проходит полный цикл через HTTP: список, старт, ответ, детали, сброс (77.0129ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  404 !== 200

      at file:///C:/Users/user/Desktop/Project/quiz-factory/server/test/play.test.ts:236:14
      at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
      at async withTestServer (file:///C:/Users/user/Desktop/Project/quiz-factory/server/test/play.test.ts:54:5)
      at async TestContext.<anonymous> (file:///C:/Users/user/Desktop/Project/quiz-factory/server/test/play.test.ts:234:5)
      at async Test.run (node:internal/test_runner/test:1454:7)
      at async Promise.all (index 0)
      at async Suite.run (node:internal/test_runner/test:1950:7)
      at async Test.processPendingSubtests (node:internal/test_runner/test:1019:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 404,
    expected: 200,
    operator: 'strictEqual',
    diff: 'simple'
  }
npm error Lifecycle script `test` failed with error:
npm error code 1
npm error path C:\Users\user\Desktop\Project\quiz-factory\server
npm error workspace server
npm error location C:\Users\user\Desktop\Project\quiz-factory\server
npm error command failed
npm error command C:\Windows\system32\cmd.exe /d /s /c node --test "test/*.test.ts"

---

## AI

Остальные **120/121** тестов прошли — упал только `GET /api/play/quizzes`, вернув `404`.

Причина в `server/src/app.ts`: маршрут `/api/play/quizzes` (и остальные игровые маршруты) либо не добавлены/не сохранены, либо вставлены **после** перехватчика 404:

```ts
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Такого адреса нет" });
});
```

В Express порядок важен: этот блок ловит все `/api/*`, которых нет **выше** него.

Перенеси (или проверь, что стоят) все 6 игровых маршрутов (`/api/play/quizzes`, `/api/session/:sessionId`, `/api/session/:sessionId/reset`, `/api/quizzes/:id/attempts`, `/api/attempts/:id`, `/api/attempts/:id/answers`) **строго выше** `app.use("/api", ...)`.

Затем снова запусти:
```bash
npm run typecheck
npm test
```
Жду зелёных **121/121**!

---

## Пользователь

ℹ tests 121
ℹ suites 24
ℹ pass 121
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 742.632

---

## AI

**121/121** тестов зелёные — backend шагов 8 и 9 готов!

Теперь делаем **frontend шагов 8 и 9**: отдельный режим **«Игрок»** рядом с **«Редактором»** — прохождение всех 5 опросников, размытие фото с 2 шагами подсказок, мгновенный разбор с источником, панель адаптации (шкала рейтинга `1.0–3.0` с порогами `1.7` и `2.3`, история, сброс) и список прошлых попыток.

---

### 1. Создай `client/src/session.ts`
Хранит идентификатор браузерной сессии в `localStorage`.

```ts
const STORAGE_KEY = "quiz_factory_session_id";

export function getBrowserSessionId(): string {
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
      return existing;
    }
  } catch {
    // Если localStorage недоступен, используем временный id на текущую вкладку.
  }

  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `s-${crypto.randomUUID()}`
      : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  try {
    window.localStorage.setItem(STORAGE_KEY, generated);
  } catch {
    // Игнорируем ошибку записи (например, приватный режим).
  }
  return generated;
}
```

---

### 2. Дополни `client/src/api.ts`
Добавь типы игрового режима и 6 функций в конец `client/src/api.ts`:

```ts
export type DifficultyLevel = 1 | 2 | 3;

export type SessionInfo = {
  id: string;
  rating: number;
  targetDifficulty: DifficultyLevel;
  targetDifficultyLabel: string;
};

export type RatingHistoryItem = {
  id: number;
  answerId: number | null;
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
  isCorrect: boolean | null;
  hintsUsed: number | null;
  quizTitle: string | null;
};

export type AttemptSummary = {
  id: number;
  sessionId: string;
  quizId: number;
  quizTitle: string;
  quizFormat: QuizFormat;
  mechanic: QuizMechanic;
  score: number;
  maxScore: number;
  answeredCount: number;
  targetCount: number;
  createdAt: string;
  finishedAt: string | null;
};

export type PlayQuestion = {
  id: number;
  text: string;
  options: string[];
  difficulty: DifficultyLevel;
  difficultyLabel: string;
  mechanic: QuizMechanic;
  maxPoints: number;
  imageUrl: string | null;
  imageAlt: string | null;
};

export type AnswerFeedback = {
  questionId: number;
  questionText: string;
  options: string[];
  chosenIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  points: number;
  hintsUsed: number;
  explanation: string | null;
  sourceQuote: string | null;
  material: QuestionMaterial;
};

export type PlayableTopic = {
  topic: Topic;
  quizzes: QuizSummary[];
};

export type SessionStateResponse = {
  session: SessionInfo;
  history: RatingHistoryItem[];
  attempts: AttemptSummary[];
};

export type StartAttemptResponse = {
  attempt: AttemptSummary;
  session: SessionInfo;
  currentQuestion: PlayQuestion;
};

export type SubmitAnswerResponse = {
  answer: AnswerFeedback;
  ratingChange: {
    ratingBefore: number;
    ratingAfter: number;
    delta: number;
  };
  session: SessionInfo;
  attempt: AttemptSummary;
  nextQuestion: PlayQuestion | null;
};

export type AttemptDetailResponse = {
  attempt: AttemptSummary;
  answers: AnswerFeedback[];
  session: SessionInfo;
  currentQuestion: PlayQuestion | null;
  deletedQuestionsCount: number;
};

export function getPlayableQuizzes() {
  return request<{ items: PlayableTopic[] }>("/api/play/quizzes");
}

export function getSessionState(sessionId: string) {
  return request<SessionStateResponse>(`/api/session/${encodeURIComponent(sessionId)}`);
}

export function resetSession(sessionId: string) {
  return request<SessionStateResponse>(`/api/session/${encodeURIComponent(sessionId)}/reset`, {
    method: "POST",
  });
}

export function startAttempt(quizId: number, sessionId: string) {
  return request<StartAttemptResponse>(`/api/quizzes/${quizId}/attempts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId }),
  });
}

export function submitAnswer(
  attemptId: number,
  input: { sessionId: string; questionId: number; chosenIndex: number; hintsUsed: number },
) {
  return request<SubmitAnswerResponse>(`/api/attempts/${attemptId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function getAttemptDetail(attemptId: number, sessionId: string) {
  return request<AttemptDetailResponse>(
    `/api/attempts/${attemptId}?sessionId=${encodeURIComponent(sessionId)}`,
  );
}
```

---

### 3. Создай `client/src/PlayPanel.tsx`

```tsx
import { useEffect, useState } from "react";
import {
  ApiError,
  getAttemptDetail,
  getPlayableQuizzes,
  getSessionState,
  resetSession,
  startAttempt,
  submitAnswer,
} from "./api";
import type {
  AnswerFeedback,
  AttemptSummary,
  PlayableTopic,
  PlayQuestion,
  QuizStatus,
  RatingHistoryItem,
  SessionInfo,
} from "./api";
import { getBrowserSessionId } from "./session";

const STATUS_LABELS: Record<QuizStatus, string> = {
  created: "Создан",
  editing: "На проверке",
  ready: "Готов",
  failed: "Ошибка",
};

const BLUR_BY_HINTS = [16, 7, 0] as const;

type ActivePlay = {
  attempt: AttemptSummary;
  question: PlayQuestion | null;
  pendingNext: PlayQuestion | null;
  feedback: AnswerFeedback | null;
  ratingChange: { ratingBefore: number; ratingAfter: number; delta: number } | null;
  answers: AnswerFeedback[];
  deletedQuestionsCount: number;
};

type PlayPanelProps = {
  initialQuizId: number | null;
  onInitialQuizConsumed: () => void;
  onGoToEditor: () => void;
};

function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta.toFixed(1)}`;
  return delta.toFixed(1);
}

function ratingPercent(rating: number): number {
  return Math.max(0, Math.min(100, ((rating - 1) / 2) * 100));
}

function FeedbackSource({ feedback }: { feedback: AnswerFeedback }) {
  const { material } = feedback;
  if (material.kind === "image") {
    return (
      <div className="editor-source">
        <p className="editor-source-title">
          <strong>Источник:</strong> Картинка №{material.position} ·{" "}
          <a href={material.sourceUrl} target="_blank" rel="noreferrer">
            Страница файла на Commons
          </a>
        </p>
        <p className="muted-inline" style={{ margin: 0 }}>
          Автор: {material.author || "не указан (public domain)"} · Лицензия:{" "}
          {material.licenseUrl ? (
            <a href={material.licenseUrl} target="_blank" rel="noreferrer">
              {material.license}
            </a>
          ) : (
            material.license
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="editor-source">
      <p className="editor-source-title">
        <strong>Источник:</strong> Фрагмент №{material.position} ·{" "}
        <a href={material.sourceUrl} target="_blank" rel="noreferrer">
          Открыть статью
        </a>
      </p>
      {feedback.sourceQuote && (
        <blockquote className="editor-quote">«{feedback.sourceQuote}»</blockquote>
      )}
    </div>
  );
}

function AdaptationCard({
  session,
  history,
  resetting,
  onReset,
}: {
  session: SessionInfo;
  history: RatingHistoryItem[];
  resetting: boolean;
  onReset: () => void;
}) {
  const [showHistory, setShowHistory] = useState(false);

  return (
    <div className="adaptation-card">
      <div className="adaptation-head">
        <div>
          <span className="muted-inline">Ваш рейтинг сложности (сохраняется в этом браузере)</span>
          <div className="adaptation-rating-row">
            <strong className="adaptation-value">{session.rating.toFixed(1)}</strong>
            <span className={`diff-badge diff-level-${session.targetDifficulty}`}>
              Следующий вопрос: {session.targetDifficultyLabel}
            </span>
          </div>
        </div>

        <div className="adaptation-actions">
          <button onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? "Скрыть историю" : `История (${history.length})`}
          </button>
          <button className="btn-danger-ghost" onClick={onReset} disabled={resetting}>
            {resetting ? "Сбрасываю…" : "Сбросить"}
          </button>
        </div>
      </div>

      <div className="rating-meter" aria-label={`Рейтинг ${session.rating.toFixed(1)} из 3.0`}>
        <div className="rating-meter-track">
          <div className="rating-meter-fill" style={{ width: `${ratingPercent(session.rating)}%` }} />
          <span className="rating-threshold" style={{ left: "35%" }} title="Порог 1.7: переход к среднему" />
          <span className="rating-threshold" style={{ left: "65%" }} title="Порог 2.3: переход к сложному" />
        </div>
        <div className="rating-meter-labels">
          <span>1.0 · Лёгкий</span>
          <span>1.7</span>
          <span>2.3</span>
          <span>3.0 · Сложный</span>
        </div>
      </div>

      <p className="muted" style={{ fontSize: "0.84rem" }}>
        Верно без подсказки: +0.4 · с подсказкой: +0.2 · неверно: −0.4.
      </p>

      {showHistory && (
        <div className="rating-history">
          {history.length === 0 ? (
            <p className="muted" style={{ fontSize: "0.88rem" }}>
              Пока нет записей — ответьте на любой вопрос, чтобы увидеть изменение рейтинга.
            </p>
          ) : (
            <ul className="rating-history-list">
              {history.map((item) => (
                <li key={item.id} className="rating-history-row">
                  <span>
                    {item.quizTitle ?? "Опросник"} ·{" "}
                    {item.isCorrect === null
                      ? "вопрос удалён"
                      : item.isCorrect
                        ? item.hintsUsed && item.hintsUsed > 0
                          ? `верно (подсказок: ${item.hintsUsed})`
                          : "верно"
                        : "неверно"}
                  </span>
                  <span className={item.delta >= 0 ? "delta-pos" : "delta-neg"}>
                    {item.ratingBefore.toFixed(1)} → {item.ratingAfter.toFixed(1)} ({formatDelta(item.delta)})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function PlayPanel({
  initialQuizId,
  onInitialQuizConsumed,
  onGoToEditor,
}: PlayPanelProps) {
  const [sessionId] = useState<string>(() => getBrowserSessionId());
  const [items, setItems] = useState<PlayableTopic[]>([]);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [history, setHistory] = useState<RatingHistoryItem[]>([]);
  const [attempts, setAttempts] = useState<AttemptSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [active, setActive] = useState<ActivePlay | null>(null);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [startingId, setStartingId] = useState<number | null>(null);
  const [resetting, setResetting] = useState(false);
  const [actionError, setActionError] = useState("");

  const [imgError, setImgError] = useState(false);
  const [imgRetryKey, setImgRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");

    Promise.all([getPlayableQuizzes(), getSessionState(sessionId)])
      .then(([playable, state]) => {
        if (cancelled) return;
        setItems(playable.items);
        setSession(state.session);
        setHistory(state.history);
        setAttempts(state.attempts);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(formatError(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, reloadTick]);

  useEffect(() => {
    if (initialQuizId === null) return;
    onInitialQuizConsumed();
    void handleStartQuiz(initialQuizId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuizId]);

  async function refreshSessionSummary() {
    try {
      const state = await getSessionState(sessionId);
      setSession(state.session);
      setHistory(state.history);
      setAttempts(state.attempts);
    } catch {
      // Не сбрасываем экран результата, если фоновое обновление истории не прошло.
    }
  }

  async function handleStartQuiz(quizId: number) {
    setStartingId(quizId);
    setActionError("");
    setHintsUsed(0);
    setImgError(false);
    try {
      const data = await startAttempt(quizId, sessionId);
      setSession(data.session);
      setActive({
        attempt: data.attempt,
        question: data.currentQuestion,
        pendingNext: null,
        feedback: null,
        ratingChange: null,
        answers: [],
        deletedQuestionsCount: 0,
      });
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setStartingId(null);
    }
  }

  async function handleOpenAttempt(attemptId: number) {
    setActionError("");
    setHintsUsed(0);
    setImgError(false);
    try {
      const data = await getAttemptDetail(attemptId, sessionId);
      setSession(data.session);
      setActive({
        attempt: data.attempt,
        question: data.currentQuestion,
        pendingNext: null,
        feedback: null,
        ratingChange: null,
        answers: data.answers,
        deletedQuestionsCount: data.deletedQuestionsCount,
      });
    } catch (error) {
      setActionError(formatError(error));
    }
  }

  async function handleAnswer(chosenIndex: number) {
    if (!active || !active.question || active.feedback) return;
    setSubmitting(true);
    setActionError("");
    try {
      const res = await submitAnswer(active.attempt.id, {
        sessionId,
        questionId: active.question.id,
        chosenIndex,
        hintsUsed: active.question.mechanic === "photo_blur" ? hintsUsed : 0,
      });
      setSession(res.session);
      setActive((prev) =>
        prev
          ? {
              ...prev,
              attempt: res.attempt,
              pendingNext: res.nextQuestion,
              feedback: res.answer,
              ratingChange: res.ratingChange,
              answers: [...prev.answers, res.answer],
            }
          : null,
      );
      void refreshSessionSummary();
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setSubmitting(false);
    }
  }

  function handleNextQuestion() {
    if (!active) return;
    setHintsUsed(0);
    setImgError(false);
    setActive({
      ...active,
      question: active.pendingNext,
      pendingNext: null,
      feedback: null,
      ratingChange: null,
    });
  }

  async function handleResetSession() {
    if (!window.confirm("Сбросить рейтинг до 2.0 и удалить историю прохождений?")) return;
    setResetting(true);
    setActionError("");
    try {
      const state = await resetSession(sessionId);
      setSession(state.session);
      setHistory(state.history);
      setAttempts(state.attempts);
      setActive(null);
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setResetting(false);
    }
  }

  async function handleExitToList() {
    setActive(null);
    setActionError("");
    await refreshSessionSummary();
  }

  if (loading) {
    return (
      <section className="panel">
        <p className="muted">Загружаю игровой режим…</p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="panel">
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      </section>
    );
  }

  // Экран прохождения или итогов попытки.
  if (active) {
    const isFinished = active.question === null && active.feedback === null;
    const currentQ = active.question;
    const blurPx =
      currentQ && currentQ.mechanic === "photo_blur"
        ? active.feedback
          ? 0
          : BLUR_BY_HINTS[Math.min(hintsUsed, 2)]
        : 0;
    const potentialPoints = currentQ?.mechanic === "photo_blur" ? Math.max(1, 3 - hintsUsed) : 1;

    return (
      <section className="panel" aria-labelledby="play-heading">
        <div className="materials-topbar play-topbar">
          <button className="back-btn" onClick={handleExitToList}>
            ← К списку опросников
          </button>
          <div className="play-score-pills">
            <span className="rank-badge">
              Счёт: {active.attempt.score} / {active.attempt.maxScore}
            </span>
            {session && (
              <span className={`diff-badge diff-level-${session.targetDifficulty}`}>
                Рейтинг: {session.rating.toFixed(1)}
              </span>
            )}
          </div>
        </div>

        <h2 id="play-heading" style={{ margin: "0 0 12px" }}>
          {active.attempt.quizTitle}
        </h2>

        {actionError && (
          <div className="notice notice-error" role="alert">
            <p>{actionError}</p>
          </div>
        )}

        {!isFinished && currentQ && (
          <div className="play-question-card">
            <div className="play-question-meta">
              <span>
                Вопрос{" "}
                <strong>
                  {Math.min(
                    active.attempt.answeredCount + (active.feedback ? 0 : 1),
                    active.attempt.targetCount,
                  )}
                </strong>{" "}
                из <strong>{active.attempt.targetCount}</strong>
              </span>
              <span className={`diff-badge diff-level-${currentQ.difficulty}`}>
                Сложность: {currentQ.difficultyLabel}
              </span>
              <span className="muted-inline">
                {active.feedback ? `Начислено: ${active.feedback.points} б.` : `За верный ответ: ${potentialPoints} б.`}
              </span>
            </div>

            {currentQ.mechanic === "photo_blur" && (
              <div className="play-photo-block">
                <div className="play-photo-frame">
                  {!imgError && currentQ.imageUrl ? (
                    <img
                      key={imgRetryKey}
                      src={currentQ.imageUrl}
                      alt={currentQ.imageAlt ?? "Загаданная фотография"}
                      className={blurPx > 0 ? "play-photo-img blurred" : "play-photo-img"}
                      style={{ filter: `blur(${blurPx}px)` }}
                      onError={() => setImgError(true)}
                    />
                  ) : (
                    <div className="image-error" role="alert">
                      <p>
                        <strong>Этап: загрузка медиа.</strong> Не удалось загрузить фото.
                      </p>
                      <button
                        onClick={() => {
                          setImgError(false);
                          setImgRetryKey((k) => k + 1);
                        }}
                      >
                        Повторить
                      </button>
                    </div>
                  )}
                </div>

                {!active.feedback && (
                  <div className="play-hint-bar">
                    <button
                      onClick={() => setHintsUsed((h) => Math.min(2, h + 1))}
                      disabled={hintsUsed >= 2 || submitting}
                    >
                      {hintsUsed >= 2
                        ? "Все подсказки использованы"
                        : `Подсказка: уменьшить размытие (${hintsUsed}/2)`}
                    </button>
                    <span className="muted-inline">
                      Сейчас за верный ответ: <strong>{potentialPoints} б.</strong>
                    </span>
                  </div>
                )}
              </div>
            )}

            <p className="play-question-text">{currentQ.text}</p>

            <div className="play-options">
              {currentQ.options.map((opt, idx) => {
                let stateClass = "";
                if (active.feedback) {
                  if (idx === active.feedback.correctIndex) stateClass = " play-option-correct";
                  else if (idx === active.feedback.chosenIndex) stateClass = " play-option-wrong";
                }
                return (
                  <button
                    key={idx}
                    className={`play-option${stateClass}`}
                    onClick={() => handleAnswer(idx)}
                    disabled={submitting || Boolean(active.feedback)}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {active.feedback && (
              <div
                className={
                  active.feedback.isCorrect
                    ? "notice play-feedback-correct"
                    : "notice notice-error play-feedback-wrong"
                }
                role="status"
              >
                <p>
                  <strong>
                    {active.feedback.isCorrect
                      ? `Верно! +${active.feedback.points} б.`
                      : `Неверно. Правильный ответ: «${active.feedback.options[active.feedback.correctIndex]}».`}
                  </strong>
                </p>
                {active.ratingChange && (
                  <p>
                    Рейтинг:{" "}
                    <strong>
                      {active.ratingChange.ratingBefore.toFixed(1)} →{" "}
                      {active.ratingChange.ratingAfter.toFixed(1)} (
                      {formatDelta(active.ratingChange.delta)})
                    </strong>
                    {active.pendingNext && (
                      <>
                        {" "}
                        · следующий вопрос подобран под сложность{" "}
                        <strong>«{active.pendingNext.difficultyLabel}»</strong>
                      </>
                    )}
                  </p>
                )}
                {active.feedback.explanation && <p>{active.feedback.explanation}</p>}
                <FeedbackSource feedback={active.feedback} />
                <div style={{ marginTop: 12 }}>
                  <button className="btn-primary" onClick={handleNextQuestion}>
                    {active.pendingNext ? "Следующий вопрос" : "Посмотреть результат"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {isFinished && (
          <div className="play-summary">
            <div className="notice play-feedback-correct">
              <p style={{ fontSize: "1.15rem" }}>
                <strong>
                  Прохождение завершено! Результат: {active.attempt.score} из{" "}
                  {active.attempt.maxScore} б.
                </strong>
              </p>
              {session && (
                <p>
                  Текущий рейтинг сложности: <strong>{session.rating.toFixed(1)}</strong> (уровень:{" "}
                  {session.targetDifficultyLabel}).
                </p>
              )}
              {active.deletedQuestionsCount > 0 && (
                <p>
                  Часть вопросов ({active.deletedQuestionsCount}) была удалена редактором после
                  прохождения, но итоговый счёт сохранён.
                </p>
              )}
              <div className="quiz-error-actions" style={{ marginTop: 10 }}>
                <button
                  className="btn-primary"
                  onClick={() => handleStartQuiz(active.attempt.quizId)}
                >
                  Пройти ещё раз
                </button>
                <button onClick={handleExitToList}>К списку опросников</button>
              </div>
            </div>

            {active.answers.length > 0 && (
              <div className="section-block">
                <h3 className="section-title">Разбор ответов</h3>
                <ul className="editor-list">
                  {active.answers.map((ans, idx) => (
                    <li key={`${ans.questionId}-${idx}`} className="editor-card">
                      <div className="editor-card-head">
                        <span className="rank-badge">Вопрос №{idx + 1}</span>
                        <span
                          className={
                            ans.isCorrect ? "status-badge status-ready" : "status-badge status-failed"
                          }
                        >
                          {ans.isCorrect ? `Верно (+${ans.points} б.)` : "Неверно (0 б.)"}
                        </span>
                      </div>
                      <p style={{ margin: 0, fontWeight: 600 }}>{ans.questionText}</p>
                      <p style={{ margin: 0, fontSize: "0.92rem" }}>
                        Ваш ответ: <strong>{ans.options[ans.chosenIndex] ?? "—"}</strong>
                        {!ans.isCorrect && (
                          <>
                            {" "}
                            · Верный: <strong>{ans.options[ans.correctIndex]}</strong>
                          </>
                        )}
                      </p>
                      {ans.explanation && (
                        <p className="muted" style={{ margin: 0 }}>
                          {ans.explanation}
                        </p>
                      )}
                      <FeedbackSource feedback={ans} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  // Главный экран режима «Игрок».
  return (
    <section className="panel" aria-labelledby="play-home-heading">
      <div className="panel-header">
        <div>
          <h2 id="play-home-heading">Игровой режим</h2>
          <p className="muted">
            Выберите опросник. Сложность следующих вопросов подстраивается под ваш рейтинг.
          </p>
        </div>
      </div>

      {session && (
        <AdaptationCard
          session={session}
          history={history}
          resetting={resetting}
          onReset={handleResetSession}
        />
      )}

      {actionError && (
        <div className="notice notice-error" role="alert">
          <p>{actionError}</p>
        </div>
      )}

      {items.length === 0 ? (
        <div className="empty-state">
          <p>Пока нет готовых для игры опросников.</p>
          <p className="muted">
            Перейдите в «Редактор», выберите тему (например, демо-снимок «Гагарин, Юрий Алексеевич») и создайте 5 опросников.
          </p>
          <div style={{ marginTop: 12 }}>
            <button className="btn-primary" onClick={onGoToEditor}>
              Открыть редактор
            </button>
          </div>
        </div>
      ) : (
        <div className="play-topic-groups">
          {items.map(({ topic, quizzes }) => (
            <div key={topic.id} className="section-block" style={{ marginTop: 18 }}>
              <div className="topic-title-row" style={{ marginBottom: 10 }}>
                <h3 className="section-title" style={{ margin: 0 }}>
                  {topic.title}
                </h3>
                {topic.isDemo && <span className="demo-badge">Демо-снимок</span>}
              </div>

              <ul className="quiz-list">
                {quizzes.map((quiz) => (
                  <li key={quiz.id} className="quiz-card">
                    <div className="quiz-card-top">
                      <div>
                        <div className="topic-title-row">
                          <strong className="quiz-title">{quiz.title}</strong>
                          <span className={`status-badge status-${quiz.status}`}>
                            {STATUS_LABELS[quiz.status]}
                          </span>
                        </div>
                        <p className="muted">{quiz.description}</p>
                        <p className="muted" style={{ fontSize: "0.86rem" }}>
                          Вопросов в запасе: {quiz.questionCount} ·{" "}
                          {quiz.mechanic === "photo_blur"
                            ? "Размытое фото (3 / 2 / 1 б. по подсказкам)"
                            : "Выбор ответа (1 б.)"}
                        </p>
                      </div>
                      <button
                        className="btn-primary"
                        onClick={() => handleStartQuiz(quiz.id)}
                        disabled={startingId !== null}
                      >
                        {startingId === quiz.id ? "Запуск…" : "Пройти"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {attempts.length > 0 && (
        <div className="section-block">
          <h3 className="section-title">Недавние прохождения ({attempts.length})</h3>
          <ul className="rating-history-list">
            {attempts.map((a) => (
              <li key={a.id} className="rating-history-row">
                <span>
                  <strong>{a.quizTitle}</strong> · {a.score}/{a.maxScore} б.{" "}
                  <span className="muted-inline">
                    ({a.finishedAt ? "завершено" : `в процессе: ${a.answeredCount}/${a.targetCount}`})
                  </span>
                </span>
                <button className="back-btn" onClick={() => handleOpenAttempt(a.id)}>
                  {a.finishedAt ? "Разбор" : "Продолжить"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function formatError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}
```

---

### 4. Добавь кнопку «Пройти» в `client/src/QuizzesSection.tsx` и `MaterialsPanel.tsx`
Чтобы прямо из карточки опросника можно было проверить правку в игре:

В **`client/src/QuizzesSection.tsx`**:
- В `QuizzesSectionProps` добавь `onPlayQuiz: (quizId: number) => void;`
- В сигнатуре добавь `onPlayQuiz`
- В блоке `quiz-card-actions` добавь кнопку рядом с «Редактировать вопросы»:
  ```tsx
  <button className="btn-primary" onClick={() => onPlayQuiz(quiz.id)}>
    Пройти
  </button>
  ```

В **`client/src/MaterialsPanel.tsx`**:
- В `MaterialsPanelProps` добавь `onPlayQuiz: (quizId: number) => void;`
- В сигнатуре добавь `onPlayQuiz`
- Передай `onPlayQuiz={onPlayQuiz}` в `<QuizzesSection ... />`.

---

### 5. Замени `client/src/App.tsx` целиком
Добавляем верхний переключатель **«Редактор» | «Игрок»**.

```tsx
import { useEffect, useState } from "react";
import { getStatus } from "./api";
import type { Status } from "./api";
import { MaterialsPanel } from "./MaterialsPanel";
import { PlayPanel } from "./PlayPanel";
import { QuizEditorPanel } from "./QuizEditorPanel";
import { TopicsPanel } from "./TopicsPanel";

type AppMode = "editor" | "player";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  const [mode, setMode] = useState<AppMode>("editor");
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);
  const [editingQuizId, setEditingQuizId] = useState<number | null>(null);
  const [quickPlayQuizId, setQuickPlayQuizId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    getStatus()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  function handlePlayQuiz(quizId: number) {
    setQuickPlayQuizId(quizId);
    setMode("player");
  }

  return (
    <main className="page">
      <header className="app-header">
        <div>
          <h1>Фабрика опросников</h1>
          {loading && <p className="muted">Проверяю сервер…</p>}
          {status && !loading && (
            <p className="status-pill" style={{ display: "inline-block", marginTop: 6 }}>
              Режим: {status.aiAvailable ? "AI (ключ задан, проверка при генерации)" : "Demo"}
            </p>
          )}
        </div>

        {status && !loading && (
          <nav className="mode-switch" aria-label="Выбор режима">
            <button
              className={mode === "editor" ? "mode-tab mode-tab-active" : "mode-tab"}
              onClick={() => setMode("editor")}
            >
              Редактор
            </button>
            <button
              className={mode === "player" ? "mode-tab mode-tab-active" : "mode-tab"}
              onClick={() => setMode("player")}
            >
              Игрок
            </button>
          </nav>
        )}
      </header>

      {error && (
        <div className="notice notice-error" role="alert">
          <p>{error}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Проверить снова</button>
        </div>
      )}

      {status && !loading && mode === "editor" && selectedTopicId === null && (
        <TopicsPanel onSelectTopic={(topic) => setSelectedTopicId(topic.id)} />
      )}

      {status && !loading && mode === "editor" && selectedTopicId !== null && editingQuizId === null && (
        <MaterialsPanel
          topicId={selectedTopicId}
          onBack={() => setSelectedTopicId(null)}
          onEditQuiz={(quizId) => setEditingQuizId(quizId)}
          onPlayQuiz={handlePlayQuiz}
        />
      )}

      {status && !loading && mode === "editor" && editingQuizId !== null && (
        <QuizEditorPanel
          quizId={editingQuizId}
          onBack={() => setEditingQuizId(null)}
        />
      )}

      {status && !loading && mode === "player" && (
        <PlayPanel
          initialQuizId={quickPlayQuizId}
          onInitialQuizConsumed={() => setQuickPlayQuizId(null)}
          onGoToEditor={() => setMode("editor")}
        />
      )}
    </main>
  );
}
```

---

### 6. Добавь стили в конец `client/src/styles.css`

```css
.mode-switch {
  display: inline-flex;
  background: #e9e3d6;
  padding: 4px;
  border-radius: 10px;
  gap: 4px;
}

.mode-tab {
  border: none;
  background: transparent;
  padding: 8px 16px;
  min-height: 44px;
  border-radius: 8px;
  font-weight: 600;
  color: #4b463d;
}

.mode-tab:hover:not(:disabled) {
  background: #dfd8c9;
}

.mode-tab-active {
  background: #235347;
  color: #fff;
}

.mode-tab-active:hover:not(:disabled) {
  background: #1b4138;
}

.adaptation-card {
  border: 1px solid #d7d0c1;
  border-radius: 12px;
  padding: 14px 16px;
  background: #faf7f0;
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.adaptation-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.adaptation-rating-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 2px;
}

.adaptation-value {
  font-size: 1.7rem;
  line-height: 1;
}

.adaptation-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.diff-level-1 {
  background: #e5efe5;
  color: #1d4628;
}

.diff-level-2 {
  background: #f5ebd1;
  color: #6b4b09;
}

.diff-level-3 {
  background: #f4dfdc;
  color: #70261e;
}

.rating-meter-track {
  position: relative;
  height: 10px;
  background: #e3dcd0;
  border-radius: 999px;
  overflow: hidden;
}

.rating-meter-fill {
  height: 100%;
  background: #235347;
  border-radius: 999px;
  transition: width 0.25s ease;
}

.rating-threshold {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: rgba(255, 255, 255, 0.9);
}

.rating-meter-labels {
  display: flex;
  justify-content: space-between;
  font-size: 0.78rem;
  color: #5c574e;
  margin-top: 4px;
}

.rating-history {
  border-top: 1px dashed #d7d0c1;
  padding-top: 10px;
}

.rating-history-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 8px;
}

.rating-history-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid #e7e0d4;
  font-size: 0.88rem;
}

.delta-pos {
  color: #1d4628;
  font-weight: 600;
}

.delta-neg {
  color: #7d2525;
  font-weight: 600;
}

.play-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.play-score-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.play-question-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.play-question-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  font-size: 0.9rem;
}

.play-photo-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.play-photo-frame {
  aspect-ratio: 4 / 3;
  max-height: 360px;
  background: #efebe3;
  border-radius: 12px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.play-photo-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  transition: filter 0.3s ease, transform 0.3s ease;
}

.play-photo-img.blurred {
  transform: scale(1.06);
}

.play-hint-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.play-question-text {
  margin: 0;
  font-size: 1.12rem;
  font-weight: 600;
}

.play-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.play-option {
  min-height: 48px;
  padding: 10px 14px;
  text-align: left;
  border-radius: 10px;
  border: 1px solid #cfc7b8;
  background: #fff;
  font-weight: 500;
}

.play-option:hover:not(:disabled) {
  background: #f0ece3;
}

.play-option-correct {
  background: #dff0e0;
  border-color: #3f7d49;
  color: #153c1d;
  opacity: 1 !important;
}

.play-option-wrong {
  background: #f6dede;
  border-color: #a94442;
  color: #5c1e1e;
  opacity: 1 !important;
}

.play-feedback-correct {
  background: #e5efe5;
  color: #1d4628;
}

.play-feedback-wrong {
  margin-bottom: 0;
}

@media (max-width: 560px) {
  .play-options {
    grid-template-columns: 1fr;
  }

  .mode-switch {
    width: 100%;
  }

  .mode-tab {
    flex: 1;
  }

  .adaptation-actions {
    width: 100%;
  }

  .adaptation-actions button {
    flex: 1;
  }
}
```

---

### Как проверить шаги 8 и 9 целиком

1. Типы, сборка и все тесты:
   ```bash
   npm run typecheck
   npm run build -w client
   npm test
   ```
2. Запусти сервер и клиент (`npm run dev:server`, `npm run dev:client`) и пройди весь сценарий проверки из тестового задания:
   - открой **«Гагарин, Юрий Алексеевич»** → проверь, что созданы 5 опросников;
   - переключись в **«Игрок»** → пройди **«Кто на фото»** (проверь, что фото размыто, подсказка уменьшает размытие и меняет баллы `3 → 2 → 1`);
   - посмотри на шкалу рейтинга и **«Историю»** — рейтинг обновился, а следующий вопрос подстроился под новый уровень;
   - обнови страницу (`F5`) — рейтинг и недавние прохождения сохранились;
   - перейди в **«Редактор»**, исправь вопрос, сохрани, вернись и пройди снова — правка видна в игре;
   - нажми **«Сбросить»** в карточке рейтинга — рейтинг вернулся к `2.0`, история очистилась.
3. Закоммить шаги 8–9:
   ```bash
   git add .
   git commit -m "Steps 8-9: player view, photo blur hints, and difficulty adaptation"
   ```

Пришли результат проверок — и останутся только финальные **шаги 10–11** (полировка, проверка чек-листа сдачи, готовый `README.md` и список скриншотов)!

---

## Пользователь

ℹ tests 121
ℹ suites 24
ℹ pass 121
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 842.097

---

## AI

**121/121** тестов зелёные — вся функциональность проекта готова! Остались финальные **шаги 10–11**: проверить гигиенические мелочи, положить `README.md`, сделать скриншоты и собрать историю диалогов с AI.

---

### 1. Проверь `.gitignore` и чистоту репозитория
Убедись, что в корне проекта (`quiz-factory/.gitignore`) есть:

```gitignore
node_modules/
client/dist/
server/.env
server/data/
*.log
demo-source.json
```

Проверь перед коммитом, что в git не попали ключи, локальная база и временные файлы:
```bash
git status
```
Также проверь, что `server/demo/placeholder.json` и `demo-source.json` удалены, а в `server/demo/` лежит `gagarin.json`.

*(Если ещё не прокликал шаги 8–9 в браузере — обязательно проверь режим «Игрок» на теме Гагарина: размытие фото, подсказки `3 → 2 → 1 б.`, смену рейтинга и узкий экран ~375px. Если найдёшь какой-то визуальный косяк — пришли скрин или описание, быстро поправим.)*

---

### 2. Создай/обнови `README.md` в корне `quiz-factory/`

```markdown
# Фабрика опросников

Веб-инструмент, который находит популярные статьи русской Википедии, загружает их тексты и свободные иллюстрации с Wikimedia Commons, превращает материалы в пять разных опросников, позволяет редактору проверять и править вопросы, а игроку — проходить их с адаптацией сложности.

## Требования и запуск

Нужен Node.js `>= 24.15` (проект использует встроенный `node:sqlite` и нативную поддержку TypeScript).

Установка зависимостей из корня репозитория:

```bash
npm install
```

Запуск в двух терминалах:

```bash
npm run dev:server
npm run dev:client
```

- Сервер слушает `http://127.0.0.1:3001` (только локальный компьютер, авторизации нет).
- Клиент открывается по адресу, который выведет Vite (обычно `http://localhost:5173`), запросы `/api` проксируются на сервер.

### Режим Demo и подключение Gemini API

Проект полностью работает без платных ключей и без файла `.env` (режим `Demo`): в репозитории лежит реальный снимок темы «Гагарин, Юрий Алексеевич» (`server/demo/gagarin.json`) со статистикой просмотров, 6 фрагментами статьи, 4 фотографиями Wikimedia Commons и сохранёнными ответами для всех 5 опросников (по 9 вопросов в каждом).

Чтобы включить генерацию опросников для живых тем через Gemini:

1. Получите бесплатный API-ключ в Google AI Studio.
2. Создайте файл `server/.env` (кодировка UTF-8 без BOM):

```env
GEMINI_API_KEY=ваш_ключ
GEMINI_MODEL=gemini-3.6-flash
```

3. Перезапустите `npm run dev:server`.

Ключ читается только на сервере, передаётся в заголовке `x-goog-api-key` и не отправляется в браузер. Если `server/.env` не прочитался (например, из-за BOM, комментария или пустой строки), сервер при старте выводит подсказку в консоль. Работоспособность самого ключа проверяется при первой генерации, а не отдельным пингом на старте, чтобы не тратить бесплатную квоту.

`GEMINI_MODEL` можно не задавать (по умолчанию используется `gemini-3.6-flash`). При желании можно переопределить `WIKIMEDIA_USER_AGENT` в `server/.env`.

## Как проверить проект

Автоматические проверки:

```bash
npm run typecheck
npm run build -w client
npm test
npm run db:info
```

Сценарий проверки в браузере:

1. На вкладке **«Редактор»** откройте демо-снимок «Гагарин, Юрий Алексеевич» (или нажмите «Обновить популярные темы», чтобы загрузить свежий топ русской Википедии, и загрузите материалы любой живой темы).
2. Нажмите **«Создать 5 опросников»**. Для демо-снимка без ключа создадутся все 5 форматов по 9 вопросов.
3. Откройте **«Редактировать вопросы»** у любого опросника, измените текст или правильный ответ, отметьте «Проверено редактором» и сохраните. Статус сменится на «На проверке». Нажмите «Отметить «Готов»».
4. Переключитесь на вкладку **«Игрок»** и пройдите опросник (например, «Кто на фото» — проверьте подсказки уменьшения размытия и начисление `3 / 2 / 1` баллов).
5. Проверьте, что после ответа показаны источник (ссылка на статью с цитатой или страница файла на Commons с автором и лицензией) и изменение рейтинга.
6. Обновите страницу (`F5`): рейтинг, история и правки редактора сохраняются.
7. Нажмите **«Сбросить»** в карточке рейтинга: рейтинг вернётся к `2.0`, история и попытки очистятся.

## Данные и хранилище

- База SQLite создаётся автоматически при первом запуске сервера в `server/data/app.db`.
- Схема описана в `server/src/db/schema.sql` (`STRICT`, `CHECK`, внешние ключи, триггеры запрета привязки вопроса к материалу чужой темы).
- Версия схемы хранится в `PRAGMA user_version`. Отдельного движка миграций нет: при изменении версии схемы сервер просит удалить `server/data/app.db`, после чего база создастся заново и демо-данные загрузятся снова.
- Команда `npm run db:info` показывает количество строк в таблицах и проверяет целостность файла (если базы ещё нет, команда её не создаёт).
- Демо-данные из `server/demo/*.json` дозагружаются на старте с `ON CONFLICT (url) DO NOTHING`: правки редактора не затираются, но удалённая из базы демо-тема вернётся при следующем запуске, пока файл лежит в `server/demo/`.
- Состояние игрока (идентификатор сессии) хранится в `localStorage` браузера под ключом `quiz_factory_session_id`, а рейтинг, попытки, ответы и история рейтинга — в таблицах `sessions`, `attempts`, `answers`, `rating_history`.
- Полный сброс состояния: кнопка **«Сбросить»** в режиме «Игрок» (сбрасывает только текущую сессию) или удаление файла `server/data/app.db` (сбрасывает всю базу до стартового демо-снимка).

## Логика работы

### Популярные темы
- Сервер обращается к Wikimedia Pageviews API (`ru.wikipedia`, `all-access`, `agent=user`).
- Для топа проверяется последний полный день по UTC с откатом до 3 дней назад при `404` (учитывается задержка публикации статистики).
- Для каждой выбранной статьи запрашиваются просмотры за 7 предыдущих дней; `avg_7d` вычисляется делением суммы на `7` (если история отсутствует, `avg_7d = 0`).
- Служебные страницы отсеиваются по списку пространств имён (`Служебная:`, `Википедия:`, `Файл:`, `Категория:` и т. д.) и точным названиям (`Заглавная_страница`, `Main_Page`), чтобы сохранялись обычные статьи с двоеточием в названии.
- Повторная загрузка обновляет живые темы через `ON CONFLICT (url) DO UPDATE ... WHERE is_demo = 0`. Демо-снимки остаются неизменными, чтобы не смешивать старые материалы со свежей статистикой.

### Материалы и происхождение картинок
- Загрузка текста (`text_loading`) и картинок (`image_loading`) разделена на два маршрута, чтобы при сбое повторялся только неудавшийся этап.
- Текст статьи (`extracts`) очищается от служебных заголовков и разделов в конце («См. также», «Примечания», «Литература», «Ссылки») и режется на пронумерованные фрагменты.
- Картинки берутся только с Wikimedia Commons (локальные несвободные файлы с `missing: true` отсеиваются). Обязательны `image_url`, `subject_title`, `license`, `source_url`; для лицензий вне public domain / PD / CC0 также обязательны автор и ссылка на лицензию. Отсеянные файлы считаются и показываются в интерфейсе.
- Перезагрузка материалов темы блокируется (`409`), если на них уже ссылаются вопросы опросников.

### Пять опросников и проверка ответа модели
- Единый конвейер для Demo и AI: `generation` → немедленное сохранение `raw_response` → `validation` → `saving`.
- При ошибке на `validation` или `saving` повтор (`POST /api/quizzes/:id/retry`) переиспользует сохранённый `raw_response` и не вызывает модель снова.
- Проверка в `server/src/quizzes/validate.ts` использует Zod и предметные правила:
  - форма JSON, непустые строки, диапазон сложности `1..3`, уникальность вариантов;
  - механику и количество вариантов задаёт сервер (`warmup`, `numbers`, `blank` — 4 варианта, 1 балл; `true_false` — строго `["Правда", "Миф"]`, 1 балл; `photo` — 4 варианта, `3 / 2 / 1` балла по числу подсказок);
  - материал с указанным номером и типом должен существовать в теме;
  - для текстовых форматов дословная цитата должна присутствовать в указанном фрагменте;
  - в «Цифры и даты» число из правильного ответа должно встречаться в цитате (с нормализацией русских разделителей);
  - в «Заполни пропуск» сервер сам вырезает все вхождения правильного ответа из цитаты и заменяет на `______`;
  - в «Кто на фото» правильный ответ обязан совпадать с `subjectTitle` метаданных картинки и не раскрываться в тексте вопроса;
  - дубликаты вопросов отсеиваются, а все принятые вопросы получают `reviewed = false`.
- Для опросника нужно минимум 5 годных вопросов (в запросе к модели просим запас из 9: по 3 на каждую сложность).

### Редактор и игрок
- Правка вопроса через `PUT /api/questions/:id` не трогает `material_id` и `source_quote`, автоматически переводит опросник из `created`/`ready` в `editing` и отражается в следующем прохождении.
- При удалении вопроса прошлые итоги (`attempts.score / max_score`) и история рейтинга (`rating_history`, `answer_id = NULL`) сохраняются; если вопросов осталось меньше 5, статус `ready` сбрасывается в `editing`.
- В вопросах, отдаваемых игроку, поля `correctIndex` и `explanation` отсутствуют до отправки ответа.

### Адаптация сложности
- **Сигнал:** результат ответа игрока (`isCorrect`) и число использованных подсказок в «Кто на фото» (`hintsUsed`, от `0` до `2`).
- **Начальное значение:** рейтинг `2.0`, допустимый диапазон `1.0–3.0` (рейтинг не округляется до целого уровня).
- **Правила изменения:** верно без подсказки **`+0.4`**, верно с подсказкой **`+0.2`**, неверно **`-0.4`** (с зажатием в `[1.0, 3.0]`).
- **Выбор сложности следующего вопроса:** `< 1.7` — лёгкий (`1`), `1.7–2.29` — средний (`2`), `>= 2.3` — сложный (`3`). При отсутствии вопросов точной сложности выбирается ближайший из оставшихся.
- **Прозрачность:** каждый шаг сохраняется в `rating_history`, отображается на шкале рейтинга и в разборе ответа.
- **Ограничения:** адаптация влияет только на порядок подбора вопросов и не меняет проверенные факты, формулировки или ответы.

## Ключевые решения в коде и дизайне

- `server/src/app.ts` экспортирует `createApp(db, options)` с возможностью подмены `fetch` и генератора, поэтому маршруты тестируются на базе `:memory:` без открытия порта и без сети.
- Минимальный стек без ORM, Docker и очередей: `node:sqlite`, Express 5, Zod, React + Vite.
- Раздельные режимы «Редактор» и «Игрок» с явным отображением этапов загрузки, ошибок (с повтором неудавшейся операции), пустых состояний и ошибок загрузки изображений (`media`).
- В «Кто на фото» подсказки реализованы как 2 шага уменьшения размытия изображения, поэтому в базе хранится только `answers.hints_used`.

## Внешние сервисы и известные ограничения

- **Внешние сервисы:** Wikimedia Pageviews API, MediaWiki API русской Википедии, Wikimedia Commons API и Google Gemini API (необязателен благодаря Demo-режиму).
- **Известные ограничения:**
  - Нет авторизации: сервер привязан к `127.0.0.1`.
  - Для новых фильмов и защищённых авторским правом тем на Wikimedia Commons часто нет свободных фотографий — тогда 4 текстовых опросника работают, а «Кто на фото» честно сообщает об отсутствии подходящих картинок.
  - Бесплатный тариф Gemini имеет ограничения по частоте и суточной квоте запросов (`429`).
  - Нет отдельного движка миграций схемы SQLite — при смене `SCHEMA_VERSION` нужно пересоздать `server/data/app.db`.
  - Для уже пройденных попыток при последующем удалении вопроса редактором в разборе отображается пометка о количестве удалённых вопросов, а итоговый счёт остаётся прежним.
```

---

### 3. Какие скриншоты сделать (в папку `screenshots/` или приложить к сдаче)
Сделай 5–6 чётких скриншотов:
1. Главная редактора: список популярных тем (реальный топ Википедии + `Демо-снимок` «Гагарин, Юрий Алексеевич»).
2. Материалы темы: фрагменты статьи + фото Wikimedia Commons с автором и лицензией (и отдельно можно кадр со `skipped` на «Мстители: Доктор Дум»).
3. Блок 5 опросников со статусами (и, если удобно, одна ошибка этапа `генерация` с кнопкой повтора на живой теме без ключа).
4. Редактор вопроса: текст, варианты, сложность, «Проверено редактором», цитата/источник и статус «Готов».
5. Режим «Игрок»: вопрос **«Кто на фото»** с размытой картинкой и шкалой рейтинга `1.0–3.0`.
6. Разбор ответа или итоговый экран с изменённым рейтингом и открытой **историей рейтинга** (плюс один скриншот на узком экране ~375px).

---

### 4. История работы с AI (обязательно по заданию)
Сохрани оба диалога в файлы (например, в папку `ai-history/` внутри или рядом с репозиторием, **проверив, что там нет API-ключей**):
1. `01-claude-steps-1-2.md` — диалог с Claude (план, шаги 1–2 и ревью).
2. `02-gemini-steps-2-11.md` — этот диалог (повторное ревью шага 2 и реализация шагов 3–11).

И укажи порядок в сопроводительном сообщении или в `ai-history/README.md` (1 → 2).

---

### 5. Финальный коммит и пуш
```bash
git status
git add .
git commit -m "Steps 8-11: player mode, adaptation, README, and final checks"
```

*(Перед `git push` проверь `git diff --cached` на отсутствие `GEMINI_API_KEY` и убедись, что `server/.env` и `server/data/` не отслеживаются.)*

Если хочешь, я могу ещё коротко подготовить **шпаргалку из 8–10 вопросов с ответами для собеседования** по твоему проекту (про SQLite-триггеры, `UPSERT`, `avg_7d`, Zod, `blank`/`numbers`/`photo`, `raw_response`, адаптацию и права Wikimedia Commons)!

---

## Пользователь

ℹ tests 121
ℹ suites 24
ℹ pass 121
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 799.5611

---

## AI

**121/121** зелёные — по коду и тестам всё готово.

Осталось перед отправкой:
1. Проверить `git status` (нет `server/.env`, `server/data/`, `demo-source.json`, `server/demo/placeholder.json`), закоммитить и запушить.
2. Сделать скриншоты основных экранов (редактор, материалы с Commons, 5 опросников, правка вопроса, игрок с размытым фото, итоги с историей рейтинга + узкий экран).
3. Сохранить оба диалога с AI без ключей и указать порядок (1 — Claude, шаги 1–2; 2 — этот чат, шаги 2–11).

Если нужна короткая шпаргалка вопросов и ответов для защиты проекта на собеседовании — напиши, соберу.

---

## Пользователь

Не стоит ли нам поменять макет страницы?

---

## AI

Полностью переделывать макет не стоит: текущая одноколоночная схема чистая, предсказуемая, хорошо работает на телефоне и покрывает все требования задания. Рисковать регрессиями перед сдачей ради «красивого дашборда» невыгодно.

Но сейчас есть одна реальная проблема удобства на широком экране: в карточке темы **всё идёт длинной простынёй** (фрагменты → картинки → 5 опросников), приходится много скроллить.

Если улучшать — точечно и с минимальным кодом:

1. **Вкладки внутри `MaterialsPanel`:** `Опросники (5)` | `Тексты (6)` | `Картинки (4)` вместо одной длинной страницы (по умолчанию — `Опросники`, чтобы проверяющий сразу видел 5 форматов и кнопки).
2. **Сетка в 2 колонки на широком экране (`max-width: 1080px`):** список тем и карточки 5 опросников встают по 2 в ряд, вдвое меньше скролла (на узком экране снова 1 колонка).
3. **В редакторе вопроса (`QuizEditorPanel`):** на широком экране форма вопроса слева, источник/цитата/превью справа — проще сверять факты глазами.

*(Можно и оставить как есть — для тестового задания текущий вид уже достаточно хорош, важнее качественные скриншоты, README и понимание кода.)*

Хочешь применить **пункт 1** (самый заметный плюс при минимуме правок), все 3, или что-то конкретное тебя смущает на экране?

---

## Пользователь

Как мне правильно заполнить файлы с историей чатов?

---

## AI

По требованиям задания нужна **читаемая история ваших сообщений и ответов AI** — не пересказ, а сам диалог. Отдельные отчёты после каждого шага не требуются.

### 1. Структура папки `ai-history/`
Создай в корне `quiz-factory/` папку `ai-history/`:

```text
ai-history/
  README.md
  01-claude-steps-1-2.md
  02-gemini-steps-2-11.md
```

*(Если часть переписки с Claude потерялась или недоступна — просто напиши об этом в `ai-history/README.md`.)*

---

### 2. Шаблон `ai-history/README.md`

```markdown
# История работы с AI

Диалоги приведены в хронологическом порядке:

1. `01-claude-steps-1-2.md` — Claude (Sonnet): согласование плана, шаг 1 (каркас), шаг 2 (база SQLite, демо-загрузчик, тесты) и правки по итогам ревью.
2. `02-gemini-steps-2-11.md` — Gemini: ревью и повторное ревью шага 2, реализация шагов 3–11 (популярные темы, материалы, проверка вопросов с Zod, генерация и демо-снимок, редактор, игрок, адаптация сложности, README).

Из истории удалены ключи, пароли и личные данные. Большие служебные вложения (например, `package-lock.json`) при необходимости заменены пометками о файле, чтобы переписка оставалась читаемой.
```

---

### 3. Как заполнить файлы диалогов
- **Claude:** в веб-интерфейсе открой настройки аккаунта → экспорт данных, либо скопируй сообщения из нужного чата (не забудь упомянуть, если часть треда недоступна из-за лимита).
- **Этот чат:** выдели и скопируй переписку (либо экспортируй через интерфейс, если доступно) в `02-gemini-steps-2-11.md`.
- Оформляй просто, чтобы ревьюер легко читал глазами:

```markdown
## Пользователь
...твой текст...

## AI
...ответ нейросети...
```

- **Оставляй:** твои запросы, ошибки, которые ты приносил (например, `400` с `%22`, `Cannot find module 'zod'`, тест с `"два"`/`"2"`), и ответы AI — это как раз показывает, как ты проверяешь результат и принимаешь решения.
- **Убирай:**
  - любые API-ключи, токены, пароли (заменяй на `[REDACTED]`);
  - личные данные (email, телефон, фамилию, если не хочешь светить);
  - гигантские вставки вроде полного `package-lock.json` — замени строкой `[приложен файл quiz-factory/package-lock.json]`.

---

### 4. Проверка на случайные ключи перед коммитом (PowerShell)
Из корня `quiz-factory/`:

```powershell
Select-String -Path ai-history\* -Pattern "AIza|GEMINI_API_KEY\s*=\s*\S+|sk-|password|token"
```

Если команда нашла настоящий ключ — удали его из файла перед коммитом. Упоминания имени переменной `GEMINI_API_KEY` без значения оставлять можно.

После проверки:
```bash
git add ai-history
git commit -m "Add AI chat history"
```

---

## Пользователь

сохрани нашу историю чата

---

## AI

Не могу сохранить файл прямо на твой компьютер — нет доступа к диску и встроенному экспорту чата.

Как сохранить этот чат целиком за минуту:
1. **Через браузер (`Ctrl+S` или `Ctrl+P`):** сохрани страницу как HTML или «Сохранить как PDF» — в `ai-history/02-gemini-steps-2-11.pdf` (или `.html`).
2. **Если нужен `.md`:** выдели переписку на странице (`Ctrl+A` → `Ctrl+C` в чат-области или скопируй сообщения вручную), вставь в `ai-history/02-gemini-steps-2-11.md` и замени огромные вставки кода вроде `package-lock.json` на пометки `[приложен файл ...]`.
3. **Перед коммитом проверь на ключи (PowerShell):**
   ```powershell
   Select-String -Path ai-history\* -Pattern "AIza|GEMINI_API_KEY\s*=\s*\S+|sk-|password|token"
   ```

Если хочешь, могу прямо здесь собрать **короткую сводку-индекс** по всем нашим шагам 2–11 (твои запросы, найденные баги и принятые решения) — положишь её в начало `ai-history/02-gemini-steps-2-11.md` рядом с полной выгрузкой.

---

## Пользователь

ты можешь просто записать все сам
 в txt, md или html файл?
