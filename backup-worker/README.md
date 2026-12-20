# Nightly database backup to Cloudflare R2

A small Cloudflare Worker, separate from the app, that saves a complete copy
of the trade system's database to an R2 bucket every night at 02:23 UTC:
`db/YYYY-MM-DD.json` (about 4 MB today). If a night fails, or no backup has
worked for 36 hours, an alert appears in the trade system for whoever opens
it next.

Why: the Supabase project is on the Free plan, which keeps no backups you can
restore. This gives a copy outside Supabase, kept 35 days.

## What it needs

| Where | What |
|---|---|
| Supabase | Database change `05_backup_snapshot.sql`: the `backup_snapshot` and `backup_report` functions, the `backup_runs` table, a daily freshness check, and a random token in the vault (`backup_token`). |
| Cloudflare R2 | A private bucket `trade-system-backups`. R2 needs a payment method on file, but 10 GB a month is free (this uses about 0.15 GB). |
| Cloudflare Workers | This Worker (`trade-backup`) with the bucket bound as `BACKUPS`, and one secret set in the dashboard: `BACKUP_TOKEN`, from the Supabase vault. The Supabase address and public key are in `wrangler.jsonc`. Uses 1 of the 5 cron triggers the free plan allows. |

The Worker never holds the Supabase service key. The token only lets it
read a snapshot and report a result; it can't change any data.

## Setting it up (about 15 minutes)

1. **R2 bucket.** Cloudflare dashboard > R2 > Create bucket: name
   `trade-system-backups`, location automatic. Then the bucket's Settings >
   Object lifecycle rules > Add rule: prefix `db/`, delete objects 35 days
   after upload.
2. **Database change.** Applied on 20 Dec 2026 (migration
   `backup_snapshot_for_r2`, from `05_backup_snapshot.sql`). It created the token
   inside the database.
3. **Copy the token.** Supabase dashboard > SQL editor:
   `select decrypted_secret from vault.decrypted_secrets where name = 'backup_token';`
   Copy the 64-character value. Don't paste it anywhere except step 5.
4. **Worker.** Cloudflare dashboard > Workers & Pages > Create > Import a
   repository > `RevolutionFuel/TradeSystem`. Project name `trade-backup`,
   root directory `backup-worker`, deploy. (The bucket binding and the
   schedule come from `wrangler.jsonc`.)
5. **Secret.** trade-backup > Settings > Variables and Secrets > Add: type
   **Secret**, name `BACKUP_TOKEN`, value the token from step 3. Deploy.
   (Don't add other variables there: each deploy replaces dashboard variables
   with the ones in `wrangler.jsonc`; secrets are kept.)
6. **Check it.** The first backup runs at 02:23 UTC after set-up. The next morning, R2 > trade-system-backups should hold
   `db/<date>.json`, and in Supabase
   `select * from backup_runs order by id desc limit 3;` shows `ok = true`.

## Restoring

1. Download the night you want from the bucket (R2 > trade-system-backups > db/).
2. Make an empty database with the trade system's schema (a new Supabase
   project, then `schema_reconstructed.sql` from the full backup of 18 Dec
   2026 and the changes since).
3. Run: `psql "<connection string>" -v ON_ERROR_STOP=1 -v snapshot=<file>.json -f restore_snapshot.sql`
   It loads every table in one go, checks each table's row count against
   the snapshot, and sets the counters (next order number etc.) to where
   they were. Afterwards make new admin tokens (backups keep only their
   names) and copy the stored files back (see below).

A snapshot takes about 0.7 s (3.9 MB, Dec 2026). Calls with the public key
run as Supabase's anon role, which has a 3 s limit: if backups ever start
failing with a statement timeout as the data grows, split the snapshot into
parts.

Tested 19/20 Dec 2026 against a local copy of the database: snapshot ->
Worker -> R2 -> restore gave an identical database (every row of every
table compared), and an outage or a bad response was reported as a failure
with an alert.

## Not covered (yet)

Stored files - invoice and quotation PDFs, spec sheets, vessel documents and
images (310 files, 58 MB on 18 Dec). Copying them needs the Supabase service
key in the Worker, so it's left for you to decide. Until then, download them
from Supabase Storage now and then.
