#!/usr/bin/env bash
# Cadangan database OSTDA.
#   scripts/backup.sh backup        buat cadangan (pg_dump format custom), simpan di $BACKUP_DIR
#   scripts/backup.sh verify        periksa cadangan terbaru terbaca utuh (pg_restore --list + checksum)
#   scripts/backup.sh restore-test  pulihkan cadangan terbaru ke database KOSONG di $RESTORE_TEST_URL dan hitung baris
#   scripts/backup.sh prune         hapus cadangan lebih tua dari $KEEP_DAYS hari
#   scripts/backup.sh cleanup       hapus refresh token kedaluwarsa (> 7 hari)
#   scripts/backup.sh daily         backup + verify + prune + cleanup (untuk cron)
# Variabel: DATABASE_URL (wajib; dibaca dari .env bila belum ada), BACKUP_DIR (bawaan ./backups), KEEP_DAYS (14),
#           RESTORE_TEST_URL (database kosong khusus uji pemulihan; JANGAN arahkan ke database produksi).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2-)"; fi
: "${DATABASE_URL:?DATABASE_URL belum diisi}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"; KEEP_DAYS="${KEEP_DAYS:-14}"
umask 077; mkdir -p "$BACKUP_DIR"
latest() { ls -1t "$BACKUP_DIR"/ostda-*.dump 2>/dev/null | head -1; }

do_backup() {
  local f="$BACKUP_DIR/ostda-$(date +%Y%m%d-%H%M%S).dump"
  pg_dump --format=custom --no-owner --no-privileges --file="$f.part" "$DATABASE_URL"
  mv "$f.part" "$f"
  ( cd "$BACKUP_DIR" && sha256sum "$(basename "$f")" > "$(basename "$f").sha256" )
  echo "cadangan: $f ($(du -h "$f" | cut -f1))"
}
do_verify() {
  local f; f="$(latest)"; [ -n "$f" ] || { echo "belum ada cadangan" >&2; exit 1; }
  ( cd "$BACKUP_DIR" && sha256sum -c "$(basename "$f").sha256" )
  pg_restore --list "$f" >/dev/null && echo "arsip terbaca utuh: $f"
}
do_restore_test() {
  local f; f="$(latest)"; [ -n "$f" ] || { echo "belum ada cadangan" >&2; exit 1; }
  : "${RESTORE_TEST_URL:?isi RESTORE_TEST_URL dengan database kosong khusus uji}"
  [ "$RESTORE_TEST_URL" != "$DATABASE_URL" ] || { echo "RESTORE_TEST_URL tidak boleh sama dengan DATABASE_URL" >&2; exit 1; }
  local n; n="$(psql "$RESTORE_TEST_URL" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")"
  [ "$n" = "0" ] || { echo "database uji tidak kosong ($n tabel)" >&2; exit 1; }
  pg_restore --no-owner --exit-on-error --dbname="$RESTORE_TEST_URL" "$f"
  psql "$RESTORE_TEST_URL" -Atc "SELECT 'users='||(SELECT count(*) FROM users)||' members='||(SELECT count(*) FROM members)||' tasks='||(SELECT count(*) FROM tasks)||' scores='||(SELECT count(*) FROM scores)||' audit='||(SELECT count(*) FROM audit_logs)"
  echo "pemulihan berhasil. Bandingkan angka di atas dengan database asli, lalu kosongkan database uji."
}
do_prune() { find "$BACKUP_DIR" -name 'ostda-*.dump*' -mtime +"$KEEP_DAYS" -print -delete; }
do_cleanup() { psql "$DATABASE_URL" -Atc "DELETE FROM refresh_tokens WHERE expires_at < now() - interval '7 days'"; }

case "${1:-}" in
  backup) do_backup;; verify) do_verify;; restore-test) do_restore_test;; prune) do_prune;; cleanup) do_cleanup;;
  daily) do_backup; do_verify; do_prune; do_cleanup;;
  *) sed -n 2,11p "$0"; exit 2;;
esac
