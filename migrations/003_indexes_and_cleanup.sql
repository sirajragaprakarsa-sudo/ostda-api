-- v0.3.1: indeks yang kurang. Aman dijalankan ulang.
-- Pencabutan sesi (ganti password, nonaktifkan akun, deteksi pemakaian ulang token) mencari refresh_tokens per user_id.
CREATE INDEX IF NOT EXISTS refresh_tokens_user_idx ON refresh_tokens(user_id) WHERE revoked_at IS NULL;
-- Pembersihan token kedaluwarsa dan filter audit per pelaku.
CREATE INDEX IF NOT EXISTS refresh_tokens_expires_idx ON refresh_tokens(expires_at);
CREATE INDEX IF NOT EXISTS audit_actor_idx ON audit_logs(actor_id);

-- Jalankan berkala (mis. cron mingguan) agar tabel token tidak membengkak:
-- DELETE FROM refresh_tokens WHERE expires_at < now() - interval '7 days';
