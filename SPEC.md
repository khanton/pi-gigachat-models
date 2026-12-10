# SPEC — расширение провайдера по GigaChat API

Источник истины: официальная OpenAPI-спецификация GigaChat
(<https://developers.sber.ru/docs/files/openapi/gigachat/api.yml>, `openapi: 3.1.1`,
`info.version: 1.0.0`, 15 путей).

Документ описывает семь доработок провайдера `pi-gigachat-models`. Каждый раздел
самодостаточен: что даёт, какой участок API используется, что меняется в коде,
какие тесты нужны и по каким критериям работа считается принятой.

## Сводка

| № | Возможность | Объём | Приоритет | Риск |
|---|---|---|---|---|
| 1 | Заголовки трассировки `X-Request-ID` / `X-Session-ID` / `X-Client-ID` | 0.5 дня | высокий (дёшево) | низкий |
| 2 | Команда `/balance` (остаток токенов) | 0.5–1 день | высокий | низкий |
| 3 | Генерация изображений как pi-модель `image` | 1.5 дня | высокий | средний (нужен доступ к `image_generate`) |
| 4 | Протокол v2: параллельные функции, `ranker_options`, состояние инструментов | 2–3 дня | высокий (качество агента) | высокий |
| 5 | Дедупликация и очистка хранилища файлов | 0.5 дня | средний | низкий |
| 6 | Валидация описаний функций (`/functions/validate`) | 0.5 дня | средний | низкий |
| 7 | Структурированный вывод `response_format` (документация + passthrough) | 0.2 дня | низкий | нет |

Порядок внедрения (каждый шаг самостоятельный релиз):

1. Фаза A: п. 1, 2, 6 — только новые файлы и заголовки, v1-протокол не трогаем.
2. Фаза B: п. 5, 3 — сначала полный клиент хранилища файлов, поверх него генерация изображений.
3. Фаза C: п. 4 — переключение на v2 с сохранением v1 как fallback.
4. Фаза D: п. 7 — документация.

Общие требования для всех пунктов:

- новые модули — `src/*.ts` с заголовочным комментарием в стиле существующих;
- инъекция `fetchImpl` и `signal` для тестируемости, как в `src/files.ts`;
- `npm run typecheck`, `npm run lint`, `npm test` зелёные; тесты не ходят в сеть;
- README обновляется в том же коммите, что и код.

---

## 1. Заголовки трассировки

### Цель
Спека объявляет `X-Request-ID`, `X-Session-ID`, `X-Client-ID` на всех методах.
GigaChat использует их для журналирования и разбора инцидентов; сейчас провайдер
шлёт только `User-Agent` и `Authorization`, поэтому в консоли GigaChat запросы
не сгруппированы ни по сессии, ни по запросу.

### API
| Заголовок | Смысл по спеке | Источник значения |
|---|---|---|
| `X-Request-ID` | произвольный id запроса (UUIDv4, если не передан — сгенерирует сам) | `crypto.randomUUID()` на каждый HTTP-запрос |
| `X-Session-ID` | произвольный id сессии | `options.sessionId` из `SimpleStreamOptions`; не отправляется, если pi его не дал |
| `X-Client-ID` | произвольный id пользователя, влияет на доступ к файлам | новая переменная окружения `GIGACHAT_CLIENT_ID`; по умолчанию не отправляется |

Важное следствие из спеки: если `X-Client-ID` был передан при генерации
изображения, тот же заголовок обязателен при скачивании
`GET /files/{file_id}/content`. Поэтому `X-Client-ID` должен идти через общий
хелпер, а не через `requestHeaders` в `src/stream.ts`.

### Изменения в коде
- новый `src/headers.ts`:
  - `export interface GigaChatHeaderOptions { apiKey: string; requestId?: string; sessionId?: string; clientId?: string; overrides?: Record<string, string | null> }`;
  - `export function gigaChatHeaders(options): Record<string, string>` — собирает
    `Content-Type`/`Accept` не задаёт (их задаёт вызывающий), а базовый набор:
    `User-Agent`, `Authorization: Bearer …`, `X-Request-ID`, `X-Session-ID`,
    `X-Client-ID`, затем применяет `overrides` по регистронезависимому
    сравнению (переиспользовать логику `requestHeaders` из `src/stream.ts`);
  - `export function requestId(): string` — обёртка над `crypto.randomUUID()`.
