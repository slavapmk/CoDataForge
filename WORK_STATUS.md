# CoDataForge состояние работ

| Этап | Ответственный | Статус | Проверка | Коммит | Следующее действие |
| --- | --- | --- | --- | --- | --- |
| Контракт, Compose и масштаб | Ведущий, backend, проверяющий | Чистый запуск и перезапуск пройдены на изолированном стенде | Из актуального snapshot собраны образы, миграция дошла до 0011_job_report_errors, PostgreSQL и API healthy, worker запущен, frontend и OpenAPI ответили 200. После Compose restart контрольная запись в PostgreSQL сохранилась, frontend и OpenAPI снова ответили 200. Ранее измерен поиск и курсорная пагинация на 100, 1 000 и 5 000 синтетических строках: p95 поиска 26/98/383 мс, все 5 000 ID вернулись без дублей в 50 страницах | 66598c7 | Повторить за HTTPS внешним прокси и закрыть остающиеся сценарии полного развёртывания |
| Аккаунты и проекты | Backend, проверяющий, ведущий | Основные сценарии аккаунтов пройдены, полная матрица ролей ещё нужна | Временные admin данные и сессия аннулируются после настройки; регистрация включается и отключается; смена пароля отзывает другие сессии; смена логина; блокировка; удаление владельца выбирает первого совладельца; проект без преемника уходит в серверную корзину и восстанавливается; последнего администратора удалить или заблокировать нельзя | 09a2bd4 | Закончить матрицу ролей участника и ссылок прямыми запросами к API |
| Диалоги, аренда и история | Backend, frontend, проверяющий | Создание, сохранение, история, статусы и конкуренция проверены; потеря сети и бездействие открыты | Два клиента не могут взять одну запись; разные записи сохраняются параллельно; история и восстановление создают новую версию; контент вне черновика недоступен, смена статуса разрешена; проверены автосохранение и возобновление после перезагрузки | 09c8be8 | Проверить ввод во время запроса сохранения, локальный черновик при обрыве и 15-минутную паузу |
| Ссылки, присутствие и корзины | Backend, security, ведущий | Базовые сценарии корзины редактора и участника совладельца прошли на отдельной PostgreSQL | После истечения edit-ссылки чтение проекта/диалога, PATCH, новое задание, состояние старого задания и скачивание вернули 403 SHARE_INVALID. Гости имеют разные ID; сигналы присутствия очищены после 122 секунд. Editor создал диалог, сменил статус на ready, освободил lease, перенёс в корзину и восстановил его. Co-owner изменил editor на reader; попытка co-owner передать владение вернула 403 PROJECT_FORBIDDEN | 09a2bd4 | Проверить отзыв и истечение ссылки во время активной записи и скачивания; повторить остальные роли прямыми запросами |
| Импорт, экспорт и задания | Backend, frontend, security | Перезапуск и идемпотентный повтор импорта, снимок экспорта и 24-часовое истечение проверены; отзыв посередине пакетов открыт | Импорт принят при остановленном worker со статусом queued, после запуска worker завершился succeeded. Повтор с тем же idempotency key вернул тот же job ID; в БД 3 receipts и 3 conversations без повторных ID. До срока экспорт скачивался с 200; после тестового сдвига finished_at на 25 часов назад вернул 404 ARTIFACT_UNAVAILABLE. Ранее подтверждены частичный импорт, 413 для превышения лимита, снимок экспорта и отзыв сессии/ссылки | 09a2bd4 | Проверить отзыв доступа посреди пакетов, прекратить последующие записи и очистить частичные файлы |
| Массовые операции API и UI | Backend, frontend, проверяющий | API и браузерные сценарии проверены | API принимает максимум 100 записей, выдаёт причины LEASE_BUSY, VERSION_CONFLICT, IN_TRASH, NOT_FOUND; повторы не дублируют изменения. В браузере проверены теги, split, корзина, подтверждение, пропуск занятой записи и показ причин | d7777c9 | Проверить большие выборки с разными результатами и пагинацией |
| Интерфейс, мобильная доступность и локаль | Frontend, дизайн-проверяющий, ведущий | Переключение языка и мобильная доступность проверены частично; полнота перевода не пройдена | Коммит 38b715d: цели шапки от 44 px, клавиатурный фокус, reduced motion, контраст светлой темы. Коммит 1054cd0: статусы, фильтр, корзина и список сразу переключаются RU/EN. В браузере 320 и 390 px без горизонтального переполнения; 593/593 тестов, tsc --noEmit и Vite build прошли. В текущем поиске исходников найдены непереведённые пустые состояния и aria-label в DataGrid, FilterBar, InspectorPanel, MessageCard, Quality, Generate, Export и Settings | 1054cd0 | Локализовать найденные подписи и повторить GUI проверку ошибок, пустых состояний, тем, клавиатуры и узкого экрана |
| Форматы и лицензии | Проверяющий, ведущий | 28 комбинаций сформированы и скачаны; trainer-ы и часть лицензионной сверки открыты | На синтетических диалогах проверены SFT 9, DPO 8, KTO 6 и RL 5 комбинаций; 7 неподдерживаемых сочетаний отклонены с 422 FORMAT_UNSUPPORTED. Проверены файлы и warnings о потерях reasoning/tool links/weights/multiturn. Trainer-ы не запускались. В лицензионном снимке psycopg-binary отмечен как LGPL-3.0-only и требует проверки обязательств распространения; OS/base image BOM тоже требует сверки | d7777c9 | Завершить лицензионную оценку и, если необходимо, проверить экспорт на версиях целевых trainer-ов |
| Безопасность и итоговая приёмка | Проверяющий, security, ведущий | Основные API контроли проверены, acceptance не завершена | CSRF и foreign Origin отклоняются; статический просмотр маршрутов и worker не выявил подтверждённого обхода прав. Живая PostgreSQL использована для конкуренции, аккаунтов, ссылок и корзины | 53b44dd | Закрыть оставшиеся сценарии выше, повторно проверить чистый запуск/перезапуск и сделать итоговый push |

