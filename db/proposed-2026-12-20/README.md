# Database changes prepared overnight 19/20 Dec 2026 - NOT applied

Each file is one change, in one transaction, with its reason at the top and
how to undo it at the bottom. All were tested on a local copy of the
database (the 18 Dec backup plus the two changes made on 19 Dec): access for
John, Barnaby, a signed-in outsider, someone not signed in and the server
functions; every app operation still working; undo putting things back
exactly. Apply in this order, and only the ones agreed:

| File | What it does |
|---|---|
| 00_changelog_v3.66.sql | Changelog entry for the fixes that went live overnight |
| 01_staff_allow_list.sql | Only John and Barnaby's accounts can read or change anything (undo file included) |
| 02_advisor_fixes.sql | 15 missing indexes; fuzzy-search extension out of the public schema |
| 03_housekeeping.sql | "Last changed" times that change; scheduler history kept to 14 days; alert when a scheduled job fails |
| 04_drop_old_backup_tables.sql | Removes nine one-off backup copies from Sep-Nov (permanent; all are in the 18 Dec backup) |
| 05_backup_snapshot.sql | What the nightly R2 backup Worker needs (see backup-worker/README.md) |
| 06_link_organisation_countries.sql | Links 161 organisations to their country |

Nothing here contains secrets: the backup token is generated inside the
database by 05.
