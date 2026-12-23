# Construction Site Reporter — Local Environment

## Services

| Service          | URL / Port                                                                          |
| ---------------- | ----------------------------------------------------------------------------------- |
| Next.js frontend | http://localhost:3200                                                               |
| FastAPI          | http://localhost:8000                                                               |
| FastAPI Swagger  | http://localhost:8000/docs                                                          |
| PostgreSQL       | localhost:5432 (change with `POSTGRES_HOST_PORT` in `.env`)                         |
| Redis            | localhost:6379                                                                      |
| MinIO API        | http://localhost:9000 (`MINIO_API_HOST_PORT`)                                       |
| MinIO Console    | http://localhost:9001 (`MINIO_CONSOLE_HOST_PORT`)                                   |
| Mailpit (dev email inbox) | http://localhost:8025                                                      |

## Start

1. Copy `.env.example` to `.env`.
2. If another project already uses port 5432, 9000 or 9001 on your PC, set
   `POSTGRES_HOST_PORT`, `MINIO_API_HOST_PORT` or `MINIO_CONSOLE_HOST_PORT` in
   `.env` to free ports. The services reach each other inside Docker either way.
3. Run:

```bash
docker compose up --build
```

4. Open http://localhost:3200 and sign in as the super admin from `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD` in `.env`.

The database schema is managed with Alembic and upgraded automatically when the
API starts. To change the schema, see [backend/MIGRATIONS.md](backend/MIGRATIONS.md).

## Stop

```bash
docker compose down
```

To also delete local database, Redis and object-storage data:

```bash
docker compose down -v
```

## Tests

The backend tests (`backend/tests`) run against their own database: the
app's database name with `_test` added. It is created if missing and emptied
before each test, so your data is never touched. With the stack running:

```bash
docker compose exec api pip install -r requirements-dev.txt   # once per container
docker compose exec api pytest
```

CI runs them on every push and pull request, and a failing test stops the
deploy. AI calls and email are replaced with fakes in the tests.

## Hosting

To run it on a free Oracle Cloud server with a public HTTPS address
(Terraform creates the server, Ansible deploys), see
[deploy/oracle/README.md](deploy/oracle/README.md). The production stack is
[docker-compose.prod.yml](docker-compose.prod.yml).

## Roadmap

### Phase 1 — Daily reporting

- Create projects.
- Upload photos, videos and audio.
- Enter written notes.
- Generate structured AI reports.
- Allow supervisor editing and approval.
- Generate PDF.

### Phase 2 — Video intelligence

- [x] FFmpeg frame extraction (one frame every 15 seconds, at most 12).
- [x] Video audio transcription.
- [x] AI visual analysis.
- [x] Timestamp-linked observations.
- [x] Video processing status and error handling. Videos are processed by the Celery `worker`, so an API restart or deploy doesn't lose them. A run is stopped after 25 minutes, and one still unfinished after 30 minutes (for example, the worker restarted mid-run) is marked failed so it can be retried.

### Phase 3 — Construction intelligence

Open a project and choose **Progress & trends** (`/projects/<id>/insights`).

- [x] Compare progress across days and weeks (days reported, work items, issues, confirmed stage updates per week).
- [x] Identify recurring delays (issues grouped by cause; flagged when seen on more than one day, and when still happening this week).
- [x] Stage schedule health (overdue, late start, no recent confirmed work) and progress against time used.
- [x] AI weekly progress summaries, stored per project and week.
- [x] Track work activities against each stage's planned activities (confirmed through stage review, or matched from the reported work), and list reported work that matches no planned activity.
- [x] Portfolio dashboard across all projects (`/portfolio`): health rating with reasons (schedule, overdue or stalled stages, reporting gaps, recurring delays), reports awaiting approval, and delay causes shared across projects.
- [x] Weekly summary email to clients: managers review and edit the AI summary, preview the email (risks left out by default) and send it to the client's contact and other addresses; each recipient gets their own copy and replies go to the sender. Never sent automatically; managers get a reminder when last week's update hasn't gone out. Needs `SMTP_HOST` and `MAIL_FROM`.

## Notes

- This is a local development setup, not production configuration.
- Change the example credentials before exposing any service outside your machine.
- MinIO's bucket is created automatically on first upload.
- FFmpeg is installed in the backend image; the `worker` uses it to process videos.
- The Celery worker runs background jobs (video processing, the daily summary email). The `beat` service schedules the daily summary email (checked every 5 minutes; time, time zone and recipients are set on the **Daily email** page) and, also every 5 minutes, frees videos whose processing run was lost. Run only one `beat`. Without a running `worker`, uploaded videos stay "pending" until they are marked failed.
- Daily reporting (Phase 1): open a project's "Daily reports" page, add notes, upload photos/video/audio, generate the AI report, edit it, approve it, then download the PDF. Approved reports are locked.
- AI generation calls Gemini first (`GEMINI_API_KEY`, `AI_MODEL`, default `gemini-2.5-flash`) and falls back to Groq (`GROQ_API_KEY`), which also transcribes audio. Set both in `.env` and restart the `api` container after changing them. Photos (the first 12, each under 3 MB; analysed 3 at a time), voice notes and analysed videos (frame observations and speech) feed the report.
- Uploads are limited to 100 MB per file (`MAX_UPLOAD_MB`).
- After adding new frontend routes, run `docker compose restart frontend` if Next.js returns 404 for them.