## Проверенный этап: снимок имени в экспорте

- При постановке задания сохраняется имя проекта. Переименование до запуска worker не меняет уже подготовленный снимок. Ранее поставленные задания без сохранённого имени остаются совместимыми. Код: `e139ca8` (Luna).
- Независимая проверка Terra: 17 из 17 модульных тестов с SQLite. Дополнительно проверено содержимое ZIP LLaMA-Factory при переименовании, при новом задании и при обработке старого задания без сохранённого имени. Очередь с PostgreSQL и Compose в этом проходе не запускалась.
- Следующее: принять серверный импорт и отдельное ограничение на окончательное удаление проекта. По ТЗ окончательно удалять весь проект должен только владелец; права удаления отдельных диалогов не меняются.

## Проверенный этап: окончательное удаление проекта

- Окончательно удалить весь проект может только владелец. Администратор сохраняет просмотр осиротевшего проекта и может восстановить его с назначением владельца. Права на удаление отдельных диалогов не менялись.
- Независимая приёмка `116cc42`: 21 модульный тест прошёл. В ветке реализации также прошли сборочные проверки frontend: 593 теста и проверка типов. Живой PostgreSQL и браузер в этой приёмке не проверялись.

## Проверенный этап: серверный импорт

- Предпросмотр отправляет данные в серверный датасет выбранного проекта. Поддерживаемые типы и метаданные сохраняются. Повтор по сбою восстанавливает прежнее задание, а явная новая попытка получает новый ключ; подтверждённые частичные итоги остаются видимыми.
- Независимая приёмка `a005f67`: четыре целевых теста и проверка типов. После интеграции прошли 597 frontend-тестов и проверка типов. Фактический импорт через браузер и работающую очередь PostgreSQL в этом проходе не проверялись.

## Проверенный этап: серверное качество и аналитика

- Обе страницы показывают данные выбранного серверного проекта. Загрузка ограничена 25 записями за страницу; содержимое диалога запрашивается при выборе. Серверный режим не меняет записи, прежний локальный путь сохранён.
- Независимая приёмка `b45cd22`: четыре целевых теста и проверка типов. Аналитика явно показывает статистику страницы, а не всего проекта. Полный серверный агрегат и проверка в браузере остаются отдельными задачами.

