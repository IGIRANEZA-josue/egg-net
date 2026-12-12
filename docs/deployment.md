# Deploying to Vercel

The app builds and runs without a database only as far as `next build`. At
runtime every API route needs a real PostgreSQL server: **Vercel's filesystem is
ephemeral and has no database.** Uploads written to `public/uploads` are also
lost between deployments.

## Why a deploy fails

| Symptom | Cause |
| --- | --- |
| Build fails: `DATABASE_URL is not set` | No database variable in the Vercel project. Fixed for the *build* step (the check is now lazy), but runtime still needs it. |
| Deploy "succeeds", every API route returns 500 | `DATABASE_URL` points at `localhost` — that is the build machine, not the function. |
| Login works, then "please log in" on every page | `JWT_SECRET` missing or shorter than 32 characters. Tokens cannot be signed. |
| Tables missing: `relation "users" does not exist` | Migrations were never applied to that database. |
| Cannot log in at all | No admin was ever seeded (`ADMIN_EMAIL` + `ADMIN_PASSWORD` are required), or the seed ran against a different database. |
| Uploads vanish after a redeploy | `public/uploads` is on the ephemeral filesystem. Use a volume or object storage (S3/R2) and change the upload route. |

## Steps

1. **Create the database.** Vercel Postgres, Neon, Supabase or any managed
   PostgreSQL 16. Copy its connection string. If it requires TLS, plan to set
   `DATABASE_SSL=true`.

2. **Set environment variables** in the Vercel project (Settings → Environment
   Variables), for Production *and* Preview:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | the managed connection string (not localhost) |
   | `JWT_SECRET` | `openssl rand -hex 32` — 32+ characters, not a placeholder |
   | `DATABASE_SSL` | `true` for most managed providers |
   | `PAYMENT_MODE` | `real` unless you deliberately want mock payments |
   | `ADMIN_EMAIL` / `ADMIN_PASSWORD` | only needed for the one-time seed |
   | `DEMO_MODE` / `NEXT_PUBLIC_DEMO_MODE` | leave unset in production |

3. **Apply the schema**, from your machine, against the production database:

   ```bash
   DATABASE_URL="<production url>" npm run db:migrate
   DATABASE_URL="<production url>" \
     JWT_SECRET="<same secret>" \
     ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="<real password>" \
     npm run db:seed
   ```

   The seed is idempotent; it creates the admin once and never resets an existing
   password.

4. **Redeploy**, then check `GET /api/health` — it returns `{"ok":true,` with
   `checks.db = "ok"`. If `ok` is false, the database is unreachable from the
   function.

## Supabase

Supabase is managed PostgreSQL 17 with a connection pooler. Three things matter,
and two are easy to get wrong.

**1. Use the pooler host, not the direct one.**

```
postgresql://postgres.<project-ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres
```

The direct host `db.<ref>.supabase.co` has **no IPv4 address** on newer projects,
so a Vercel function (IPv4-only) cannot reach it and the app hangs until the
connection times out. `aws-0-<region>.pooler.supabase.com` resolves over IPv4.

**2. The pooler runs in transaction mode**, which keeps no session state between
statements, so named prepared statements fail with
`prepared statement "s1" does not exist`. The app detects a pooler host (or
`?pgbouncer=true`) and uses unnamed statements with a smaller pool. If you still
see that error, append `?pgbouncer=true` to the connection string.

**3. TLS is on automatically** for `*.supabase.co` / `.com` / `.net` hosts. The
certificate is not verified (`rejectUnauthorized: false`) because the CA is not
in a serverless container's trust store — the connection is still encrypted.
`DATABASE_SSL=false` opts out; `true` forces it on.

**4. Connect as the table owner (`postgres`), not a separate app role.**
Supabase ships an event trigger (`public.rls_auto_enable`) that turns on Row
Level Security for **every table created in `public`**. This project's ten tables
all have `relrowsecurity = true` and **no policies**. The owner bypasses RLS, so
`postgres` works; any other role connects successfully and then reads **zero
rows** — the site renders "No products found" with no error anywhere. A new role
would also need `ALTER DEFAULT PRIVILEGES` (impossible for a non-superuser
owner) or it falls over on each new migration. Do not "improve" this by
introducing a least-privilege app role.

### The password

The database password is set when the project is created and is **not
retrievable afterwards** — only resettable, and it **cannot** be changed from the
SQL endpoint (`ALTER ROLE postgres WITH PASSWORD` fails with `42501` because that
endpoint's role is not a superuser). So a project whose password is unknown is
effectively unusable until someone resets it in the dashboard
(Settings → Database → Reset database password).

For that reason the deployment uses a project created for it, `egg-net-db`
(`fmavocpozmpwcetwgmdw`, `eu-west-1`), whose password was chosen when it was
created. If you ever need to rotate it, reset it in the dashboard and update
`DATABASE_URL` in Vercel. Use the `postgres.<project-ref>` username form through
the pooler, not a bare `postgres`.

### Schema and seed data

`egg-net-db` is fully provisioned: migrations `0000`–`0004` replayed verbatim
(identical schema to the test database), the five seed listings, their opening
stock movements, and one admin account. Nothing further is required to deploy.

To rebuild a database from scratch, run this once from the repo root:

```bash
DATABASE_URL="postgresql://postgres.<ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres" \
JWT_SECRET="<the same secret Vercel uses>" \
ADMIN_EMAIL="you@example.com" \
ADMIN_PASSWORD="<a real password, 12+ chars>" \
npm run db:setup
```

`db:setup` is `db:migrate` then `db:seed`. Both are idempotent: migrations skip
what is applied, and the seed skips rows that already exist — it will **not**
reset an existing password.

Then sign in at `/admin/login`, and change that password from `/profile` once you
are in. The seed never invents credentials: without `ADMIN_EMAIL` and
`ADMIN_PASSWORD` it creates no admin and says so.

`npm run db:migrate` applies every file in `drizzle/` — the same SQL the test
database is built from — so a migration that passes locally applies unchanged.
`drizzle.config.ts` turns on TLS by itself for Supabase URLs, matching what the
app does at runtime.

### Checking a deployment is actually connected

An empty `DATABASE_URL` is indistinguishable from an empty shop: the home page
swallows the error and prints "No products yet", and sensitivity means the
variable cannot be read back from the dashboard or the API. Two cheap checks:

```bash
curl -s https://<your-app>/api/health     # {"ok":true,"checks":{"db":"ok"}}
curl -s https://<your-app>/api/products   # the live listings
```

`/api/health` runs `select 1` and returns 500 with `checks.db = "unreachable"`
when the database cannot be reached, so it separates "misconfigured" from "no
data yet". If it fails, temporarily print the *shape* of `DATABASE_URL` during
the build — protocol, host, port, masked user, whether a password is present and
its length, and any known placeholder token — and never the password itself.


### Supabase Auth is not used

This app has its own accounts: bcrypt hashes in `users`, signed JWTs in an
HttpOnly cookie (`src/lib/auth.ts`). Supabase here is a **database only** —
`auth.users` stays empty, and Row Level Security is not involved because every
query runs server-side as `postgres`, never from the browser.

Never put the service-role key in a `NEXT_PUBLIC_*` variable. Nothing in this app
needs it.

## Using the app locally instead

Vercel is optional. `docker-compose.yml` starts PostgreSQL 16 and the rest runs
with `npm run build && npm start` (see README > Quick start). That is the only
configuration verified end to end so far.
