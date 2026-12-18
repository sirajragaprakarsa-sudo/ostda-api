-- =====================================================================
-- OSTDA: Aplikasi Penilaian Kinerja Pengurus  |  Skema PostgreSQL 15+
-- Zona waktu aplikasi: Asia/Jakarta. Semua tanggal penilaian bertipe DATE.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS citext;     -- username tidak peka huruf besar/kecil

-- ---------- Tipe enum ------------------------------------------------
CREATE TYPE user_role    AS ENUM ('admin', 'pengurus', 'pembina');
CREATE TYPE leave_status AS ENUM ('izin', 'pulang', 'sakit');

-- ---------- Master data ----------------------------------------------
CREATE TABLE sections (               -- bagian (Keamanan, Ta'mir, dst.)
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true
);

CREATE TABLE members (                -- pengurus yang dinilai
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section_id  uuid NOT NULL REFERENCES sections(id),
  full_name   text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX members_section_idx ON members(section_id) WHERE is_active;

CREATE TABLE users (                  -- akun login
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username       citext NOT NULL UNIQUE,
  password_hash  text   NOT NULL,                 -- argon2id/bcrypt, jangan simpan password asli
  role           user_role NOT NULL,
  member_id      uuid UNIQUE REFERENCES members(id),  -- diisi untuk role 'pengurus'
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pengurus_needs_member CHECK (role <> 'pengurus' OR member_id IS NOT NULL)
);

CREATE TABLE tasks (                  -- tugas (job desk) per pengurus
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id    uuid NOT NULL REFERENCES members(id),
  title        text NOT NULL,
  location     text,
  time_text    text,                  -- "13:00-15:00", teks bebas seperti data lama
  freq_text    text,                  -- "Setiap hari", "Selasa & Rabu", dst. (label tampilan)
  weekdays     smallint[],            -- 0=Senin ... 6=Minggu; NULL = tidak terjadwal tetap
  sort_order   int NOT NULL DEFAULT 0,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekdays_range CHECK (weekdays IS NULL OR weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[])
);
CREATE INDEX tasks_member_idx ON tasks(member_id) WHERE is_active;

-- ---------- Penilaian ------------------------------------------------
CREATE TABLE scores (                 -- nilai 0-10 per tugas per tanggal
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id        uuid NOT NULL REFERENCES tasks(id),
  member_id      uuid NOT NULL REFERENCES members(id),  -- disalin dari tasks untuk query cepat
  section_id     uuid NOT NULL REFERENCES sections(id), -- bagian pengurus PADA SAAT dinilai: riwayat tidak bergeser bila pengurus pindah bagian
  score_date     date NOT NULL,
  score          smallint NOT NULL CHECK (score BETWEEN 0 AND 10),
  scored_by      uuid NOT NULL REFERENCES users(id),
  client_op_id   uuid UNIQUE,         -- kunci idempotensi untuk antrean offline di app
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz          -- soft delete: riwayat tetap utuh
);
-- satu nilai aktif per tugas per tanggal
CREATE UNIQUE INDEX scores_one_active ON scores(task_id, score_date) WHERE deleted_at IS NULL;
CREATE INDEX scores_member_date_idx ON scores(member_id, score_date) WHERE deleted_at IS NULL;
CREATE INDEX scores_date_idx        ON scores(score_date)            WHERE deleted_at IS NULL;
CREATE INDEX scores_section_date_idx ON scores(section_id, score_date) WHERE deleted_at IS NULL;

CREATE TABLE member_leaves (          -- izin/pulang/sakit satu hari penuh (menggugurkan semua tugas)
  member_id   uuid NOT NULL REFERENCES members(id),
  leave_date  date NOT NULL,
  status      leave_status NOT NULL,
  set_by      uuid NOT NULL REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, leave_date)
);

CREATE TABLE task_leaves (            -- izin/pulang/sakit hanya untuk satu tugas
  task_id     uuid NOT NULL REFERENCES tasks(id),
  leave_date  date NOT NULL,
  status      leave_status NOT NULL,
  set_by      uuid NOT NULL REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, leave_date)
);

-- ---------- Audit ----------------------------------------------------
CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES users(id),
  entity      text   NOT NULL,        -- 'score', 'member_leave', 'task', ...
  entity_id   text   NOT NULL,
  action      text   NOT NULL CHECK (action IN ('create','update','delete','restore')),
  old_data    jsonb,
  new_data    jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_logs(entity, entity_id);
CREATE INDEX audit_time_idx   ON audit_logs(created_at DESC);