## Проверенный этап: серверный агрегат аналитики

- API `2d6fdc0` возвращает число записей и распределения по статусам и типам по всему выбранному проекту без передачи тел диалогов. Удалённые записи не учитываются.
- Независимая приёмка: два целевых теста и компиляция запроса для PostgreSQL и SQLite. После интеграции прошли 25 backend-тестов. Живой PostgreSQL не запускался. Следующий этап: вывести эти значения в интерфейсе, отдельно от статистики страницы.

## Проверенный этап: итоговые показатели в аналитике

- Аналитика показывает число записей и распределения по статусам и типам по всему серверному проекту. Статистика текущей страницы подписана отдельно. Есть состояния загрузки, ошибки и пустого проекта.
- Независимая приёмка `5d4e667`: два целевых теста и проверка типов. Живой браузер и PostgreSQL не запускались.

## Проверенный этап: локализация фильтров и инспектора

- RU/EN подписи и доступные названия в фильтрах датасета и инспекторе сообщений используют словарь. Новые подписи не меняют действия редактора.
- Независимая приёмка `71f6176`: значения ключей и проверка типов. DataGrid остаётся отдельной задачей; ручной браузерный чеклист не выдаётся за пройденный.

## Проверенный этап: серверная синтетическая генерация

- Новый синтетический диалог можно сохранить в выбранном серверном SFT-проекте. Ключ остаётся в браузере, результат не попадает в локальный кэш. Неопределённый ответ сервера показан отдельно, без автоматического повторного создания.
- Независимая приёмка `37619c0`: 46 синтетических тестов и проверка типов. Реальный провайдер и браузерный стенд не запускались. Остальные режимы генерации не входят в этот этап.

## Проверенный этап: локализация таблицы датасета

- Подписи выбора, заголовки и состояния таблицы используют RU/EN словарь. Загрузка объявляется через role=status; сортировка и пагинация не менялись.
- Независимая приёмка `b653b91`: два теста локализации и проверка типов. Отдельный синтетический прогон импорта и аналитики на `cafd882` записал два SFT-диалога и подтвердил их подсчёт. Живой PostgreSQL и браузер не запускались.

## Проверенный этап: раздельные режимы генерации

- В серверном SFT-проекте локальные улучшение, пары предпочтений и оценка не подменяют работу с общим набором. Они доступны при явном выборе браузерного назначения. Серверное создание синтетического диалога сохранено.
- Независимая приёмка `1eb2ee7`: четыре целевых теста и проверка типов. Остаются сквозной прогон с Compose/PostgreSQL и подключение остальных режимов к серверным данным.

Пользовательский файл CoDataForge-review-prompt.md остаётся локальным и не входит в коммиты.


## Проверенный этап: отчёт импорта

- В исправлении e3fefc6 API и полный JSON-отчёт возвращают число импортированных строк. Для старых заданий неизвестный счётчик не выдаётся за ноль.
- Независимая проверка: прошли 28 backend-тестов. На отдельном облачном PostgreSQL 16.2 проверены частичный, успешный и нулевой импорт, номера ошибок, скачивание отчёта и повтор после остановки воркера. После перезапуска сохранено ровно 400 записей, без дублей.
- На базе 8733940 отдельно проверены параллельное сохранение двух диалогов, запрет второго захвата в другой вкладке и неизменный снимок экспорта. Браузер и Docker Compose пока не проверены.


## Проверенный этап: язык нового аккаунта

- В исправлении 4eaa8e9 регистрация сохраняет выбранный язык. Совместимый запрос без языка по-прежнему создаёт аккаунт с en.
- Независимое ревью: 30 backend-тестов и два подтеста. На облачном PostgreSQL и Chromium проверены RU на 390 и 320 px и EN на 1440 и 1024 px: регистрация, обновление страницы и вход из чистого браузерного контекста. Запрос без языка вернул en, неподдерживаемый fr вернул 422.