- `src/stream.ts`: `requestHeaders` делегирует в `gigaChatHeaders`, добавляя
  `Content-Type`/`Accept`/`Cache-Control`; `sessionId` берётся из `options`.
- `src/files.ts`: `uploadImage` собирает заголовки тем же хелпером
  (`sessionId`/`clientId` из `UploadImageOptions`).
- `src/models.ts`: `discoverModels` добавляет `X-Request-ID`.
- `src/constants.ts`: `ENV.clientId = "GIGACHAT_CLIENT_ID"`; `readProcessEnv`
  уже читает окружение, дополнительная логика не нужна.

### Тесты
- `test/headers.test.ts`: набор заголовков с полным набором опций; отсутствие
  `X-Session-ID`/`X-Client-ID`, когда значения не заданы; `overrides` с
  `null` удаляет заголовок; регистронезависимое переопределение
  `authorization`; `X-Request-ID` — валидный UUID и уникален между вызовами.
- `test/stream.test.ts`: запрос уходит с `X-Session-ID` из `options.sessionId`
  и с `X-Request-ID`; существующий тест на header overrides остаётся зелёным.
- `test/files.test.ts`: загрузка идёт с `X-Request-ID`, `X-Client-ID`
  пробрасывается.

### Acceptance
- [ ] каждый HTTP-запрос провайдера (чат, `/files`, `/models`, `/balance`) несёт
      `X-Request-ID` в формате UUIDv4;
- [ ] `X-Session-ID` отправляется только при наличии `options.sessionId`;
- [ ] `X-Client-ID` отправляется только при заданном `GIGACHAT_CLIENT_ID`;
- [ ] `overrides` по-прежнему могут заменить или удалить любой заголовок,
      включая новые;
- [ ] README: таблица переменных окружения дополнена `GIGACHAT_CLIENT_ID`.

### Риски
- Слишком «шумный» UUID на каждый запрос усложняет сравнение логов у
  пользователя; частично решается тем, что `X-Session-ID` даёт группировку.
- Если pi переиспользует `sessionId` между сессиями, GigaChat сгруппирует
  лишнее; это не ошибка, но стоит упомянуть в README.

---

## 2. Команда `/balance`

### Цель
Показать пользователю остаток токенов по каждой модели прямо в pi, не открывая
консоль GigaChat. Полезно при работе на пакетах токенов и при отладке
исчерпания квоты.

### API
`GET /balance` → `200`

```json
{ "balance": [ { "usage": "GigaChat", "value": 100500 } ] }
```

- `403` — оплата по схеме pay-as-you-go, остатка нет; это не ошибка провайдера,
  а осмысленный ответ пользователю;
- `401` — токен истёк, стандартное сообщение провайдера.

### Изменения в коде
- новый `src/balance.ts`:
  - `export interface BalanceEntry { usage: string; value: number }`;
  - `export interface BalanceOptions { baseUrl: string; apiKey: string; fetchImpl?: typeof fetch; signal?: AbortSignal; clientId?: string }`;
  - `export async function fetchBalance(options): Promise<BalanceEntry[]>` —
    разбор по образцу `uploadImage` (не-200 → ошибка с телом ответа в 300
    символах), отсутствующий `balance` → `[]`;
  - `export function formatBalance(entries): string` — строки
    `GigaChat: 100 500 токенов`, `embeddings: 12 000 токенов`; форматирование
    чисел через `Intl.NumberFormat("ru-RU")`.
- `src/index.ts`: в `gigachat(pi)` после `registerProvider` —

  ```ts
  pi.registerCommand("balance", {
    description: "Показать остаток токенов GigaChat",
    handler: async (_args, ctx) => { … },
  });
  ```

  Логика: `const apiKey = await ctx.modelRegistry.getApiKeyForProvider(PROVIDER_ID)`;
  нет ключа → `ctx.ui.notify("Нет ключа авторизации GigaChat. Запустите /login gigachat.", "warning")`;
  иначе `fetchBalance` с `ctx.signal` и `ctx.ui.notify(…, "info")`. 403 →
  `notify` с текстом «доступна только для пакетов токенов; при pay-as-you-go остатка нет».
