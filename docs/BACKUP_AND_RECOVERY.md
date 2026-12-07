# Backup and recovery

The database is the business. Stock, orders, COD cash and the entire ledger live in one MySQL
schema; if it is lost, no amount of code recovers the trading history. Media (product photos) is
reproducible; accounting rows are not.

---

## 1. What to back up

| Asset | Frequency | Retention | Notes |
| --- | --- | --- | --- |
| MySQL database (full dump) | daily | 30 daily, 12 monthly | the critical asset |
| `.env` (secrets) | on change | versioned offline | never in git; losing it means users cannot log in |
| Media directory (`MEDIA_LOCAL_DIR`) | daily (incremental) | 14 days | product photos; recoverable from suppliers at a cost |
| Deployment artefact (git SHA) | every deploy | last 5 | code is in git, the *deployed* SHA is what matters |
| Cron configuration | on change | in this document | see `DEPLOYMENT_HOSTINGER.md` §4 |

## 2. Daily database dump

```bash
#!/usr/bin/env bash
# /home/user/bin/backup-roms.sh
set -euo pipefail
BACKUP_DIR=/home/user/backups/roms
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$BACKUP_DIR"

mysqldump --single-transaction --quick --routines --triggers \
          --set-gtid-purged=OFF \
          --default-character-set=utf8mb4 \
          -h "$DB_HOST" -u "$DB_USER" -p"$DB_PASSWORD" "$DB_NAME" \
  | gzip -9 > "$BACKUP_DIR/roms-$STAMP.sql.gz"

# integrity: a gzip that unpacks to nothing is worse than no backup
gzip -t "$BACKUP_DIR/roms-$STAMP.sql.gz"
test -s "$BACKUP_DIR/roms-$STAMP.sql.gz"

# keep 30 daily
find "$BACKUP_DIR" -name 'roms-*.sql.gz' -mtime +30 -delete
echo "backup ok: $BACKUP_DIR/roms-$STAMP.sql.gz"
```

`--single-transaction` gives a consistent snapshot without locking the shop out. Cron it at a
quiet hour (02:30 local) and **also** copy the archive off the host (object storage or a
different machine) — a backup on the same disk is not a backup.

```cron
30 2 * * * /home/user/bin/backup-roms.sh >> /home/user/logs/backup.log 2>&1
```

## 3. Verify the backup (monthly)

An untested backup is a rumour. Once a month, restore into a scratch database and run the two
integrity queries:

```bash
gunzip -c roms-YYYYMMDDT*.sql.gz | mysql -h scratch-host -u user -p scratch_db
mysql -h scratch-host -u user -p scratch_db < checks.sql
```

```sql
-- must return 0 rows
SELECT je.id FROM journal_entries je JOIN journal_lines jl ON jl.journalEntryId = je.id
 GROUP BY je.id HAVING ABS(SUM(jl.debit) - SUM(jl.credit)) > 0.005;

-- must return a difference under 1.00
SELECT (SELECT COALESCE(SUM(inventoryValue),0) FROM inventory_balances)
     - (SELECT COALESCE(SUM(debit)-SUM(credit),0) FROM journal_lines
         WHERE accountId = (SELECT id FROM accounts WHERE code='1200')) AS difference;
```

Record the date, the row counts (`orders`, `journal_entries`, `inventory_movements`) and the
result. A backup you have not restored is a guess.

## 4. Restore procedure (full loss)

1. **Stop the app** (`pm2 stop roms`) so nothing writes during the restore.
2. Create an empty database and restore:
   ```bash
   gunzip -c roms-LATEST.sql.gz | mysql -h host -u user -p dbname
   ```
3. Confirm the migrations table is present and complete:
   ```bash
   npx prisma migrate status
   ```
4. Start the app and check:
   - `/accounting` → ledger integrity verified
   - `/reports/inventory` → stock and ledger agree
   - one recent order's totals match its journal entries
5. Re-run `npm run db:seed` **only** if reference rows are missing (it is idempotent and will not
   overwrite passwords, but it will re-add deleted roles/permissions/accounts).
6. Note the outage and the restored timestamp in the audit narrative (a manual journal is
   *not* the way to record this).

**Recovery targets** on this hosting class: RPO = up to 24h (daily dump); RTO = 1–2 hours for a
full restore. If the business cannot tolerate losing a day of COD history, take dumps twice
daily or use the provider's managed backup as well.

## 5. Partial recovery (the common case)

| Situation | Recovery |
| --- | --- |
| A wrong journal was posted | Reverse it in the UI with a reason (`accounting.reverse`). Never edit rows |
| Stock is wrong in one store | Post a stock count; it writes the variance and the journal together |
| An order was cancelled by mistake | Do not undelete. Create a new order; the cancelled one stays in history (that is the audit trail) |
| A payment was matched to the wrong order | Reverse the settlement journal, then re-match the line. The statement cannot be edited, but the journal can be corrected |
| A user was deleted (not possible in the app) | Restore the row from the dump for that one table; re-grant store access |
| A product photo is missing | Re-upload from the supplier's catalogue |

## 6. When stock and the ledger disagree

This is the one alarm that means "stop and investigate". The difference is shown on
`/reports/inventory` against account `1200`.

1. **Do not** post a balancing journal. That hides the cause and corrupts future valuations.
2. Run `stockIntegrityReport` (in-app) to replay movements against balances.
3. Compare the movement log against the journal entries for the affected store/variant. Find the
   event that moved one and not the other — historically this is a manual database edit, not an
   application path (every application path writes both inside one transaction).
4. Correct the *cause* (usually a missing or duplicated movement), then re-check the difference.
5. Only if the cause is unrecoverable, post a documented adjusting entry referencing the
   investigation, and note it in the month's close.

## 7. Security incidents

- **Suspected session theft**: `/users` → suspend the user (revokes every session), reset the
  password, then read `/audit` for what they did.
- **Lost admin password, no other admin**: with database access, set `mustChangePass = 1` and
  `passwordHash` to a bcrypt hash you generate locally:
  `node -e "console.log(require('bcryptjs').hashSync(process.argv[1],12))" 'new-password'`.
  Document the action; this is a break-glass procedure.
- **Secret leak** (`AUTH_SECRET`, `CRON_SECRET`): rotate the value, restart, update cron. Rotating
  `AUTH_SECRET`/sessions invalidates every login — expected, and the safest outcome.
- **Database credentials leak**: rotate the MySQL user's password, update `.env`, restart, and
  review `login_attempts` and `audit_logs` for the exposure window.

## 8. Retention and privacy

- Customer contact details are stored for the order history. Deleting a customer would orphan
  their orders and their accounting trail, so the app offers *blocking* (`isBlocked`) rather
  than deletion. A genuine erasure request needs a written, reviewed procedure that preserves
  the financial record (pseudonymise the contact fields, keep the money).
- Backups contain personal data. Restrict access, encrypt the archive if off-host storage is
  shared, and delete archives past retention.
- The audit log is append-only by design and has no delete path in the application.