## Проверенный этап: загрузка списка диалогов

- В исправлении 548ab49 устаревшие ответы поиска и дозагрузки больше не обновляют новый список. Ошибка первой страницы отделена от пустого результата, повтор дозагрузки сохраняет её курсор.
- Terra отдельно проверила четыре теста загрузчика и TypeScript. На Chromium с облачным PostgreSQL пройдены сценарии EN при 1440 px и RU при 390 px с контролируемыми задержкой и ошибками ответов списка. Права и выбор при переходе между проектами остаются отдельной проверкой.


## Проверенный этап: роли в карточках и восстановление проекта

- В исправлении 4949b4c список проекта и детали согласованы для администратора, действия на карточках соответствуют роли, прежний участник, назначенный владельцем из серверной корзины, не дублируется.
- Независимая Terra: 25 направленных backend-тестов и 4 frontend-теста карточек. Облачный Chromium проверил реальные меню для пяти сессий, PostgreSQL — восстановление при двух параллельных запросах: победитель один, бывший читатель показан ровно один раз как владелец, другой участник сохранён.


## Проверенный этап: серверная матрица и Alpaca DPO

- Матрица backend проверяет 32 поддержанные и 8 неподдерживаемых комбинаций. Отдельные маркеры выявляют перестановку записей между train, validation и test.
- Alpaca DPO теперь экспортирует chosen, а не старый ответ assistant из prompt, и на сервере выдаёт предупреждение о потере rejected. В клиентском Alpaca тоже исправлен выбор ответа; явное клиентское сообщение о потере rejected остаётся отдельной задачей.
- Независимая Terra сверила ZIP-фикстуры, 9 backend-тестов форматов, 137 направленных frontend-тестов, полный набор 615 frontend-тестов и сборку. Проверена сериализация, не запуск тренеров.


## Проверенный этап: конфигурация Docker Compose

- Исправление 12dddc9 сохраняет loopback в базовом запуске, удаляет публикацию порта в proxy override, уравнивает restart базы с долгоживущими сервисами и передаёт CDF_SESSION_DAYS. Минимальная версия Compose 2.24.4.
- Независимая Terra приняла конфигурацию. В облаке официальный Compose CLI v2.24.4 реально проверил обе разрешённые конфигурации: loopback/без портов, политики restart и CDF_SESSION_DAYS 30/41.
- Контейнеры не запускались. Сборка образов и сквозной прокси, миграции и перезапуск через Compose остаются отдельной приёмкой.


## Проверенный этап: снимок и очередь сохранений редактора

- Редактор сверяет тело и версию после захвата аренды, игнорирует устаревшее обновление версии, не отправляет заведомо конфликтующую следующую запись и освобождает уже полученную аренду при закрытии во время подтверждающего чтения.
- Независимая Terra проверила 8 React-регрессий. Три из них упали на предыдущем кандидате. В облачном Chromium с PostgreSQL проверены создание, автосохранение, закрытие и повторное открытие с точным текстом.
- Продвинутые сценарии непосредственно в браузере (задержанный heartbeat, idle, закрытие маршрутом) не считаются принятыми этим прогоном.


## Проверенный этап: владение заданиями воркера

- На PostgreSQL один потребитель держит блокировку в своей сессии. Второй не возвращает живые задания в очередь; после потери соединения прежний worker не переподключается без владения. Для первой установки нужно остановить все старые worker; transaction pooling для worker не поддерживается.
- Независимая Terra приняла синтетическое покрытие. На реальном облачном PostgreSQL 16.2 прошли два теста финального сценария: конкуренция процессов, аварийная остановка, потеря сессии, повторные receipt без дублей и содержимое экспортного файла. Документированный интервал проверки соединения относится только к тесту, не к production SLA.
- Graceful shutdown, прерванный экспорт и многохостовое общее хранилище остаются непроверенными.


## Проверенный этап: сохранение темы в профиле