- `src/constants.ts`: сообщение об ошибке 403 в одном месте, чтобы не дублировать
  строку между тестом и кодом.

### Тесты
- `test/balance.test.ts`: успешный ответ и форматирование; пустой/отсутствующий
  `balance`; 403 → текст про пакеты токенов; 401 → текст про `/login`;
  не-JSON тело; `X-Request-ID` присутствует.
- `test/index.test.ts` (или дополнение к `test/models.test.ts`): команда
  регистрируется один раз с именем `balance`; handler без ключа вызывает
  `ui.notify` с предупреждением и не делает сетевых запросов.

### Acceptance
- [ ] `/balance` печатает остаток по каждой модели без выхода из pi;
- [ ] при 403 пользователь видит объяснение, а не стектрейс;
- [ ] без сохранённого ключа команда не делает запросов и подсказывает `/login`;
- [ ] команда использует тот же `baseUrl`, что и чат (включая
      `GIGACHAT_BASE_URL`);
- [ ] README: команда описана в разделе про использование.

### Вне области
`POST /tokens/count` (точный подсчёт токенов) — pi не имеет хука подсчёта для
провайдера, а отдельная команда даёт мало пользы. При появлении хука вернуться.

---

## 3. Генерация изображений (pi image-модель)

### Цель
GigaChat умеет генерировать изображения встроенной функцией `image_generate`
(модель Кандинского). В pi есть готовый контракт image-моделей:
`createProvider({ images })` + `ImageModel`, который достигается из codemode
(`models.generateImages(...)`) и из расширений
(`ctx.modelRegistry.generateImages()`). После этой доработки картинку можно
получить из pi, не выходя из агента.

### API
Запрос: `POST /v2/chat/completions`

```json
{
  "model": "GigaChat-2-Max",
  "messages": [{ "role": "user", "content": [{ "text": "Розовый слон, акварель" }] }],
  "tool_config": { "mode": "auto", "tool_name": "image_generate" },
  "tools": [{ "image_generate": {} }]
}
```

Ответ (не-стримовый): `messages[].content[]` содержит `text` и
`files: [{ target: "image" | "audio" | "3dmodel", id }]`. Содержимое файла
забирается `GET /files/{file_id}/content` (`application/octet-stream`), MIME —
из `GET /files/{file}` (`File.meta`/`filename`).

### Изменения в коде
- новый `src/imagegen.ts`:
  - `export const IMAGE_API_ID = "gigachat-images"`;
  - `export const gigachatImageModel = (baseUrl: string): ImageModel<typeof IMAGE_API_ID> => ({ type: "image", id: "GigaChat-Image", name: "GigaChat Image (Kandinsky)", api: IMAGE_API_ID, provider: PROVIDER_ID, baseUrl, input: ["text", "image"], output: ["image"], cost: { …0 } })`;
  - `export async function generateImages(model, context, options): Promise<AssistantImages>` —
    собирает промпт из `context.input` (`text`-блоки → `content[].text`,
    `image`-блоки → предварительная загрузка через `uploadImages` и
    `content[].files[].id`), вызывает v2 без `stream`, собирает id файлов с
    `target: "image"`, скачивает содержимое и возвращает
    `output: [{ type: "image", data: base64, mimeType }]`; `stopReason` из
    `finish_reason` (`stop` → `"stop"`, `blacklist`/`*_blacklist` → `"error"`
    с текстом, `length` → `"stop"`);
  - `export const gigachatImages = { generateImages };`
- `src/index.ts`: `createProvider({ …, models: [...staticModels(baseUrl), gigachatImageModel(baseUrl)], images: { [IMAGE_API_ID]: gigachatImages } })`.
- `src/files.ts`: добавить `downloadFile(options): Promise<{ data: string; mimeType: string }>`
  (базовый URL тот же, `X-Client-ID` пробрасывается) — нужен и здесь, и в п. 5.
- `src/models.ts`: image-модель не должна попадать в `/model` (pi сам исключает
  не-chat модели), поэтому `staticModels` не меняется; image-модель добавляется
  отдельным элементом массива. Заодно в chat- и image-моделях проставить
  `inputLimits.images` (`maxPerMessage`, `resize.maxBytes` ≈ 15 МБ): pi применит
  их до отправки и не даст превысить лимит GigaChat на изображение.

