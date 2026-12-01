<a href="https://gedh.vercel.app">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.svg">
    <img alt="DataPale — Global Economic Data Hub" src="docs/images/banner-light.svg" width="100%">
  </picture>
</a>

<p align="center">
  <a href="https://gedh.vercel.app"><b>Відкрити сайт</b></a> ·
  <a href="https://redocly.github.io/redoc/?url=https://raw.githubusercontent.com/andra023best/gedh/main/docs/openapi.yaml">API</a> ·
  <a href="docs/processes/README.md">Як це працює</a> ·
  <a href="#local">Запуск</a>
</p>

<p align="center">
  <a href="https://github.com/andra023best/gedh/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/andra023best/gedh/actions/workflows/ci.yml/badge.svg?branch=main"></a>
</p>

**DataPale (GEDH)** — платформа, де країни й організації обмінюються макроекономічними даними, а кожен крок можна перевірити. *Pale* — межа, огорожа: дані перетинають її лише за правилами.

<table align="center">
  <tr>
    <td align="center"><b>25</b><br>країн</td>
    <td align="center"><b>10</b><br>відкритих показників</td>
    <td align="center"><b>3</b><br>джерела: World Bank, IMF, BIS</td>
    <td align="center"><b>11</b><br>правил якості</td>
  </tr>
</table>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/map-graphite.webp">
  <img alt="Карта покриття: глобус із країнами, для яких є дані" src="docs/images/map-light.webp">
</picture>

## Хто що бачить

| Рівень | Як потрапити | Що відкрито |
|---|---|---|
| **Гість** | без входу | сторінка «Про платформу» й реєстрація |
| **Відкриті дані** | нікнейм і підтверджений e-mail | карта, профілі країн, графіки, порівняння, вивантаження, API-ключ |
| **Закриті дані** | заявка від перевіреної організації | лише погоджені країна, категорія й період, не довше 180 днів |

Про людину зберігається мінімум: для відкритих даних ПІБ не потрібне. Свої дані можна переглянути, завантажити й видалити.

## Шлях закритих даних

```mermaid
flowchart LR
    A["Заявка<br>організації"] --> B["Адміністратор<br>погоджує"]
    B --> C["Постачальник<br>погоджує"]
    C --> D["Угода"]
    D --> E["Дозвіл<br>до 180 днів"]
    E --> F["Вивантаження"]
    F --> G["Підтвердження<br>видалення"]
```

- **Ніхто не вирішує сам.** Заявник не погоджує власну заявку, постачальник не публікує власний набір.
- **Якість — до публікації.** Файл проходить одинадцять правил, а DG-офіцер звіряє першоджерело.
- **Слід лишає кожна дія.** Запис журналу аудиту містить хеш попереднього, тож підміну видно. Якщо ланцюжок порушено, операції зупиняються.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/compare-graphite.webp">
        <img alt="Порівняння країн: ВВП на душу населення" src="docs/images/compare-light.webp">
      </picture>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/audit-graphite.webp">
        <img alt="Журнал аудиту: ланцюжок цілий" src="docs/images/audit-light.webp">
      </picture>
    </td>
  </tr>
  <tr>
    <td align="center">Порівняння країн</td>
    <td align="center">Журнал аудиту DG-офіцера</td>
  </tr>
</table>

> [!NOTE]
> Відкриті дані — справжні, з офіційних джерел. **Закриті набори синтетичні**: їх згенеровано для демонстрації, це не реальна статистика.

## Як побудовано

```mermaid
flowchart LR
    U(["Браузер"]) --> V["Vercel<br>React, TypeScript"]
    V -- "/api" --> R["Render, Франкфурт<br>FastAPI, Python 3.13"]
    R --> N[("Neon, Франкфурт<br>PostgreSQL 17")]
    S["World Bank · IMF · BIS"] -- "імпорт за розкладом" --> R
    R --> M["Brevo<br>листи"]
```

| Папка | Що там |
|---|---|
| [`backend/`](backend) | API: FastAPI, SQLAlchemy 2, міграції Alembic, тести |
| [`frontend/`](frontend) | сайт: React 19, Vite, три теми, українська й англійська |
| [`docs/openapi.yaml`](docs/openapi.yaml) | контракт API з посиланнями на вимоги |
| [`docs/processes/`](docs/processes/README.md) | покроковий опис кожного процесу |
| [`.github/workflows/`](.github/workflows) | перевірки, щоденні задачі, імпорт даних |

## Стан

| Етап | Що | |
|---|---|:-:|
| Е0 – Е1 | хостинг, модель даних, контракт API | ✅ |
| Е2 | реєстрація, вхід, відкриті дані | ✅ |
| Е3 | завантаження наборів, перевірка якості | ✅ |
| Е4 | заявки, угоди, дозволи | ✅ |
| Е5 | журнал аудиту, строки зберігання | ✅ |
| Е6 | аналітика, конектори, сповіщення, API-ключі | ✅ |
| Дизайн | новий вигляд сторінок; лишилися «Заявки на дані» й «Дозволи» | 🟡 |
| Е7 | приймальне тестування, навантаження, відновлення з копії | ⚪ |
| Е8 | підсумковий звіт | ⚪ |

<a id="local"></a>
## Запуск на своєму компʼютері

Потрібні Docker, Python 3.13 і Node.js 24. Команди — для PowerShell.

**1. База даних**

```powershell
docker run --name gedh-pg -e POSTGRES_USER=gedh -e POSTGRES_PASSWORD=gedh -e POSTGRES_DB=gedh -p 5432:5432 -d postgres:17
```

**2. Сервер** — з папки `backend`

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements-dev.txt
copy .env.example .env
```

У `.env` задайте `DATABASE_URL=postgresql://gedh:gedh@localhost:5432/gedh` і `DEMO_PASSWORD` (пароль демо-користувачів), потім:

```powershell
.\.venv\Scripts\python -m alembic upgrade head
.\.venv\Scripts\python -m app.seed --demo
.\.venv\Scripts\python -m uvicorn app.main:app --port 8010
```

**3. Сайт** — з папки `frontend`, в іншому терміналі

```powershell
npm install
npm run dev
```

Сайт — http://localhost:5173, документація API — http://localhost:8010/api/docs. Листи локально не надсилаються: посилання з них видно у вікні сервера.

<details>
<summary><b>Перевірки</b></summary>

| Що | Команда |
|---|---|
| тести сервера (потрібна окрема база в `DATABASE_URL`) | `.\.venv\Scripts\python -m pytest` |
| стиль сервера | `.\.venv\Scripts\python -m ruff check .` і `ruff format --check .` |
| тести сайту | `npm test` |
| стиль і збірка сайту | `npm run lint`, `npm run build` |

GitHub Actions виконує їх на кожен push і pull request, а ще проганяє всі міграції вгору, вниз і знову вгору.

</details>

<details>
<summary><b>Секрети</b></summary>

Паролі й рядки підключення — лише в налаштуваннях Render, Vercel і GitHub Secrets. У репозиторії є тільки `backend/.env.example` без значень.

</details>

## Команда

| | |
|---|---|
| **Щербина Андрій** | керівник проєкту, frontend, логіка Data Governance |
| **Шабловський Тимофій** | архітектор, backend і база даних |
| **Шалайко Павло** | бізнес-аналітик, тестування |

Командний проєкт з дисципліни «Проєктування інформаційних систем», група ОІ-34.

<sub>Контури країн — Natural Earth (world-atlas); кордони України — міжнародно визнані. Прапори — flag-icons (MIT).</sub>