- Четыре переключателя используют общую очередь; отложенный выбор привязан к текущей публичной сессии. Обычный отказ показывает реальный откат, ошибка сессии сообщает, что выбор не сохранён, и не запускает повтор.
- Terra приняла контракт и тесты; интегрированный main прошёл TypeScript, 644 frontend-теста и 51 backend-тест (отдельный сценарий PostgreSQL worker пропущен локально и уже прошёл в облаке).
- Chromium/PostgreSQL: после единичного ответа 403 в первом мобильном прогоне четыре повторных прогона на 1440/390 прошли сохранение, обновление, новый браузерный контекст и штатный откат при сетевой ошибке. Причину одиночного 403 не установили; это отдельный пункт проверки, не гарантия отсутствия редких ошибок.


## Проверенный этап: сообщения об ошибках импорта

- Краткий, постраничный и полный отчёты возвращают совместимый публичный INVALID_RECORD. Тексты выбираются из контролируемых объяснений, старый произвольный текст не возвращается. Номера строк и счётчики сохранены.
- Независимая Terra проверила на 501 синтетической строке два пакета скачивания, страницы и счётчики. Облачный PostgreSQL и worker отдельно подтвердили 2 импортированные записи и 120 ошибочных строк во всех данных скачиваемого отчёта, включая прежний публичный код.
- Автоматическое восстановление полного отчёта через UI не включено: следующая приёмка должна подтвердить общий лимит опросов и ручное продолжение новой длительной задачи.

## SFT editor save follow-up

Base: `4559f08ca9e86e3744acbdb1f75172624a44431a`
Branch: `task/sft-save-switch`

- Removed the `useBlocker` hook from `DatasetPage`: the app uses `HashRouter`, so data-router-only blocking crashed when opening the dataset page.
- Switching conversations, New, Trash/Current conversations, and Close continue to go through the editor leave flow and flush before changing the row. Failed flushes clear the stale destination; a subsequent Close targets the list.
- Trash is disabled for the currently open conversation; bulk Trash excludes that active conversation while allowing other selected records.
- Sidebar navigation to Export does not flush or block. Close or save the editor before opening Export. Hard unload and other bypasses rely only on the local recovery draft and do not guarantee a server flush.
- Added a render test mounting `DatasetPage` under `HashRouter`. Focused Vitest run: 13 passed; `tsc --noEmit` passed. Real Chromium/PostgreSQL verification is pending.

- The same Chromium/PostgreSQL test on 18fbf18 did not send a save; 71c17b5 waits for PATCH, a 503 keeps A active, and retry successfully saves before Export.
- Ready JSONL was checked in that sidebar flow.


## Acceptance milestone — 2026-12-20

- SFT editor: tested fast session switching, delayed saves and 503 recovery, export navigation, and explicit same-browser draft recovery after the edit lock expires. Local recovery is not a server save.
- Import reports: on Chromium with PostgreSQL and the worker, EN desktop and RU mobile imported 2 rows and downloaded all 120 safe row errors. A simulated HTTP 503 followed by Retry resumed the same receipt without another upload/enqueue. Reopening the terminal receipt did not poll it again.
- Quality: Chromium and PostgreSQL scanned 107 records and found the expected duplicate group across pages. Unit checks cover cancellation and the response-byte budget; incomplete scans are marked as such.
- Worker lifecycle: PostgreSQL 16.2 smoke verified active-upload retention, resumed deletion, and stable repeated cancellation; the existing separate competing-worker/crash test passed. Simultaneous cleanup and enqueue were not exercised together in the smoke.
- Editor history/tool JSON and idle/checkpoint handling: focused and integrated checks passed; invalid intermediate tool JSON stays editable and blocks server save until valid. Export serialization: missing KTO labels stay absent in canonical formats and are omitted with bilingual loss notices in trainer bundles; actual trainer execution remains unverified.
- Compose smoke/restore runbook: static review, PowerShell parse, and fail-fast mocks passed; no Docker containers or live restore were exercised in this round.
- Project palette and Dashboard: normal navigation waits for editor save; real Chromium/PostgreSQL runs verified the Dashboard and same-account palette path, including delayed save and stale project title suppression. Defensive session scoping and request cancellation checked with synthetic mounted tests.
- Job retries: live PostgreSQL 16.2 returned one receipt per burst of identical export requests (3 x 4), independently confirmed exactly 3 server job rows and HTTP 409 for each changed filter. Import retry and legacy options are covered by targeted functional tests.
- Export failure responses are limited to public error codes, including historical job rows; import reports and export warnings retain their structured fields.

