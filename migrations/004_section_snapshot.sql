-- v0.3.2: simpan bagian pengurus saat nilai dibuat, supaya memindahkan pengurus ke bagian lain
-- tidak mengubah rekap bulan-bulan lalu. Aman dijalankan ulang. Jalankan SETELAH 002 dan 003.
-- Catatan: nilai yang sudah ada diisi dengan bagian pengurus SAAT INI (riwayat penempatan sebelumnya tidak diketahui).
ALTER TABLE scores ADD COLUMN IF NOT EXISTS section_id uuid REFERENCES sections(id);
UPDATE scores s SET section_id = m.section_id FROM members m WHERE m.id = s.member_id AND s.section_id IS NULL;
ALTER TABLE scores ALTER COLUMN section_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS scores_section_date_idx ON scores(section_id, score_date) WHERE deleted_at IS NULL;

CREATE OR REPLACE VIEW v_section_monthly AS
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