### Тесты
- `test/imagegen.test.ts`:
  - успешная генерация: проверяется тело v2-запроса (`tool_config`,
    `tools: [{image_generate:{}}]`, `messages[].content[]`), затем два запроса к
    `/files/{id}/content`, результат — `ImageContent` с корректным `mimeType`;
  - ответ без файлов → `stopReason: "error"` и понятный `errorMessage`;
  - `blacklist` → `stopReason: "error"`;
  - вход с image-блоком → предварительный `POST /files` и `content[].files[].id`;
  - прокидывание `X-Client-ID` в скачивание.
- `test/models.test.ts`: провайдер публикует image-модель с
  `type: "image"` и `output: ["image"]`, и она не попадает в список chat-моделей.

### Acceptance
- [ ] `models.getAvailableOfType("image")` содержит `gigachat/GigaChat-Image`
      после `/login gigachat`;
- [ ] `models.generateImages(model, { input: [{ type: "text", text: "…" }] })`
      возвращает `ImageContent`, пригодный для `image()` в codemode;
- [ ] ошибки GigaChat (403 «функция недоступна», `blacklist`, пустой ответ)
      приходят как `stopReason: "error"` с читаемым текстом;
- [ ] генерация использует тот же `baseUrl` и `GIGACHAT_CLIENT_ID`, что и чат;
- [ ] README: раздел «Генерация изображений» с примером codemode-скрипта.

### Риски
- `image_generate` доступен не на всех тарифах → 403 нужно трактовать как
  «функция недоступна в вашем тарифе», а не как ошибку авторизации.
- Скачивание возвращает байты; конвертация в base64 увеличивает память —
  ограничить размер одним изображением (проверять `bytes` из `GET /files/{file}`).
- Сгенерированные файлы остаются в хранилище → чистить в п. 5.

---

## 4. Протокол v2: параллельные функции, ранжирование, состояние

### Цель
v2 — единственный способ получить параллельные вызовы функций (модель
`GigaChat-3-Ultra`) и серверное ранжирование инструментов. У pi в сессии легко
20+ инструментов, и `ranker_options` напрямую влияет на качество выбора.
Дополнительно v2 даёт состояние инструментов (`tool_state_id`), состояние
треда (`thread_id`) и `user_info.timezone`.

### API (отличия от v1)
| Возможность | v1 | v2 |
|---|---|---|
| Сообщения | `content: string` | `content: [{ text }, { files: [{id}] }, { function_result }]` |
| Параметры модели | верхний уровень (`temperature`, `max_tokens`, …) | вложены в `model_options` |
| Инструменты | `functions: [...]` | `tools: [{ functions: { specifications: [...] } }, { image_generate: {} }]` |
| Режим вызова | `function_call: "auto" \| "none" \| { name }` | `tool_config: { mode: "auto"\|"none"\|"forced", function_name?, tool_name? }` |
| Параллельные вызовы | нет | `model_options.parallel_tool_calls: true` (только `GigaChat-3-Ultra`) |
| Результат функции | роль `function`, `content: "<json>"`, `name` | роль `tool`, `content: [{ function_result: { name, result } }]` |
| Состояние | `functions_state_id` в ассистентском сообщении | `tool_state_id` + `message_id`; `thread_id` в ответе |
| Вложения | верхнеуровневый `attachments` | `content[].files[].id` в сообщении пользователя |
| Usage | `prompt_tokens`/`completion_tokens`/`precached_prompt_tokens` | `input_tokens`/`output_tokens`/`input_tokens_details.cached_tokens` (в стриме примеры показывают обе нотации — поддерживать обе) |
| Прочее | — | `ranker_options: { enabled, top_n, embeddings_model }`, `user_info: { timezone }`, `top_logprobs`, `disable_filter`, `unnormalized_history`, `response_format` |

SSE-события v2: `response.message.delta`, `response.message.done`,
`response.tool.in_progress`, `response.tool.completed`. В примерах спеки
`data:` у `.delta`/`.done` совпадает по форме с v1-чанком
(`choices[].delta.content` строкой, `finish_reason`, `usage`), поэтому текущий
парсер `iterateSseData` + `createChunkHandler` переиспользуются; `event:` строки
игнорируются, а `response.tool.*` требуют отдельной ветки.

