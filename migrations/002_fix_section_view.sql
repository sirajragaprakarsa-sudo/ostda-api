-- Untuk database yang sudah dibuat dari skema lama. Aman dijalankan ulang.
CREATE OR REPLACE VIEW v_section_monthly AS
SELECT m.section_id, date_trunc('month', s.score_date)::date AS month,
       round(avg(s.score)::numeric, 2) AS avg_score,
       count(*) AS n_scores
FROM scores s
JOIN members m ON m.id = s.member_id
WHERE s.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM member_leaves ml
                  WHERE ml.member_id = s.member_id AND ml.leave_date = s.score_date)
  AND NOT EXISTS (SELECT 1 FROM task_leaves tl
                  WHERE tl.task_id = s.task_id AND tl.leave_date = s.score_date)
GROUP BY m.section_id, date_trunc('month', s.score_date);
