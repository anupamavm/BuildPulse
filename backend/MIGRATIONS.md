# Database migrations

BuildPulse uses [Alembic](https://alembic.sqlalchemy.org/) for database schema
changes. Every change to a table is a numbered Python file in
`backend/alembic/versions/`, committed to git, and applied in order to every
database (your laptop, a colleague's, staging, production).

All commands below run inside the `api` container from the repository root.
The container already has the right `DATABASE_URL`.

```bash
docker compose exec api alembic <command>
```

> **Git Bash on Windows:** if a path in a command gets mangled, prefix the
> command with `MSYS_NO_PATHCONV=1`.

## What happens automatically

When the API starts, it calls `app/migrations.py`, which does the following:

1. **Applies schema changes:** it runs `alembic upgrade head`. A Postgres
   advisory lock makes sure only one process migrates at a time.
2. **Adopts databases created before Alembic:** if the database has the app's
   tables but no `alembic_version` table, it was created by the old start-up
   code. The tables are brought up to the baseline and stamped as revision
   `0001`, and the later revisions run as normal. No data is lost.
3. **Syncs data that isn't schema:**
   - It adds missing built-in project templates.
   - It creates or updates the super admin from `SUPERADMIN_*` in `.env`.
   - It marks interrupted video jobs as failed.

So in development you usually do nothing: pull, restart, done.

To turn the automatic upgrade off, set `RUN_MIGRATIONS_ON_STARTUP=false` in
`.env`. This suits production, where migrations should run as a deploy step
(see [Production](#production)). The data sync in step 3 still runs on start-up.

## Everyday commands

| Task | Command |
|---|---|
| Show the database's current revision | `docker compose exec api alembic current` |
| Show all revisions | `docker compose exec api alembic history --verbose` |
| Apply everything that's pending | `docker compose exec api alembic upgrade head` |
| Apply the next revision only | `docker compose exec api alembic upgrade +1` |
| Undo the last revision | `docker compose exec api alembic downgrade -1` |
| Check that models and migrations match | `docker compose exec api alembic check` |
| Print the SQL instead of running it | `docker compose exec api alembic upgrade head --sql` |
| Re-run the data sync (e.g. after editing `.env`) | `docker compose exec api python -m app.migrations` |

`alembic check` exits with an error if the models in `app/models/` have changes
that no migration covers. Run it before you commit, and in CI.

## Changing the schema

1. **Edit the model** in `backend/app/models/`. If you add a new model file,
   import it in `app/models/__init__.py`, or Alembic won't see it.

2. **Generate a migration.** Use the next number as the revision id and a
   short description:

   ```bash
   docker compose exec api alembic revision --autogenerate --rev-id 0003 -m "add vendor rating"
   ```

   This compares the models with the database and writes
   `alembic/versions/0003_add_vendor_rating.py`.

3. **Read and fix the generated file.** Autogenerate is a draft, not a final
   answer:
   - **Renamed columns or tables** come out as a drop plus an add, which loses
     the data. Replace them with `op.alter_column(..., new_column_name=...)` or
     `op.rename_table(...)`.
   - **New `NOT NULL` columns on tables that already have rows** need a
     `server_default`, or a three-step migration: add the column as nullable,
     fill it with `op.execute("UPDATE ...")`, then `alter_column(nullable=False)`.
   - **Postgres enum types** (`project_type`, `project_status`) are not
     dropped by `downgrade()`. Drop them yourself if you remove one. To add a
     value, use `op.execute("ALTER TYPE project_type ADD VALUE 'x'")`.
   - **Check constraints, server defaults and some type changes** are not
     always detected. Add them by hand.
   - Make sure `downgrade()` really undoes `upgrade()`.

4. **Apply it and test both directions:**

   ```bash
   docker compose exec api alembic upgrade head
   docker compose exec api alembic downgrade -1
   docker compose exec api alembic upgrade head
   docker compose exec api alembic check
   ```

5. **Commit the model change and the migration file together.**

### Data migrations

Use a migration to move or fix data that a schema change depends on. Work on
plain tables, not the app's models, because the models change over time and
old migrations must keep working:

```python
def upgrade() -> None:
    op.add_column("vendors", sa.Column("rating", sa.Integer(), nullable=True))
    op.execute("UPDATE vendors SET rating = 3 WHERE is_active")
```

Things that must stay in sync with `.env` or with code belong in
`app/migrations.py` (`sync_data`), not in a revision. Examples are the super
admin account and the built-in templates.

## Working in a team

- **Pull, then restart** (or run `alembic upgrade head`) to apply your
  teammates' migrations.
- **Two people made migration `0003` at the same time:** `alembic heads`
  shows two heads, and the upgrade refuses to run. Renumber yours to `0004`
  and set its `down_revision` to the other `0003`. If both are already on the
  main branch, run `alembic merge -m "merge heads" <rev1> <rev2>` instead.
- **Never edit a migration that has already run** on someone else's
  database or on production. Write a new one instead.

## Production

1. Set `RUN_MIGRATIONS_ON_STARTUP=false` so several API replicas don't race
   at boot. The advisory lock makes racing safe, but slow.
2. Back up the database:

   ```bash
   docker compose exec db pg_dump -U reporter construction_reporter > backup.sql
   ```

3. Run the migrations once, before starting the new version:

   ```bash
   docker compose run --rm api alembic upgrade head
   ```

4. Start the API, the worker and beat.

To roll back: run `alembic downgrade <previous revision>` with the *new*
code (it contains the downgrade steps), then deploy the old code.

## Troubleshooting

- **`relation "x" already exists` during an upgrade:** something created
  the table outside Alembic, for example an old version of the code or a
  manual `create_all`. If the table is empty, drop it and upgrade again. If it
  has data, check that its columns match the migration, then mark the
  revision as applied with `alembic stamp <revision>`.
- **`Can't locate revision`:** the database was migrated by code you don't
  have yet. Pull the latest code.
- **Starting a local database from scratch:**

  ```bash
  docker compose down -v
  docker compose up -d
  ```

  This deletes every local volume: the database, uploaded files and Redis.

## Files

- `backend/alembic.ini`: the Alembic settings. The database URL comes from
  `DATABASE_URL`.
- `backend/alembic/env.py`: connects Alembic to the app's settings and models.
- `backend/alembic/versions/`: the migrations, in order.
  - `0001`: the baseline, every table as it was before Alembic.
  - `0002`: the daily summary email, materials on templates, and the
    per-user setting for the daily summary.
- `backend/app/migrations.py`: what runs on start-up: the upgrade, adopting
  older databases, and the data sync.