### Изменения в коде
- `src/constants.ts`: `API_ID_V2 = "gigachat-chat-v2"`, `V2_PATH = "/chat/completions"` (тот же суффикс, другой префикс `/v2`).
- `src/wire.ts`:
  - новые типы `GigaChatV2Request`, `GigaChatV2Message`, `GigaChatV2Tool`;
  - `buildMessagesV2({ messages, attachmentsByIndex })` — конвертация
    транскрипта: текст → `[{ text }]`, изображения → `[{ files: [{ id }] }]`
    после загрузки, результаты инструментов → `[{ function_result: { name, result } }]`,
    ассистентские tool-call'ы → `[{ function_call: { name, arguments } }]` с
    `tool_state_id`;
  - `buildRequestV2({ … })` — сборка тела: `model_options`, `tool_config`
    (`toolChoice === "none"` → `mode: "none"`, иначе `auto`), `tools`,
    `user_info.timezone` из `Intl.DateTimeFormat().resolvedOptions().timeZone`,
    `parallel_tool_calls` из `samplingParams`/модели;
  - `mapUsageV2(usage)` → `Usage` с поддержкой обеих нотаций.
- `src/stream.ts`:
  - выбор протокола: новый `Model.api` (`gigachat-chat-v2`) или флаг в
    `Model.compat`; в `gigaChatStreams` — карта `{ [API_ID]: v1, [API_ID_V2]: v2 }`
    и общий обработчик, различающийся только билдером запроса и разбором
    tool-событий;
  - `createChunkHandler` получает ветку `response.tool.*`: `in_progress` →
    `onProviderStreamEvent` + обновление working message через `pi`-контекст
    (если доступен), `completed` → ничего не эмитит в `AssistantMessage`;
  - параллельные вызовы: `ensureToolCall` должен поддерживать несколько
    pending-вызовов (ключ — `function_call.id` или индекс в массиве), сейчас
    живёт один `pendingToolCall`;
  - `toolcall_end` на каждый завершённый вызов, `stopReason: "toolUse"` при
    любом количестве.
- `src/models.ts`: `KNOWN_MODELS` получают `api`; `GigaChat-3-Ultra` →
  `API_ID_V2` + `parallelToolCalls: true` в `Model`, остальные — v2 без
  параллельных вызовов (v2 обратно совместим по возможностям).

### Тесты
- `test/wire-v2.test.ts`: сборка тела (вложенные `model_options`, `tool_config`,
  `tools[].functions.specifications`, `content[].files`, `function_result`);
  `toolChoice: "none"` → `mode: "none"`; `mapUsageV2` для обеих нотаций.
- `test/stream.test.ts`: SSE v2 с `event: response.message.delta` и
  `.done`; два `function_call` в одном ответе → два блока `toolCall` с разными
  `id`, `stopReason: "toolUse"`; `response.tool.completed` не ломает поток;
  повторное использование `tool_state_id` в следующем запросе.
- Регресс: v1-тесты остаются без изменений.

### Acceptance
- [ ] `GigaChat-3-Ultra` возвращает два и более `toolCall` в одном ответе, и pi
      выполняет их параллельно;
- [ ] `ranker_options` попадает в запрос, когда инструментов больше `top_n`
      (порог — константа, по умолчанию `top_n: 12`);
- [ ] `tool_state_id` сохраняется в `thoughtSignature` и возвращается в
      следующем запросе (как сейчас `functions_state_id`);
- [ ] выбор протокола виден в `/model` (разные модели или явный суффикс);
- [ ] v1-модели продолжают работать без изменений;
- [ ] README: раздел про v2, параллельные функции и ранжирование.

### Риски
- Самый крупный рефакторинг: `createChunkHandler` и `buildMessages` станут
  двухпротокольными. Смягчение: отдельный модуль `src/wire-v2.ts` и общий
  интерфейс билдера, чтобы v1-путь не деградировал.
- `parallel_tool_calls` доступно только на `GigaChat-3-Ultra`; на остальных
  моделях флаг нужно не отправлять, иначе 422.