## Acceptance supplement — confirmation through 2026-12-20

- **GitHub main reference:** the project owner independently confirmed that `main` pointed to `ecce9bc8eb7e25ea44b26602bee467fccaabdaf7` on 2026-12-20. This is owner-provided confirmation; this work did not perform the remote query. It does not establish the remote branch head after that date.
- **DPO/KTO/RL authoring:** on the exact `ecce9bc8eb7e25ea44b26602bee467fccaabdaf7` source, real Chromium + PostgreSQL 16.2 + API + worker passed normal UI create/edit/close-save/reload-reopen/Ready/JSONL download flows for DPO, KTO and RL. The normal preference default was checked; explicit KTO `false` and the RL answer were preserved. Trainer execution was not performed. These results cover the named ordinary flows, not the full role/error matrix.
- **Export idempotency:** on `e6dc9a4`, three bursts of four identical export requests each yielded one job per burst. Changing the selected set from Ready to Draft returned HTTP 409. This supplements the already recorded palette and retry evidence; it does not expand it to other job types or filter combinations.

## Browser and benchmark acceptance

- On 48ba0f1, real Chromium/PostgreSQL 16.2 confirmed EN1440 and RU390/320 import guidance and server export (Ready by default, Draft and Review by keyboard, exact records); two owner tabs showed presence and one restored plus one already restored result. Integration passed 711 frontend tests, typecheck and 82 backend tests, with one PG-only test skipped locally. Share boundaries were reviewed statically, not replayed.
- On de8e72e, Chromium/PostgreSQL 16.2 confirmed project defaults, no-template creation, independent saved snapshots, and a real worker JSONL artifact retaining definitions and tool linkage from the editor. Upgrade 0011 to 0012 preserved an existing synthetic project with empty presets.
- On 093a5c5 in disposable PostgreSQL 16.2 with SCRAM, search at 10,000 synthetic rows had median 32.106/30.773/40.846 ms at limits 10/50/100 (five samples each). Export including download took 1.464 s for 1,747,780 bytes. Only one row was imported per fixture size; no benchmark databases remained. This is a serial local result, not production throughput.

## Responsive settings and training formats

- On exact d601f1f, Chromium with disposable PostgreSQL 16.2 passed 549 browser assertions over English and Russian, light and dark, and 1440/1024/390/320 px. A normal locale PATCH saved Russian, and an open SFT editor kept the same textbox and draft text while labels changed. This is not a 200% desktop zoom result. Integrated suite: 725 frontend tests and typecheck, 96 backend passed and one PostgreSQL-only test skipped in the Windows suite.
- Normal server export at bd1d4bd kept one accepted job across a reload while queued and another reload after completion, then downloaded the artifact for the same ID. No repeat POST. Regression tests published at c97b6b3.
- TRL candidate 71f956a independently checked 32 structural export combinations, four TRL JSONL inputs in Datasets, and SFT/DPO/KTO preprocessing on local synthetic data using TRL 1.5.1. SFT starter sets packing=False. Zero message weight is retained in JSONL metadata but the starter does not apply it as a loss mask; the export warns on both browser and server paths. This is not a model training run or a GRPO preprocessing check. At the time of that TRL check, live Compose, restore, and internal 200% zoom were still open; see the later release evidence below.

## Release evidence supplement — public base 9a4b6c9

