import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Post, Put, Delete, Query } from '@nestjs/common';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from './audit';
import { Db } from './db';
import { AuthUser, DATE, Me, Roles, editWindowDays, parse, shiftDate, todayWib } from './common';

const ScoreIn = z.object({
  taskId: z.string().uuid(), date: DATE, score: z.number().int().min(0).max(10),
  clientOpId: z.string().uuid().optional(), // kunci idempotensi dari antrean offline
  baseVersion: z.string().max(40).nullable().optional(), // versi nilai yang terakhir dilihat HP ini
  force: z.boolean().optional(),                         // timpa setelah Admin memilih "Ganti"
});
const MemberLeaveIn = z.object({ memberId: z.string().uuid(), date: DATE, status: z.enum(['izin', 'pulang', 'sakit']).nullable() });
const TaskLeaveIn = z.object({ taskId: z.string().uuid(), date: DATE, status: z.enum(['izin', 'pulang', 'sakit']).nullable() });
const SyncIn = z.object({ ops: z.array(z.object({
  type: z.enum(['score', 'memberLeave', 'taskLeave']), data: z.record(z.any()) })).max(200) });

const VER = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

@Injectable()
export class ScoresService {
  constructor(private db: Db) {}

  private checkDate(date: string) {
    const today = todayWib();
    if (date > today) throw new BadRequestException('Tidak bisa menilai tanggal yang belum tiba.');
    const w = editWindowDays();
    if (w > 0 && date < shiftDate(today, -w))
      throw new BadRequestException(`Tanggal terlalu lama. Nilai dan izin hanya bisa diubah sampai ${w} hari ke belakang.`);
  }

  async setScore(actor: string, i: z.infer<typeof ScoreIn>): Promise<any> {
    this.checkDate(i.date);
    try { return await this.setScoreTx(actor, i); } catch (e: any) {
      // dua kiriman ulang dengan clientOpId sama yang tiba bersamaan: yang kedua dianggap duplikat
      if (e?.code === '23505' && i.clientOpId && /client_op_id/.test(e.constraint ?? '')) return { ok: true, duplicate: true };
      throw e;
    }
  }