CREATE TABLE refresh_tokens (         -- untuk login mobile (JWT + refresh)
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);

-- ---------- Trigger kecil: updated_at otomatis -----------------------
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$ LANGUAGE plpgsql;
CREATE TRIGGER scores_touch BEFORE UPDATE ON scores FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------- View rekap (meniru perhitungan web lama) -----------------
-- Rata-rata harian per orang: rata-rata nilai tugas yang dinilai,
-- hari izin/pulang/sakit penuh tidak dihitung, tugas yang di-izin-kan tidak dihitung.
CREATE VIEW v_member_daily AS
SELECT s.member_id, s.score_date,
       round(avg(s.score)::numeric, 2) AS avg_score,
       count(*)                        AS n_scores
FROM scores s
WHERE s.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM member_leaves ml
                  WHERE ml.member_id = s.member_id AND ml.leave_date = s.score_date)
  AND NOT EXISTS (SELECT 1 FROM task_leaves tl
                  WHERE tl.task_id = s.task_id AND tl.leave_date = s.score_date)
GROUP BY s.member_id, s.score_date;

-- Rata-rata bulanan per orang (rata-rata semua nilai, bukan rata-rata dari rata-rata harian)
CREATE VIEW v_member_monthly AS
SELECT s.member_id, date_trunc('month', s.score_date)::date AS month,
       round(avg(s.score)::numeric, 2) AS avg_score,
       count(*)                        AS n_scores,
       count(DISTINCT s.score_date)    AS n_days
FROM scores s
WHERE s.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM member_leaves ml
                  WHERE ml.member_id = s.member_id AND ml.leave_date = s.score_date)
  AND NOT EXISTS (SELECT 1 FROM task_leaves tl
                  WHERE tl.task_id = s.task_id AND tl.leave_date = s.score_date)
GROUP BY s.member_id, date_trunc('month', s.score_date);

CREATE VIEW v_section_monthly AS
SELECT s.section_id, date_trunc('month', s.score_date)::date AS month,
       round(avg(s.score)::numeric, 2) AS avg_score,
       count(*) AS n_scores
FROM scores s
WHERE s.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM member_leaves ml
                  WHERE ml.member_id = s.member_id AND ml.leave_date = s.score_date)
  AND NOT EXISTS (SELECT 1 FROM task_leaves tl
                  WHERE tl.task_id = s.task_id AND tl.leave_date = s.score_date)
GROUP BY s.section_id, date_trunc('month', s.score_date);

-- =====================================================================
-- CATATAN MIGRASI dari Firestore (koleksi "nilai", dokumen per tanggal)
-- ---------------------------------------------------------------------
-- Format lama: nilai/{YYYY-MM-DD} = { e: ["<si>_<pi>.<ti>=<nilai>", ...] }
--   <si>_<pi>.<ti>=7     -> nilai tugas ke-ti milik orang ke-pi di bagian ke-si
--   <si>_<pi>.s=1|2|3    -> izin(1)/pulang(2)/sakit(3) satu hari penuh
--   ~<si>_<pi>.<ti>=1|2|3-> izin/pulang/sakit untuk satu tugas
-- Langkah skrip sekali jalan:
--   1. Muat array D (daftar bagian > orang > tugas) dari index.html lama,
--      insert ke sections, members, tasks (urutan array = sort_order),
--      simpan pemetaan "<si>_<pi>.<ti>" -> UUID tugas di memori.
--   2. Untuk tiap dokumen tanggal, urai entri 'e' dan isi scores,
--      member_leaves, task_leaves memakai pemetaan di atas.
--   3. Isi scores.section_id dengan bagian pengurus saat itu (mapping langkah 1).
--      scored_by = akun admin 'alif'. Tulis satu baris audit_logs
--      bertipe 'create' dengan new_data.source = 'migrasi-firestore'.
--   4. Verifikasi: bandingkan rata-rata bulanan tiap orang antara web lama
--      dan v_member_monthly. Selisih harus 0.
-- PENTING: kunci lama bergantung pada URUTAN array. Jangan ubah urutan D
-- sebelum migrasi selesai, karena pemetaan akan bergeser.
-- =====================================================================

-- v0.3.1: indeks tambahan (sama dengan migrations/003_indexes_and_cleanup.sql)
CREATE INDEX IF NOT EXISTS refresh_tokens_user_idx ON refresh_tokens(user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS refresh_tokens_expires_idx ON refresh_tokens(expires_at);
CREATE INDEX IF NOT EXISTS audit_actor_idx ON audit_logs(actor_id);
