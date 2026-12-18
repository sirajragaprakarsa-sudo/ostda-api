import { Controller, Get, Query } from '@nestjs/common';
import { Db } from './db';
import { AuthUser, DATE, MONTH, Me, Roles, parse } from './common';
import { z } from 'zod';

const firstDay = (m: string) => `${m}-01`;

@Controller()
export class ReportsController {
  constructor(private db: Db) {}

  @Roles('admin', 'pembina') @Get('reports/daily')
  daily(@Query('date') date: string) {
    return this.db.q(
      `SELECT s.name AS section, m.id AS member_id, m.full_name, vd.avg_score, vd.n_scores, ml.status AS leave
         FROM members m JOIN sections s ON s.id=m.section_id
         LEFT JOIN v_member_daily vd ON vd.member_id=m.id AND vd.score_date=$1
         LEFT JOIN member_leaves ml ON ml.member_id=m.id AND ml.leave_date=$1
        WHERE m.is_active ORDER BY s.sort_order, m.full_name`, [parse(DATE, date)]);
  }

  @Roles('admin', 'pembina') @Get('reports/monthly')
  async monthly(@Query('month') month: string) {
    const m = firstDay(parse(MONTH, month));
    const members = await this.db.q(
      `SELECT s.id AS section_id, s.name AS section, mb.id AS member_id, mb.full_name, v.avg_score, v.n_scores, v.n_days,
              (SELECT count(*) FROM member_leaves l WHERE l.member_id=mb.id AND l.leave_date >= $1::date AND l.leave_date < ($1::date + interval '1 month') AND l.status='izin')::int   AS izin,
              (SELECT count(*) FROM member_leaves l WHERE l.member_id=mb.id AND l.leave_date >= $1::date AND l.leave_date < ($1::date + interval '1 month') AND l.status='pulang')::int AS pulang,
              (SELECT count(*) FROM member_leaves l WHERE l.member_id=mb.id AND l.leave_date >= $1::date AND l.leave_date < ($1::date + interval '1 month') AND l.status='sakit')::int  AS sakit
         FROM members mb JOIN sections s ON s.id=mb.section_id
         LEFT JOIN v_member_monthly v ON v.member_id=mb.id AND v.month=$1::date
        WHERE mb.is_active ORDER BY s.sort_order, mb.full_name`, [m]);
    const sections = await this.db.q(
      `SELECT s.id, s.name, v.avg_score, v.n_scores FROM sections s
         LEFT JOIN v_section_monthly v ON v.section_id=s.id AND v.month=$1::date
        WHERE s.is_active ORDER BY s.sort_order`, [m]);
    return { month, sections, members };
  }

  // Rata-rata per tugas: dasar untuk daftar "perlu pembinaan".
  @Roles('admin', 'pembina') @Get('reports/tasks')
  tasks(@Query('month') month: string) {
    const m = firstDay(parse(MONTH, month));
    return this.db.q(
      `SELECT t.id AS task_id, t.title, mb.full_name, round(avg(sc.score)::numeric,2) AS avg_score, count(*)::int AS n
         FROM scores sc JOIN tasks t ON t.id=sc.task_id JOIN members mb ON mb.id=sc.member_id
        WHERE sc.deleted_at IS NULL AND sc.score_date >= $1::date AND sc.score_date < ($1::date + interval '1 month')
          AND NOT EXISTS (SELECT 1 FROM member_leaves ml WHERE ml.member_id=sc.member_id AND ml.leave_date=sc.score_date)
          AND NOT EXISTS (SELECT 1 FROM task_leaves tl WHERE tl.task_id=sc.task_id AND tl.leave_date=sc.score_date)
        GROUP BY t.id, t.title, mb.full_name ORDER BY avg(sc.score) ASC`, [m]);
  }

  // Pengurus melihat rekap dirinya sendiri.
  @Roles('pengurus') @Get('reports/me')
  mine(@Me() u: AuthUser, @Query('month') month: string) {
    return this.db.q(
      `SELECT avg_score, n_scores, n_days FROM v_member_monthly WHERE member_id=$1 AND month=$2::date`,
      [u.mid, firstDay(parse(MONTH, month))]);
  }

  @Roles('admin') @Get('audit')
  audit(@Query('limit') limit?: string, @Query('before') before?: string) {
    const n = limit ? parse(z.coerce.number().int().min(1).max(200), limit) : 50;
    return this.db.q(
      `SELECT a.id, a.created_at, u.username AS actor, a.entity, a.entity_id, a.action, a.old_data, a.new_data
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id
        WHERE ($2::bigint IS NULL OR a.id < $2) ORDER BY a.id DESC LIMIT $1`, [n, before ? parse(z.coerce.number().int().positive(), before) : null]);
  }
}