- Public evidence base: `9a4b6c98f5add9a713961b363372c409c3f85dfb`. The owner/member UI is now published on `main` as [`87fb975`](https://github.com/slavapmk/CoDataForge/commit/87fb975a2110bed94e73d1612df1f0582221b57a); its Git tree is identical to tested candidate `717ee7b0dcd80fba3b7a01abb2b996b0ef17eadd`. The separate Docker workflow stays on its test branch.
- Published-source browser evidence at `d601f1f` (ancestor of the public base): 549 real Chromium assertions across EN/RU, light/dark, and 1440/1024/390/320 CSS px. Changing locale preserved the same open draft. This is not native 200% zoom.
- Native browser `getZoom=2.0` was checked only on landing and unauthenticated shell: 1280×800 produced a 640×400 working viewport with no overflow. Basic Tab/Shift+Tab passed. Visibility of form focus rings was not confirmed. Internal pages were not tested at native zoom.
- On exact public base `9a4b6c98f5add9a713961b363372c409c3f85dfb`, PostgreSQL + Chromium passed normal owner UI create, role grant/transfer and project trash/restore via API; editor save and reader visibility; exact record after restore.
- TRL/export checks on `9a4b6c9`: 32 structural pairs, four TRL JSONL inputs read by Datasets, and real local CPU preprocessing/collator checks for SFT/DPO/KTO. GRPO was ingestion only. No training or GPU run. Weight zero remains stored but is not applied as a starter loss mask; packing is disabled.
- Independently accepted member UI candidate `717ee7b0dcd80fba3b7a01abb2b996b0ef17eadd` has exact UI and PostgreSQL live passes plus separate independent review: EN owner adds and changes role; RU co-owner adds, changes another co-owner, and removes them at 390 px; states survive reload. Share links and different projects were tested separately. Delayed response A did not appear in B; Back closes transfer dialog; Cancel does not transfer; after confirm and re-login both roles hold. This source tree is published at `87fb975a2110bed94e73d1612df1f0582221b57a`; that GitHub commit was verified after the fast-forward.
- Separate [GitHub Actions run #1](https://github.com/slavapmk/CoDataForge/actions/runs/50674839437) succeeded on test-branch commit `8718107879626b942d6debb0f7a2501ad82f4f03`, with the exact tree of independently reviewed `ab82855cf28d818deb2de77e14bfc94b73bcb0f5`. The log confirms same-origin login, a synthetic record and JSONL export, restart persistence, and restore into separate volumes with byte-identical export. External TLS and real deployment were not tested. The test workflow was not merged into `main`.


## Cloud follow-through — public source 82aac26

- On exact code-identical source `82aac2607c9495a0a9f55bba9a344e79a0618aa5`, disposable PostgreSQL 16.2 ordinary API verified named owner-view and co-owner edit/export shares, anonymous read, authenticated edit with lease and save, two viewer tabs and editor heartbeat in distinct contexts, normal account role/list, and a real worker `succeeded` JSONL job. UI, tab closure/expiry, refusal and security scenarios were not exercised.
- A temporary loopback Python HTTPS proxy and per-client CA exercised the normal Uvicorn API with PostgreSQL 16.2 and SCRAM. Registration, logout/login, Secure session and CSRF cookies, HttpOnly session cookie, login change with unchanged ID and project membership, and password change with the current session retained all passed. This did not exercise NGINX, browser UI or external HTTPS.
- The ordinary API on the same source revision passed project succession on synthetic self-deletion (active co-owner by stable ID when timestamps tie, then editor when no co-owner exists), author attribution after self-deletion, orphan project in server trash, and normal administrator inspection, restoration and deletion of a synthetic account. Browser UI and author attribution after admin deletion were not checked.
- This revision's backend export produced the TRL RL JSONL with four synthetic rows. Datasets 5.2.0 and GRPOTrainer 1.5.1 with PyTorch 2.16.0+cpu kept prompt/answer paired; the real trainer reward path returned [1, 1, 1, 1] for matching completions and [0, 0, 0, 0] for nonmatching ones. The completions were supplied, not generated by the model. No training loop, optimizer step, GPU or external model weights were used. The backend relies on the tested TRL default remove_unused_columns=False; frontend sets it explicitly.
- Internal screens were not verified at native tab zoom 200%. The full browser could not start the extension-based test with its sandbox intact; the separate landing/unauthenticated-shell proof is the extent of validated native zoom.

## Browser acceptance supplement — public main 47b2105

- [Shared editor acceptance](https://github.com/slavapmk/CoDataForge/actions/runs/50691174180) passed in Chromium against Docker and real PostgreSQL on isolated commit `0a5bec8af0128095f05e05eced0dd38d85a7b868`. Its product files match the later published `c018f93ddb9cf3a5a1a9ba52643b39dc19ea8693` (tree `fa3dfda31f0568c7fab945b51f6baf71335c6571`). A permitted edit link opened a draft, obtained an edit lock, saved a change and showed it after closing and reopening the editor; an ordinary API read confirmed persistence. Owner save/reopen and guest read also passed. The separate regression job passed 27 tests, including the StrictMode edit-lock regression.
- [Account lifecycle acceptance](https://github.com/slavapmk/CoDataForge/actions/runs/50700117925) passed in Chromium against Docker and real PostgreSQL on isolated commit `5a9bf8623b2ca2dd39a9c8091a19d778c48a63b2`. Its product files match the later published `47b21053b6405dc2e507669eb33c21610f826d9b` (tree `c2c7da10a427897dbe70b0196e6dbb3536d72dce`). The browser covered login and password changes with fresh sign-ins and the Editor role retained, ordinary self-deletion with a co-owner becoming Owner, first administrator sign-in and setup, and assignment/restoration of an orphan project from Server trash. The assigned owner then signed in and opened the restored project. Two AuthGate tests and TypeScript checking also passed. Synthetic account registration, project creation and membership setup were API fixtures, not UI checks.
- These workflows stay on their isolated test branches. Neither run deployed the product or tested external TLS or native 200% zoom on internal screens. Earlier API-only cases retain their original scope.

## Native 200% zoom — desktop Chrome

- [Isolated run 50703736353](https://github.com/slavapmk/CoDataForge/actions/runs/50703736353) passed on test commit `b1b9708a204629b7271d85d150326f56ac8a43db`. Its only changes from public `a6fae3397e3ca38c8b7260f6fe361771e9a196ea` were the separate workflow and smoke script. No runtime code or deployment changed.
- The hosted Linux runner used desktop Chrome in Xvfb with normal sandboxing and an OS keyboard shortcut, not CSS zoom or viewport emulation. At a fixed 1440×1000 window, the device-pixel ratio and effective CSS viewport-width ratio both measured 2.000 on the signed-in dashboard, open draft conversation editor, and Settings. The 40 assertions included setup and checks of named controls, document-level horizontal overflow and whether Tab reached a visible, enabled focus target on each screen.
- This is one environment and a synthetic positive path, not app-wide zoom, a full keyboard/focus-ring audit, or WCAG certification. Other screens, browser configurations and exceptional states remain outside this run.

## Runtime image inventory — isolated evidence

- [Run 50705587586](https://github.com/slavapmk/CoDataForge/actions/runs/50705587586) used test commit `a56bda5bcf5d930a7a667b1c8b84de69a40d4a38` and checked out published source `4a8144104be70bc5b909b236b5dd05baa7052188` for in-run Compose builds of the API, worker, and frontend. It cataloged the three local images, without starting services, pushing images, deploying, or scanning for vulnerabilities.
- The four-file filtered artifact `runtime-image-license-inventory` (ID `17397942455`, SHA-256 `ae732a2bbf5779658dd8fef1022c9192894ece634e6ffcf94ee9fb1d9757c9d8`) was downloaded and its hashes checked against the run and the exact source inputs. API and worker had the same Docker image ID, `sha256:29ce70663aaecaba6d80c9347d5fbb3449915b11b190672b64f7ce4b83f0bfd3`, and the same package metadata except for the image label. The frontend ID was `sha256:57b828c7a514bb60abe7c96690e4ed21763235b62a2a151925fd7a848daf1c56`.
- Excluding the image-level row, the API and worker inventories each contained 128 package records (120 with an asserted license), and the frontend inventory contained 68 (68 with an asserted license). An asserted value is scanner output, not a legal conclusion. Database and migration images, exact npm contributions to the shipped browser bundle, and complete license reconciliation were outside the run. This records an isolated build, not a deployed or redistributed image. The isolated workflow was not merged into main.