- Разные нотации `usage` в стриме и в не-стримовом ответе — нужен
  толерантный маппер.

---

## 5. Дедупликация и очистка хранилища файлов

### Цель
`file_id` кешируется только в памяти (`src/files.ts`), поэтому после перезапуска
pi один и тот же скриншот загружается снова. Заодно нужно уметь удалять
осиротевшие файлы: загрузки и сгенерированные картинки копятся в хранилище.

### API
- `GET /files` → `{ object: "list", data: [{ id, bytes, created_at, filename, purpose, access_policy }] }`;
- `GET /files/{file}` → тот же объект;
- `POST /files/{file}/delete` → `{ id, deleted: true, access_policy }`.

### Ограничения хранилища (из спеки)
- допустимые MIME для изображений: **только** `image/jpeg`, `image/png`,
  `image/tiff`, `image/bmp`; `image/webp` и `image/gif` не принимаются;
- максимальный размер одного изображения в запросе — 15 МБ, аудио — 35 МБ,
  текстового файла — 40 МБ;
- если запрос шёл с `X-Client-ID`, файл доступен только под ним.

Текущий `src/files.ts` умеет `webp`/`gif`-расширения и падает на стороне
GigaChat невнятной ошибкой. В рамках этого пункта добавляется локальная проверка:
неподдерживаемый MIME → понятная ошибка до сетевого запроса, а для
`webp`/`gif` — попытка конвертации не делается (в Node без зависимостей нет
кодека), пользователю предлагается пересохранить изображение.

### Изменения в коде
- `src/files.ts`:
  - `export const SUPPORTED_IMAGE_MIME = ["image/jpeg", "image/png", "image/tiff", "image/bmp"] as const`;
  - `export async function listFiles(options): Promise<StoredFile[]>`;
  - `export async function deleteFile(options: { baseUrl, apiKey, fileId }): Promise<boolean>`;
  - `uploadImage` перед загрузкой (только при промахе кеша) делает `listFiles` с
    коротким TTL-кешем списка (60 с) и переиспользует файл с тем же
    `bytes` + `filename`; иначе грузит;
  - кеш `file_id` дополнить полем `createdAt` (уже есть) и функцией
    `export async function pruneFileCache(): Promise<number>` — удаляет файлы,
    загруженные этим процессом и не использованные за TTL (6 ч).
- `X-Client-ID`: при передаче заголовка GigaChat ограничивает доступ к файлам
  этим идентификатором, поэтому список тоже читается под ним.

### Тесты
- `test/files.test.ts`: повторная загрузка после `clearFileCache()` переиспользует
  существующий файл (проверяется, что `POST /files` не вызывался); удаление
  возвращает `true`/`false`; ошибка `/files` не мешает загрузке (fallback на
  upload); список кешируется на 60 секунд; `pruneFileCache` удаляет только
  свои файлы; `image/webp` отклоняется локально без сетевого запроса.

### Acceptance
- [ ] повторный запуск pi не создаёт дубликат уже загруженного изображения;
- [ ] при недоступном `GET /files` провайдер деградирует к обычной загрузке, не
      ломая отправку сообщения;
- [ ] удаление файла доступно из кода и покрыто тестом;
- [ ] изображения неподдерживаемого формата отклоняются с понятным текстом, а не
      ошибкой GigaChat;
- [ ] README: короткая заметка о кеше, поддерживаемых форматах и о том, что файлы
      живут в хранилище GigaChat.

---

## 6. Валидация описаний функций

### Цель
GigaChat молча игнорирует функцию, если её описание не соответствует формату
(например, имя не на латинице или начинается с цифры). Метод
`POST /functions/validate` возвращает `errors` и `warnings` заранее — это
превращает «модель почему-то не вызвала инструмент» в понятную диагностику.

### API
`POST /functions/validate`, тело — `CustomFunction`
(`name`, `description`, `parameters`, `few_shot_examples`, `return_parameters`).
Ответ:

```json
{
  "status": 200,
  "message": "Function is valid" | "Incorrect function syntax",
  "json_ai_rules_version": "1.0.5",
  "errors": [{ "description": "name is required", "schema_location": "(root)" }],
  "warnings": [{ "description": "few_shot_examples are missing", "schema_location": "(root)" }]
}
```