  private setScoreTx(actor: string, i: z.infer<typeof ScoreIn>) {
    return this.db.tx(async (c) => {
      const t = (await c.query('SELECT t.member_id, m.section_id FROM tasks t JOIN members m ON m.id=t.member_id WHERE t.id=$1 AND t.is_active', [i.taskId])).rows[0];
      if (!t) throw new NotFoundException('Tugas tidak ditemukan.');
      if (i.clientOpId && (await c.query('SELECT 1 FROM scores WHERE client_op_id=$1', [i.clientOpId])).rowCount)
        return { ok: true, duplicate: true };
      // kunci per (tugas, tanggal) supaya dua HP tidak bisa menulis bersamaan
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${i.taskId}:${i.date}`]);
      const old = (await c.query(
        `SELECT sc.id, sc.score, ${VER('sc.updated_at')} AS version, u.username AS by
           FROM scores sc JOIN users u ON u.id=sc.scored_by
          WHERE sc.task_id=$1 AND sc.score_date=$2 AND sc.deleted_at IS NULL`, [i.taskId, i.date])).rows[0];
      if (old && old.score === i.score) return { ok: true, id: old.id, version: old.version }; // sudah sama
      if (old && !i.force && old.version !== (i.baseVersion ?? null))
        return { ok: false, conflict: true, current: { score: old.score, version: old.version, by: old.by } };
      const r = (await c.query(
        `INSERT INTO scores(task_id,member_id,section_id,score_date,score,scored_by,client_op_id) VALUES($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (task_id, score_date) WHERE deleted_at IS NULL
         DO UPDATE SET score=EXCLUDED.score, scored_by=EXCLUDED.scored_by,
                       client_op_id=COALESCE(EXCLUDED.client_op_id, scores.client_op_id)
         RETURNING id, ${VER('updated_at')} AS version`,
        [i.taskId, t.member_id, t.section_id, i.date, i.score, actor, i.clientOpId ?? null])).rows[0];
      await audit(c, actor, 'score', r.id, old ? 'update' : 'create',
        old && { score: old.score, by: old.by }, { score: i.score, taskId: i.taskId, date: i.date, forced: !!(old && i.force) });
      return { ok: true, id: r.id, version: r.version };
    });
  }

  deleteScore(actor: string, taskId: string, date: string) {
    this.checkDate(date);
    return this.db.tx(async (c) => {
      const r = (await c.query(
        'UPDATE scores SET deleted_at=now() WHERE task_id=$1 AND score_date=$2 AND deleted_at IS NULL RETURNING id,score',
        [taskId, date])).rows[0];
      if (r) await audit(c, actor, 'score', r.id, 'delete', { score: r.score }, null);
      return { ok: true, deleted: !!r };
    });
  }

  setMemberLeave(actor: string, i: z.infer<typeof MemberLeaveIn>) {
    this.checkDate(i.date);
    return this.db.tx(async (c) => {
      const key = `${i.memberId}:${i.date}`;
      const prev = (await c.query('SELECT status FROM member_leaves WHERE member_id=$1 AND leave_date=$2', [i.memberId, i.date])).rows[0];
      if (i.status === null) {
        const d = (await c.query('DELETE FROM member_leaves WHERE member_id=$1 AND leave_date=$2 RETURNING status', [i.memberId, i.date])).rows[0];
        if (d) await audit(c, actor, 'member_leave', key, 'delete', d, null);
      } else {
        await c.query(
          `INSERT INTO member_leaves(member_id,leave_date,status,set_by) VALUES($1,$2,$3,$4)
           ON CONFLICT (member_id,leave_date) DO UPDATE SET status=EXCLUDED.status, set_by=EXCLUDED.set_by, updated_at=now()`,
          [i.memberId, i.date, i.status, actor]);
        await audit(c, actor, 'member_leave', key, 'update', prev ?? null, { status: i.status });
      }
      return { ok: true };
    });
  }

  setTaskLeave(actor: string, i: z.infer<typeof TaskLeaveIn>) {
    this.checkDate(i.date);
    return this.db.tx(async (c) => {
      const key = `${i.taskId}:${i.date}`;
      const prev = (await c.query('SELECT status FROM task_leaves WHERE task_id=$1 AND leave_date=$2', [i.taskId, i.date])).rows[0];
      if (i.status === null) {
        const d = (await c.query('DELETE FROM task_leaves WHERE task_id=$1 AND leave_date=$2 RETURNING status', [i.taskId, i.date])).rows[0];
        if (d) await audit(c, actor, 'task_leave', key, 'delete', d, null);
      } else {
        await c.query(
          `INSERT INTO task_leaves(task_id,leave_date,status,set_by) VALUES($1,$2,$3,$4)
           ON CONFLICT (task_id,leave_date) DO UPDATE SET status=EXCLUDED.status, set_by=EXCLUDED.set_by, updated_at=now()`,
          [i.taskId, i.date, i.status, actor]);
        await audit(c, actor, 'task_leave', key, 'update', prev ?? null, { status: i.status });
      }
      return { ok: true };
    });
  }

  // Kirim ulang antrean offline sekaligus. Tiap operasi berdiri sendiri; hasil dikembalikan per operasi.
  async sync(actor: string, ops: z.infer<typeof SyncIn>['ops']) {
    const results: any[] = [];
    for (const op of ops) {
      try {
        if (op.type === 'score') results.push(await this.setScore(actor, parse(ScoreIn, op.data)));
        else if (op.type === 'memberLeave') results.push(await this.setMemberLeave(actor, parse(MemberLeaveIn, op.data)));
        else results.push(await this.setTaskLeave(actor, parse(TaskLeaveIn, op.data)));
      } catch (e: any) { results.push({ ok: false, error: e.message }); }
    }
    return { results };
  }

  // Data satu hari: anggota > tugas (terjadwal) + nilai + status. Pengurus hanya melihat dirinya.
  async day(u: AuthUser, date: string, all: boolean) {
    if (u.role === 'pengurus' && !u.mid) throw new ForbiddenException();
    const only = u.role === 'pengurus' ? u.mid : null;
    const members = await this.db.q(
      `SELECT s.id AS section_id, s.name AS section, m.id, m.full_name, ml.status AS leave
         FROM members m JOIN sections s ON s.id=m.section_id
         LEFT JOIN member_leaves ml ON ml.member_id=m.id AND ml.leave_date=$1
        WHERE m.is_active AND ($2::uuid IS NULL OR m.id=$2)
        ORDER BY s.sort_order, m.full_name`, [date, only]);
    const tasks = await this.db.q(
      `SELECT t.id, t.member_id, t.title, t.location, t.time_text, t.freq_text, sc.score, ${VER('sc.updated_at')} AS version, tl.status AS leave
         FROM tasks t
         LEFT JOIN scores sc ON sc.task_id=t.id AND sc.score_date=$1 AND sc.deleted_at IS NULL
         LEFT JOIN task_leaves tl ON tl.task_id=t.id AND tl.leave_date=$1
        WHERE t.is_active AND ($2::uuid IS NULL OR t.member_id=$2)
          AND ($3 OR t.weekdays IS NULL OR (EXTRACT(ISODOW FROM $1::date)::int - 1) = ANY(t.weekdays))
        ORDER BY t.sort_order`, [date, only, all]);
    return { date, members: members.map((m) => ({ ...m, tasks: tasks.filter((t) => t.member_id === m.id) })) };
  }
}

@Controller()
export class ScoresController {
  constructor(private s: ScoresService) {}

  @Get('day/:date')
  day(@Me() u: AuthUser, @Param('date') date: string, @Query('all') all?: string) {
    return this.s.day(u, parse(DATE, date), all === '1');
  }

  @Roles('admin') @Put('scores') put(@Me() u: AuthUser, @Body() b: unknown) { return this.s.setScore(u.sub, parse(ScoreIn, b)); }
  @Roles('admin') @Delete('scores/:taskId/:date')
  del(@Me() u: AuthUser, @Param('taskId') t: string, @Param('date') d: string) {
    return this.s.deleteScore(u.sub, parse(z.string().uuid(), t), parse(DATE, d));
  }
  @Roles('admin') @Put('leaves/member') lm(@Me() u: AuthUser, @Body() b: unknown) { return this.s.setMemberLeave(u.sub, parse(MemberLeaveIn, b)); }
  @Roles('admin') @Put('leaves/task') lt(@Me() u: AuthUser, @Body() b: unknown) { return this.s.setTaskLeave(u.sub, parse(TaskLeaveIn, b)); }
  @Roles('admin') @Post('sync') sync(@Me() u: AuthUser, @Body() b: unknown) { return this.s.sync(u.sub, parse(SyncIn, b).ops); }
}
