#!/usr/bin/env bash
# Hides the public QA test page (/p/qa-test-plot) on production and removes its rows from the home page Live feed.
# 1 Jan 2027 (Aku). Backs up first; undo with docs/ops/undo-hide-qa-plot.sh. Never prints the database URL or an email.
#
#   bash hide-qa-plot.sh             do it
#   bash hide-qa-plot.sh --dry-run   show what it would do, change nothing
#
# Finds the app's database from the deployed env file. Expected on cp2:
#   /home/flatmeta/web/flatmeta.io/private/shared/.env
# Override with FLATMETA_ENV=/path/to/.env. Another plot: PLOT_SLUG=<slug>.
set -euo pipefail
SLUG="${PLOT_SLUG:-qa-test-plot}"
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1
BACKUP_DIR="${BACKUP_DIR:-$HOME/flatmeta-ops-backups}"
die() { echo "ERROR: $*" >&2; exit 1; }
command -v psql >/dev/null || die "psql is not installed"
[[ "$SLUG" =~ ^[a-z0-9-]+$ ]] || die "PLOT_SLUG may only contain a-z, 0-9 and -"

# ── The database connection, from the deployed app's env file (value never printed) ──
ENV_FILE="${FLATMETA_ENV:-}"
if [ -z "$ENV_FILE" ]; then
  for f in /home/flatmeta/web/flatmeta.io/private/shared/.env "$HOME/web/flatmeta.io/private/shared/.env" /home/*/web/flatmeta.io/private/shared/.env /home/flatmeta/web/flatmeta.io/private/flatmeta/.env; do
    [ -r "$f" ] && grep -qE '^(export +)?DATABASE_URL=' "$f" && { ENV_FILE="$f"; break; }
  done
fi
[ -n "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || die "no readable env file with DATABASE_URL found; run with FLATMETA_ENV=/path/to/.env"
DB="$(grep -E '^(export +)?DATABASE_URL=' "$ENV_FILE" | tail -1 | sed -E 's/^(export +)?DATABASE_URL=//; s/^["'\'']//; s/["'\'']$//')"
[ -n "$DB" ] || die "DATABASE_URL is empty in $ENV_FILE"
echo "Env file: $ENV_FILE (DATABASE_URL found, not shown)"
q() { psql "$DB" -X -q -v ON_ERROR_STOP=1 -tA "$@"; }

# ── Before ──
PLOT_ID="$(q -c "select id from plots where slug = '$SLUG'")"
[ -n "$PLOT_ID" ] || die "no plot with slug $SLUG"
status() { q -c "select status from plots where id = '$PLOT_ID'"; }
feed() { q -c "select count(*) from activity where plot_id = '$PLOT_ID'"; }
echo "Plot: $SLUG ($PLOT_ID)"
echo "QA account email: $(q -c "select case when u.email is null then 'no owner' when split_part(lower(u.email), '@', 1) ~ '[+]qa[0-9]*\$' then 'ends with +qa (PR #22 hides this account from the Live box)' else 'does NOT end with +qa; ending: ' || coalesce(substring(split_part(lower(u.email), '@', 1) from '[._-]qa[0-9]*\$'), 'other') end from plots p left join users u on u.id = p.owner_user_id where p.id = '$PLOT_ID'")"
BEFORE_STATUS="$(status)"; BEFORE_FEED="$(feed)"
echo "Before: status=$BEFORE_STATUS, Live feed rows=$BEFORE_FEED"
if [ "$DRY" = 1 ]; then echo "Dry run: would back up, set status=hidden and delete $BEFORE_FEED feed row(s). Nothing changed."; exit 0; fi

# ── Backup: plain SQL that puts everything back (run by undo-hide-qa-plot.sh) ──
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
BACKUP="$BACKUP_DIR/hide-$SLUG-$(date -u +%Y%m%d-%H%M%S).sql"
{
  echo "-- Backup before hiding $SLUG, $(date -u +%FT%TZ). Restore: psql -v ON_ERROR_STOP=1 -f <this file>"
  echo "begin;"
  q -c "select format('update plots set status = %L, updated_at = %L where id = %L;', status, updated_at, id) from plots where id = '$PLOT_ID'"
  q -c "select format('insert into activity select * from json_populate_record(null::activity, %L) on conflict (id) do nothing;', row_to_json(a)::text) from activity a where plot_id = '$PLOT_ID' order by created_at"
  echo "commit;"
} > "$BACKUP"
chmod 600 "$BACKUP"
LINES=$(grep -c '^insert into activity' "$BACKUP" || true)
[ "$LINES" = "$BEFORE_FEED" ] || die "backup has $LINES feed rows, expected $BEFORE_FEED; nothing changed"
grep -q '^update plots' "$BACKUP" || die "backup has no plot row; nothing changed"
echo "Backup: $BACKUP"

# ── Hide and clean the feed, in one transaction ──
q <<SQL
begin;
update plots set status = 'hidden', updated_at = now() where id = '$PLOT_ID';
delete from activity where plot_id = '$PLOT_ID';
commit;
SQL

# ── After ──
echo "After:  status=$(status), Live feed rows=$(feed)"
echo "Check: https://www.flatmeta.io/p/$SLUG should now be 404 (no cache to clear)."
echo "Undo:  bash undo-hide-qa-plot.sh   (restores from the newest backup, or pass the .sql path)"
