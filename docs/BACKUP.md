# Cadangan Database OSTDA

Skrip: `scripts/backup.sh` (butuh `pg_dump`, `pg_restore`, `psql`; sudah diuji dengan PostgreSQL 16).

| Perintah | Fungsi |
|---|---|
| `backup` | `pg_dump` format custom ke `$BACKUP_DIR` (bawaan `./backups`), izin berkas 600, plus berkas `.sha256` |
| `verify` | Cek checksum dan keterbacaan arsip terbaru |
| `restore-test` | Pulihkan arsip terbaru ke database **kosong** di `$RESTORE_TEST_URL`, tampilkan jumlah baris tabel utama |
| `prune` | Hapus cadangan lebih tua dari `$KEEP_DAYS` (bawaan 14) |
| `cleanup` | Hapus refresh token kedaluwarsa > 7 hari |
| `daily` | backup + verify + prune + cleanup |

## Pasang di cron (harian 02:30 WIB)
```
30 2 * * * cd /opt/ostda-api && BACKUP_DIR=/var/backups/ostda ./scripts/backup.sh daily >> /var/log/ostda-backup.log 2>&1
```
(Atur zona waktu server ke Asia/Jakarta atau sesuaikan jamnya.)

## Yang wajib Anda lakukan sendiri
1. **Salin cadangan keluar dari server** (mis. `rclone`/`rsync` ke penyimpanan lain atau komputer lain). Cadangan di disk yang sama tidak menolong bila disk rusak.
2. **Uji pemulihan sebulan sekali**: buat database kosong khusus uji, isi `RESTORE_TEST_URL`, jalankan `restore-test`, bandingkan angkanya dengan database asli. Skrip menolak berjalan bila database uji tidak kosong atau sama dengan produksi.
3. Cadangan berisi hash password dan seluruh nilai; perlakukan sebagai data rahasia. Bila disimpan di luar server, enkripsi (mis. `gpg -c` atau `age`).
4. Pengguna database untuk cadangan perlu hak `SELECT` pada semua tabel.

## Pemulihan darurat
```
createdb ostda_baru
pg_restore --no-owner --dbname=postgres://.../ostda_baru backups/ostda-YYYYMMDD-HHMMSS.dump
```
Arahkan `DATABASE_URL` ke database baru, restart API.