Из спеки: имя функции — только латинские буквы, не начинается с цифры.

### Изменения в коде
- новый `src/validate.ts`:
  - `export interface FunctionValidation { status: number; message: string; errors: ValidationIssue[]; warnings: ValidationIssue[] }`;
  - `export async function validateFunction(options: { baseUrl, apiKey, function: GigaChatFunctionDescription, fetchImpl?, signal? }): Promise<FunctionValidation>`;
  - `export function validateToolNameLocally(name: string): string | undefined` —
    дешёвая проверка `/^[A-Za-z][A-Za-z0-9_-]*$/` без сети.
- `src/stream.ts`: при сборке `functions` прогнать локальную проверку имён и
  собрать `warnings`; при `GIGACHAT_VALIDATE_TOOLS=1` (новая переменная
  окружения) — дополнительно асинхронно валидировать инструменты один раз на
  процесс (кеш по хешу схемы) и логировать результат через переданный
  колбэк/`console.warn`, не блокируя запрос при сетевой ошибке.

### Тесты
- `test/validate.test.ts`: успех без замечаний; `errors` и `warnings`
  разбираются; 400 с не-JSON телом; локальная проверка имени (кириллица,
  цифра в начале, подчёркивания, дефисы).
- `test/wire.test.ts`: имя инструмента с кириллицей даёт предупреждение и
  не ломает сборку запроса.

### Acceptance
- [ ] имена инструментов проверяются локально и предупреждение видно в логе
      без сетевых запросов;
- [ ] при `GIGACHAT_VALIDATE_TOOLS=1` ошибки формата всплывают до первого
      обращения к модели и кешируются на процесс;
- [ ] недоступность `/functions/validate` не мешает чату;
- [ ] README: раздел про диагностику функций.

---

## 7. Структурированный вывод `response_format`

### Цель
Зафиксировать в документации, что структурированный вывод GigaChat доступен
через провайдер без изменений кода: `samplingParams` мержатся в тело запроса
последними, поэтому `response_format` проходит в v1 как есть.

### API
- `response_format: { type: "text" }`;
- `response_format: { type: "json_schema", schema: { … }, strict: true }` —
  `strict` требует `required` в схеме, иначе модель вернёт произвольный JSON.

### Как это включается
`samplingParams` задаются в `models.json` через `modelOverrides` — pi
применяет их и к моделям расширений (поддерживаются для «built-in or extension
model», см. `docs/models-configuration.md`), а наш `buildRequest` мержит их в
тело запроса последними:

```json
{
  "providers": {
    "gigachat": {
      "modelOverrides": {
        "GigaChat-2-Max": {
          "samplingParams": {
            "response_format": {
              "type": "json_schema",
              "schema": { "type": "object", "properties": { "date": { "type": "string" } }, "required": ["date"] },
              "strict": true
            }
          }
        }
      }
    }
  }
}
```

### Изменения
- только `README.md`: подраздел «Структурированный вывод» с примером выше и
  замечанием, что `strict` требует `required` в схеме, а в v2 ключ живёт в
  `model_options`.
- `test/wire.test.ts`: тест, что `samplingParams.response_format` попадает в
  тело запроса и не затирается `buildRequest` (сейчас поведение не покрыто).

### Acceptance
- [ ] README содержит рабочий пример и предупреждение про `strict`/`required`;
- [ ] тест фиксирует passthrough `response_format`;
- [ ] кода провайдера не прибавилось.

---

## Открытые вопросы

1. п. 3: нужен ли `model_3d_generate` (GLB) — в pi нет выходного типа для 3D,
   вероятно только сохранение в файл через отдельный инструмент.
2. п. 4: переключать v1-модели на v2 по умолчанию или оставить v2 только для
   `GigaChat-3-Ultra`? Ответ зависит от того, сохранит ли v1 поддержку
   `functions_state_id` в новых моделях.
3. п. 2: `/balance` при pay-as-you-go всегда 403 — оставить команду
   зарегистрированной (и объяснять) или скрывать, если известен scope
   `GIGACHAT_API_CORP`? Проще объяснять.
4. п. 6: включать `GIGACHAT_VALIDATE_TOOLS` по умолчанию на первом запросе —
   лишний сетевой вызов в холодном старте; предложено выключено.