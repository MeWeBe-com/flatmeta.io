#!/usr/bin/env bash
# Undoes docs/ops/hide-qa-plot.sh: restores the plot's status and its Live feed rows from the backup it wrote.
#   bash undo-hide-qa-plot.sh                 newest backup in ~/flatmeta-ops-backups
#   bash undo-hide-qa-plot.sh <backup.sql>    a given backup
# Same env file lookup as hide-qa-plot.sh (override with FLATMETA_ENV). Never prints the database URL.
set -euo pipefail
SLUG="${PLOT_SLUG:-qa-test-plot}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/flatmeta-ops-backups}"
die() { echo "ERROR: $*" >&2; exit 1; }
command -v psql >/dev/null || die "psql is not installed"
BACKUP="${1:-$(ls -1t "$BACKUP_DIR"/hide-"$SLUG"-*.sql 2>/dev/null | head -1 || true)}"
[ -n "$BACKUP" ] && [ -r "$BACKUP" ] || die "no backup found (looked in $BACKUP_DIR); pass the .sql path"
head -1 "$BACKUP" | grep -q '^-- Backup before hiding' || die "$BACKUP is not a hide-qa-plot backup"
ENV_FILE="${FLATMETA_ENV:-}"
if [ -z "$ENV_FILE" ]; then
  for f in /home/flatmeta/web/flatmeta.io/private/shared/.env "$HOME/web/flatmeta.io/private/shared/.env" /home/*/web/flatmeta.io/private/shared/.env /home/flatmeta/web/flatmeta.io/private/flatmeta/.env; do
    [ -r "$f" ] && grep -qE '^(export +)?DATABASE_URL=' "$f" && { ENV_FILE="$f"; break; }
  done
fi
[ -n "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || die "no readable env file with DATABASE_URL found; run with FLATMETA_ENV=/path/to/.env"
DB="$(grep -E '^(export +)?DATABASE_URL=' "$ENV_FILE" | tail -1 | sed -E 's/^(export +)?DATABASE_URL=//; s/^["'\'']//; s/["'\'']$//')"
q() { psql "$DB" -X -q -v ON_ERROR_STOP=1 -tA "$@"; }
PLOT_ID="$(q -c "select id from plots where slug = '$SLUG'")"
[ -n "$PLOT_ID" ] || die "no plot with slug $SLUG"
echo "Backup: $BACKUP"
echo "Before: status=$(q -c "select status from plots where id = '$PLOT_ID'"), Live feed rows=$(q -c "select count(*) from activity where plot_id = '$PLOT_ID'")"
q -f "$BACKUP"
echo "After:  status=$(q -c "select status from plots where id = '$PLOT_ID'"), Live feed rows=$(q -c "select count(*) from activity where plot_id = '$PLOT_ID'")"
